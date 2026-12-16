import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { Button, IconButton } from "@mason-ui/react/button";
import { Surface } from "@mason-ui/react/surface";
import { RailNav } from "@mason-ui/react/navigation";
import { Badge, StatusBeacon } from "@mason-ui/react/feedback";
import { masonEaseOut } from "@mason-ui/react/motion";
import { ArrowLeftRight, BookOpen, Download, FileSpreadsheet, FileText, FolderOpen, Layers, Moon, Presentation, Settings2, Sparkles, Sun, Trash2 } from "lucide-react";
import { ClearOfficeLogo } from "./ClearOfficeLogo";
import { ConverterView } from "./ConverterView";
import { openPickedDocument } from "./EditorChrome";
import type { AppSettings, DocKind, SettingsSection } from "@/types/app";
import { formatActiveAiSummary } from "@/types/ai";
import { isTauri, openDocumentWindow } from "@/bridge/tauri";
import { createUpdaterController } from "@/bridge/updater";
import { useI18n, type MessageKey } from "@/i18n";

interface LauncherViewProps {
  settings: AppSettings;
  isDark: boolean;
  onToggleTheme: () => void;
  onOpenSettings: (section?: SettingsSection) => void;
  onOpenOnboarding: () => void;
  onRemoveRecent: (path: string) => void;
}

const SLABS: Array<{ kind: DocKind; titleKey: MessageKey; exts: string; tint: string; Icon: typeof FileText }> = [
  { kind: "word", titleKey: "launcher.wordTitle", exts: ".docx · .md", tint: "text-mason-blue", Icon: FileText },
  { kind: "sheet", titleKey: "launcher.sheetTitle", exts: ".xlsx · .csv", tint: "text-mason-emerald", Icon: FileSpreadsheet },
  { kind: "slides", titleKey: "launcher.slidesTitle", exts: ".pptx", tint: "text-slides", Icon: Presentation },
];

const KIND_ICON = { word: [FileText, "text-mason-blue"], sheet: [FileSpreadsheet, "text-mason-emerald"], slides: [Presentation, "text-slides"] } as const;

const fmtRel = (ts: number, justNow: string) => {
  const d = Date.now() - ts;
  if (d < 60_000) return justNow;
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}m`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)}h`;
  const dt = new Date(ts);
  return `${dt.getMonth() + 1}/${dt.getDate()}`;
};

