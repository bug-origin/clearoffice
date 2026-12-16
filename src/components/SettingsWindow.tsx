import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@mason-ui/react/button";
import { Surface } from "@mason-ui/react/surface";
import { Checkbox } from "@mason-ui/react/controls";
import { RailNav, SegmentedControl } from "@mason-ui/react/navigation";
import { Badge, Kbd, ProgressBar } from "@mason-ui/react/feedback";
import { masonEaseOut } from "@mason-ui/react/motion";
import { BookOpen, CheckCircle2, Download, FileCheck2, FolderCheck, FolderInput, Globe, Keyboard, Monitor, Moon, RefreshCw, RotateCw, SlidersHorizontal, Sparkles, Sun } from "lucide-react";
import type { AppLanguage, AppSettings, SettingsSection, SystemSetupStatus, ThemeMode } from "@/types/app";
import { closeCurrentWindow, getSystemSetupStatus, installToApplications, onSettingsNavigate, openOnboardingWindow, revealInApplications, setDefaultFileHandlers, setWindowTitle } from "@/bridge/tauri";
import { APP_FALLBACK_VERSION, createUpdaterController, formatBytes, type AppUpdateState, type UpdaterController } from "@/bridge/updater";
import { useI18n, type MessageKey } from "@/i18n";
import { AiEngineCard } from "./AiEngineCard";
import { ClearOfficeLogo } from "./ClearOfficeLogo";
import { FILE_ASSOC_META } from "./EditorChrome";

interface SettingsWindowProps {
  initialSection?: SettingsSection;
  settings: AppSettings;
  onSave: (next: AppSettings) => Promise<void> | void;
}

const SECTIONS: Array<{ id: SettingsSection; titleKey: MessageKey; subtitleKey: MessageKey; icon: typeof SlidersHorizontal }> = [
  { id: "general", titleKey: "settings.sec.general", subtitleKey: "settings.sec.generalSub", icon: SlidersHorizontal },
  { id: "ai", titleKey: "settings.sec.ai", subtitleKey: "settings.sec.aiSub", icon: Sparkles },
  { id: "associations", titleKey: "settings.sec.associations", subtitleKey: "settings.sec.associationsSub", icon: FileCheck2 },
  { id: "shortcuts", titleKey: "settings.sec.shortcuts", subtitleKey: "settings.sec.shortcutsSub", icon: Keyboard },
];

const SHORTCUTS: Array<{ key: string; descKey: MessageKey }> = [
  { key: "⌘ ,", descKey: "shortcut.openSettings" },
  { key: "⌘ S", descKey: "shortcut.save" },
  { key: "⌘ ⇧ S", descKey: "shortcut.saveAs" },
  { key: "⌘ O", descKey: "shortcut.open" },
  { key: "⌘ ⇧ A", descKey: "shortcut.toggleAi" },
  { key: "⌘ ↵ / F5", descKey: "shortcut.playSlides" },
  { key: "⌘ F", descKey: "shortcut.find" },
  { key: "⌘ Z / ⌘ ⇧ Z", descKey: "shortcut.undoRedo" },
  { key: "/", descKey: "shortcut.slash" },
];

