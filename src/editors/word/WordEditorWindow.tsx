import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@mason-ui/react/button";
import { Input, NativeSelect } from "@mason-ui/react/field";
import { Checkbox, ToggleButton, ToggleButtonGroup } from "@mason-ui/react/controls";
import { SegmentedControl } from "@mason-ui/react/navigation";
import { Popover } from "@mason-ui/react/overlays";
import { Toolbar, ToolbarButton, ToolbarGroup } from "@mason-ui/react/toolbar";
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, CheckSquare, Code, Highlighter,
  ImagePlus, Italic, Link2, List, ListOrdered, ListTree, Maximize2, Minus, Palette, Quote,
  Redo2, RemoveFormatting, Search, Sparkles, Strikethrough, Table2, Trash2, Underline, Undo2, X,
} from "lucide-react";
import type { AppSettings } from "@/types/app";
import type { LiteDoc } from "@/types/document";
import { exportDocument, pickExportFile, pickSaveFile, readDocument, registerWindowFilePath, writeDocument } from "@/bridge/tauri";
import type { ConvertFormatId } from "@/utils/convert";
import { AiSidebar, type PendingAiTask } from "@/ai/AiSidebar";
import { serializeWordForAi, type CopilotPlan } from "@/ai/copilot";
import {
  ColorSwatchPopover, EditorHeader, openPickedDocument, readImageFileAsDataUrl,
  useDocWindowTitle, useToast,
} from "@/components/EditorChrome";
import {
  computeDocStats, domToLiteDoc, extractOutline, liteDocToHtml, markdownFragmentToHtml,
  type DocStats, type OutlineItem,
} from "./codec";
import { getActiveLang, tr, useI18n, type MessageKey } from "@/i18n";

const createBlankDoc = (): LiteDoc => ({ title: tr(getActiveLang(), "common.untitledDoc"), blocks: [{ id: "b-1", type: "paragraph", runs: [{ text: "" }] }] });

interface WordEditorWindowProps {
  initialPath?: string | null;
  settings: AppSettings;
  onOpenSettings: () => void;
}

const TEXT_COLOR_SPECS: ReadonlyArray<{ labelKey: MessageKey; value: string }> = [
  { labelKey: "color.default", value: "" },
  { labelKey: "color.charcoal", value: "#14171A" },
  { labelKey: "color.blue", value: "#1D5CE5" },
  { labelKey: "color.emerald", value: "#0F8A5F" },
  { labelKey: "color.amber", value: "#D97706" },
  { labelKey: "color.red", value: "#DC2626" },
  { labelKey: "color.purple", value: "#6D28D9" },
];
const HIGHLIGHT_COLOR_SPECS: ReadonlyArray<{ labelKey: MessageKey; value: string }> = [
  { labelKey: "color.none", value: "transparent" },
  { labelKey: "color.yellow", value: "#FEF08A" },
  { labelKey: "color.lightGreen", value: "#BBF7D0" },
  { labelKey: "color.lightBlue", value: "#BFDBFE" },
  { labelKey: "color.lightPink", value: "#FECACA" },
  { labelKey: "color.lightPurple", value: "#E9D5FF" },
];
const FONT_SIZES = [12, 14, 15, 16, 18, 20, 24, 28, 36];
const MARK_KEYS = ["bold", "italic", "underline", "strike"] as const;
const MARK_CMD = { bold: "bold", italic: "italic", underline: "underline", strike: "strikeThrough" } as const;
const ALIGN_CMD = { left: "justifyLeft", center: "justifyCenter", right: "justifyRight", full: "justifyFull" } as const;
const BLOCK_TAGS = new Set(["h1", "h2", "h3", "h4", "blockquote", "pre", "p"]);

function closestTag<T extends HTMLElement>(tags: string[]): T | null {
  let node: Node | null = window.getSelection()?.anchorNode ?? null;
  while (node) {
    if (node.nodeType === Node.ELEMENT_NODE && tags.includes((node as HTMLElement).tagName)) return node as T;
    node = node.parentNode;
  }
  return null;
}

const runIdle = (cb: () => void) =>
  "requestIdleCallback" in window
    ? (window as Window & { requestIdleCallback: (f: () => void) => number }).requestIdleCallback(cb)
    : cb();