export function LauncherView({ settings, isDark, onToggleTheme, onOpenSettings, onOpenOnboarding, onRemoveRecent }: LauncherViewProps) {
  const { lang, t } = useI18n();
  const [filter, setFilter] = useState<"all" | DocKind | "convert">("all");
  const [availableVersion, setAvailableVersion] = useState<string | null>(null);
  const aiSummary = formatActiveAiSummary(settings.ai, lang);
  const recent = settings.recentFiles.filter((f) => filter === "all" || filter === "convert" || f.kind === filter);

  useEffect(() => {
    if (!isTauri()) return;
    const ctrl = createUpdaterController((s) => {
      if (s.status === "available" && s.version) setAvailableVersion(s.version);
    });
    const timer = window.setTimeout(() => { void ctrl.checkUpdate({ silent: true }); }, 2500);
    return () => { window.clearTimeout(timer); ctrl.dispose(); };
  }, []);

  return (
    <div className="h-screen w-screen flex bg-mason-canvas text-mason-ink overflow-hidden select-none">
      <aside className="w-[208px] shrink-0 border-r border-mason-border bg-mason-rail flex flex-col justify-between p-3.5">
        <div className="space-y-5">
          <div className="flex items-center gap-2.5 px-1.5 pt-0.5">
            <ClearOfficeLogo className="w-7 h-7 shrink-0 drop-shadow-[0_2px_6px_rgba(0,0,0,0.22)]" />
            <span className="text-[15px] font-semibold tracking-tight text-mason-ink">ClearOffice</span>
          </div>
          <RailNav<"all" | DocKind | "convert">
            value={filter}
            onChange={setFilter}
            size="sm"
            layoutId="launcherFilterPill"
            ariaLabel={t("launcher.filterAria")}
            items={[
              { id: "all", label: t("launcher.all"), icon: <Layers className="w-4 h-4" /> },
              { id: "word", label: t("launcher.word"), icon: <FileText className={`w-4 h-4 ${filter === "word" ? "" : "text-mason-blue"}`} /> },
              { id: "sheet", label: t("launcher.excel"), icon: <FileSpreadsheet className={`w-4 h-4 ${filter === "sheet" ? "" : "text-mason-emerald"}`} /> },
              { id: "slides", label: t("launcher.ppt"), icon: <Presentation className={`w-4 h-4 ${filter === "slides" ? "" : "text-slides"}`} /> },
              { id: "convert", label: t("launcher.convert"), icon: <ArrowLeftRight className={`w-4 h-4 ${filter === "convert" ? "" : "text-mason-muted"}`} /> },
            ]}
          />
        </div>

        <div className="space-y-2 pt-3 pb-1 border-t border-mason-divider shrink-0">
          {availableVersion && (
            <button
              type="button"
              onClick={() => onOpenSettings("general")}
              className="w-full h-8 px-2.5 rounded-mason-sm mason-carved flex items-center justify-between gap-2 text-[11.5px] text-mason-emerald hover:brightness-105 transition-all cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5 truncate">
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate font-medium">{t("launcher.newVersion", { version: availableVersion })}</span>
              </span>
              <StatusBeacon status="online" pulse className="shrink-0" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenSettings("ai")}
            className="w-full h-8 px-2.5 rounded-mason-sm mason-carved flex items-center justify-between gap-2 text-[11.5px] text-mason-body hover:text-mason-ink transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5 truncate">
              <Sparkles className="w-3.5 h-3.5 text-mason-muted shrink-0" />
              <span className="truncate font-mason-mono text-[11px]">{aiSummary.label}</span>
            </span>
            <StatusBeacon status={aiSummary.ready ? "online" : "working"} pulse={false} className="shrink-0" />
          </button>
          <div className="grid grid-cols-3 gap-1.5">
            <IconButton label={t("launcher.onboarding")} variant="secondary" size="sm" onPress={onOpenOnboarding} className="w-full h-8"><BookOpen className="w-3.5 h-3.5" /></IconButton>
            <IconButton label={isDark ? t("launcher.switchLight") : t("launcher.switchDark")} variant="secondary" size="sm" onPress={onToggleTheme} className="w-full h-8">
              {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </IconButton>
            <IconButton label={t("common.settings")} variant="secondary" size="sm" onPress={() => onOpenSettings("general")} className="w-full h-8"><Settings2 className="w-3.5 h-3.5" /></IconButton>
          </div>
        </div>
      </aside>

      <main className="flex-1 min-w-0 overflow-y-auto px-8 py-7">
        {filter === "convert" ? (
          <ConverterView recentFiles={settings.recentFiles} />
        ) : (
        <div className="max-w-[700px] mx-auto space-y-6">
          <div className="flex items-center justify-between">
            <h1 className="text-[18px] font-semibold tracking-tight text-mason-ink">{t("launcher.new")}</h1>
            <Button variant="secondary" size="sm" onPress={() => openPickedDocument(filter === "all" ? "any" : filter)}>
              <FolderOpen className="w-3.5 h-3.5" />
              {t("launcher.openFile")}
            </Button>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: masonEaseOut }}
            className={`grid gap-3 ${filter === "all" ? "grid-cols-3" : "grid-cols-2"}`}
          >
            {SLABS.filter((s) => filter === "all" || s.kind === filter).map(({ kind, titleKey, exts, tint, Icon }) => (
              <Surface
                key={kind}
                as="button"
                type="button"
                variant="plate"
                radius="lg"
                padding="md"
                interactive
                onClick={() => openDocumentWindow({ kind })}
                className="flex items-center gap-3 text-left w-full"
              >
                <div className={`w-10 h-10 rounded-mason-md mason-carved ${tint} flex items-center justify-center shrink-0`}>
                  <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-[14px] font-semibold text-mason-ink truncate">{t(titleKey)}</div>
                  <div className="text-[11px] text-mason-muted font-mason-mono mt-0.5 truncate">{exts}</div>
                </div>
              </Surface>
            ))}
          </motion.div>

          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-[12px] font-medium text-mason-muted">{t("launcher.recent")}</h2>
              {recent.length > 0 && <Badge tone="neutral" mono>{recent.length}</Badge>}
            </div>
            {recent.length === 0 ? (
              <div className="rounded-mason-lg border border-dashed border-mason-border py-7 px-4 text-center text-[12px] text-mason-muted">{t("launcher.noRecent")}</div>
            ) : (
              <Surface variant="plate" radius="lg" padding="none" className="divide-y divide-mason-divider overflow-hidden">
                {recent.map((item) => {
                  const [Icon, tint] = KIND_ICON[item.kind] ?? KIND_ICON.word;
                  return (
                    <div key={item.path} onClick={() => openDocumentWindow({ kind: item.kind, path: item.path })} className="group flex items-center gap-3 px-3.5 py-2.5 hover:bg-mason-hover transition-colors cursor-pointer">
                      <Icon className={`w-4 h-4 ${tint} shrink-0`} />
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium text-mason-ink truncate">{item.name}</div>
                        <div className="text-[11px] text-mason-muted truncate font-mason-mono">{item.path}</div>
                      </div>
                      <span className="text-[11px] text-mason-muted tabular-nums shrink-0 font-mason-mono">{fmtRel(item.updatedAt, t("common.justNow"))}</span>
                      <IconButton label={t("launcher.removeRecent")} variant="ghost" size="sm" onPress={() => onRemoveRecent(item.path)} className="opacity-0 group-hover:opacity-100 w-7 h-7 text-mason-muted hover:text-mason-rose">
                        <Trash2 className="w-3.5 h-3.5" />
                      </IconButton>
                    </div>
                  );
                })}
              </Surface>
            )}
          </section>
        </div>
        )}
      </main>
    </div>
  );
}