export function SettingsWindow({ initialSection = "general", settings, onSave }: SettingsWindowProps) {
  const { lang, t } = useI18n();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [sysStatus, setSysStatus] = useState<SystemSetupStatus | null>(null);
  const [loadingSys, setLoadingSys] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selectedExts, setSelectedExts] = useState<string[]>(["docx", "xlsx", "pptx", "csv"]);
  const [sysFeedback, setSysFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [updateState, setUpdateState] = useState<AppUpdateState>({
    status: "idle",
    currentVersion: APP_FALLBACK_VERSION,
    downloadedBytes: 0,
    totalBytes: null,
    percent: null,
  });
  const updaterRef = useRef<UpdaterController | null>(null);

  useEffect(() => {
    setWindowTitle(t("settings.windowTitle"));
  }, [t]);

  useEffect(() => {
    const ctrl = createUpdaterController(setUpdateState);
    updaterRef.current = ctrl;
    void ctrl.checkUpdate({ silent: true });
    return () => { ctrl.dispose(); updaterRef.current = null; };
  }, []);

  const refreshSystem = useCallback(async () => {
    setLoadingSys(true);
    try {
      const status = await getSystemSetupStatus();
      setSysStatus(status);
      const bound = status.handlers.filter((h) => h.isDefault).map((h) => h.ext);
      if (bound.length) setSelectedExts((prev) => Array.from(new Set([...prev, ...bound])));
    } finally { setLoadingSys(false); }
  }, []);

  useEffect(() => {
    refreshSystem();
    const unsubNav = onSettingsNavigate((nextSec) => { setSection(nextSec); setSysFeedback(null); refreshSystem(); });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeCurrentWindow(); };
    window.addEventListener("keydown", onKey);
    return () => { unsubNav(); window.removeEventListener("keydown", onKey); };
  }, [refreshSystem]);

  const runSys = async (fn: () => Promise<SystemSetupStatus>, okMsg: string) => {
    setBusy(true);
    setSysFeedback(null);
    try { setSysStatus(await fn()); setSysFeedback({ ok: true, msg: okMsg }); }
    catch (err) { setSysFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) }); }
    finally { setBusy(false); }
  };

  const activeMeta = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0];
  const isInstalled = Boolean(sysStatus?.applicationsInstalled || sysStatus?.isInApplications);

  return (
    <div className="relative flex w-screen h-screen overflow-hidden bg-mason-canvas text-mason-ink">
      <div data-tauri-drag-region className="absolute top-0 left-0 right-0 h-[36px] z-30" />

      <aside className="bg-mason-rail w-[212px] shrink-0 h-full border-r border-mason-border flex flex-col justify-between px-3 pb-3 pt-[44px] select-none">
        <div className="space-y-5">
          <div data-tauri-drag-region className="flex items-center gap-2.5 px-2">
            <ClearOfficeLogo className="w-8 h-8 shrink-0 drop-shadow-[0_2px_6px_rgba(0,0,0,0.22)] pointer-events-none" />
            <div className="pointer-events-none">
              <div className="text-[14px] font-bold tracking-tight text-mason-ink leading-tight">ClearOffice</div>
              <div className="text-[10.5px] font-mason-mono text-mason-muted">v{sysStatus?.version ?? updateState.currentVersion}</div>
            </div>
          </div>

          <RailNav<SettingsSection>
            value={section}
            onChange={setSection}
            size="sm"
            layoutId="masonSettingsSidebarPill"
            ariaLabel={t("settings.navAria")}
            items={SECTIONS.map(({ id, titleKey, icon: Icon }) => ({
              id,
              label: t(titleKey),
              icon: <Icon className="w-3.5 h-3.5" />,
              badge:
                id === "general" && updateState.status === "available" ? (
                  <span className="w-1.5 h-1.5 rounded-full bg-mason-emerald" />
                ) : id === "associations" && sysStatus && !sysStatus.handlers.some((h) => h.isDefault) ? (
                  <span className="w-1.5 h-1.5 rounded-full bg-mason-amber" />
                ) : undefined,
            }))}
          />
        </div>

        <div className="pt-3 border-t border-mason-divider">
          <Button variant="ghost" size="sm" onPress={openOnboardingWindow} className="w-full justify-start text-mason-muted hover:text-mason-ink">
            <BookOpen className="w-3.5 h-3.5" />
            <span>{t("settings.reopenOnboarding")}</span>
          </Button>
        </div>
      </aside>

      <section className="flex-1 min-w-0 h-full overflow-y-auto px-6 pt-7 pb-5">
        <div data-tauri-drag-region className="mb-4 select-none">
          <h2 className="text-[18px] font-bold tracking-tight text-mason-ink pointer-events-none">{t(activeMeta.titleKey)}</h2>
          <p className="text-[12px] text-mason-muted mt-0.5 pointer-events-none">{t(activeMeta.subtitleKey)}</p>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={section}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.15, ease: masonEaseOut }}
            className="space-y-3.5 pb-4"
          >
            {section === "general" && (
              <>
                <Surface variant="plate" radius="lg" padding="md" className="space-y-3">
                  <div className="text-[12.5px] font-semibold text-mason-ink">{t("settings.appearance")}</div>
                  <SegmentedControl<ThemeMode>
                    value={settings.theme}
                    onChange={(theme) => onSave({ ...settings, theme })}
                    fullWidth
                    size="md"
                    layoutId="settingsThemeSeg"
                    ariaLabel={t("settings.appearanceAria")}
                    options={[
                      { id: "system", label: t("settings.theme.system"), icon: <Monitor className="w-3.5 h-3.5" /> },
                      { id: "light", label: t("settings.theme.light"), icon: <Sun className="w-3.5 h-3.5" /> },
                      { id: "dark", label: t("settings.theme.dark"), icon: <Moon className="w-3.5 h-3.5" /> },
                    ]}
                  />
                </Surface>

                <Surface variant="plate" radius="lg" padding="md" className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-mason-md mason-carved text-mason-ink flex items-center justify-center shrink-0">
                      <Globe className="w-4 h-4" />
                    </div>
                    <div className="text-[13px] font-semibold text-mason-ink">{t("settings.language")}</div>
                  </div>
                  <div className="w-[216px] shrink-0">
                    <SegmentedControl<AppLanguage>
                      value={lang}
                      onChange={(language) => onSave({ ...settings, language })}
                      fullWidth
                      size="sm"
                      layoutId="settingsLangSeg"
                      ariaLabel={t("settings.languageAria")}
                      options={[
                        { id: "en", label: t("settings.lang.en") },
                        { id: "zh", label: t("settings.lang.zh") },
                      ]}
                    />
                  </div>
                </Surface>

                <Surface variant="plate" radius="lg" padding="md" className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-mason-md mason-carved flex items-center justify-center shrink-0 ${isInstalled ? "text-mason-emerald" : "text-mason-ink"}`}>
                      {isInstalled ? <FolderCheck className="w-4 h-4" /> : <FolderInput className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-mason-ink">{isInstalled ? t("settings.installedTitle") : t("settings.notInstalledTitle")}</div>
                      <div className="text-[11px] font-mason-mono text-mason-muted truncate">
                        {isInstalled ? "/Applications/ClearOffice.app" : sysStatus?.currentAppPath || t("settings.installHint")}
                      </div>
                    </div>
                  </div>
                  {isInstalled ? (
                    <Button variant="secondary" size="sm" onPress={revealInApplications}>{t("settings.revealFinder")}</Button>
                  ) : (
                    <Button variant="primary" size="sm" isPending={busy} onPress={() => runSys(installToApplications, t("settings.installedMsg"))}>{t("settings.installBtn")}</Button>
                  )}
                </Surface>

                <Surface variant="plate" radius="lg" padding="md" className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`w-9 h-9 rounded-mason-md mason-carved flex items-center justify-center shrink-0 ${updateState.status === "available" || updateState.status === "ready" ? "text-mason-emerald" : "text-mason-ink"}`}>
                        <Download className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold text-mason-ink">{t("updater.title")}</span>
                          <Badge tone="stone" mono>v{sysStatus?.version ?? updateState.currentVersion}</Badge>
                          {updateState.status === "available" && updateState.version && (
                            <Badge tone="emerald" mono>{t("updater.newBadge", { version: updateState.version })}</Badge>
                          )}
                        </div>
                        <div className="text-[11.5px] text-mason-muted mt-0.5 truncate">
                          {updateState.status === "checking" && t("updater.checking")}
                          {updateState.status === "up-to-date" && t("updater.upToDate")}
                          {updateState.status === "idle" && t("updater.idle")}
                          {updateState.status === "available" && t("updater.available", { version: updateState.version ?? "", date: updateState.date ? ` · ${updateState.date}` : "" })}
                          {updateState.status === "downloading" && (
                            updateState.totalBytes
                              ? t("updater.downloading", { downloaded: formatBytes(updateState.downloadedBytes), total: formatBytes(updateState.totalBytes) })
                              : t("updater.downloadingUnknown", { downloaded: formatBytes(updateState.downloadedBytes) })
                          )}
                          {updateState.status === "installing" && t("updater.installing")}
                          {updateState.status === "ready" && t("updater.ready")}
                          {updateState.status === "error" && (
                            <span className="text-mason-amber">{updateState.error}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {updateState.status === "available" && (
                        <Button variant="primary" size="sm" onPress={() => updaterRef.current?.installUpdate()}>
                          <Download className="w-3.5 h-3.5" />
                          {t("updater.installBtn")}
                        </Button>
                      )}
                      {updateState.status === "ready" && (
                        <Button variant="primary" size="sm" onPress={() => updaterRef.current?.relaunchApp()}>
                          <RotateCw className="w-3.5 h-3.5" />
                          {t("updater.relaunchBtn")}
                        </Button>
                      )}
                      {updateState.status !== "downloading" && updateState.status !== "installing" && updateState.status !== "ready" && (
                        <Button
                          variant="secondary"
                          size="sm"
                          isDisabled={updateState.status === "checking"}
                          onPress={() => updaterRef.current?.checkUpdate({ silent: false })}
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${updateState.status === "checking" ? "animate-spin" : ""}`} />
                          {updateState.status === "error" ? t("common.retry") : t("updater.checkBtn")}
                        </Button>
                      )}
                    </div>
                  </div>

                  {(updateState.status === "downloading" || updateState.status === "installing") && (
                    <ProgressBar
                      size="sm"
                      tone="emerald"
                      value={updateState.percent ?? 0}
                      isIndeterminate={updateState.status === "installing" || updateState.percent === null}
                      showValue={updateState.status === "downloading" && updateState.percent !== null}
                    />
                  )}

                  {updateState.status === "available" && updateState.notes && (
                    <div className="rounded-mason-md mason-carved px-3 py-2 text-[11.5px] leading-relaxed text-mason-body whitespace-pre-line max-h-28 overflow-y-auto">
                      {updateState.notes}
                    </div>
                  )}
                </Surface>

                <Surface variant="plate" radius="lg" padding="md" className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-mason-md mason-carved text-mason-ink flex items-center justify-center shrink-0"><BookOpen className="w-4 h-4" /></div>
                    <div>
                      <div className="text-[13px] font-semibold text-mason-ink">{t("settings.onboardingTitle")}</div>
                      <div className="text-[11.5px] text-mason-muted">{t("settings.onboardingDesc")}</div>
                    </div>
                  </div>
                  <Button variant="secondary" size="sm" onPress={openOnboardingWindow} className="shrink-0">{t("settings.openOnboarding")}</Button>
                </Surface>
              </>
            )}

            {section === "ai" && <AiEngineCard activeAi={settings.ai} onApplyAi={(ai) => onSave({ ...settings, ai })} />}

            {section === "associations" && (
              <Surface variant="plate" radius="lg" padding="none" className="overflow-hidden">
                <div className="px-4 py-3 border-b border-mason-divider flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold text-mason-ink">{t("settings.defaultFormats")}</span>
                  <Button variant="secondary" size="sm" isDisabled={loadingSys} onPress={refreshSystem} className="h-7 px-2.5 text-[11px]">
                    <RefreshCw className={`w-3 h-3 ${loadingSys ? "animate-spin" : ""}`} />
                    {t("settings.refreshDetect")}
                  </Button>
                </div>
                <div className="divide-y divide-mason-divider">
                  {FILE_ASSOC_META.map(({ ext, titleKey, tint, icon: Icon }) => {
                    const label = t(titleKey);
                    const h = sysStatus?.handlers.find((item) => item.ext === ext);
                    const isBound = Boolean(h?.isDefault);
                    const checked = selectedExts.includes(ext);
                    const toggle = () => setSelectedExts((prev) => (prev.includes(ext) ? prev.filter((x) => x !== ext) : [...prev, ext]));
                    return (
                      <div key={ext} onClick={toggle} className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-mason-hover transition-colors cursor-pointer">
                        <div className="flex items-center gap-3 min-w-0">
                          <span onClick={(e) => e.stopPropagation()}><Checkbox aria-label={t("settings.checkFormat", { title: label })} isSelected={checked} onChange={toggle} /></span>
                          <div className={`w-7 h-7 rounded-mason-xs mason-carved flex items-center justify-center shrink-0 ${tint}`}><Icon className="w-3.5 h-3.5" /></div>
                          <div className="text-[13px] font-medium text-mason-ink">
                            {label} <span className="font-mason-mono text-[11px] text-mason-muted">.{ext}</span>
                          </div>
                        </div>
                        {isBound ? (
                          <Badge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" />}>{t("settings.defaultClearOffice")}</Badge>
                        ) : (
                          <Badge tone="neutral" mono>{t("settings.currentHandler", { name: h?.currentAppName || t("settings.unset") })}</Badge>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="px-4 py-3 border-t border-mason-divider flex items-center justify-between gap-3">
                  <div className="text-[11.5px] min-w-0 truncate">
                    {sysFeedback ? (
                      <span className={sysFeedback.ok ? "text-mason-emerald font-medium" : "text-mason-amber"}>{sysFeedback.msg}</span>
                    ) : (
                      <span className="text-mason-muted">{t("settings.selectFormatsHint")}</span>
                    )}
                  </div>
                  <Button variant="primary" size="sm" isPending={busy} isDisabled={selectedExts.length === 0} onPress={() => runSys(() => setDefaultFileHandlers(selectedExts), t("settings.defaultsUpdated"))} className="shrink-0">
                    {t("settings.setDefaultBtn")}
                  </Button>
                </div>
              </Surface>
            )}

            {section === "shortcuts" && (
              <>
                <Surface variant="plate" radius="lg" padding="none" className="divide-y divide-mason-divider overflow-hidden">
                  {SHORTCUTS.map((s) => (
                    <div key={s.key} className="px-4 py-2.5 flex items-center justify-between text-[12.5px]">
                      <span className="text-mason-ink">{t(s.descKey)}</span>
                      <Kbd>{s.key}</Kbd>
                    </div>
                  ))}
                </Surface>
                <Surface variant="plate" radius="lg" padding="md" className="flex items-center justify-between text-[12px] text-mason-muted">
                  <span>{t("settings.aboutFooter")}</span>
                  <Badge tone="stone" mono>v{sysStatus?.version ?? updateState.currentVersion}</Badge>
                </Surface>
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </section>
    </div>
  );
}
