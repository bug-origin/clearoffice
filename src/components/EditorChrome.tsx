import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@mason-ui/react/button";
import { Popover } from "@mason-ui/react/overlays";
import { Toolbar, ToolbarButton, ToolbarGroup } from "@mason-ui/react/toolbar";
import {
  FileCode2,
  FileOutput,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Home,
  Presentation,
  Printer,
  Save,
  Settings2,
  Sparkles,
  Table2,
} from "lucide-react";
import type { DocKind } from "@/types/app";
import {
  openDocumentWindow,
  openLauncherWindow,
  pickOpenFile,
  setWindowTitle,
} from "@/bridge/tauri";
import { CONVERT_FORMAT_META, getEditorExportFormats, type ConvertFormatId } from "@/utils/convert";
import { useI18n, type MessageKey } from "@/i18n";

export const FILE_ASSOC_META: ReadonlyArray<{ ext: string; titleKey: MessageKey; tint: string; icon: typeof FileText }> = [
  { ext: "docx", titleKey: "format.wordDoc", tint: "text-mason-blue", icon: FileText },
  { ext: "xlsx", titleKey: "format.excelSheet", tint: "text-mason-emerald", icon: FileSpreadsheet },
  { ext: "pptx", titleKey: "format.pptDeck", tint: "text-slides", icon: Presentation },
  { ext: "csv", titleKey: "format.csvTable", tint: "text-mason-emerald", icon: Table2 },
  { ext: "md", titleKey: "format.markdownDoc", tint: "text-mason-muted", icon: FileCode2 },
];

export function inferDocKind(path: string): DocKind {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (["xlsx", "xls", "csv", "tsv"].includes(ext)) return "sheet";
  if (ext === "pptx" || ext === "ppt") return "slides";
  return "word";
}

export async function openPickedDocument(filter: DocKind | "any" = "any") {
  const picked = await pickOpenFile(filter);
  if (picked?.path) {
    await openDocumentWindow({ kind: inferDocKind(picked.path), path: picked.path });
    return null;
  }
  return picked?.browserFile ?? null;
}

export function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.readAsDataURL(file);
  });
}

export function useToast(durationMs = 2000): [string | null, (msg: string) => void] {
  const [toast, setToast] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const showToast = useCallback(
    (msg: string) => {
      setToast(msg);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setToast(null), durationMs);
    },
    [durationMs]
  );
  useEffect(() => () => { if (timerRef.current) window.clearTimeout(timerRef.current); }, []);
  return [toast, showToast];
}

export function useDocWindowTitle(title: string, filePath: string | null, dirty: boolean, fallback: string) {
  useEffect(() => {
    const fname = filePath ? filePath.split(/[/\\]/).pop() ?? title : title;
    setWindowTitle(`${dirty ? "● " : ""}${fname || fallback} — ClearOffice`);
  }, [title, filePath, dirty, fallback]);
}

const KIND_ICON = {
  word: { Icon: FileText, cls: "text-word", dot: "bg-amber-500" },
  sheet: { Icon: FileSpreadsheet, cls: "text-sheet", dot: "bg-amber-500" },
  slides: { Icon: Presentation, cls: "text-slides", dot: "bg-slides" },
} as const;

