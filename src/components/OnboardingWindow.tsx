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
import { LOCAL_AGENTS, type AiConfig, type DiscoveredLocalAgent, type LocalServerProbeSnapshot } from "@/types/ai";
import { finishOnboardingWindow, getSystemSetupStatus, installToApplications, probeLocalAgents, probeLocalServers, revealInApplications, setDefaultFileHandlers } from "@/bridge/tauri";
import { ClearOfficeLogo } from "./ClearOfficeLogo";
import { FILE_ASSOC_META } from "./EditorChrome";

interface OnboardingWindowProps {
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => Promise<void> | void;
}

const STEP_COPY = [
  { title: "安装到应用程序", desc: "将 5MB 的 ClearOffice 固定到系统「应用程序」，随时聚焦启动与文件关联" },
  { title: "替换系统默认打开方式", desc: "在访达双击文档直接以独立窗口秒开，随时可在设置中调整" },
  { title: "接入顺手的 AI 引擎", desc: "支持免 Key 复用本机 CLI Agent、本地 Ollama 或自带云端 API" },
] as const;

export function OnboardingWindow({ settings, onUpdateSettings }: OnboardingWindowProps) {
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
    const { ext, title, tint, icon: Icon } = item;
    const h = sysStatus?.handlers.find((x) => x.ext === ext);
    const isBound = Boolean(h?.isDefault);
    const checked = selectedExts.includes(ext);
    const statusText = isBound ? (compact ? "ClearOffice" : "默认：ClearOffice") : h?.currentAppName ? (compact ? h.currentAppName : `当前：${h.currentAppName}`) : title;
    const control = isBound ? (
      <CheckCircle2 className="w-3.5 h-3.5 text-mason-emerald shrink-0" />
    ) : (
      <span onClick={(e) => e.stopPropagation()}>
        <Checkbox aria-label={`选择 .${ext}`} isSelected={checked} onChange={() => toggleExt(ext)} classNames={{ box: "size-3.5" }} />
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
            { id: "install", ariaLabel: "步骤 1：安装到应用程序" },
            { id: "defaults", ariaLabel: "步骤 2：替换系统默认打开方式" },
            { id: "ai", ariaLabel: "步骤 3：接入 AI 引擎" },
          ]}
          value={step}
          onStepChange={goTo}
          size="sm"
          ariaLabel="初始化引导步骤"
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
                      <Badge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" />}>已安装至 /Applications</Badge>
                      <Button variant="ghost" size="sm" onPress={revealInApplications} className="h-7 px-2 text-[11px]">访达查看</Button>
                    </>
                  ) : (
                    <Button variant="primary" size="sm" isPending={installing} onPress={() => runAction(installToApplications, setInstalling)}>一键安装到应用程序</Button>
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
                    <Badge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" />}>所选格式已全部设为默认</Badge>
                  ) : (
                    <Button variant="primary" size="sm" isPending={binding} isDisabled={selectedExts.length === 0} onPress={() => runAction(() => setDefaultFileHandlers(selectedExts), setBinding)}>
                      设为系统默认（{selectedExts.length} 项）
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
                      onClick={() => pickAi({ ...settings.ai, mode: "localAgent", localAgentKind: agents[0].kind }, LOCAL_AGENTS.find((m) => m.kind === agents[0].kind)?.name ?? agents[0].kind)}
                      className={`w-full p-2.5 rounded-mason-md text-left flex items-center justify-between gap-2 cursor-pointer transition-all ${settings.ai.mode === "localAgent" ? "mason-carved border border-mason-emerald-border" : "mason-extruded"}`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-mason-sm mason-carved text-mason-lavender flex items-center justify-center shrink-0"><Terminal className="w-4 h-4" /></div>
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-semibold text-mason-ink truncate">复用本机 Agent（免填 API Key）</div>
                          <div className="text-[10.5px] text-mason-muted font-mason-mono truncate">
                            已发现：{agents.slice(0, 3).map((a) => LOCAL_AGENTS.find((m) => m.kind === a.kind)?.name).join(" · ")}
                          </div>
                        </div>
                      </div>
                      {settings.ai.mode === "localAgent" ? <CheckCircle2 className="w-4 h-4 text-mason-emerald shrink-0" /> : <Badge tone="stone">启用</Badge>}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => pickAi({ ...settings.ai, mode: "auto" }, localServers.models[0]?.modelId ?? "自动本地")}
                    className={`w-full p-2.5 rounded-mason-md text-left flex items-center justify-between gap-2 cursor-pointer transition-all ${settings.ai.mode === "auto" ? "mason-carved border border-mason-emerald-border" : "mason-extruded"}`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-mason-sm mason-carved text-mason-emerald flex items-center justify-center shrink-0"><Cpu className="w-4 h-4" /></div>
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-semibold text-mason-ink">自动本地模型（Ollama / LM Studio）</div>
                        <div className="text-[10.5px] text-mason-muted font-mason-mono truncate">
                          {localServers.models.length > 0 ? `已发现 ${localServers.models.length} 个本地模型` : "本地启动服务后自动识别"}
                        </div>
                      </div>
                    </div>
                    {settings.ai.mode === "auto" && <CheckCircle2 className="w-4 h-4 text-mason-emerald shrink-0" />}
                  </button>
                  <button type="button" onClick={() => handleFinish(true)} className="w-full p-2.5 rounded-mason-md mason-extruded text-left flex items-center justify-between gap-2 cursor-pointer">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-mason-sm mason-carved text-mason-blue flex items-center justify-center shrink-0"><Globe className="w-4 h-4" /></div>
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-semibold text-mason-ink">自定义云端 API</div>
                        <div className="text-[10.5px] text-mason-muted truncate">DeepSeek · OpenAI · Claude · Gemini · OpenRouter</div>
                      </div>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-mason-muted shrink-0" />
                  </button>
                </div>
                {aiPickedLabel && (
                  <div className="flex justify-center"><Badge tone="emerald" icon={<Sparkles className="w-3 h-3" />}>已切换至 {aiPickedLabel}</Badge></div>
                )}
              </Surface>
            )}

            <div data-tauri-drag-region className="text-center space-y-1.5 px-2 pb-1">
              <h2 className="text-[19px] font-bold tracking-tight text-mason-ink pointer-events-none">{STEP_COPY[step].title}</h2>
              <p className="text-[12.5px] text-mason-muted leading-relaxed pointer-events-none">{STEP_COPY[step].desc}</p>
            </div>

            {actionError && <p className="text-[11px] text-mason-amber text-center truncate max-w-full">{actionError}</p>}
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="px-7 pb-6 pt-2 flex items-center justify-between shrink-0">
        <Button variant="ghost" size="sm" onPress={() => (step === 0 ? handleFinish(false) : goTo(step - 1))}>
          {step === 0 ? "跳过引导" : "上一步"}
        </Button>
        {step < 2 ? (
          <Button variant="primary" size="sm" onPress={() => goTo(step + 1)} className="px-4">
            {stepDone ? "下一步" : "继续"}
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        ) : (
          <Button variant="primary" size="sm" onPress={() => handleFinish(false)} className="px-5">开始使用</Button>
        )}
      </div>
    </div>
  );
}