export function WordEditorWindow({ initialPath, settings, onOpenSettings }: WordEditorWindowProps) {
  const { t, locale } = useI18n();
  const textColors = useMemo(() => TEXT_COLOR_SPECS.map((c) => ({ label: t(c.labelKey), value: c.value })), [t]);
  const highlightColors = useMemo(() => HIGHLIGHT_COLOR_SPECS.map((c) => ({ label: t(c.labelKey), value: c.value })), [t]);
  const editorRef = useRef<HTMLDivElement>(null);
  const pendingHtmlRef = useRef<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const isComposingRef = useRef(false);
  const savedRangeRef = useRef<Range | null>(null);
  const historyRef = useRef<string[]>([]);
  const historyIdxRef = useRef(-1);
  const snapTimerRef = useRef<number | null>(null);
  const statsTimerRef = useRef<number | null>(null);

  const [filePath, setFilePath] = useState<string | null>(initialPath ?? null);
  const [title, setTitle] = useState(() => t("common.untitledDoc"));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [toast, showToast] = useToast();
  const [loading, setLoading] = useState(Boolean(initialPath));
  const [loadError, setLoadError] = useState<string | null>(null);

  const [pageMode, setPageMode] = useState<"a4" | "fluid">("a4");
  const [lineHeight, setLineHeight] = useState<"1.45" | "1.78" | "2.15">("1.78");
  const [showPrintHeader, setShowPrintHeader] = useState(false);
  const [activeFontSize, setActiveFontSize] = useState("15");
  const [selectedImg, setSelectedImg] = useState<{ el: HTMLImageElement; x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(100);
  const [showOutline, setShowOutline] = useState(false);
  const [showAi, setShowAi] = useState(false);
  const [showFind, setShowFind] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");

  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [stats, setStats] = useState<DocStats>({ chars: 0, words: 0, paragraphs: 0, readMinutes: 0 });
  const [activeBlockTag, setActiveBlockTag] = useState("p");
  const [activeAlign, setActiveAlign] = useState<"left" | "center" | "right" | "full" | null>(null);
  const [activeMarks, setActiveMarks] = useState({ bold: false, italic: false, underline: false, strike: false });
  const [inTable, setInTable] = useState(false);
  const [selectionBar, setSelectionBar] = useState({ visible: false, x: 0, y: 0, text: "" });
  const [slashMenu, setSlashMenu] = useState({ visible: false, x: 0, y: 0, activeIndex: 0 });
  const [pendingAiTask, setPendingAiTask] = useState<PendingAiTask | null>(null);

  useDocWindowTitle(title, filePath, dirty, t("common.untitledDoc"));

  useEffect(() => () => {
    if (snapTimerRef.current) window.clearTimeout(snapTimerRef.current);
    if (statsTimerRef.current) window.clearTimeout(statsTimerRef.current);
  }, []);

  const refreshMetrics = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    setStats(computeDocStats(el));
    setOutline(extractOutline(el));
  }, []);

  const pushHistory = useCallback((html: string) => {
    const stack = historyRef.current;
    const idx = historyIdxRef.current;
    if (stack[idx] === html) return;
    const next = stack.slice(0, idx + 1);
    next.push(html);
    if (next.length > 80) next.shift();
    historyRef.current = next;
    historyIdxRef.current = next.length - 1;
  }, []);

  const hydrateDocument = useCallback((doc: LiteDoc) => {
    setTitle(doc.title || t("common.untitledDoc"));
    const html = liteDocToHtml(doc);
    historyRef.current = [html];
    historyIdxRef.current = 0;
    if (editorRef.current) {
      editorRef.current.innerHTML = html;
      pendingHtmlRef.current = null;
      refreshMetrics();
    } else {
      pendingHtmlRef.current = html;
    }
    setDirty(false);
  }, [refreshMetrics, t]);

  useLayoutEffect(() => {
    if (!loading && editorRef.current && pendingHtmlRef.current !== null) {
      editorRef.current.innerHTML = pendingHtmlRef.current;
      pendingHtmlRef.current = null;
      refreshMetrics();
    }
  }, [loading, refreshMetrics]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!initialPath) {
        hydrateDocument(createBlankDoc());
        setLoading(false);
        return;
      }
      setLoading(true);
      setLoadError(null);
      try {
        const doc = await readDocument(initialPath);
        if (!cancelled) hydrateDocument(doc);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err));
          hydrateDocument(createBlankDoc());
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [initialPath, hydrateDocument]);

  const handleSave = useCallback(async (forceSaveAs = false) => {
    const el = editorRef.current;
    if (!el) return;
    setSaving(true);
    try {
      let target = forceSaveAs ? null : filePath;
      if (!target) {
        target = await pickSaveFile("word", title || t("common.untitledDoc"));
        if (!target) return;
      }
      await writeDocument(target, domToLiteDoc(el, title || t("common.untitledDoc")));
      setFilePath(target);
      const stem = target.split(/[/\\]/).pop()?.replace(/\.[^.]+$/, "");
      if (stem) setTitle(stem);
      await registerWindowFilePath(target);
      setDirty(false);
      showToast(t("common.saved"));
    } catch (err) {
      showToast(t("common.saveFailed", { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setSaving(false);
    }
  }, [filePath, title, showToast, t]);

  const handleExport = useCallback(async (format: ConvertFormatId) => {
    const el = editorRef.current;
    if (!el) return;
    const outPath = await pickExportFile(title || t("common.untitledDoc"), format);
    if (!outPath) return;
    setExporting(true);
    try {
      const doc = domToLiteDoc(el, title || t("common.untitledDoc"));
      await exportDocument(doc, outPath);
      showToast(t("convert.exported", { ext: format }));
    } catch (err) {
      showToast(t("convert.exportFailed", { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setExporting(false);
    }
  }, [title, showToast, t]);

  const handleOpenOtherFile = useCallback(async () => {
    const browserFile = await openPickedDocument("any");
    if (!browserFile || !editorRef.current) return;
    const text = await browserFile.text();
    setTitle(browserFile.name.replace(/\.[^.]+$/, ""));
    editorRef.current.innerHTML = markdownFragmentToHtml(text) || "<p><br></p>";
    pushHistory(editorRef.current.innerHTML);
    refreshMetrics();
    setDirty(false);
  }, [pushHistory, refreshMetrics]);

  // Shallow-equal guarded selection sync (zero unnecessary re-renders while typing!)
  const syncSelectionState = useCallback(() => {
    const root = editorRef.current;
    const sel = window.getSelection();
    if (!root || !sel || sel.rangeCount === 0) {
      setSelectionBar((p) => (p.visible ? { ...p, visible: false, text: "" } : p));
      return;
    }
    const range = sel.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) {
      setSelectionBar((p) => (p.visible ? { ...p, visible: false, text: "" } : p));
      return;
    }
    savedRangeRef.current = range.cloneRange();

    let node: Node | null = range.startContainer;
    let blockTag = "p";
    let insideTable = false;
    while (node && node !== root) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const tag = (node as HTMLElement).tagName.toLowerCase();
        if (BLOCK_TAGS.has(tag)) blockTag = tag;
        if (tag === "table" || tag === "td" || tag === "th") insideTable = true;
      }
      node = node.parentNode;
    }
    setActiveBlockTag((p) => (p === blockTag ? p : blockTag));
    setInTable((p) => (p === insideTable ? p : insideTable));

    try {
      const b = document.queryCommandState("bold");
      const i = document.queryCommandState("italic");
      const u = document.queryCommandState("underline");
      const s = document.queryCommandState("strikeThrough");
      setActiveMarks((p) => (p.bold === b && p.italic === i && p.underline === u && p.strike === s ? p : { bold: b, italic: i, underline: u, strike: s }));
      const nextAlign = document.queryCommandState("justifyCenter")
        ? "center"
        : document.queryCommandState("justifyRight")
        ? "right"
        : document.queryCommandState("justifyFull")
        ? "full"
        : document.queryCommandState("justifyLeft")
        ? "left"
        : null;
      setActiveAlign((p) => (p === nextAlign ? p : nextAlign));
    } catch { /* ignore */ }

    const selectedText = sel.toString().trim();
    if (selectedText && !sel.isCollapsed) {
      const rect = range.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        const x = Math.min(window.innerWidth - 220, Math.max(220, rect.left + rect.width / 2));
        const y = Math.max(96, rect.top - 10);
        setSelectionBar((p) => (p.visible && p.x === x && p.y === y && p.text === selectedText ? p : { visible: true, x, y, text: selectedText }));
        return;
      }
    }
    setSelectionBar((p) => (p.visible ? { ...p, visible: false, text: "" } : p));
  }, []);

  useEffect(() => {
    let rafId: number | null = null;
    const onSelectionChange = () => {
      if (isComposingRef.current) return;
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => { rafId = null; syncSelectionState(); });
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [syncSelectionState]);

  const scheduleAfterEdit = useCallback(() => {
    setDirty(true);
    if (snapTimerRef.current) window.clearTimeout(snapTimerRef.current);
    snapTimerRef.current = window.setTimeout(() => runIdle(() => { if (editorRef.current) pushHistory(editorRef.current.innerHTML); }), 450);
    if (statsTimerRef.current) window.clearTimeout(statsTimerRef.current);
    statsTimerRef.current = window.setTimeout(() => runIdle(refreshMetrics), 180);
  }, [pushHistory, refreshMetrics]);

  const restoreRange = () => {
    const sel = window.getSelection();
    if (sel && savedRangeRef.current) { sel.removeAllRanges(); sel.addRange(savedRangeRef.current); }
  };

  const execCmd = useCallback((command: string, value?: string) => {
    editorRef.current?.focus();
    restoreRange();
    document.execCommand(command, false, value);
    if (editorRef.current) pushHistory(editorRef.current.innerHTML);
    scheduleAfterEdit();
    requestAnimationFrame(syncSelectionState);
  }, [pushHistory, scheduleAfterEdit, syncSelectionState]);

  const stepHistory = useCallback((delta: -1 | 1) => {
    const nextIdx = historyIdxRef.current + delta;
    if (nextIdx >= 0 && nextIdx < historyRef.current.length && editorRef.current) {
      historyIdxRef.current = nextIdx;
      editorRef.current.innerHTML = historyRef.current[nextIdx];
      setDirty(true);
      refreshMetrics();
    }
  }, [refreshMetrics]);

  const insertHtmlAtCursor = useCallback((html: string, replaceSel = false) => {
    const root = editorRef.current;
    if (!root) return;
    root.focus();
    if (replaceSel && savedRangeRef.current) {
      restoreRange();
    } else if (!replaceSel) {
      const sel = window.getSelection();
      const range =
        savedRangeRef.current && root.contains(savedRangeRef.current.commonAncestorContainer)
          ? savedRangeRef.current.cloneRange()
          : (() => { const r = document.createRange(); r.selectNodeContents(root); return r; })();
      range.collapse(false);
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    document.execCommand("insertHTML", false, html);
    pushHistory(root.innerHTML);
    scheduleAfterEdit();
  }, [pushHistory, scheduleAfterEdit]);

  const insertTable = useCallback(() => {
    const h1 = t("word.table.h1"), h2 = t("word.table.h2"), h3 = t("word.table.h3"), c = t("word.table.cell");
    insertHtmlAtCursor(
      `<table><tbody><tr><td>${h1}</td><td>${h2}</td><td>${h3}</td></tr>` +
      `<tr><td>${c}</td><td>${c}</td><td>${c}</td></tr><tr><td>${c}</td><td>${c}</td><td>${c}</td></tr></tbody></table><p><br></p>`,
      true
    );
  }, [insertHtmlAtCursor, t]);

  const mutateTable = useCallback((op: "addRow" | "addCol" | "delRow" | "delCol" | "delTable") => {
    if (op === "addRow") {
      const tr = closestTag<HTMLTableRowElement>(["TR"]);
      if (!tr?.parentElement) return;
      const row = document.createElement("tr");
      for (let i = 0; i < tr.cells.length; i++) {
        const td = document.createElement("td");
        td.innerHTML = "<br>";
        row.appendChild(td);
      }
      tr.after(row);
    } else if (op === "addCol") {
      const table = closestTag<HTMLTableElement>(["TABLE"]);
      if (!table) return;
      Array.from(table.rows).forEach((row, idx) => {
        const td = document.createElement("td");
        if (idx === 0) td.textContent = t("word.table.newCol"); else td.innerHTML = "<br>";
        row.appendChild(td);
      });
    } else if (op === "delRow") {
      const tr = closestTag<HTMLTableRowElement>(["TR"]);
      const table = tr?.closest("table");
      if (!tr || !table) return;
      if (table.rows.length <= 1) { table.remove(); setInTable(false); } else tr.remove();
    } else if (op === "delCol") {
      const cell = closestTag<HTMLTableCellElement>(["TD", "TH"]);
      const table = cell?.closest("table");
      if (!cell || !table) return;
      if ((table.rows[0]?.cells.length ?? 0) <= 1) { table.remove(); setInTable(false); }
      else Array.from(table.rows).forEach((r) => { if (r.cells[cell.cellIndex]) r.deleteCell(cell.cellIndex); });
    } else {
      const table = closestTag<HTMLTableElement>(["TABLE"]);
      if (!table) return;
      table.remove();
      setInTable(false);
    }
    scheduleAfterEdit();
  }, [scheduleAfterEdit, t]);

  const insertImageFile = useCallback(async (file: File) => {
    const dataUrl = await readImageFileAsDataUrl(file);
    if (!dataUrl) return;
    insertHtmlAtCursor(`<p><img src="${dataUrl}" alt="${file.name.replace(/"/g, "&quot;")}" style="width:520px"></p><p><br></p>`, false);
  }, [insertHtmlAtCursor]);

  const insertChecklistItem = useCallback(() => insertHtmlAtCursor(`<p>☐ ${t("word.todoDefault")}</p>`, true), [insertHtmlAtCursor, t]);

  const applyFontSize = useCallback((px: string) => {
    setActiveFontSize(px);
    editorRef.current?.focus();
    restoreRange();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    const span = document.createElement("span");
    span.style.fontSize = `${px}px`;
    try { range.surroundContents(span); } catch { span.appendChild(range.extractContents()); range.insertNode(span); }
    if (editorRef.current) pushHistory(editorRef.current.innerHTML);
    scheduleAfterEdit();
  }, [pushHistory, scheduleAfterEdit]);

  const triggerAiAction = useCallback((prompt: string) => {
    setShowAi(true);
    setPendingAiTask({ id: Date.now(), prompt });
    setSelectionBar((p) => ({ ...p, visible: false }));
  }, []);

  const removeTrailingSlash = () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (range.startContainer.nodeType === Node.TEXT_NODE) {
      const txt = range.startContainer.textContent ?? "";
      const pos = range.startOffset;
      if (pos > 0 && txt[pos - 1] === "/") {
        range.startContainer.textContent = txt.slice(0, pos - 1) + txt.slice(pos);
        range.setStart(range.startContainer, pos - 1);
        range.collapse(true);
      }
    }
  };

  const slashCommands = useMemo(() => {
    const run = (fn: () => void) => () => { removeTrailingSlash(); fn(); };
    return [
      { id: "ai", label: t("word.slash.ai"), action: run(() => triggerAiAction(t("qp.word.continue.prompt"))) },
      { id: "h1", label: t("word.slash.h1"), action: run(() => execCmd("formatBlock", "H1")) },
      { id: "h2", label: t("word.slash.h2"), action: run(() => execCmd("formatBlock", "H2")) },
      { id: "h3", label: t("word.slash.h3"), action: run(() => execCmd("formatBlock", "H3")) },
      { id: "ul", label: t("word.slash.ul"), action: run(() => execCmd("insertUnorderedList")) },
      { id: "ol", label: t("word.slash.ol"), action: run(() => execCmd("insertOrderedList")) },
      { id: "table", label: t("word.slash.table"), action: run(insertTable) },
      { id: "quote", label: t("word.slash.quote"), action: run(() => execCmd("formatBlock", "BLOCKQUOTE")) },
      { id: "checklist", label: t("word.slash.checklist"), action: run(insertChecklistItem) },
      { id: "image", label: t("word.slash.image"), action: run(() => imageInputRef.current?.click()) },
      { id: "divider", label: t("word.slash.divider"), action: run(() => insertHtmlAtCursor("<hr><p><br></p>", true)) },
    ];
  }, [execCmd, insertChecklistItem, insertHtmlAtCursor, insertTable, triggerAiAction, t]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === "s") { e.preventDefault(); handleSave(e.shiftKey); }
      else if (mod && k === "f") { e.preventDefault(); setShowFind((v) => !v); }
      else if (mod && k === "o") { e.preventDefault(); handleOpenOtherFile(); }
      else if (mod && e.shiftKey && k === "a") { e.preventDefault(); setShowAi((v) => !v); }
      else if (mod && k === "z" && document.activeElement === editorRef.current) {
        e.preventDefault();
        stepHistory(e.shiftKey ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave, handleOpenOtherFile, stepHistory]);

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (slashMenu.visible) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const delta = e.key === "ArrowDown" ? 1 : -1;
        setSlashMenu((m) => ({ ...m, activeIndex: (m.activeIndex + delta + slashCommands.length) % slashCommands.length }));
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        const cmd = slashCommands[slashMenu.activeIndex];
        setSlashMenu((m) => ({ ...m, visible: false }));
        cmd?.action();
        return;
      }
      if (e.key === "Escape" || e.key === "Backspace") setSlashMenu((m) => ({ ...m, visible: false }));
    }
    if (e.key === "/" && !e.metaKey && !e.ctrlKey && !isComposingRef.current) {
      const sel = window.getSelection();
      if (sel?.isCollapsed && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        if ((range.startContainer.textContent ?? "").slice(0, range.startOffset).trim() === "") {
          requestAnimationFrame(() => {
            const rect = range.getBoundingClientRect();
            setSlashMenu({
              visible: true,
              x: Math.min(window.innerWidth - 260, Math.max(24, rect.left)),
              y: Math.min(window.innerHeight - 320, Math.max(110, rect.bottom + 8)),
              activeIndex: 0,
            });
          });
        }
      }
    }
  };

  const handleReplaceAll = () => {
    if (!findQuery || !editorRef.current) return;
    const walker = document.createTreeWalker(editorRef.current, NodeFilter.SHOW_TEXT);
    let count = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      if (text.includes(findQuery)) {
        const parts = text.split(findQuery);
        count += parts.length - 1;
        node.textContent = parts.join(replaceQuery);
      }
    }
    if (count > 0) { pushHistory(editorRef.current.innerHTML); scheduleAfterEdit(); showToast(t("word.replacedCount", { count })); }
    else showToast(t("word.noMatch"));
  };

  const getAiContextPrompt = useCallback(() => {
    const sel = selectionBar.text || window.getSelection()?.toString().trim() || "";
    return serializeWordForAi(editorRef.current, title, sel);
  }, [selectionBar.text, title]);

  const executeAiPlan = useCallback((plan: CopilotPlan): string => {
    const root = editorRef.current;
    if (!root) return t("word.editorNotReady");
    let changed = 0;
    const notes: string[] = [];
    for (const act of plan.actions) {
      if (act.type === "replaceText" && act.pairs?.length) {
        let count = 0;
        for (const pair of act.pairs) {
          if (!pair.find) continue;
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const txt = node.textContent ?? "";
            if (txt.includes(pair.find)) {
              const parts = txt.split(pair.find);
              count += parts.length - 1;
              node.textContent = parts.join(pair.replace ?? "");
            }
          }
        }
        if (count > 0) { changed += count; notes.push(t("word.aiFixedCount", { count })); }
      } else if (act.type === "replaceSelection" && act.markdown) {
        insertHtmlAtCursor(markdownFragmentToHtml(act.markdown), true);
        changed++; notes.push(t("word.aiReplacedSel"));
      } else if (act.type === "insertAtCursor" && act.markdown) {
        const html = markdownFragmentToHtml(act.markdown);
        if (act.position === "top") { root.insertAdjacentHTML("afterbegin", html); changed++; notes.push(t("word.aiInsertedTop")); }
        else if (act.position === "end") { root.insertAdjacentHTML("beforeend", html); changed++; notes.push(t("word.aiAppendedEnd")); }
        else { insertHtmlAtCursor(html, false); changed++; notes.push(t("word.aiInsertedBody")); }
      } else if (act.type === "replaceDocument" && act.markdown) {
        root.innerHTML = markdownFragmentToHtml(act.markdown) || "<p><br></p>";
        if (act.title?.trim()) setTitle(act.title.trim());
        changed++; notes.push(t("word.aiRebuiltDoc"));
      }
    }
    if (changed > 0) {
      pushHistory(root.innerHTML);
      scheduleAfterEdit();
      refreshMetrics();
      const msg = notes.join(" · ") || t("copilot.execDone");
      showToast(msg);
      return msg;
    }
    showToast(t("word.aiNoMatch"));
    return t("word.aiNoMatchShort");
  }, [insertHtmlAtCursor, pushHistory, refreshMetrics, scheduleAfterEdit, showToast, t]);

  return (
    <div className="h-screen w-screen flex flex-col bg-canvas text-ink overflow-hidden select-none">
      <EditorHeader
        kind="word"
        title={title}
        onTitleChange={(next) => { setTitle(next); setDirty(true); }}
        dirty={dirty}
        toast={toast}
        saving={saving}
        exporting={exporting}
        showAi={showAi}
        onToggleAi={() => setShowAi((v) => !v)}
        onSave={() => handleSave(false)}
        onExport={handleExport}
        onOpenFile={handleOpenOtherFile}
        onPrint={() => window.print()}
        onOpenSettings={onOpenSettings}
      />

      <Toolbar
        size="xs"
        preventFocusOnPress
        tooltipPlacement="bottom"
        aria-label={t("word.toolbarAria")}
        className="no-print h-10 px-3 border-b border-line bg-panel/90 flex-nowrap overflow-x-auto shrink-0 w-full"
      >
        <ToolbarGroup ariaLabel={t("word.outlineGroup")}>
          <ToolbarButton isIconOnly isActive={showOutline} tooltip={t("word.outlineTip")} onPress={() => setShowOutline((v) => !v)}>
            <ListTree className="w-3.5 h-3.5" />
          </ToolbarButton>
        </ToolbarGroup>
        <ToolbarGroup ariaLabel={t("word.historyGroup")}>
          <ToolbarButton isIconOnly tooltip={t("word.undo")} shortcut={["⌘", "Z"]} onPress={() => stepHistory(-1)}>
            <Undo2 className="w-3.5 h-3.5" />
          </ToolbarButton>
          <ToolbarButton isIconOnly tooltip={t("word.redo")} shortcut={["⌘", "⇧", "Z"]} onPress={() => stepHistory(1)}>
            <Redo2 className="w-3.5 h-3.5" />
          </ToolbarButton>
        </ToolbarGroup>

        <NativeSelect size="sm" value={activeBlockTag} onChange={(e) => execCmd("formatBlock", e.target.value.toUpperCase())} className="w-[92px] h-7 text-[11.5px] shrink-0" aria-label={t("word.blockStyleAria")}>
          <option value="p">{t("word.block.p")}</option><option value="h1">{t("word.block.h1")}</option><option value="h2">{t("word.block.h2")}</option>
          <option value="h3">{t("word.block.h3")}</option><option value="h4">{t("word.block.h4")}</option><option value="blockquote">{t("word.block.quote")}</option><option value="pre">{t("word.block.code")}</option>
        </NativeSelect>

        <NativeSelect size="sm" value={activeFontSize} onChange={(e) => applyFontSize(e.target.value)} className="w-[64px] h-7 text-[11.5px] shrink-0" aria-label={t("word.fontSizeAria")}>
          {FONT_SIZES.map((sz) => <option key={sz} value={String(sz)}>{sz}px</option>)}
        </NativeSelect>

        <ToggleButtonGroup
          size="xs"
          selectionMode="multiple"
          preventFocusOnPress
          aria-label={t("word.textStyleAria")}
          selectedKeys={new Set(MARK_KEYS.filter((k) => activeMarks[k]))}
          onSelectionChange={(keys) => MARK_KEYS.forEach((k) => { if (keys.has(k) !== activeMarks[k]) execCmd(MARK_CMD[k]); })}
        >
          <ToggleButton id="bold" isIconOnly aria-label={t("word.bold")} tooltip={t("word.bold")} shortcut={["⌘", "B"]} tooltipPlacement="bottom"><Bold className="w-3.5 h-3.5" /></ToggleButton>
          <ToggleButton id="italic" isIconOnly aria-label={t("word.italic")} tooltip={t("word.italic")} shortcut={["⌘", "I"]} tooltipPlacement="bottom"><Italic className="w-3.5 h-3.5" /></ToggleButton>
          <ToggleButton id="underline" isIconOnly aria-label={t("word.underline")} tooltip={t("word.underline")} shortcut={["⌘", "U"]} tooltipPlacement="bottom"><Underline className="w-3.5 h-3.5" /></ToggleButton>
          <ToggleButton id="strike" isIconOnly aria-label={t("word.strike")} tooltip={t("word.strike")} tooltipPlacement="bottom"><Strikethrough className="w-3.5 h-3.5" /></ToggleButton>
        </ToggleButtonGroup>

        <ToolbarGroup ariaLabel={t("word.colorGroup")}>
          <ToolbarButton isIconOnly tooltip={t("word.inlineCode")} onPress={() => { const s = window.getSelection()?.toString(); if (s) insertHtmlAtCursor(`<code>${s}</code>`, true); }}>
            <Code className="w-3.5 h-3.5" />
          </ToolbarButton>
          <ColorSwatchPopover ariaLabel={t("word.textColor")} icon={<Palette className="w-3.5 h-3.5" />} colors={textColors} onPick={(v) => execCmd("foreColor", v || "inherit")} />
          <ColorSwatchPopover ariaLabel={t("word.highlight")} icon={<Highlighter className="w-3.5 h-3.5" />} colors={highlightColors} onPick={(v) => execCmd("hiliteColor", v || "transparent")} fallbackColor="#ffffff" />
          <ToolbarButton isIconOnly tooltip={t("word.clearFormat")} onPress={() => execCmd("removeFormat")}>
            <RemoveFormatting className="w-3.5 h-3.5" />
          </ToolbarButton>
        </ToolbarGroup>

        <SegmentedControl<"left" | "center" | "right" | "full">
          size="xs"
          iconOnly
          preventFocusOnPress
          tooltipPlacement="bottom"
          layoutId="wordAlignSeg"
          ariaLabel={t("word.alignAria")}
          value={activeAlign}
          onChange={(a) => { execCmd(ALIGN_CMD[a]); setActiveAlign(a); }}
          options={[
            { id: "left", ariaLabel: t("word.alignLeft"), icon: <AlignLeft className="w-3.5 h-3.5" /> },
            { id: "center", ariaLabel: t("word.alignCenter"), icon: <AlignCenter className="w-3.5 h-3.5" /> },
            { id: "right", ariaLabel: t("word.alignRight"), icon: <AlignRight className="w-3.5 h-3.5" /> },
            { id: "full", ariaLabel: t("word.alignFull"), icon: <AlignJustify className="w-3.5 h-3.5" /> },
          ]}
        />

        <ToolbarGroup ariaLabel={t("word.insertGroup")}>
          <ToolbarButton isIconOnly tooltip={t("word.ul")} onPress={() => execCmd("insertUnorderedList")}><List className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton isIconOnly tooltip={t("word.ol")} onPress={() => execCmd("insertOrderedList")}><ListOrdered className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton isIconOnly tooltip={t("word.checklist")} onPress={insertChecklistItem}><CheckSquare className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton isIconOnly tooltip={t("word.quote")} onPress={() => execCmd("formatBlock", "BLOCKQUOTE")}><Quote className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton isIconOnly tooltip={t("word.insertTable")} onPress={insertTable}><Table2 className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton isIconOnly tooltip={t("word.insertImage")} onPress={() => imageInputRef.current?.click()}><ImagePlus className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton isIconOnly tooltip={t("word.divider")} onPress={() => insertHtmlAtCursor("<hr><p><br></p>", true)}><Minus className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton isIconOnly tooltip={t("word.link")} onPress={() => { const url = window.prompt(t("word.linkPrompt")); if (url) execCmd("createLink", url); }}>
            <Link2 className="w-3.5 h-3.5" />
          </ToolbarButton>
        </ToolbarGroup>

        {inTable && (
          <ToolbarGroup ariaLabel={t("word.tableGroup")}>
            <ToolbarButton tooltip={t("word.addRowTip")} onPress={() => mutateTable("addRow")}>{t("word.addRowBtn")}</ToolbarButton>
            <ToolbarButton tooltip={t("word.addColTip")} onPress={() => mutateTable("addCol")}>{t("word.addColBtn")}</ToolbarButton>
            <ToolbarButton tooltip={t("word.delRowTip")} onPress={() => mutateTable("delRow")}>{t("word.delRowBtn")}</ToolbarButton>
            <ToolbarButton tooltip={t("word.delColTip")} onPress={() => mutateTable("delCol")}>{t("word.delColBtn")}</ToolbarButton>
            <ToolbarButton isIconOnly tooltip={t("word.delTableTip")} onPress={() => mutateTable("delTable")}><Trash2 className="w-3.5 h-3.5" /></ToolbarButton>
          </ToolbarGroup>
        )}

        <div className="flex-1" />

        <Popover
          placement="bottom end"
          offset={6}
          ariaLabel={t("word.layoutPopover")}
          dialogClassName="p-2.5 w-[212px]"
          trigger={<ToolbarButton ariaLabel={t("word.layoutPopover")}><span className="text-[11px]">{t("word.spacingBtn")}</span></ToolbarButton>}
        >
          {() => (
            <div className="space-y-2.5 text-[11.5px]">
              <div className="space-y-1">
                <div className="text-mason-muted text-[11px]">{t("word.lineHeightLabel")}</div>
                <SegmentedControl<"1.45" | "1.78" | "2.15">
                  size="xs"
                  fullWidth
                  value={lineHeight}
                  onChange={setLineHeight}
                  ariaLabel={t("word.lineHeightLabel")}
                  options={[{ id: "1.45", label: t("word.lh.compact") }, { id: "1.78", label: t("word.lh.normal") }, { id: "2.15", label: t("word.lh.relaxed") }]}
                />
              </div>
              <div onClick={() => setShowPrintHeader((v) => !v)} className="flex items-center justify-between gap-2 pt-1.5 border-t border-mason-divider cursor-pointer">
                <span className="text-mason-ink">{t("word.printHeader")}</span>
                <span onClick={(e) => e.stopPropagation()}>
                  <Checkbox aria-label={t("word.printHeader")} isSelected={showPrintHeader} onChange={setShowPrintHeader} classNames={{ box: "size-3.5" }} />
                </span>
              </div>
            </div>
          )}
        </Popover>

        <ToolbarGroup ariaLabel={t("word.findGroup")}>
          <ToolbarButton isIconOnly isActive={showFind} tooltip={t("word.findTip")} shortcut={["⌘", "F"]} onPress={() => setShowFind((v) => !v)}>
            <Search className="w-3.5 h-3.5" />
          </ToolbarButton>
        </ToolbarGroup>

        <SegmentedControl<"a4" | "fluid">
          size="xs"
          layoutId="wordPageModeSeg"
          ariaLabel={t("word.pageModeAria")}
          value={pageMode}
          onChange={setPageMode}
          options={[{ id: "a4", label: "A4" }, { id: "fluid", label: t("word.fluidView"), icon: <Maximize2 className="w-3 h-3" /> }]}
        />
      </Toolbar>

      <AnimatePresence>
        {showFind && (
          <motion.div
            initial={{ y: -8, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -8, opacity: 0 }}
            transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
            className="no-print px-4 py-2 border-b border-line bg-panel flex items-center gap-2 text-[12px] shrink-0"
          >
            <Search className="w-3.5 h-3.5 text-ink-muted" />
            <Input size="sm" value={findQuery} onChange={(e) => setFindQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setShowFind(false); }} placeholder={t("word.findPlaceholder")} className="w-48 h-7 text-[12px]" autoFocus />
            <Input size="sm" value={replaceQuery} onChange={(e) => setReplaceQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setShowFind(false); }} placeholder={t("word.replacePlaceholder")} className="w-48 h-7 text-[12px]" />
            <Button size="sm" variant="secondary" onPress={handleReplaceAll} className="h-7 text-[12px]">{t("word.replaceAll")}</Button>
            <button type="button" aria-label={t("word.closeFind")} onClick={() => setShowFind(false)} className="lite-icon-btn w-7 h-7 ml-auto"><X className="w-3.5 h-3.5" /></button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <AnimatePresence>
          {showOutline && (
            <motion.aside
              initial={{ x: "-100%", opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: "-100%", opacity: 0 }}
              transition={{ type: "spring", visualDuration: 0.24, bounce: 0 }}
              className="no-print lite-glass-panel absolute left-0 top-0 bottom-0 w-[236px] border-r border-line shadow-xl p-3 overflow-y-auto z-20"
            >
              <div className="text-[12px] font-medium text-ink-muted mb-2 px-1">{t("word.outlineTitle")}</div>
              {outline.length === 0 ? (
                <p className="text-[12px] text-ink-muted px-1">{t("word.noHeadings")}</p>
              ) : (
                <ul className="space-y-0.5">
                  {outline.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => item.element.scrollIntoView({ behavior: "smooth", block: "center" })}
                        className="w-full text-left px-2 py-1.5 rounded-md text-[12px] text-ink-muted hover:text-ink hover:bg-canvas truncate transition-colors cursor-pointer"
                        style={{ paddingLeft: `${(item.level - 1) * 12 + 8}px` }}
                      >
                        {item.text}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </motion.aside>
          )}
        </AnimatePresence>

        <main
          className={`flex-1 min-w-0 overflow-y-auto px-6 py-8 bg-canvas select-text transition-[margin] duration-200 ${showAi ? "mr-[332px]" : ""}`}
          onClick={() => { if (slashMenu.visible) setSlashMenu((m) => ({ ...m, visible: false })); setSelectedImg(null); }}
        >
          <input
            ref={imageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) insertImageFile(f); e.target.value = ""; }}
          />
          {loadError && (
            <div className="max-w-[794px] mx-auto mb-4 px-4 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-[12px] text-red-500">
              {t("word.loadNotice", { error: loadError })}
            </div>
          )}

          <div
            className={`lite-print-paper mx-auto bg-paper transition-[max-width] duration-200 ${
              pageMode === "a4"
                ? "max-w-[816px] min-h-[1056px] rounded-xl border border-line shadow-[0_1px_4px_rgba(15,23,42,0.05),0_10px_30px_rgba(15,23,42,0.04)] px-14 py-14"
                : "max-w-[1080px] min-h-[calc(100vh-180px)] rounded-xl border border-line px-10 py-10"
            }`}
            style={{ transform: zoom !== 100 ? `scale(${zoom / 100})` : undefined, transformOrigin: "top center" }}
          >
            {showPrintHeader && (
              <div className="pb-3 mb-5 border-b border-line/60 flex items-center justify-between text-[11px] text-ink-muted">
                <span>{title}</span><span>ClearOffice</span>
              </div>
            )}
            {loading ? (
              <div className="space-y-4 animate-pulse">
                <div className="h-8 w-2/3 bg-line/60 rounded" /><div className="h-4 w-full bg-line/40 rounded" /><div className="h-4 w-5/6 bg-line/40 rounded" />
              </div>
            ) : (
              <div
                ref={editorRef}
                contentEditable
                suppressContentEditableWarning
                spellCheck={false}
                onCompositionStart={() => { isComposingRef.current = true; }}
                onCompositionEnd={() => { isComposingRef.current = false; scheduleAfterEdit(); }}
                onInput={() => { if (!isComposingRef.current) scheduleAfterEdit(); }}
                onPaste={(e) => {
                  for (const item of Array.from(e.clipboardData?.items ?? [])) {
                    if (item.type.startsWith("image/")) {
                      const f = item.getAsFile();
                      if (f) { e.preventDefault(); insertImageFile(f); return; }
                    }
                  }
                }}
                onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
                onDrop={(e) => {
                  const f = Array.from(e.dataTransfer.files).find((x) => x.type.startsWith("image/"));
                  if (f) { e.preventDefault(); insertImageFile(f); }
                }}
                onClick={(e) => {
                  const target = e.target as HTMLElement;
                  if (target.tagName === "IMG") {
                    e.stopPropagation();
                    const rect = target.getBoundingClientRect();
                    setSelectedImg({ el: target as HTMLImageElement, x: rect.left + rect.width / 2, y: Math.max(96, rect.top - 8) });
                    return;
                  }
                  setSelectedImg(null);
                  if (target.tagName === "P" || target.tagName === "LI") {
                    const txt = target.textContent ?? "";
                    if (e.clientX - target.getBoundingClientRect().left < 28 && (txt.startsWith("☐") || txt.startsWith("☑"))) {
                      const checked = txt.startsWith("☐");
                      target.textContent = (checked ? "☑" : "☐") + txt.slice(1);
                      target.style.textDecoration = checked ? "line-through" : "none";
                      target.style.opacity = checked ? "0.62" : "1";
                      scheduleAfterEdit();
                    }
                  }
                }}
                onKeyDown={handleEditorKeyDown}
                className="lite-word-surface min-h-[820px]"
                style={{ lineHeight: Number(lineHeight) }}
              />
            )}
            {showPrintHeader && (
              <div className="pt-4 mt-8 border-t border-line/60 flex items-center justify-between text-[11px] text-ink-muted">
                <span>{new Date().toLocaleDateString(locale)}</span><span>{t("word.wordsCount", { count: stats.words })}</span>
              </div>
            )}
          </div>
        </main>

        <AiSidebar
          isOpen={showAi}
          onClose={() => setShowAi(false)}
          mode="word"
          config={settings.ai}
          contextBadge={selectionBar.text ? t("word.selectedChars", { count: selectionBar.text.length }) : t("word.fullWords", { count: stats.words })}
          getContextPrompt={getAiContextPrompt}
          onOpenSettings={onOpenSettings}
          pendingTask={pendingAiTask}
          onClearPendingTask={() => setPendingAiTask(null)}
          selectedText={selectionBar.text || savedRangeRef.current?.toString().trim() || ""}
          hasSelection={Boolean(selectionBar.text || (savedRangeRef.current && !savedRangeRef.current.collapsed))}
          onExecutePlan={executeAiPlan}
          onInsertMarkdown={(md) => insertHtmlAtCursor(markdownFragmentToHtml(md), false)}
          onReplaceSelection={(md) => insertHtmlAtCursor(markdownFragmentToHtml(md), true)}
        />

        <AnimatePresence>
          {selectionBar.visible && (
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.94, y: 4 }}
              transition={{ type: "spring", visualDuration: 0.18, bounce: 0.08 }}
              style={{ left: selectionBar.x, top: selectionBar.y, transform: "translate(-50%, -100%)", transformOrigin: "bottom center", willChange: "transform, opacity" }}
              onMouseDown={(e) => e.preventDefault()}
              className="no-print lite-glass-panel fixed z-50 flex items-center gap-0.5 px-1.5 py-1 rounded-xl border border-line shadow-xl"
            >
              <button type="button" onClick={() => execCmd("bold")} className="lite-icon-btn w-7 h-7" title={t("word.bold")}><Bold className="w-3.5 h-3.5" /></button>
              <button type="button" onClick={() => execCmd("italic")} className="lite-icon-btn w-7 h-7" title={t("word.italic")}><Italic className="w-3.5 h-3.5" /></button>
              <button type="button" onClick={() => execCmd("hiliteColor", "#FEF08A")} className="lite-icon-btn w-7 h-7" title={t("word.yellowHighlight")}><Highlighter className="w-3.5 h-3.5" /></button>
              <div className="w-px h-4 bg-line mx-1" />
              <button type="button" onClick={() => triggerAiAction(`${t("qp.word.polish.prompt")}\n\n${selectionBar.text}`)} className="px-2 h-7 rounded-lg text-[11px] font-medium text-ai bg-ai/10 hover:bg-ai/18 flex items-center gap-1 cursor-pointer">
                <Sparkles className="w-3 h-3" />{t("word.sel.polish")}
              </button>
              <button type="button" onClick={() => triggerAiAction(`${t("qp.word.concise.prompt")}\n\n${selectionBar.text}`)} className="px-2 h-7 rounded-lg text-[11px] text-ink hover:bg-canvas cursor-pointer">{t("word.sel.shorten")}</button>
              <button type="button" onClick={() => triggerAiAction(`${t("qp.word.translate.prompt")}\n\n${selectionBar.text}`)} className="px-2 h-7 rounded-lg text-[11px] text-ink hover:bg-canvas cursor-pointer">{t("word.sel.translate")}</button>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {selectedImg && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 4 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 4 }}
              transition={{ duration: 0.14 }}
              style={{ left: selectedImg.x, top: selectedImg.y, transform: "translate(-50%, -100%)" }}
              onClick={(e) => e.stopPropagation()}
              className="no-print lite-glass-panel fixed z-50 flex items-center gap-1 px-1.5 py-1 rounded-xl border border-line shadow-xl text-[11px]"
            >
              {[25, 50, 75, 100].map((pct) => (
                <button key={pct} type="button" onClick={() => { selectedImg.el.style.width = `${pct}%`; scheduleAfterEdit(); setSelectedImg(null); }} className="px-2 h-6 rounded-md hover:bg-canvas text-ink font-mason-mono cursor-pointer">
                  {pct}%
                </button>
              ))}
              <button type="button" onClick={() => { selectedImg.el.remove(); scheduleAfterEdit(); setSelectedImg(null); }} className="px-1.5 h-6 rounded-md hover:bg-red-500/15 text-mason-rose cursor-pointer" title={t("word.deleteImage")}>
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {slashMenu.visible && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: -4 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: -4 }}
              transition={{ type: "spring", visualDuration: 0.16, bounce: 0.06 }}
              style={{ left: slashMenu.x, top: slashMenu.y, transformOrigin: "top left", willChange: "transform, opacity" }}
              onMouseDown={(e) => e.preventDefault()}
              className="no-print lite-glass-panel fixed z-50 w-[180px] rounded-xl border border-line shadow-2xl p-1"
            >
              {slashCommands.map((cmd, idx) => (
                <button
                  key={cmd.id}
                  type="button"
                  onClick={() => { setSlashMenu((m) => ({ ...m, visible: false })); cmd.action(); }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-colors cursor-pointer ${
                    idx === slashMenu.activeIndex ? "bg-word/12 text-word" : "text-ink hover:bg-canvas"
                  }`}
                >
                  {cmd.label}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <footer className="no-print h-7 px-3.5 border-t border-line bg-panel text-[11px] text-ink-muted flex items-center justify-between shrink-0 tabular-nums">
        <span>{t("word.wordsCount", { count: stats.words })}</span>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setZoom((z) => Math.max(75, z - 10))} className="hover:text-ink px-1 cursor-pointer">−</button>
          <button type="button" onClick={() => setZoom(100)} className="w-10 text-center hover:text-ink cursor-pointer">{zoom}%</button>
          <button type="button" onClick={() => setZoom((z) => Math.min(150, z + 10))} className="hover:text-ink px-1 cursor-pointer">+</button>
        </div>
      </footer>
    </div>
  );
}
