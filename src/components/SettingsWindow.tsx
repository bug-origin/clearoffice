import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@mason-ui/react/button";
import { Surface } from "@mason-ui/react/surface";
import { Checkbox } from "@mason-ui/react/controls";
import { RailNav, SegmentedControl } from "@mason-ui/react/navigation";
import { Badge, Kbd, ProgressBar } from "@mason-ui/react/feedback";
import { masonEaseOut } from "@mason-ui/react/motion";
import { BookOpen, CheckCircle2, Download, FileCheck2, FolderCheck, FolderInput, Keyboard, Monitor, Moon, RefreshCw, RotateCw, SlidersHorizontal, Sparkles, Sun } from "lucide-react";
import type { AppSettings, SettingsSection, SystemSetupStatus, ThemeMode } from "@/types/app";
import { closeCurrentWindow, getSystemSetupStatus, installToApplications, onSettingsNavigate, openOnboardingWindow, revealInApplications, setDefaultFileHandlers } from "@/bridge/tauri";
import { APP_FALLBACK_VERSION, createUpdaterController, formatBytes, type AppUpdateState, type UpdaterController } from "@/bridge/updater";
import { AiEngineCard } from "./AiEngineCard";
import { ClearOfficeLogo } from "./ClearOfficeLogo";
import { FILE_ASSOC_META } from "./EditorChrome";

interface SettingsWindowProps {
  initialSection?: SettingsSection;
  settings: AppSettings;
  onSave: (next: AppSettings) => Promise<void> | void;
}

const SECTIONS: Array<{ id: SettingsSection; title: string; subtitle: string; icon: typeof SlidersHorizontal }> = [
  { id: "general", title: "通用", subtitle: "石材外观、应用安装位置与偏好", icon: SlidersHorizontal },
  { id: "ai", title: "AI 引擎", subtitle: "端侧本地模型、本机 CLI Agent 与自定义 API", icon: Sparkles },
  { id: "associations", title: "默认打开方式", subtitle: "管理访达双击 .docx / .xlsx / .pptx / .csv 的默认关联", icon: FileCheck2 },
  { id: "shortcuts", title: "快捷键与关于", subtitle: "高频编辑快捷键与开源版本信息", icon: Keyboard },
];

const SHORTCUTS = [
  { key: "⌘ ,", desc: "打开偏好设置" },
  { key: "⌘ S", desc: "保存当前文档 / 表格 / 演示" },
  { key: "⌘ ⇧ S", desc: "另存为（导出 .docx / .xlsx / .pptx / .md / .csv）" },
  { key: "⌘ O", desc: "在独立新窗口打开本地文件" },
  { key: "⌘ ⇧ A", desc: "展开或收起 AI 助手" },
  { key: "⌘ ↵ / F5", desc: "PPT 进入全屏演示放映模式" },
  { key: "⌘ F", desc: "Word / Excel 查找与批量替换" },
  { key: "⌘ Z / ⌘ ⇧ Z", desc: "撤销 / 重做" },
  { key: "/", desc: "Word 行首输入斜杠唤起快捷插入" },
];

