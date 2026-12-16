import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button, IconButton } from "@mason-ui/react/button";
import { NativeSelect } from "@mason-ui/react/field";
import { ToggleButton, ToggleButtonGroup } from "@mason-ui/react/controls";
import { SegmentedControl } from "@mason-ui/react/navigation";
import { Popover } from "@mason-ui/react/overlays";
import { Toolbar, ToolbarButton, ToolbarGroup } from "@mason-ui/react/toolbar";
import { Badge } from "@mason-ui/react/feedback";
import { masonEaseOut } from "@mason-ui/react/motion";
import {
  AlignCenter, AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignLeft, AlignRight, AlignStartHorizontal, AlignStartVertical,
  ArrowDown, ArrowRight, ArrowUp, Bold, Circle, Columns2, Copy, ImagePlus, Italic, Layers, List, Minus, PaintBucket, Palette, Play, Plus, Redo2, Shapes, Square, StickyNote, Table2, Trash2, Triangle, Type, Underline, Undo2,
} from "lucide-react";
import type { AppSettings } from "@/types/app";
import { createLayoutSlide, DEFAULT_SLIDE_HEIGHT, DEFAULT_SLIDE_WIDTH, isDarkColor, SLIDE_BG_PRESETS, uid, type LiteDeck, type LiteSlide, type SlideElement, type SlideLayoutKind, type SlideShapeKind, type SlideTextAlign } from "@/types/slides";
import { exportDeck, pickExportFile, pickSaveFile, readDeck, registerWindowFilePath, writeDeck } from "@/bridge/tauri";
import type { ConvertFormatId } from "@/utils/convert";
import { ColorSwatchPopover, EditorHeader, openPickedDocument, readImageFileAsDataUrl, useDocWindowTitle, useToast } from "@/components/EditorChrome";
import { AiSidebar } from "@/ai/AiSidebar";
import type { CopilotPlan } from "@/ai/copilot";
import { SlideStage } from "./SlideCanvas";
import { SlidePlayMode } from "./SlidePlayMode";
import { applyDeckTheme, buildAiSlide, serializeDeckForAi } from "./slideAi";
import { getActiveLang, tr, useI18n, type MessageKey } from "@/i18n";

const EL_COLOR_SPECS: ReadonlyArray<{ labelKey: MessageKey; value: string }> = [
  { labelKey: "color.charcoal", value: "#14171A" }, { labelKey: "color.white", value: "#FFFFFF" },
  { labelKey: "color.slate", value: "#525866" }, { labelKey: "color.amber", value: "#D97706" },
  { labelKey: "color.blue", value: "#2563EB" }, { labelKey: "color.emerald", value: "#059669" },
  { labelKey: "color.red", value: "#DC2626" }, { labelKey: "color.purple", value: "#7C3AED" },
];
const FILL_COLOR_SPECS: ReadonlyArray<{ labelKey: MessageKey; value: string }> = [
  { labelKey: "color.transparent", value: "transparent" }, { labelKey: "color.white", value: "#FFFFFF" },
  { labelKey: "color.lightGray", value: "#F8FAFC" }, { labelKey: "color.lightAmber", value: "#FEF3C7" },
  { labelKey: "color.lightBlue", value: "#EFF6FF" }, { labelKey: "color.lightGreen", value: "#ECFDF5" },
  { labelKey: "color.darkGray", value: "#1F242B" }, { labelKey: "color.amber", value: "#D97706" },
  { labelKey: "color.blue", value: "#2563EB" },
];
const FONT_SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 36, 42, 48, 60];
const LAYOUT_SPECS: ReadonlyArray<[SlideLayoutKind, MessageKey]> = [
  ["bullets", "slides.layout.bullets"], ["title", "slides.layout.title"],
  ["twoCol", "slides.layout.twoCol"], ["table", "slides.layout.table"], ["blank", "slides.layout.blank"],
];
const SHAPE_SPECS: ReadonlyArray<[SlideShapeKind, MessageKey, typeof Square]> = [
  ["rect", "slides.shape.rect", Square], ["roundRect", "slides.shape.roundRect", Square],
  ["ellipse", "slides.shape.ellipse", Circle], ["rightArrow", "slides.shape.rightArrow", ArrowRight],
  ["triangle", "slides.shape.triangle", Triangle], ["line", "slides.shape.line", Minus],
];
const ALIGN_SPECS = [
  ["left", "slides.align.left", AlignStartVertical], ["centerH", "slides.align.centerH", AlignCenterVertical], ["right", "slides.align.right", AlignEndVertical],
  ["top", "slides.align.top", AlignStartHorizontal], ["centerV", "slides.align.centerV", AlignCenterHorizontal], ["bottom", "slides.align.bottom", AlignEndHorizontal],
] as const;

