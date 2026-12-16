import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@mason-ui/react/button";
import { Surface } from "@mason-ui/react/surface";
import { Checkbox } from "@mason-ui/react/controls";
import { StepDots } from "@mason-ui/react/navigation";
import { Badge } from "@mason-ui/react/feedback";
import { masonSpringSheet } from "@mason-ui/react/motion";
import { ArrowRight, Check, CheckCircle2, Cpu, FolderCheck, FolderInput, Globe, Sparkles, Terminal } from "lucide-react";
import type { AppSettings, SystemSetupStatus } from "@/types/app";
import { getLocalAgentDisplayName, type AiConfig, type DiscoveredLocalAgent, type LocalServerProbeSnapshot } from "@/types/ai";
import { finishOnboardingWindow, getSystemSetupStatus, installToApplications, probeLocalAgents, probeLocalServers, revealInApplications, setDefaultFileHandlers, setWindowTitle } from "@/bridge/tauri";
import { useI18n, type MessageKey } from "@/i18n";
import { ClearOfficeLogo } from "./ClearOfficeLogo";
import { FILE_ASSOC_META } from "./EditorChrome";

interface OnboardingWindowProps {
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => Promise<void> | void;
}

const STEP_COPY: ReadonlyArray<{ titleKey: MessageKey; descKey: MessageKey }> = [
  { titleKey: "onboarding.step1.title", descKey: "onboarding.step1.desc" },
  { titleKey: "onboarding.step2.title", descKey: "onboarding.step2.desc" },
  { titleKey: "onboarding.step3.title", descKey: "onboarding.step3.desc" },
];