export function EditorHeader({
  kind,
  title,
  onTitleChange,
  dirty,
  toast,
  saving,
  exporting = false,
  showAi,
  onToggleAi,
  onSave,
  onExport,
  onOpenFile,
  onPrint,
  onOpenSettings,
  extraActions,
}: {
  kind: DocKind;
  title: string;
  onTitleChange: (next: string) => void;
  dirty: boolean;
  toast: string | null;
  saving: boolean;
  exporting?: boolean;
  showAi: boolean;
  onToggleAi: () => void;
  onSave: () => void;
  onExport?: (format: ConvertFormatId) => void | Promise<void>;
  onOpenFile: () => void;
  onPrint?: () => void;
  onOpenSettings: () => void;
  extraActions?: ReactNode;
}) {
  const { t } = useI18n();
  const { Icon, cls, dot } = KIND_ICON[kind];
  const exportFormats = getEditorExportFormats(kind);
  return (
    <header className="no-print lite-chrome h-11 px-3 border-b border-line bg-panel flex items-center justify-between gap-2 shrink-0">
      <div className="flex items-center gap-1.5 min-w-0">
        <ToolbarButton isIconOnly size="xs" tooltip={t("chrome.launcher")} onPress={() => openLauncherWindow()}>
          <Home className="w-3.5 h-3.5" />
        </ToolbarButton>
        <Icon className={`w-4 h-4 shrink-0 ml-0.5 ${cls}`} />
        <input
          type="text"
          value={title}
          aria-label={t("chrome.docTitleAria")}
          onChange={(e) => onTitleChange(e.target.value)}
          className="bg-transparent text-[13px] font-semibold text-ink focus:outline-none focus:bg-canvas px-1.5 py-0.5 rounded-mason-xs min-w-[90px] max-w-[260px] truncate select-text"
        />
        {dirty && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dot}`} title={t("chrome.unsaved")} />}
        {toast && (
          <span className="text-[11px] text-sheet bg-sheet/10 px-2 py-0.5 rounded-full truncate">
            {toast}
          </span>
        )}
      </div>

      <Toolbar size="xs" tooltipPlacement="bottom" aria-label={t("chrome.quickActions")}>
        <ToolbarGroup ariaLabel={t("chrome.newAndOpen")}>
          <ToolbarButton isIconOnly tooltip={t("chrome.newWord")} onPress={() => openDocumentWindow({ kind: "word" })}>
            <FilePlus2 className="w-3.5 h-3.5 text-word" />
          </ToolbarButton>
          <ToolbarButton isIconOnly tooltip={t("chrome.newExcel")} onPress={() => openDocumentWindow({ kind: "sheet" })}>
            <FileSpreadsheet className="w-3.5 h-3.5 text-sheet" />
          </ToolbarButton>
          <ToolbarButton isIconOnly tooltip={t("chrome.newPpt")} onPress={() => openDocumentWindow({ kind: "slides" })}>
            <Presentation className="w-3.5 h-3.5 text-slides" />
          </ToolbarButton>
          <ToolbarButton isIconOnly tooltip={t("chrome.openFile")} shortcut={["⌘", "O"]} onPress={onOpenFile}>
            <FolderOpen className="w-3.5 h-3.5" />
          </ToolbarButton>
          {onPrint && (
            <ToolbarButton isIconOnly tooltip={t("chrome.printPdf")} onPress={onPrint}>
              <Printer className="w-3.5 h-3.5" />
            </ToolbarButton>
          )}
        </ToolbarGroup>
        {extraActions}
        {onExport && (
          <Popover
            placement="bottom end"
            offset={6}
            ariaLabel={t("convert.exportTitle")}
            dialogClassName="p-1.5 min-w-[204px]"
            trigger={
              <Button size="sm" variant="secondary" isDisabled={exporting} className="h-7 px-2.5 text-[12px] gap-1">
                <FileOutput className="w-3.5 h-3.5" />
                {exporting ? t("convert.exporting") : t("convert.exportBtn")}
              </Button>
            }
          >
            {({ close }) => (
              <div className="space-y-0.5">
                <div className="px-2 py-1 text-[10.5px] font-medium text-mason-muted select-none">
                  {t("convert.exportTitle")}
                </div>
                {exportFormats.map((fmt) => {
                  const meta = CONVERT_FORMAT_META[fmt];
                  return (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => {
                        close();
                        void onExport(fmt);
                      }}
                      className="w-full px-2 py-1.5 rounded-mason-sm hover:bg-mason-hover flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                    >
                      <span className="text-[12px] text-mason-ink font-medium">
                        {t(`convert.fmt.${fmt}` as MessageKey)}
                      </span>
                      <span className={`font-mason-mono text-[10.5px] font-semibold ${meta.tint}`}>
                        .{meta.ext}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </Popover>
        )}
        <Button size="sm" variant="secondary" isDisabled={saving} onPress={onSave} className="h-7 px-2.5 text-[12px] gap-1">
          <Save className="w-3.5 h-3.5" />
          {t("common.save")}
        </Button>
        <Button size="sm" variant={showAi ? "primary" : "outline"} onPress={onToggleAi} className="h-7 px-2.5 text-[12px] gap-1">
          <Sparkles className="w-3.5 h-3.5" />
          {t("common.ai")}
        </Button>
        <ToolbarButton isIconOnly tooltip={t("common.settings")} shortcut={["⌘", ","]} onPress={onOpenSettings}>
          <Settings2 className="w-3.5 h-3.5" />
        </ToolbarButton>
      </Toolbar>
    </header>
  );
}

export function ColorSwatchPopover({
  ariaLabel,
  icon,
  colors,
  onPick,
  isDisabled,
  fallbackColor = "var(--ink-primary)",
}: {
  ariaLabel: string;
  icon: ReactNode;
  colors: ReadonlyArray<{ label: string; value?: string }>;
  onPick: (value?: string) => void;
  isDisabled?: boolean;
  fallbackColor?: string;
}) {
  return (
    <Popover
      placement="bottom start"
      offset={6}
      ariaLabel={ariaLabel}
      dialogClassName="p-2"
      trigger={
        <ToolbarButton isIconOnly isDisabled={isDisabled} ariaLabel={ariaLabel}>
          {icon}
        </ToolbarButton>
      }
    >
      {({ close }) => (
        <div className="flex items-center gap-1.5">
          {colors.map((c) => {
            const isClear = c.value === "transparent";
            return (
              <button
                key={c.label}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onPick(c.value);
                  close();
                }}
                title={c.label}
                className="w-5 h-5 rounded-full border border-mason-border cursor-pointer hover:scale-110 transition-transform"
                style={{
                  backgroundColor: isClear ? "transparent" : c.value || fallbackColor,
                  backgroundImage: isClear
                    ? "linear-gradient(135deg, transparent 45%, #EF4444 45%, #EF4444 55%, transparent 55%)"
                    : undefined,
                }}
              />
            );
          })}
        </div>
      )}
    </Popover>
  );
}