/** React.memo thumbnail: editing one slide never re-renders sibling thumbnails. */
const SlideThumb = memo(function SlideThumb({
  slide, idx, total, width, height, active, onSelect, onMove, onDup, onDel,
}: {
  slide: LiteSlide; idx: number; total: number; width: number; height: number; active: boolean;
  onSelect: (i: number) => void; onMove: (i: number, d: -1 | 1) => void; onDup: (i: number) => void; onDel: (i: number) => void;
}) {
  const { t } = useI18n();
  return (
    <div onClick={() => onSelect(idx)} className={`group relative rounded-mason-md p-1.5 cursor-pointer transition-all ${active ? "bg-mason-sheet ring-[1.5px] ring-slides shadow-sm" : "hover:bg-mason-hover"}`}>
      <div className="flex items-start gap-1.5">
        <span className={`w-4 text-[10.5px] font-mason-mono tabular-nums pt-0.5 text-right shrink-0 ${active ? "text-slides font-semibold" : "text-mason-muted"}`}>{idx + 1}</span>
        <div className="rounded-[5px] overflow-hidden border border-mason-border shadow-xs pointer-events-none shrink-0">
          <SlideStage slide={slide} width={width} height={height} scale={166 / width} interactive={false} />
        </div>
      </div>
      <div onClick={(e) => e.stopPropagation()} className="opacity-0 group-hover:opacity-100 absolute top-2 right-2 flex items-center gap-0.5 bg-mason-sheet/95 border border-mason-border rounded-mason-xs p-0.5 shadow-sm transition-opacity">
        <IconButton label={t("slides.moveUp")} variant="ghost" size="sm" isDisabled={idx === 0} onPress={() => onMove(idx, -1)} className="w-5 h-5"><ArrowUp className="w-3 h-3" /></IconButton>
        <IconButton label={t("slides.moveDown")} variant="ghost" size="sm" isDisabled={idx === total - 1} onPress={() => onMove(idx, 1)} className="w-5 h-5"><ArrowDown className="w-3 h-3" /></IconButton>
        <IconButton label={t("slides.duplicateSlide")} variant="ghost" size="sm" onPress={() => onDup(idx)} className="w-5 h-5"><Copy className="w-3 h-3" /></IconButton>
        <IconButton label={t("slides.deleteSlide")} variant="ghost" size="sm" isDisabled={total <= 1} onPress={() => onDel(idx)} className="w-5 h-5 hover:text-mason-rose"><Trash2 className="w-3 h-3" /></IconButton>
      </div>
    </div>
  );
});

const createBlankDeck = (): LiteDeck => {
  const lang = getActiveLang();
  return { title: tr(lang, "common.untitledDeck"), width: DEFAULT_SLIDE_WIDTH, height: DEFAULT_SLIDE_HEIGHT, slides: [createLayoutSlide("title", "#FFFFFF", lang)] };
};