export function OnboardingWindow({ settings, onUpdateSettings }: OnboardingWindowProps) {
  const { lang, t } = useI18n();
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [sysStatus, setSysStatus] = useState<SystemSetupStatus | null>(null);
  const [installing, setInstalling] = useState(false);
  const [binding, setBinding] = useState(false);
  const [selectedExts, setSelectedExts] = useState<string[]>(["docx", "xlsx", "pptx", "csv"]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [agents, setAgents] = useState<DiscoveredLocalAgent[]>([]);
  const [localServers, setLocalServers] = useState<LocalServerProbeSnapshot>({ ollamaOnline: false, lmStudioOnline: false, models: [] });
  const [aiPickedLabel, setAiPickedLabel] = useState<string | null>(null);

  useEffect(() => {
    setWindowTitle(t("onboarding.windowTitle"));
  }, [t]);

  useEffect(() => {
    getSystemSetupStatus().then((st) => {
      setSysStatus(st);
      const bound = st.handlers.filter((h) => h.isDefault).map((h) => h.ext);
      if (bound.length) setSelectedExts((prev) => Array.from(new Set([...prev, ...bound])));
    }).catch(() => {});
    probeLocalAgents().then(setAgents).catch(() => {});
    probeLocalServers().then(setLocalServers).catch(() => {});
  }, []);

  const goTo = useCallback((next: number) => {
    if (next < 0 || next > 2) return;
    setDir(next >= step ? 1 : -1);
    setActionError(null);
    setStep(next);
  }, [step]);

  const handleFinish = useCallback(async (openAiSettings = false) => {
    if (!settings.onboardingCompleted) await onUpdateSettings({ ...settings, onboardingCompleted: true });
    await finishOnboardingWindow(openAiSettings);
  }, [settings, onUpdateSettings]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" && step < 2) goTo(step + 1);
      else if (e.key === "ArrowLeft" && step > 0) goTo(step - 1);
      else if (e.key === "Escape") handleFinish(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, goTo, handleFinish]);

  const toggleExt = (ext: string) =>
    setSelectedExts((prev) => (prev.includes(ext) ? prev.filter((x) => x !== ext) : [...prev, ext]));

  const runAction = async (fn: () => Promise<SystemSetupStatus>, setBusy: (b: boolean) => void) => {
    setBusy(true);
    setActionError(null);
    try { setSysStatus(await fn()); } catch (e) { setActionError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  const pickAi = async (nextAi: AiConfig, label: string) => {
    await onUpdateSettings({ ...settings, ai: nextAi });
    setAiPickedLabel(label);
  };

  const isInstalled = Boolean(sysStatus?.applicationsInstalled || sysStatus?.isInApplications);
  const allSelectedBound = Boolean(sysStatus) && selectedExts.length > 0 && selectedExts.every((ext) => sysStatus?.handlers.find((h) => h.ext === ext)?.isDefault);
  const stepDone = (step === 0 && isInstalled) || (step === 1 && allSelectedBound) || (step === 2 && Boolean(aiPickedLabel));

  const renderExtCard = (item: (typeof FILE_ASSOC_META)[number], compact: boolean) => {
    const { ext, titleKey, tint, icon: Icon } = item;
    const label = t(titleKey);
    const h = sysStatus?.handlers.find((x) => x.ext === ext);
    const isBound = Boolean(h?.isDefault);
    const checked = selectedExts.includes(ext);
    const statusText = isBound
      ? (compact ? "ClearOffice" : t("onboarding.defaultShort"))
      : h?.currentAppName
      ? (compact ? h.currentAppName : t("onboarding.currentShort", { name: h.currentAppName }))
      : label;
    const control = isBound ? (
      <CheckCircle2 className="w-3.5 h-3.5 text-mason-emerald shrink-0" />
    ) : (
      <span onClick={(e) => e.stopPropagation()}>
        <Checkbox aria-label={t("onboarding.selectExt", { ext })} isSelected={checked} onChange={() => toggleExt(ext)} classNames={{ box: "size-3.5" }} />
      </span>
    );
    return (
      <div
        key={ext}
        role="button"
        tabIndex={0}
        onClick={() => toggleExt(ext)}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleExt(ext); } }}
        className={`${compact ? "p-2 flex-col gap-1.5" : "px-2.5 py-2 items-center gap-2"} rounded-mason-md text-left flex cursor-pointer transition-colors ${
          isBound ? "mason-carved border border-mason-emerald-border" : checked ? "mason-extruded" : "mason-carved opacity-85 hover:opacity-100"
        }`}
      >
        {compact ? (
          <>
            <div className="flex items-center justify-between gap-1">
              <div className={`w-6 h-6 rounded-mason-xs mason-carved flex items-center justify-center shrink-0 ${tint}`}><Icon className="w-3.5 h-3.5" /></div>
              {control}
            </div>
            <div className="min-w-0">
              <div className="text-[12px] font-semibold text-mason-ink font-mason-mono leading-tight">.{ext}</div>
              <div className="text-[10px] text-mason-muted truncate mt-0.5">{statusText}</div>
            </div>
          </>
        ) : (
          <>
            <div className={`w-7 h-7 rounded-mason-xs mason-carved flex items-center justify-center shrink-0 ${tint}`}><Icon className="w-3.5 h-3.5" /></div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[12px] font-semibold text-mason-ink font-mason-mono">.{ext}</span>
                {control}
              </div>
              <div className="text-[10px] text-mason-muted truncate">{statusText}</div>
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="bg-mason-canvas text-mason-ink w-screen h-screen overflow-hidden flex flex-col justify-between select-none">
      <div data-tauri-drag-region className="h-[46px] px-7 flex items-center justify-center shrink-0">
        <StepDots
          steps={[
            { id: "install", ariaLabel: t("onboarding.step1.aria") },
            { id: "defaults", ariaLabel: t("onboarding.step2.aria") },
            { id: "ai", ariaLabel: t("onboarding.step3.aria") },
          ]}
          value={step}
          onStepChange={goTo}
          size="sm"
          ariaLabel={t("onboarding.stepsAria")}
        />
      </div>

      <div className="relative flex-1 px-7 overflow-hidden">
        <AnimatePresence mode="wait" initial={false} custom={dir}>
          <motion.div
            key={step}
            custom={dir}
            initial={{ opacity: 0, x: dir > 0 ? 22 : -22, scale: 0.985 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: dir > 0 ? -16 : 16, scale: 0.985 }}
            transition={masonSpringSheet}
            className="h-full flex flex-col items-center justify-between py-1"
          >
            {step === 0 && (
              <Surface variant="plate" radius="lg" padding="none" className="w-full h-[222px] flex flex-col items-center justify-center gap-4 px-5 overflow-hidden">
                <div className="relative z-10 flex items-center gap-5">
                  <motion.div
                    animate={isInstalled ? { scale: [1, 1.04, 1] } : { y: [0, -3, 0] }}
                    transition={{ duration: isInstalled ? 0.4 : 2.6, repeat: isInstalled ? 0 : Infinity, ease: "easeInOut" }}
                    className="w-16 h-16 shrink-0 drop-shadow-[0_10px_18px_rgba(0,0,0,0.28)]"
                  >
                    <ClearOfficeLogo className="w-full h-full" />
                  </motion.div>
                  <div className="flex items-center gap-1 text-mason-muted">
                    <span className="w-1.5 h-1.5 rounded-full bg-mason-border-strong" />
                    <span className="w-1.5 h-1.5 rounded-full bg-mason-muted" />
                    <ArrowRight className="w-4 h-4 text-mason-ink" />
                  </div>
                  <div className={`w-16 h-16 rounded-mason-lg flex flex-col items-center justify-center relative mason-carved ${isInstalled ? "border border-mason-emerald-border text-mason-emerald" : "text-mason-muted"}`}>
                    {isInstalled ? <FolderCheck className="w-7 h-7" /> : <FolderInput className="w-7 h-7" />}
                    <span className="text-[9px] font-mason-mono mt-0.5 opacity-80">Apps</span>
                    {isInstalled && (
                      <motion.span initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-mason-emerald text-white flex items-center justify-center shadow">
                        <Check className="w-3 h-3 stroke-[3]" />
                      </motion.span>
                    )}
                  </div>
                </div>
                <div className="relative z-10 flex items-center gap-2.5">
                  {isInstalled ? (
                    <>
                      <Badge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" />}>{t("onboarding.installedBadge")}</Badge>
                      <Button variant="ghost" size="sm" onPress={revealInApplications} className="h-7 px-2 text-[11px]">{t("onboarding.viewFinder")}</Button>
                    </>
                  ) : (
                    <Button variant="primary" size="sm" isPending={installing} onPress={() => runAction(installToApplications, setInstalling)}>{t("onboarding.installNow")}</Button>
                  )}
                </div>
              </Surface>
            )}

            {step === 1 && (
              <Surface variant="plate" radius="lg" padding="none" className="w-full h-[222px] p-3.5 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-2">{FILE_ASSOC_META.slice(0, 3).map((item) => renderExtCard(item, true))}</div>
                  <div className="grid grid-cols-2 gap-2">{FILE_ASSOC_META.slice(3).map((item) => renderExtCard(item, false))}</div>
                </div>
                <div className="flex items-center justify-center pt-1">
                  {allSelectedBound ? (
                    <Badge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" />}>{t("onboarding.allBoundBadge")}</Badge>
                  ) : (
                    <Button variant="primary" size="sm" isPending={binding} isDisabled={selectedExts.length === 0} onPress={() => runAction(() => setDefaultFileHandlers(selectedExts), setBinding)}>
                      {t("onboarding.setDefaultsCount", { count: selectedExts.length })}
                    </Button>
                  )}
                </div>
              </Surface>
            )}

            {step === 2 && (
              <Surface variant="plate" radius="lg" padding="none" className="w-full h-[222px] p-3.5 flex flex-col justify-center gap-2">
                <div className="space-y-2">
                  {agents.length > 0 && (
                    <button
                      type="button"
                      onClick={() => pickAi({ ...settings.ai, mode: "localAgent", localAgentKind: agents[0].kind }, getLocalAgentDisplayName(agents[0].kind, lang))}
                      className={`w-full p-2.5 rounded-mason-md text-left flex items-center justify-between gap-2 cursor-pointer transition-all ${settings.ai.mode === "localAgent" ? "mason-carved border border-mason-emerald-border" : "mason-extruded"}`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-mason-sm mason-carved text-mason-lavender flex items-center justify-center shrink-0"><Terminal className="w-4 h-4" /></div>
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-semibold text-mason-ink truncate">{t("onboarding.reuseAgent")}</div>
                          <div className="text-[10.5px] text-mason-muted font-mason-mono truncate">
                            {t("onboarding.detectedAgents", { list: agents.slice(0, 3).map((a) => getLocalAgentDisplayName(a.kind, lang)).join(" · ") })}
                          </div>
                        </div>
                      </div>
                      {settings.ai.mode === "localAgent" ? <CheckCircle2 className="w-4 h-4 text-mason-emerald shrink-0" /> : <Badge tone="stone">{t("onboarding.enable")}</Badge>}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => pickAi({ ...settings.ai, mode: "auto" }, localServers.models[0]?.modelId ?? t("ai.mode.auto"))}
                    className={`w-full p-2.5 rounded-mason-md text-left flex items-center justify-between gap-2 cursor-pointer transition-all ${settings.ai.mode === "auto" ? "mason-carved border border-mason-emerald-border" : "mason-extruded"}`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-mason-sm mason-carved text-mason-emerald flex items-center justify-center shrink-0"><Cpu className="w-4 h-4" /></div>
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-semibold text-mason-ink">{t("onboarding.autoLocalTitle")}</div>
                        <div className="text-[10.5px] text-mason-muted font-mason-mono truncate">
                          {localServers.models.length > 0 ? t("onboarding.foundLocalModels", { count: localServers.models.length }) : t("onboarding.autoLocalHint")}
                        </div>
                      </div>
                    </div>
                    {settings.ai.mode === "auto" && <CheckCircle2 className="w-4 h-4 text-mason-emerald shrink-0" />}
                  </button>
                  <button type="button" onClick={() => handleFinish(true)} className="w-full p-2.5 rounded-mason-md mason-extruded text-left flex items-center justify-between gap-2 cursor-pointer">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-mason-sm mason-carved text-mason-blue flex items-center justify-center shrink-0"><Globe className="w-4 h-4" /></div>
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-semibold text-mason-ink">{t("onboarding.customApiTitle")}</div>
                        <div className="text-[10.5px] text-mason-muted truncate">DeepSeek · OpenAI · Claude · Gemini · OpenRouter</div>
                      </div>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-mason-muted shrink-0" />
                  </button>
                </div>
                {aiPickedLabel && (
                  <div className="flex justify-center"><Badge tone="emerald" icon={<Sparkles className="w-3 h-3" />}>{t("onboarding.switchedTo", { label: aiPickedLabel })}</Badge></div>
                )}
              </Surface>
            )}

            <div data-tauri-drag-region className="text-center space-y-1.5 px-2 pb-1">
              <h2 className="text-[19px] font-bold tracking-tight text-mason-ink pointer-events-none">{t(STEP_COPY[step].titleKey)}</h2>
              <p className="text-[12.5px] text-mason-muted leading-relaxed pointer-events-none">{t(STEP_COPY[step].descKey)}</p>
            </div>

            {actionError && <p className="text-[11px] text-mason-amber text-center truncate max-w-full">{actionError}</p>}
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="px-7 pb-6 pt-2 flex items-center justify-between shrink-0">
        <Button variant="ghost" size="sm" onPress={() => (step === 0 ? handleFinish(false) : goTo(step - 1))}>
          {step === 0 ? t("onboarding.skip") : t("onboarding.back")}
        </Button>
        {step < 2 ? (
          <Button variant="primary" size="sm" onPress={() => goTo(step + 1)} className="px-4">
            {stepDone ? t("onboarding.next") : t("onboarding.continue")}
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        ) : (
          <Button variant="primary" size="sm" onPress={() => handleFinish(false)} className="px-5">{t("onboarding.getStarted")}</Button>
        )}
      </div>
    </div>
  );
}