export function SettingsWindow({ initialSection = "general", settings, onSave }: SettingsWindowProps) {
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
            ariaLabel="偏好设置分区"
            items={SECTIONS.map(({ id, title, icon: Icon }) => ({
              id,
              label: title,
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
            <span>重新打开安装引导</span>
          </Button>
        </div>
      </aside>

      <section className="flex-1 min-w-0 h-full overflow-y-auto px-6 pt-7 pb-5">
        <div data-tauri-drag-region className="mb-4 select-none">
          <h2 className="text-[18px] font-bold tracking-tight text-mason-ink pointer-events-none">{activeMeta.title}</h2>
          <p className="text-[12px] text-mason-muted mt-0.5 pointer-events-none">{activeMeta.subtitle}</p>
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
                  <div className="text-[12.5px] font-semibold text-mason-ink">石材外观</div>
                  <SegmentedControl<ThemeMode>
                    value={settings.theme}
                    onChange={(theme) => onSave({ ...settings, theme })}
                    fullWidth
                    size="md"
                    ariaLabel="选择石材外观主题"
                    options={[
                      { id: "system", label: "跟随系统", icon: <Monitor className="w-3.5 h-3.5" /> },
                      { id: "light", label: "精磨白石", icon: <Sun className="w-3.5 h-3.5" /> },
                      { id: "dark", label: "精磨黑石", icon: <Moon className="w-3.5 h-3.5" /> },
                    ]}
                  />
                </Surface>

                <Surface variant="plate" radius="lg" padding="md" className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-mason-md mason-carved flex items-center justify-center shrink-0 ${isInstalled ? "text-mason-emerald" : "text-mason-ink"}`}>
                      {isInstalled ? <FolderCheck className="w-4 h-4" /> : <FolderInput className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-mason-ink">{isInstalled ? "已安装至「应用程序」" : "未安装到「应用程序」"}</div>
                      <div className="text-[11px] font-mason-mono text-mason-muted truncate">
                        {isInstalled ? "/Applications/ClearOffice.app" : sysStatus?.currentAppPath || "点击一键安装到 /Applications"}
                      </div>
                    </div>
                  </div>
                  {isInstalled ? (
                    <Button variant="secondary" size="sm" onPress={revealInApplications}>在访达中显示</Button>
                  ) : (
                    <Button variant="primary" size="sm" isPending={busy} onPress={() => runSys(installToApplications, "已安装到 /Applications/ClearOffice.app")}>一键安装</Button>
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
                          <span className="text-[13px] font-semibold text-mason-ink">软件更新</span>
                          <Badge tone="stone" mono>v{sysStatus?.version ?? updateState.currentVersion}</Badge>
                          {updateState.status === "available" && updateState.version && (
                            <Badge tone="emerald" mono>新版本 v{updateState.version}</Badge>
                          )}
                        </div>
                        <div className="text-[11.5px] text-mason-muted mt-0.5 truncate">
                          {updateState.status === "checking" && "正在连接 GitHub Releases 检测更新…"}
                          {updateState.status === "up-to-date" && "当前已是最新版本（GitHub Releases 自动通道）"}
                          {updateState.status === "idle" && "通过 GitHub Releases 自动校验签名并支持应用内更新"}
                          {updateState.status === "available" && `发现可用版本 v${updateState.version}${updateState.date ? ` · ${updateState.date}` : ""}`}
                          {updateState.status === "downloading" && (
                            updateState.totalBytes
                              ? `正在下载更新包：${formatBytes(updateState.downloadedBytes)} / ${formatBytes(updateState.totalBytes)}`
                              : `正在下载更新包：${formatBytes(updateState.downloadedBytes)}`
                          )}
                          {updateState.status === "installing" && "下载完成，正在校验签名并替换应用…"}
                          {updateState.status === "ready" && "更新已安装完成，重启应用后生效"}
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
                          立即更新
                        </Button>
                      )}
                      {updateState.status === "ready" && (
                        <Button variant="primary" size="sm" onPress={() => updaterRef.current?.relaunchApp()}>
                          <RotateCw className="w-3.5 h-3.5" />
                          立即重启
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
                          {updateState.status === "error" ? "重试" : "检查更新"}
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
                      <div className="text-[13px] font-semibold text-mason-ink">初始化引导向导</div>
                      <div className="text-[11.5px] text-mason-muted">独立小窗口分步完成安装、默认打开方式与 AI 接入</div>
                    </div>
                  </div>
                  <Button variant="secondary" size="sm" onPress={openOnboardingWindow} className="shrink-0">打开引导</Button>
                </Surface>
              </>
            )}

            {section === "ai" && <AiEngineCard activeAi={settings.ai} onApplyAi={(ai) => onSave({ ...settings, ai })} />}

            {section === "associations" && (
              <Surface variant="plate" radius="lg" padding="none" className="overflow-hidden">
                <div className="px-4 py-3 border-b border-mason-divider flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold text-mason-ink">系统默认文件格式</span>
                  <Button variant="secondary" size="sm" isDisabled={loadingSys} onPress={refreshSystem} className="h-7 px-2.5 text-[11px]">
                    <RefreshCw className={`w-3 h-3 ${loadingSys ? "animate-spin" : ""}`} />
                    刷新检测
                  </Button>
                </div>
                <div className="divide-y divide-mason-divider">
                  {FILE_ASSOC_META.map(({ ext, title, tint, icon: Icon }) => {
                    const h = sysStatus?.handlers.find((item) => item.ext === ext);
                    const isBound = Boolean(h?.isDefault);
                    const checked = selectedExts.includes(ext);
                    const toggle = () => setSelectedExts((prev) => (prev.includes(ext) ? prev.filter((x) => x !== ext) : [...prev, ext]));
                    return (
                      <div key={ext} onClick={toggle} className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-mason-hover transition-colors cursor-pointer">
                        <div className="flex items-center gap-3 min-w-0">
                          <span onClick={(e) => e.stopPropagation()}><Checkbox aria-label={`勾选 ${title}`} isSelected={checked} onChange={toggle} /></span>
                          <div className={`w-7 h-7 rounded-mason-xs mason-carved flex items-center justify-center shrink-0 ${tint}`}><Icon className="w-3.5 h-3.5" /></div>
                          <div className="text-[13px] font-medium text-mason-ink">
                            {title} <span className="font-mason-mono text-[11px] text-mason-muted">.{ext}</span>
                          </div>
                        </div>
                        {isBound ? (
                          <Badge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" />}>默认 ClearOffice</Badge>
                        ) : (
                          <Badge tone="neutral" mono>当前：{h?.currentAppName || "未设置"}</Badge>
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
                      <span className="text-mason-muted">勾选需要替换的格式后一键生效</span>
                    )}
                  </div>
                  <Button variant="primary" size="sm" isPending={busy} isDisabled={selectedExts.length === 0} onPress={() => runSys(() => setDefaultFileHandlers(selectedExts), "系统默认打开方式已更新")} className="shrink-0">
                    设为系统默认
                  </Button>
                </div>
              </Surface>
            )}

            {section === "shortcuts" && (
              <>
                <Surface variant="plate" radius="lg" padding="none" className="divide-y divide-mason-divider overflow-hidden">
                  {SHORTCUTS.map((s) => (
                    <div key={s.key} className="px-4 py-2.5 flex items-center justify-between text-[12.5px]">
                      <span className="text-mason-ink">{s.desc}</span>
                      <Kbd>{s.key}</Kbd>
                    </div>
                  ))}
                </Surface>
                <Surface variant="plate" radius="lg" padding="md" className="flex items-center justify-between text-[12px] text-mason-muted">
                  <span>ClearOffice · 开源轻量办公套件（MIT）· Mason UI</span>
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