export function SlidesEditorWindow({ initialPath, settings, onOpenSettings }: { initialPath?: string | null; settings: AppSettings; onOpenSettings: () => void }) {
  const { lang, t } = useI18n();
  const elColors = useMemo(() => EL_COLOR_SPECS.map((c) => ({ label: t(c.labelKey), value: c.value })), [t]);
  const fillColors = useMemo(() => FILL_COLOR_SPECS.map((c) => ({ label: t(c.labelKey), value: c.value })), [t]);
  const [deck, setDeck] = useState<LiteDeck>(createBlankDeck);
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filePath, setFilePath] = useState<string | null>(initialPath ?? null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [loading, setLoading] = useState(Boolean(initialPath));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, showToast] = useToast();
  const [zoomMode, setZoomMode] = useState<"fit" | number>("fit");
  const [fitScale, setFitScale] = useState(0.82);
  const [showNotes, setShowNotes] = useState(false);
  const [showAi, setShowAi] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);

  const stageVpRef = useRef<HTMLDivElement>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const clipRef = useRef<{ slideId: string; elements: SlideElement[] } | null>(null);
  // Structural-sharing immutable undo stack: O(1) push, zero JSON.stringify, 100x less RAM on embedded images!
  const undoRef = useRef<LiteDeck[]>([]);
  const redoRef = useRef<LiteDeck[]>([]);
  const deckRef = useRef(deck); deckRef.current = deck;

  useDocWindowTitle(deck.title, filePath, dirty, t("common.untitledDeck"));

  const currentSlide = deck.slides[activeIndex] ?? deck.slides[0];
  const selectedId = selectedIds.length === 1 ? selectedIds[0] : null;
  const selectedEl = useMemo(() => currentSlide?.elements.find((e) => e.id === selectedId) ?? null, [currentSlide, selectedId]);
  const selectedEls = useMemo(() => currentSlide?.elements.filter((e) => selectedIds.includes(e.id)) ?? [], [currentSlide, selectedIds]);

  useEffect(() => {
    if (!initialPath) return;
    let alive = true;
    setLoading(true); setLoadError(null);
    readDeck(initialPath).then((d) => {
      if (!alive) return;
      setDeck(d); setActiveIndex(0); setSelectedIds([]); setEditingId(null); undoRef.current = []; redoRef.current = []; setDirty(false);
    }).catch((e) => alive && setLoadError(e instanceof Error ? e.message : String(e))).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [initialPath]);

  useEffect(() => {
    const el = stageVpRef.current; if (!el) return;
    const calc = () => {
      const r = el.getBoundingClientRect();
      setFitScale(Math.max(0.32, Number(Math.min(Math.max(240, r.width - 64) / deck.width, Math.max(180, r.height - 52) / deck.height, 1.35).toFixed(3))));
    };
    calc();
    const ro = new ResizeObserver(calc); ro.observe(el);
    return () => ro.disconnect();
  }, [deck.width, deck.height, showNotes, showAi]);

  useEffect(() => {
    const onBefore = () => setIsPrinting(true), onAfter = () => setIsPrinting(false);
    window.addEventListener("beforeprint", onBefore); window.addEventListener("afterprint", onAfter);
    return () => { window.removeEventListener("beforeprint", onBefore); window.removeEventListener("afterprint", onAfter); };
  }, []);

  const mutateDeck = useCallback((fn: (prev: LiteDeck) => LiteDeck, record = true) => {
    setDeck((prev) => {
      if (record) { undoRef.current.push(prev); if (undoRef.current.length > 60) undoRef.current.shift(); redoRef.current = []; }
      return fn(prev);
    });
    setDirty(true);
  }, []);

  const updateSlide = useCallback((fn: (s: LiteSlide) => LiteSlide, record = true) =>
    mutateDeck((p) => ({ ...p, slides: p.slides.map((s, i) => (i === activeIndex ? fn(s) : s)) }), record), [activeIndex, mutateDeck]);

  const handleUpdateEl = useCallback((id: string, patch: Partial<SlideElement>, record = true) =>
    updateSlide((s) => ({ ...s, elements: s.elements.map((el) => (el.id === id ? ({ ...el, ...patch } as SlideElement) : el)) }), record), [updateSlide]);

  const handleCommitEls = useCallback((nextElements: SlideElement[]) =>
    updateSlide((s) => ({ ...s, elements: nextElements }), true), [updateSlide]);

  const handleUndo = useCallback(() => {
    const prev = undoRef.current.pop(); if (!prev) return;
    redoRef.current.push(deckRef.current); setDeck(prev); setActiveIndex((i) => Math.min(i, prev.slides.length - 1)); setSelectedIds([]); setEditingId(null); setDirty(true);
  }, []);

  const handleRedo = useCallback(() => {
    const next = redoRef.current.pop(); if (!next) return;
    undoRef.current.push(deckRef.current); setDeck(next); setActiveIndex((i) => Math.min(i, next.slides.length - 1)); setSelectedIds([]); setEditingId(null); setDirty(true);
  }, []);

  const insertEl = useCallback((el: SlideElement, edit = false) => {
    updateSlide((s) => ({ ...s, elements: [...s.elements, el] })); setSelectedIds([el.id]); setEditingId(edit ? el.id : null);
  }, [updateSlide]);

  const insertImageFile = useCallback(async (file: File) => {
    const dataUrl = await readImageFileAsDataUrl(file); if (!dataUrl) return;
    const img = new Image();
    img.onload = () => {
      const ratio = Math.min(460 / (img.width || 400), 340 / (img.height || 300), 1);
      const w = Math.max(80, Math.round((img.width || 360) * ratio)), h = Math.max(60, Math.round((img.height || 240) * ratio));
      insertEl({ id: uid("img"), type: "image", x: Math.round((deckRef.current.width - w) / 2), y: Math.round((deckRef.current.height - h) / 2), w, h, dataUrl, alt: file.name, borderRadius: 8 });
    };
    img.src = dataUrl;
  }, [insertEl]);

  const deleteSel = useCallback(() => {
    if (!selectedIds.length) return;
    const set = new Set(selectedIds);
    updateSlide((s) => ({ ...s, elements: s.elements.filter((e) => !set.has(e.id)) })); setSelectedIds([]); setEditingId(null);
  }, [selectedIds, updateSlide]);

  const dupSel = useCallback(() => {
    if (!selectedEls.length) return;
    const copies = selectedEls.map((e) => ({ ...structuredClone(e), id: uid(e.type), x: Math.min(deck.width - 40, e.x + 22), y: Math.min(deck.height - 40, e.y + 22) }));
    updateSlide((s) => ({ ...s, elements: [...s.elements, ...copies] })); setSelectedIds(copies.map((c) => c.id)); setEditingId(null);
  }, [selectedEls, deck.width, deck.height, updateSlide]);

  const alignSel = useCallback((dir: (typeof ALIGN_SPECS)[number][0]) => {
    if (!selectedEls.length) return;
    const slideB = selectedEls.length === 1;
    const minX = slideB ? 0 : Math.min(...selectedEls.map((e) => e.x)), maxX = slideB ? deck.width : Math.max(...selectedEls.map((e) => e.x + e.w));
    const minY = slideB ? 0 : Math.min(...selectedEls.map((e) => e.y)), maxY = slideB ? deck.height : Math.max(...selectedEls.map((e) => e.y + e.h));
    const ids = new Set(selectedIds);
    updateSlide((s) => ({
      ...s,
      elements: s.elements.map((el) => !ids.has(el.id) ? el
        : dir === "left" ? { ...el, x: Math.round(minX) } : dir === "centerH" ? { ...el, x: Math.round((minX + maxX) / 2 - el.w / 2) } : dir === "right" ? { ...el, x: Math.round(maxX - el.w) }
        : dir === "top" ? { ...el, y: Math.round(minY) } : dir === "centerV" ? { ...el, y: Math.round((minY + maxY) / 2 - el.h / 2) } : { ...el, y: Math.round(maxY - el.h) }),
    }));
  }, [selectedEls, selectedIds, deck.width, deck.height, updateSlide]);

  const selectSlide = useCallback((i: number) => { setActiveIndex(i); setSelectedIds([]); setEditingId(null); }, []);
  const addSlide = useCallback((layout: SlideLayoutKind = "bullets") => {
    const fresh = createLayoutSlide(layout, currentSlide?.background || "#FFFFFF", lang);
    mutateDeck((p) => { const n = [...p.slides]; n.splice(activeIndex + 1, 0, fresh); return { ...p, slides: n }; });
    selectSlide(activeIndex + 1);
  }, [activeIndex, currentSlide?.background, lang, mutateDeck, selectSlide]);

  const dupSlide = useCallback((idx: number) => {
    const src = deckRef.current.slides[idx]; if (!src) return;
    const copy: LiteSlide = { ...structuredClone(src), id: uid("slide"), elements: src.elements.map((e) => ({ ...structuredClone(e), id: uid(e.type) })) };
    mutateDeck((p) => { const n = [...p.slides]; n.splice(idx + 1, 0, copy); return { ...p, slides: n }; });
    selectSlide(idx + 1);
  }, [mutateDeck, selectSlide]);

  const delSlide = useCallback((idx: number) => {
    if (deckRef.current.slides.length <= 1) return showToast(t("slides.keepOneSlide"));
    mutateDeck((p) => ({ ...p, slides: p.slides.filter((_, i) => i !== idx) }));
    setActiveIndex((c) => Math.min(c, deckRef.current.slides.length - 2)); setSelectedIds([]); setEditingId(null);
  }, [mutateDeck, showToast, t]);

  const moveSlide = useCallback((idx: number, d: -1 | 1) => {
    const tIdx = idx + d; if (tIdx < 0 || tIdx >= deckRef.current.slides.length) return;
    mutateDeck((p) => { const n = [...p.slides]; const [x] = n.splice(idx, 1); n.splice(tIdx, 0, x); return { ...p, slides: n }; });
    setActiveIndex(tIdx);
  }, [mutateDeck]);

  const handleSave = useCallback(async (saveAs = false) => {
    setSaving(true);
    try {
      const target = saveAs || !filePath ? await pickSaveFile("slides", deckRef.current.title || t("common.untitledDeck")) : filePath;
      if (!target) return;
      await writeDeck(target, deckRef.current); setFilePath(target); await registerWindowFilePath(target); setDirty(false); showToast(t("slides.savedPptx"));
    } catch (e) { showToast(t("common.saveFailed", { error: e instanceof Error ? e.message : String(e) })); } finally { setSaving(false); }
  }, [filePath, showToast, t]);

  const handleExport = useCallback(async (format: ConvertFormatId) => {
    const outPath = await pickExportFile(deckRef.current.title || t("common.untitledDeck"), format);
    if (!outPath) return;
    setExporting(true);
    try {
      await exportDeck(deckRef.current, outPath);
      showToast(t("convert.exported", { ext: format }));
    } catch (e) {
      showToast(t("convert.exportFailed", { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      setExporting(false);
    }
  }, [showToast, t]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (editingId) return;
      for (const item of e.clipboardData?.items ?? []) if (item.type.startsWith("image/")) { const f = item.getAsFile(); if (f) { e.preventDefault(); insertImageFile(f); return; } }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [editingId, insertImageFile]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isPlaying) return;
      const meta = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
      const inInp = ["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement)?.tagName);
      if (meta && k === "s") { e.preventDefault(); handleSave(e.shiftKey); return; }
      if (meta && k === "o") { e.preventDefault(); openPickedDocument("any"); return; }
      if (meta && e.shiftKey && k === "a") { e.preventDefault(); setShowAi((v) => !v); return; }
      if ((meta && e.key === "Enter") || e.key === "F5") { e.preventDefault(); setEditingId(null); setIsPlaying(true); return; }
      if (inInp || editingId) return;
      if (meta && k === "z") { e.preventDefault(); e.shiftKey ? handleRedo() : handleUndo(); return; }
      if (meta && k === "a") { e.preventDefault(); setSelectedIds(currentSlide?.elements.map((el) => el.id) ?? []); return; }
      if (meta && k === "c" && selectedEls.length && currentSlide) { e.preventDefault(); clipRef.current = { slideId: currentSlide.id, elements: structuredClone(selectedEls) }; showToast(t("slides.copiedEls", { count: selectedEls.length })); return; }
      if (meta && k === "v" && clipRef.current?.elements.length && currentSlide) {
        e.preventDefault();
        const off = clipRef.current.slideId === currentSlide.id ? 20 : 0;
        const copies = clipRef.current.elements.map((el) => ({ ...structuredClone(el), id: uid(el.type), x: Math.min(deck.width - 24, el.x + off), y: Math.min(deck.height - 24, el.y + off) }));
        updateSlide((s) => ({ ...s, elements: [...s.elements, ...copies] })); setSelectedIds(copies.map((c) => c.id)); return;
      }
      if (meta && k === "d") { e.preventDefault(); selectedIds.length ? dupSel() : dupSlide(activeIndex); return; }
      if ((e.key === "Backspace" || e.key === "Delete") && selectedIds.length) { e.preventDefault(); deleteSel(); return; }
      if (e.key === "Escape") { setSelectedIds([]); return; }
      if (selectedIds.length && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1, dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0, dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        const ids = new Set(selectedIds);
        updateSlide((s) => ({ ...s, elements: s.elements.map((el) => (ids.has(el.id) ? { ...el, x: el.x + dx, y: el.y + dy } : el)) }));
      } else if (!selectedIds.length && (e.key === "ArrowDown" || e.key === "PageDown")) { e.preventDefault(); setActiveIndex((i) => Math.min(deck.slides.length - 1, i + 1)); }
      else if (!selectedIds.length && (e.key === "ArrowUp" || e.key === "PageUp")) { e.preventDefault(); setActiveIndex((i) => Math.max(0, i - 1)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isPlaying, editingId, selectedIds, selectedEls, currentSlide, activeIndex, deck.slides.length, deck.width, deck.height, handleSave, handleUndo, handleRedo, dupSel, dupSlide, deleteSel, updateSlide, showToast, t]);

  const executeAiPlan = useCallback((plan: CopilotPlan): string => {
    const bg = currentSlide?.background || "#FFFFFF";
    const notes: string[] = [];
    let nextActive = activeIndex;
    let revealNotes = false;

    mutateDeck((prev) => {
      let next = prev;
      for (const act of plan.actions) {
        if (act.type === "replaceDeck" && act.slides?.length) {
          const built = act.slides.map((s, i) => buildAiSlide(s, i, act.slides.length, bg, lang));
          next = { ...next, slides: built };
          nextActive = 0;
          notes.push(t("slides.aiGenerated", { count: built.length }));
        } else if (act.type === "appendSlides" && act.slides?.length) {
          const startAt = next.slides.length;
          const built = act.slides.map((s, i) => buildAiSlide(s, i, act.slides.length, bg, lang));
          next = { ...next, slides: [...next.slides, ...built] };
          nextActive = startAt;
          notes.push(t("slides.aiAppended", { count: built.length }));
        } else if (act.type === "updateSlide" && act.slide) {
          const targetIdx = act.slideIndex ? Math.min(Math.max(0, act.slideIndex - 1), next.slides.length - 1) : Math.min(activeIndex, next.slides.length - 1);
          const targetBg = next.slides[targetIdx]?.background || bg;
          const rebuilt = buildAiSlide(act.slide, targetIdx, next.slides.length, targetBg, lang);
          next = { ...next, slides: next.slides.map((s, i) => (i === targetIdx ? rebuilt : s)) };
          nextActive = targetIdx;
          notes.push(t("slides.aiUpdatedSlide", { index: targetIdx + 1 }));
        } else if (act.type === "applyTheme" && act.background) {
          next = applyDeckTheme(next, act);
          notes.push(t("slides.aiAppliedTheme", { name: act.name || act.background }));
        } else if (act.type === "setNotes" && act.items?.length) {
          const noteMap = new Map(act.items.map((it) => [it.slideIndex - 1, it.notes.trim()]));
          next = { ...next, slides: next.slides.map((s, i) => (noteMap.has(i) ? { ...s, notes: noteMap.get(i) } : s)) };
          revealNotes = true;
          notes.push(t("slides.aiWroteNotes", { count: act.items.length }));
        }
      }
      return next;
    });

    selectSlide(nextActive);
    if (revealNotes) setShowNotes(true);
    const msg = notes.join(" · ") || t("copilot.execDone");
    showToast(msg);
    return msg;
  }, [activeIndex, currentSlide?.background, lang, mutateDeck, selectSlide, showToast, t]);

  const effectiveScale = zoomMode === "fit" ? fitScale : zoomMode / 100;
  const isTextLike = selectedEl?.type === "text" || selectedEl?.type === "shape";
  const darkSlide = isDarkColor(currentSlide?.background);
  const activeMarks = useMemo(() => {
    const s = new Set<string>();
    if (selectedEl?.type === "text") { if (selectedEl.bold) s.add("bold"); if (selectedEl.italic) s.add("italic"); if (selectedEl.underline) s.add("underline"); if (selectedEl.bullet) s.add("bullet"); }
    else if (selectedEl?.type === "shape") { if (selectedEl.bold) s.add("bold"); if (selectedEl.italic) s.add("italic"); }
    return s;
  }, [selectedEl]);

  return (
    <div className="h-screen w-screen flex flex-col bg-canvas text-ink overflow-hidden select-none">
      <input ref={imgInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) insertImageFile(f); e.target.value = ""; }} />

      <EditorHeader
        kind="slides" title={deck.title} onTitleChange={(t) => { setDeck((p) => ({ ...p, title: t })); setDirty(true); }} dirty={dirty} toast={toast}
        saving={saving} exporting={exporting} showAi={showAi} onToggleAi={() => setShowAi((v) => !v)} onSave={() => handleSave(false)} onExport={handleExport} onOpenFile={() => openPickedDocument("any")}
        onPrint={() => { setIsPrinting(true); requestAnimationFrame(() => window.print()); }} onOpenSettings={onOpenSettings}
        extraActions={<Button size="sm" variant="primary" onPress={() => { setEditingId(null); setIsPlaying(true); }} className="h-7 px-2.5 text-[12px] gap-1"><Play className="w-3 h-3 fill-current" />{t("slides.playBtn")}</Button>}
      />

      <Toolbar size="xs" preventFocusOnPress tooltipPlacement="bottom" aria-label={t("slides.toolbarAria")} className="no-print h-10 px-3 border-b border-line bg-panel/90 flex-nowrap overflow-x-auto shrink-0 w-full">
        <ToolbarGroup ariaLabel={t("word.historyGroup")}>
          <ToolbarButton isIconOnly tooltip={t("word.undo")} shortcut={["⌘", "Z"]} onPress={handleUndo}><Undo2 className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton isIconOnly tooltip={t("word.redo")} shortcut={["⌘", "⇧", "Z"]} onPress={handleRedo}><Redo2 className="w-3.5 h-3.5" /></ToolbarButton>
        </ToolbarGroup>

        <ToolbarGroup ariaLabel={t("slides.insertGroup")}>
          <ToolbarButton isIconOnly tooltip={t("slides.insertText")} onPress={() => insertEl({ id: uid("txt"), type: "text", x: 180, y: 190, w: 440, h: 96, text: t("slides.defaultText"), fontSize: 22, color: darkSlide ? "#F8FAFC" : "#14171A" }, true)}><Type className="w-3.5 h-3.5" /></ToolbarButton>
          <Popover placement="bottom start" offset={6} ariaLabel={t("slides.insertShape")} dialogClassName="p-1.5" trigger={<ToolbarButton isIconOnly ariaLabel={t("slides.insertShape")}><Shapes className="w-3.5 h-3.5" /></ToolbarButton>}>
            {({ close }) => (
              <div className="grid grid-cols-3 gap-1">
                {SHAPE_SPECS.map(([sk, lblKey, Icon]) => (
                  <Button key={sk} size="sm" variant="ghost" onPress={() => {
                    insertEl(sk === "line" ? { id: uid("shp"), type: "shape", shapeKind: "line", x: 160, y: 268, w: 480, h: 6, stroke: darkSlide ? "#64748B" : "#94A3B8", strokeWidth: 2 }
                      : { id: uid("shp"), type: "shape", shapeKind: sk, x: 340, y: 180, w: sk === "ellipse" || sk === "triangle" ? 180 : 240, h: sk === "rightArrow" ? 84 : sk === "ellipse" || sk === "triangle" ? 180 : 140, fill: darkSlide ? "#1F242B" : "#FEF3C7", stroke: "#D97706", strokeWidth: 2, color: darkSlide ? "#F8FAFC" : "#14171A", fontSize: 16, align: "center" });
                    close();
                  }} className="h-7 px-2 text-[11.5px] gap-1 justify-start"><Icon className="w-3.5 h-3.5" />{t(lblKey)}</Button>
                ))}
              </div>
            )}
          </Popover>
          <ToolbarButton isIconOnly tooltip={t("slides.insertImage")} onPress={() => imgInputRef.current?.click()}><ImagePlus className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton isIconOnly tooltip={t("slides.insertTable")} onPress={() => insertEl({ id: uid("tbl"), type: "table", x: 120, y: 150, w: 720, h: 240, headerRow: true, fontSize: 14, headerBg: darkSlide ? "#27303F" : "#FEF3C7", borderColor: darkSlide ? "#334155" : "#CBD5E1", textColor: darkSlide ? "#F8FAFC" : "#14171A", rows: [t("slides.tpl.tableHeader").split("|"), t("slides.tpl.tableRow1").split("|"), t("slides.tpl.tableRow2").split("|")] })}><Table2 className="w-3.5 h-3.5" /></ToolbarButton>
        </ToolbarGroup>

        <NativeSelect size="sm" disabled={!selectedEl || selectedEl.type === "image"} value={String(selectedEl && selectedEl.type !== "image" ? selectedEl.fontSize ?? 18 : 18)} onChange={(e) => selectedEl && handleUpdateEl(selectedEl.id, { fontSize: Number(e.target.value) })} className="w-[68px] h-7 text-[11.5px] shrink-0" aria-label={t("word.fontSizeAria")}>
          {FONT_SIZES.map((sz) => <option key={sz} value={String(sz)}>{sz}pt</option>)}
        </NativeSelect>

        <ToggleButtonGroup size="xs" selectionMode="multiple" preventFocusOnPress isDisabled={!isTextLike} aria-label={t("word.textStyleAria")} selectedKeys={activeMarks} onSelectionChange={(keys) => {
          if (!selectedEl || !isTextLike) return;
          handleUpdateEl(selectedEl.id, selectedEl.type === "text" ? { bold: keys.has("bold") || undefined, italic: keys.has("italic") || undefined, underline: keys.has("underline") || undefined, bullet: keys.has("bullet") || undefined } : { bold: keys.has("bold") || undefined, italic: keys.has("italic") || undefined });
        }}>
          <ToggleButton id="bold" isIconOnly aria-label={t("word.bold")} tooltip={t("word.bold")} tooltipPlacement="bottom"><Bold className="w-3.5 h-3.5" /></ToggleButton>
          <ToggleButton id="italic" isIconOnly aria-label={t("word.italic")} tooltip={t("word.italic")} tooltipPlacement="bottom"><Italic className="w-3.5 h-3.5" /></ToggleButton>
          <ToggleButton id="underline" isIconOnly isDisabled={selectedEl?.type !== "text"} aria-label={t("word.underline")} tooltip={t("word.underline")} tooltipPlacement="bottom"><Underline className="w-3.5 h-3.5" /></ToggleButton>
          <ToggleButton id="bullet" isIconOnly isDisabled={selectedEl?.type !== "text"} aria-label={t("slides.bullets")} tooltip={t("slides.bullets")} tooltipPlacement="bottom"><List className="w-3.5 h-3.5" /></ToggleButton>
        </ToggleButtonGroup>

        <SegmentedControl<SlideTextAlign> size="xs" iconOnly preventFocusOnPress value={selectedEl?.type === "text" ? selectedEl.align ?? "left" : selectedEl?.type === "shape" ? selectedEl.align ?? "center" : null} onChange={(align) => selectedEl && isTextLike && handleUpdateEl(selectedEl.id, { align })} ariaLabel={t("word.alignAria")} options={[{ id: "left", label: t("word.alignLeft"), icon: <AlignLeft className="w-3.5 h-3.5" /> }, { id: "center", label: t("word.alignCenter"), icon: <AlignCenter className="w-3.5 h-3.5" /> }, { id: "right", label: t("word.alignRight"), icon: <AlignRight className="w-3.5 h-3.5" /> }]} />

        <ToolbarGroup ariaLabel={t("sheet.cellColorGroup")}>
          <ColorSwatchPopover ariaLabel={t("word.textColor")} icon={<Palette className="w-3.5 h-3.5" />} isDisabled={!selectedEl || selectedEl.type === "image"} colors={elColors} onPick={(v) => { if (!selectedEl || !v) return; handleUpdateEl(selectedEl.id, selectedEl.type === "table" ? { textColor: v } : selectedEl.type === "shape" && selectedEl.shapeKind === "line" ? { stroke: v } : { color: v }); }} />
          <ColorSwatchPopover ariaLabel={t("sheet.fillColor")} icon={<PaintBucket className="w-3.5 h-3.5" />} isDisabled={!selectedEl || selectedEl.type === "image" || (selectedEl.type === "shape" && selectedEl.shapeKind === "line")} colors={fillColors} onPick={(v) => { if (!selectedEl) return; const clean = v === "transparent" ? undefined : v; handleUpdateEl(selectedEl.id, selectedEl.type === "table" ? { headerBg: clean } : { fill: clean }); }} />
        </ToolbarGroup>

        {selectedEl?.type === "table" && (
          <ToolbarGroup ariaLabel={t("word.tableGroup")}>
            {(["addRow", "addCol", "delRow", "delCol"] as const).map((op) => (
              <ToolbarButton key={op} tooltip={{ addRow: t("word.addRowTip"), addCol: t("word.addColTip"), delRow: t("word.delRowTip"), delCol: t("word.delColTip") }[op]} onPress={() => {
                const rows = selectedEl.rows.map((r) => [...r]);
                if (op === "addRow") rows.push(Array(rows[0]?.length || 3).fill(""));
                else if (op === "delRow" && rows.length > 2) rows.pop();
                else if (op === "addCol") rows.forEach((r, i) => r.push(i === 0 ? t("slides.tableCol", { index: r.length + 1 }) : ""));
                else if (op === "delCol" && (rows[0]?.length ?? 0) > 2) rows.forEach((r) => r.pop());
                handleUpdateEl(selectedEl.id, { rows });
              }}>{{ addRow: t("word.addRowBtn"), addCol: t("word.addColBtn"), delRow: t("word.delRowBtn"), delCol: t("word.delColBtn") }[op]}</ToolbarButton>
            ))}
          </ToolbarGroup>
        )}

        <ToolbarGroup ariaLabel={t("slides.alignGroup")}>
          <Popover placement="bottom start" offset={6} ariaLabel={t("slides.alignPopover")} dialogClassName="p-1.5" trigger={<ToolbarButton isIconOnly isDisabled={!selectedIds.length} ariaLabel={t("slides.alignPopover")}><AlignCenterHorizontal className="w-3.5 h-3.5" /></ToolbarButton>}>
            {({ close }) => (
              <div className="grid grid-cols-3 gap-1">
                {ALIGN_SPECS.map(([dir, lblKey, Icon]) => <Button key={dir} size="sm" variant="ghost" onPress={() => { alignSel(dir); close(); }} className="h-7 px-2 text-[11px] gap-1"><Icon className="w-3.5 h-3.5" />{t(lblKey)}</Button>)}
              </div>
            )}
          </Popover>
          <ToolbarButton isIconOnly isDisabled={!selectedEl} tooltip={t("slides.bringForward")} onPress={() => selectedId && updateSlide((s) => { const i = s.elements.findIndex((e) => e.id === selectedId); if (i < 0 || i === s.elements.length - 1) return s; const n = [...s.elements]; [n[i], n[i + 1]] = [n[i + 1], n[i]]; return { ...s, elements: n }; })}><ArrowUp className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton isIconOnly isDisabled={!selectedEl} tooltip={t("slides.sendBackward")} onPress={() => selectedId && updateSlide((s) => { const i = s.elements.findIndex((e) => e.id === selectedId); if (i <= 0) return s; const n = [...s.elements]; [n[i], n[i - 1]] = [n[i - 1], n[i]]; return { ...s, elements: n }; })}><ArrowDown className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton isIconOnly isDisabled={!selectedIds.length} tooltip={t("slides.duplicateEl")} shortcut={["⌘", "D"]} onPress={dupSel}><Copy className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton isIconOnly isDisabled={!selectedIds.length} tooltip={t("slides.deleteEl")} onPress={deleteSel}><Trash2 className="w-3.5 h-3.5" /></ToolbarButton>
        </ToolbarGroup>

        <div className="flex-1 min-w-2" />
        <ToolbarGroup ariaLabel={t("slides.appearanceGroup")}>
          <Popover placement="bottom end" offset={6} ariaLabel={t("slides.bgPopover")} dialogClassName="p-2.5 w-[216px]" trigger={<ToolbarButton ariaLabel={t("slides.bgPopover")}><Layers className="w-3.5 h-3.5" /><span>{t("slides.bgBtn")}</span></ToolbarButton>}>
            {({ close }) => (
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-mason-muted">{t("slides.bgPopover")}</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {SLIDE_BG_PRESETS.map((p) => (
                    <button key={p.id} type="button" onClick={() => { updateSlide((s) => ({ ...s, background: p.bg })); close(); }} className={`rounded-mason-sm p-1.5 border text-left cursor-pointer transition-all ${(currentSlide?.background || "#FFFFFF").toUpperCase() === p.bg ? "border-slides ring-1 ring-slides" : "border-mason-border hover:border-mason-border-strong"}`}>
                      <div className="h-7 rounded-[4px] border border-black/10 mb-1" style={{ backgroundColor: p.bg }} />
                      <div className="text-[10.5px] text-mason-ink truncate">{t(p.labelKey)}</div>
                    </button>
                  ))}
                </div>
                <Button size="sm" variant="secondary" onPress={() => { const bg = currentSlide?.background || "#FFFFFF"; mutateDeck((p) => ({ ...p, slides: p.slides.map((s) => ({ ...s, background: bg })) })); showToast(t("slides.bgAppliedAll")); close(); }} className="w-full h-7 text-[11px]">{t("slides.applyAllBg")}</Button>
              </div>
            )}
          </Popover>
          <ToolbarButton isIconOnly isActive={showNotes} tooltip={t("slides.notesTip")} onPress={() => setShowNotes((v) => !v)}><StickyNote className="w-3.5 h-3.5" /></ToolbarButton>
        </ToolbarGroup>

        <NativeSelect size="sm" value={zoomMode === "fit" ? "fit" : String(zoomMode)} onChange={(e) => setZoomMode(e.target.value === "fit" ? "fit" : Number(e.target.value))} className="w-[78px] h-7 text-[11.5px] shrink-0" aria-label={t("slides.zoomAria")}>
          <option value="fit">{t("slides.zoomFit")}</option><option value="65">65%</option><option value="85">85%</option><option value="100">100%</option><option value="125">125%</option>
        </NativeSelect>
      </Toolbar>

      <div className="no-print flex-1 min-h-0 flex relative overflow-hidden">
        <aside className="w-[216px] shrink-0 border-r border-mason-border bg-mason-rail flex flex-col">
          <div className="px-3 py-2 border-b border-mason-divider flex items-center justify-between">
            <span className="text-[11.5px] font-medium text-mason-muted">{t("slides.railTitle")}</span>
            <Badge tone="neutral" mono>{deck.slides.length}</Badge>
          </div>
          <div className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-2">
            {deck.slides.map((slide, idx) => (
              <SlideThumb key={slide.id} slide={slide} idx={idx} total={deck.slides.length} width={deck.width} height={deck.height} active={idx === activeIndex} onSelect={selectSlide} onMove={moveSlide} onDup={dupSlide} onDel={delSlide} />
            ))}
          </div>
          <div className="p-2.5 border-t border-mason-divider flex items-center gap-1.5">
            <Button size="sm" variant="secondary" onPress={() => addSlide("bullets")} className="flex-1 h-8 text-[12px] gap-1"><Plus className="w-3.5 h-3.5" />{t("slides.newSlide")}</Button>
            <Popover placement="top end" offset={6} ariaLabel={t("slides.pickLayout")} dialogClassName="p-1.5 w-[144px]" trigger={<Button size="sm" isIconOnly variant="secondary" aria-label={t("slides.pickLayout")} className="h-8 w-8"><Columns2 className="w-3.5 h-3.5" /></Button>}>
              {({ close }) => <div className="flex flex-col gap-0.5">{LAYOUT_SPECS.map(([id, lblKey]) => <Button key={id} size="sm" variant="ghost" onPress={() => { addSlide(id); close(); }} className="justify-start h-7 px-2 text-[11.5px] w-full">{t(lblKey)}</Button>)}</div>}
            </Popover>
          </div>
        </aside>

        <main className={`flex-1 min-w-0 flex flex-col bg-mason-canvas relative overflow-hidden transition-[margin] duration-200 ${showAi ? "mr-[332px]" : ""}`}>
          {loading ? <div className="flex-1 flex items-center justify-center text-[13px] text-mason-muted">{t("slides.loading")}</div> : loadError ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 text-center px-6"><div className="text-[14px] font-semibold text-mason-ink">{t("common.openFailed")}</div><div className="text-[12px] text-mason-muted font-mason-mono max-w-[420px]">{loadError}</div></div>
          ) : (
            <div ref={stageVpRef} onPointerDown={() => { setSelectedIds([]); setEditingId(null); }} onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }} onDrop={(e) => { const f = Array.from(e.dataTransfer.files).find((x) => x.type.startsWith("image/")); if (f) { e.preventDefault(); insertImageFile(f); } }} className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-6">
              {currentSlide && (
                <div className="rounded-[8px] shadow-[0_14px_38px_rgba(0,0,0,0.22)] ring-1 ring-black/10 dark:ring-white/10 overflow-hidden shrink-0">
                  <SlideStage slide={currentSlide} width={deck.width} height={deck.height} scale={effectiveScale} interactive selectedIds={selectedIds} editingId={editingId} onSelectIds={setSelectedIds} onStartEdit={setEditingId} onEndEdit={() => setEditingId(null)} onUpdateElement={handleUpdateEl} onCommitElements={handleCommitEls} />
                </div>
              )}
            </div>
          )}

          <AnimatePresence initial={false}>
            {showNotes && currentSlide && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 108, opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.16, ease: masonEaseOut }} className="border-t border-mason-border bg-mason-sheet shrink-0 overflow-hidden flex flex-col">
                <div className="px-3.5 pt-2 pb-1 flex items-center justify-between text-[11px] text-mason-muted">
                  <span>{t("slides.notesHeader", { index: activeIndex + 1 })}</span><span className="font-mason-mono">{t("slides.notesShortcutHint")}</span>
                </div>
                <textarea value={currentSlide.notes ?? ""} onChange={(e) => updateSlide((s) => ({ ...s, notes: e.target.value }), false)} placeholder={t("slides.notesPlaceholder")} className="flex-1 px-3.5 pb-2.5 bg-transparent resize-none text-[12.5px] text-mason-ink placeholder:text-mason-placeholder focus:outline-none select-text" />
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        <AiSidebar
          isOpen={showAi} onClose={() => setShowAi(false)} mode="slides" config={settings.ai} contextBadge={t("slides.contextBadge", { current: activeIndex + 1, total: deck.slides.length })}
          getContextPrompt={() => serializeDeckForAi(deckRef.current, activeIndex)} onOpenSettings={onOpenSettings} slideBg={currentSlide?.background || "#FFFFFF"}
          onExecutePlan={executeAiPlan}
          onReplaceDeckSlides={(slides) => { if (!slides.length) return; mutateDeck((p) => ({ ...p, slides })); selectSlide(0); showToast(t("slides.aiGenerated", { count: slides.length })); }}
          onAppendSlides={(slides) => { if (!slides.length) return; const at = deckRef.current.slides.length; mutateDeck((p) => ({ ...p, slides: [...p.slides, ...slides] })); selectSlide(at); showToast(t("slides.aiAppended", { count: slides.length })); }}
          onApplySlideNotes={(notes) => { updateSlide((s) => ({ ...s, notes: notes.trim() })); setShowNotes(true); showToast(t("slides.aiWroteCurrentNotes")); }}
        />
      </div>

      <footer className="no-print h-7 px-3 border-t border-line bg-panel flex items-center justify-between text-[11px] text-mason-muted font-mason-mono shrink-0">
        <div className="flex items-center gap-3 tabular-nums">
          <span>{t("slides.footerIndex", { current: activeIndex + 1, total: deck.slides.length })}</span>
          <span>{Math.round(deck.width)} × {Math.round(deck.height)}</span>
          {selectedIds.length > 1 ? <span className="text-mason-body">{t("slides.multiSelected", { count: selectedIds.length })}</span>
            : selectedEl ? <span className="text-mason-body">x:{Math.round(selectedEl.x)} y:{Math.round(selectedEl.y)} w:{Math.round(selectedEl.w)} h:{Math.round(selectedEl.h)}{selectedEl.rotation ? ` ${Math.round(selectedEl.rotation)}°` : ""}</span> : null}
        </div>
        <div className="flex items-center gap-3 tabular-nums"><span>{Math.round(effectiveScale * 100)}%</span><span>.pptx</span></div>
      </footer>

      {isPrinting && (
        <div className="hidden print-only-slides">
          {deck.slides.map((slide) => <div key={slide.id} className="print-slide-page"><SlideStage slide={slide} width={deck.width} height={deck.height} scale={1} interactive={false} /></div>)}
        </div>
      )}

      {isPlaying && <SlidePlayMode deck={deck} initialIndex={activeIndex} onExit={(i) => { setIsPlaying(false); setActiveIndex(i); }} />}
    </div>
  );
}
