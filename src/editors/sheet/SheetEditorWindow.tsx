import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@mason-ui/react/button";
import { Input, NativeSelect } from "@mason-ui/react/field";
import { Checkbox, ToggleButton, ToggleButtonGroup } from "@mason-ui/react/controls";
import { SegmentedControl, Tab, TabList, Tabs } from "@mason-ui/react/navigation";
import { Popover } from "@mason-ui/react/overlays";
import { Toolbar, ToolbarButton, ToolbarGroup } from "@mason-ui/react/toolbar";
import { AlignCenter, AlignLeft, AlignRight, ArrowDownAZ, ArrowUpZA, BarChart3, Bold, Calculator, ChevronDown, ChevronUp, Combine, Filter, Italic, PaintBucket, Palette, PanelTop, Percent, Plus, Redo2, Rows3, Search, Trash2, Undo2, X } from "lucide-react";
import type { AppSettings } from "@/types/app";
import type { CellData, CellStyle, LiteWorkbook, NumberFormat, SheetSelectionInfo } from "@/types/sheet";
import { pickSaveFile, readWorkbook, registerWindowFilePath, writeWorkbook } from "@/bridge/tauri";
import { ColorSwatchPopover, EditorHeader, openPickedDocument, useDocWindowTitle, useToast } from "@/components/EditorChrome";
import { CanvasGrid, type CanvasGridHandle } from "./CanvasGrid";
import { QuickChartModal, type ChartSeriesData } from "./QuickChartModal";
import { WorkbookEvaluator, cellKey, colToLetters, lettersToCol, parseCoord } from "./formula";
import { AiSidebar, type PendingAiTask } from "@/ai/AiSidebar";
import { parseRangeRef, serializeSheetForAi, type CopilotPlan } from "@/ai/copilot";

const createBlankWorkbook = (): LiteWorkbook => ({
  title: "未命名表格", activeSheetIndex: 0,
  sheets: [{ id: "sheet-1", name: "Sheet1", cells: {}, colWidths: {}, rowHeights: {}, frozenRows: 0 }],
});

interface SheetEditorWindowProps { initialPath?: string | null; settings: AppSettings; isDark: boolean; onOpenSettings: () => void; }
type CellPatch = { r: number; c: number; before?: CellData; after?: CellData };
type UndoEntry = { kind: "cells"; sheetIndex: number; patches: CellPatch[]; styleOnly?: boolean } | { kind: "snapshot"; wb: LiteWorkbook };

const cloneCell = (c?: CellData): CellData | undefined => (c ? { raw: c.raw, style: c.style ? { ...c.style } : undefined } : undefined);
const TXT_COLORS = [{ label: "默认", value: undefined }, { label: "深炭", value: "#14171A" }, { label: "翠绿", value: "#0F8A5F" }, { label: "蓝色", value: "#1D5CE5" }, { label: "琥珀", value: "#D97706" }, { label: "警示红", value: "#DC2626" }];
const BG_COLORS = [{ label: "无填充", value: undefined }, { label: "浅翠绿", value: "#E7F5EF" }, { label: "浅晴蓝", value: "#E8F1FE" }, { label: "浅暖黄", value: "#FEF3C7" }, { label: "浅珊瑚", value: "#FEE2E2" }, { label: "浅灰", value: "#F3F4F6" }];

export function SheetEditorWindow({ initialPath, settings, isDark, onOpenSettings }: SheetEditorWindowProps) {
  const initWb = useRef<LiteWorkbook>(createBlankWorkbook());
  const workbookRef = useRef<LiteWorkbook>(initWb.current);
  const evaluatorRef = useRef(new WorkbookEvaluator(initWb.current));
  const gridRef = useRef<CanvasGridHandle>(null);
  const undoRef = useRef<UndoEntry[]>([]);
  const redoRef = useRef<UndoEntry[]>([]);

  const [filePath, setFilePath] = useState<string | null>(initialPath ?? null);
  const [title, setTitle] = useState(initWb.current.title);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [sheetNames, setSheetNames] = useState(() => initWb.current.sheets.map((s) => s.name));
  const [version, setVersion] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(Boolean(initialPath));
  const [toast, showToast] = useToast();
  const [showAi, setShowAi] = useState(false);
  const [pendingAiTask, setPendingAiTask] = useState<PendingAiTask | null>(null);
  const [renamingIdx, setRenamingIdx] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [showFind, setShowFind] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [findCursor, setFindCursor] = useState(0);
  const [activeFilter, setActiveFilter] = useState<{ col: number; excluded: Set<string> } | null>(null);
  const [filterSearch, setFilterSearch] = useState("");
  const [chartData, setChartData] = useState<ChartSeriesData | null>(null);
  const [selection, setSelection] = useState<SheetSelectionInfo>({
    activeRow: 0, activeCol: 0, range: { r1: 0, c1: 0, r2: 0, c2: 0 }, address: "A1",
    rawValue: "", displayValue: "", style: {}, stats: { count: 0, numericCount: 0, sum: 0, avg: 0, min: 0, max: 0 },
  });
  const [formulaInput, setFormulaInput] = useState("");

  useDocWindowTitle(title, filePath, dirty, "未命名表格");

  const hydrate = useCallback((wb: LiteWorkbook) => {
    workbookRef.current = wb;
    evaluatorRef.current.setWorkbook(wb);
    undoRef.current = []; redoRef.current = [];
    setTitle(wb.title || "未命名表格"); setSheetIndex(wb.activeSheetIndex || 0); setSheetNames(wb.sheets.map((s) => s.name));
    setDirty(false); setActiveFilter(null); setVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    if (!initialPath) return;
    let alive = true;
    setLoading(true);
    readWorkbook(initialPath).then((wb) => alive && hydrate(wb)).catch((e) => alive && showToast(`读取失败：${e instanceof Error ? e.message : e}`)).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [initialPath, hydrate, showToast]);

  const bumpFull = useCallback(() => { evaluatorRef.current.invalidate(); setDirty(true); setVersion((v) => v + 1); }, []);
  const bumpDelta = useCallback((si: number, coords: Array<{ r: number; c: number }>, styleOnly = false) => {
    if (styleOnly) evaluatorRef.current.invalidateDisplayCells(si, coords); else evaluatorRef.current.invalidateCells(si, coords);
    setDirty(true); setVersion((v) => v + 1);
  }, []);
  const pushUndo = useCallback((e: UndoEntry) => { undoRef.current.push(e); if (undoRef.current.length > 80) undoRef.current.shift(); redoRef.current = []; }, []);
  const snapStruct = useCallback(() => pushUndo({ kind: "snapshot", wb: structuredClone(workbookRef.current) }), [pushUndo]);

  const applyUndoRedo = useCallback((from: React.MutableRefObject<UndoEntry[]>, to: React.MutableRefObject<UndoEntry[]>, forward: boolean) => {
    const entry = from.current.pop(); if (!entry) return;
    if (entry.kind === "snapshot") {
      to.current.push({ kind: "snapshot", wb: structuredClone(workbookRef.current) });
      workbookRef.current = entry.wb; evaluatorRef.current.setWorkbook(entry.wb);
      setSheetNames(entry.wb.sheets.map((s) => s.name)); setSheetIndex((i) => Math.min(i, entry.wb.sheets.length - 1));
      setDirty(true); setVersion((v) => v + 1);
    } else {
      to.current.push(entry);
      const sheet = workbookRef.current.sheets[entry.sheetIndex];
      if (sheet) {
        for (const p of entry.patches) {
          const val = forward ? p.after : p.before;
          if (val) sheet.cells[cellKey(p.r, p.c)] = cloneCell(val)!; else delete sheet.cells[cellKey(p.r, p.c)];
        }
        bumpDelta(entry.sheetIndex, entry.patches, entry.styleOnly);
      }
    }
  }, [bumpDelta]);

  const handleUndo = useCallback(() => applyUndoRedo(undoRef, redoRef, false), [applyUndoRedo]);
  const handleRedo = useCallback(() => applyUndoRedo(redoRef, undoRef, true), [applyUndoRedo]);

  const handleCellsMutate = useCallback((updates: Array<{ r: number; c: number; raw: string | null }>) => {
    const sheet = workbookRef.current.sheets[sheetIndex]; if (!sheet) return;
    const patches: CellPatch[] = [];
    for (const { r, c, raw } of updates) {
      const k = cellKey(r, c), ex = sheet.cells[k], before = cloneCell(ex);
      let after: CellData | undefined;
      if (raw === null || raw === "") { if (ex?.style) { after = { raw: "", style: { ...ex.style } }; sheet.cells[k] = after; } else delete sheet.cells[k]; }
      else { after = { raw, style: ex?.style ? { ...ex.style } : undefined }; sheet.cells[k] = after; }
      patches.push({ r, c, before, after: cloneCell(after) });
    }
    pushUndo({ kind: "cells", sheetIndex, patches });
    bumpDelta(sheetIndex, updates, false);
  }, [bumpDelta, pushUndo, sheetIndex]);

  const applyStyle = useCallback((patch: Partial<CellStyle>) => {
    const sel = gridRef.current?.getSelection(), sheet = workbookRef.current.sheets[sheetIndex];
    if (!sel || !sheet) return;
    const { r1, c1, r2, c2 } = sel.range, patches: CellPatch[] = [];
    for (let r = r1; r <= Math.min(r2, r1 + 1000); r++) for (let c = c1; c <= Math.min(c2, c1 + 50); c++) {
      const k = cellKey(r, c), ex = sheet.cells[k], before = cloneCell(ex);
      const after: CellData = { raw: ex?.raw ?? "", style: { ...(ex?.style ?? {}), ...patch } };
      sheet.cells[k] = after; patches.push({ r, c, before, after: cloneCell(after) });
    }
    if (patches.length) { pushUndo({ kind: "cells", sheetIndex, patches, styleOnly: true }); bumpDelta(sheetIndex, patches, true); }
  }, [bumpDelta, pushUndo, sheetIndex]);

  const mutateRowCol = (op: "insertRow" | "deleteRow" | "insertCol" | "deleteCol") => {
    const sheet = workbookRef.current.sheets[sheetIndex]; if (!sheet) return;
    const atR = selection.activeRow, atC = selection.activeCol;
    snapStruct();
    const next: typeof sheet.cells = {};
    for (const [k, cd] of Object.entries(sheet.cells)) {
      const [r, c] = k.split(",").map(Number);
      if (op === "insertRow") next[cellKey(r >= atR ? r + 1 : r, c)] = cd;
      else if (op === "deleteRow") { if (r !== atR) next[cellKey(r > atR ? r - 1 : r, c)] = cd; }
      else if (op === "insertCol") next[cellKey(r, c >= atC ? c + 1 : c)] = cd;
      else if (c !== atC) next[cellKey(r, c > atC ? c - 1 : c)] = cd;
    }
    sheet.cells = next;
    if (sheet.merges?.length) {
      sheet.merges = sheet.merges.map((m) => {
        if (op === "insertRow") return { ...m, r1: m.r1 >= atR ? m.r1 + 1 : m.r1, r2: m.r2 >= atR ? m.r2 + 1 : m.r2 };
        if (op === "deleteRow") return m.r1 === atR && m.r2 === atR ? null : { ...m, r1: m.r1 > atR ? m.r1 - 1 : m.r1, r2: m.r2 >= atR ? Math.max(m.r1, m.r2 - 1) : m.r2 };
        if (op === "insertCol") return { ...m, c1: m.c1 >= atC ? m.c1 + 1 : m.c1, c2: m.c2 >= atC ? m.c2 + 1 : m.c2 };
        return m.c1 === atC && m.c2 === atC ? null : { ...m, c1: m.c1 > atC ? m.c1 - 1 : m.c1, c2: m.c2 >= atC ? Math.max(m.c1, m.c2 - 1) : m.c2 };
      }).filter((m): m is NonNullable<typeof m> => Boolean(m && (m.r2 > m.r1 || m.c2 > m.c1)));
    }
    setActiveFilter(null); bumpFull();
    showToast({ insertRow: `已在第 ${atR + 1} 行上方插入行`, deleteRow: `已删除第 ${atR + 1} 行`, insertCol: `已在 ${colToLetters(atC)} 列左侧插入列`, deleteCol: `已删除 ${colToLetters(atC)} 列` }[op]);
  };

  const toggleMerge = () => {
    const sheet = workbookRef.current.sheets[sheetIndex], sel = gridRef.current?.getSelection();
    if (!sheet || !sel) return;
    const { r1, c1, r2, c2 } = sel.range, merges = sheet.merges ?? [];
    const hit = merges.find((m) => m.r1 <= r2 && m.r2 >= r1 && m.c1 <= c2 && m.c2 >= c1);
    snapStruct();
    if (hit) { sheet.merges = merges.filter((m) => m !== hit); bumpFull(); showToast("已取消合并单元格"); return; }
    if (r1 === r2 && c1 === c2) { showToast("请先框选多个单元格后再合并"); return; }
    sheet.merges = [...merges, { r1, c1, r2, c2 }]; bumpFull(); showToast(`已合并 ${colToLetters(c1)}${r1 + 1}:${colToLetters(c2)}${r2 + 1}`);
  };

  const sortActiveCol = (asc: boolean) => {
    const sheet = workbookRef.current.sheets[sheetIndex]; if (!sheet) return;
    const col = selection.activeCol, startR = sheet.frozenRows ?? 1;
    let maxR = startR - 1, maxC = 0;
    for (const k of Object.keys(sheet.cells)) { const [r, c] = k.split(",").map(Number); if (r > maxR) maxR = r; if (c > maxC) maxC = c; }
    if (maxR <= startR) return;
    snapStruct();
    const rows: Array<{ v: string | number; cells: Record<number, CellData> }> = [];
    for (let r = startR; r <= maxR; r++) {
      const m: Record<number, CellData> = {}; let any = false;
      for (let c = 0; c <= maxC; c++) { const cd = sheet.cells[cellKey(r, c)]; if (cd) { m[c] = cd; if (cd.raw) any = true; } }
      if (!any || m[0]?.raw === "总计" || m[0]?.raw === "合计") continue;
      const ev = evaluatorRef.current.evaluateCell(sheetIndex, r, col).value;
      rows.push({ v: typeof ev === "number" ? ev : String(ev ?? ""), cells: m });
    }
    if (rows.length < 2) return;
    rows.sort((a, b) => (typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : String(a.v).localeCompare(String(b.v), "zh-CN")) * (asc ? 1 : -1));
    rows.forEach((row, i) => {
      for (let c = 0; c <= maxC; c++) delete sheet.cells[cellKey(startR + i, c)];
      for (const [cs, cd] of Object.entries(row.cells)) sheet.cells[cellKey(startR + i, Number(cs))] = cd;
    });
    bumpFull(); showToast(`已按 ${colToLetters(col)} 列${asc ? "升序" : "降序"}排列`);
  };

  const hiddenRows = useMemo(() => {
    if (!activeFilter || !activeFilter.excluded.size) return undefined;
    const sheet = workbookRef.current.sheets[sheetIndex]; if (!sheet) return undefined;
    const startR = sheet.frozenRows ?? 1;
    let maxR = startR - 1;
    for (const k of Object.keys(sheet.cells)) { const r = Number(k.slice(0, k.indexOf(","))); if (r > maxR) maxR = r; }
    const hidden = new Set<number>();
    for (let r = startR; r <= maxR; r++) {
      const val = evaluatorRef.current.getDisplayValue(sheetIndex, r, activeFilter.col).text || "(空白)";
      if (activeFilter.excluded.has(val)) hidden.add(r);
    }
    return hidden.size ? hidden : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFilter, sheetIndex, version]);

  const distinctColVals = useMemo(() => {
    const sheet = workbookRef.current.sheets[sheetIndex]; if (!sheet) return [];
    const startR = sheet.frozenRows ?? 1;
    let maxR = startR - 1;
    for (const k of Object.keys(sheet.cells)) { const r = Number(k.slice(0, k.indexOf(","))); if (r > maxR) maxR = r; }
    const map = new Map<string, number>();
    for (let r = startR; r <= maxR; r++) {
      const v = evaluatorRef.current.getDisplayValue(sheetIndex, r, selection.activeCol).text || "(空白)";
      map.set(v, (map.get(v) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], "zh-CN"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection.activeCol, sheetIndex, version]);

  const findMatches = useMemo(() => {
    const q = findQuery.trim().toLowerCase(); if (!q) return [];
    const sheet = workbookRef.current.sheets[sheetIndex]; if (!sheet) return [];
    return Object.keys(sheet.cells).map((k) => { const [r, c] = k.split(",").map(Number); return { r, c, k }; })
      .sort((a, b) => a.r - b.r || a.c - b.c)
      .filter(({ r, c, k }) => (sheet.cells[k]?.raw ?? "").toLowerCase().includes(q) || evaluatorRef.current.getDisplayValue(sheetIndex, r, c).text.toLowerCase().includes(q));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findQuery, sheetIndex, version]);

  const jumpMatch = useCallback((d: number) => {
    if (!findMatches.length) return;
    const next = (findCursor + d + findMatches.length) % findMatches.length;
    setFindCursor(next); gridRef.current?.setSelection(findMatches[next].r, findMatches[next].c);
  }, [findCursor, findMatches]);

  const openQuickChart = () => {
    const sheet = workbookRef.current.sheets[sheetIndex], sel = gridRef.current?.getSelection();
    if (!sheet || !sel) return;
    let { r1, c1, r2, c2 } = sel.range;
    if (r1 === r2 && c1 === c2) {
      let maxC = 0;
      for (const k of Object.keys(sheet.cells)) { const [r, c] = k.split(",").map(Number); if (r === 0 && c <= 8 && c > maxC) maxC = c; }
      if (!maxC) for (const k of Object.keys(sheet.cells)) { const [r, c] = k.split(",").map(Number); if (r <= 25 && c <= 8 && c > maxC) maxC = c; }
      let maxR = 0;
      for (let r = 0; r <= 25; r++) {
        let any = false; for (let c = 0; c <= maxC; c++) if ((sheet.cells[cellKey(r, c)]?.raw ?? "").trim()) { any = true; break; }
        if (any) maxR = r; else if (r > 0) break;
      }
      r1 = 0; c1 = 0; r2 = maxR; c2 = maxC;
    }
    if (r2 - r1 < 1 || c2 - c1 < 1) return showToast("请选中至少 2 行 2 列数据以生成图表");
    const firstRowNum = Array.from({ length: c2 - c1 }, (_, i) => typeof evaluatorRef.current.evaluateCell(sheetIndex, r1, c1 + 1 + i).value === "number").some(Boolean);
    const dataR = firstRowNum ? r1 : r1 + 1;
    const cols: number[] = [];
    for (let c = c1 + 1; c <= c2; c++) {
      for (let r = dataR; r <= r2; r++) if (typeof evaluatorRef.current.evaluateCell(sheetIndex, r, c).value === "number") { cols.push(c); break; }
    }
    if (!cols.length) return showToast("所选区域缺少数值列，无法绘制图表");
    const pickedCols = cols.slice(0, 6);
    const series = pickedCols.map((c) => ({ name: firstRowNum ? colToLetters(c) : evaluatorRef.current.getDisplayValue(sheetIndex, r1, c).text || colToLetters(c), values: [] as number[] }));
    const labels: string[] = [];
    for (let r = dataR; r <= Math.min(r2, dataR + 24); r++) {
      const lbl = evaluatorRef.current.getDisplayValue(sheetIndex, r, c1).text || `行 ${r + 1}`;
      if (lbl === "总计" || lbl === "合计") continue;
      labels.push(lbl);
      pickedCols.forEach((c, i) => { const v = evaluatorRef.current.evaluateCell(sheetIndex, r, c).value; series[i].values.push(typeof v === "number" ? v : 0); });
    }
    if (!labels.length) return showToast("未提取到有效图表数据");
    setChartData({ title: `${sheet.name} · 图表预览`, labels, series });
  };

  const handleSave = useCallback(async (saveAs = false) => {
    setSaving(true);
    try {
      const target = saveAs || !filePath ? await pickSaveFile("sheet", title || "未命名表格") : filePath;
      if (!target) return;
      workbookRef.current.title = title || "未命名表格"; workbookRef.current.activeSheetIndex = sheetIndex;
      await writeWorkbook(target, workbookRef.current);
      setFilePath(target);
      const stem = target.split(/[/\\]/).pop()?.replace(/\.[^.]+$/, "");
      if (stem) setTitle(stem);
      await registerWindowFilePath(target);
      setDirty(false); showToast("已保存");
    } catch (e) { showToast(`保存失败：${e instanceof Error ? e.message : e}`); }
    finally { setSaving(false); }
  }, [filePath, sheetIndex, showToast, title]);

  const handleOpen = useCallback(async () => {
    const f = await openPickedDocument("any");
    if (!f) return;
    const text = await f.text(), delim = f.name.endsWith(".tsv") ? "\t" : ",";
    const cells: Record<string, CellData> = {};
    text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").split("\n").forEach((line, r) => {
      if (!line.trim()) return;
      line.split(delim).forEach((v, c) => { const cl = v.replace(/^"|"$/g, "").replace(/""/g, '"'); if (cl) cells[cellKey(r, c)] = { raw: cl, style: r === 0 ? { bold: true } : undefined }; });
    });
    hydrate({ title: f.name.replace(/\.[^.]+$/, ""), activeSheetIndex: 0, sheets: [{ id: "sheet-1", name: "Sheet1", cells, colWidths: {}, rowHeights: {}, frozenRows: 1 }] });
  }, [hydrate]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
      const inInp = document.activeElement?.tagName === "INPUT" || document.activeElement?.tagName === "TEXTAREA";
      if (mod && k === "s") { e.preventDefault(); handleSave(e.shiftKey); }
      else if (mod && k === "f") { e.preventDefault(); setShowFind((v) => !v); }
      else if (mod && k === "o") { e.preventDefault(); handleOpen(); }
      else if (mod && e.shiftKey && k === "a") { e.preventDefault(); setShowAi((v) => !v); }
      else if (mod && k === "z" && !inInp) { e.preventDefault(); e.shiftKey ? handleRedo() : handleUndo(); }
      else if (mod && k === "b" && !inInp) { e.preventDefault(); applyStyle({ bold: !selection.style.bold || undefined }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [applyStyle, handleOpen, handleRedo, handleSave, handleUndo, selection.style.bold]);

  const getAiContext = useCallback(
    () => serializeSheetForAi(workbookRef.current, evaluatorRef.current, sheetIndex, selection),
    [selection, sheetIndex]
  );

  const executeAiPlan = useCallback((plan: CopilotPlan): string => {
    const wb = workbookRef.current;
    const needsMutation = plan.actions.some((a) => a.type === "setCells" || a.type === "setStyles" || a.type === "addSheet" || a.type === "sort");
    if (needsMutation) snapStruct();

    const findSheet = (name?: string) => (name ? wb.sheets.find((s) => s.name === name) : null) ?? wb.sheets[sheetIndex];
    const applyCellsMap = (target: LiteWorkbook["sheets"][0], map: Record<string, string>) => {
      let n = 0;
      for (const [ref, rawVal] of Object.entries(map)) {
        const pos = parseCoord(ref);
        if (!pos) continue;
        const k = cellKey(pos.r, pos.c), ex = target.cells[k], str = String(rawVal ?? "");
        if (!str && !ex?.style) delete target.cells[k];
        else target.cells[k] = { raw: str, style: ex?.style ? { ...ex.style } : undefined };
        n++;
      }
      return n;
    };
    const applyRangeStyle = (target: LiteWorkbook["sheets"][0], rangeStr: string, style: Partial<CellStyle>) => {
      const rng = parseRangeRef(rangeStr);
      if (!rng) return;
      for (let r = rng.r1; r <= Math.min(rng.r2, rng.r1 + 1000); r++) {
        for (let c = rng.c1; c <= Math.min(rng.c2, rng.c1 + 40); c++) {
          const k = cellKey(r, c), ex = target.cells[k];
          target.cells[k] = { raw: ex?.raw ?? "", style: { ...(ex?.style ?? {}), ...style } };
        }
      }
    };

    const notes: string[] = [];
    let switchedSheet = -1;

    for (const act of plan.actions) {
      if (act.type === "setCells" && act.cells) {
        const t = findSheet(act.sheet);
        if (t) { const n = applyCellsMap(t, act.cells); if (n) notes.push(`写入 ${n} 格`); }
      } else if (act.type === "setStyles" && act.range && act.style) {
        const t = findSheet(act.sheet);
        if (t) { applyRangeStyle(t, act.range, act.style); notes.push(`格式化 ${act.range}`); }
      } else if (act.type === "addSheet" && act.name) {
        const existingNames = new Set(wb.sheets.map((s) => s.name));
        let finalName = act.name.trim() || "AI汇总";
        let suffix = 2;
        while (existingNames.has(finalName)) finalName = `${act.name.trim()}-${suffix++}`;
        const fresh: LiteWorkbook["sheets"][0] = {
          id: `sheet-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          name: finalName, cells: {}, colWidths: {}, rowHeights: {}, frozenRows: act.frozenRows ?? 1,
        };
        if (act.cells) applyCellsMap(fresh, act.cells);
        act.styles?.forEach((st) => applyRangeStyle(fresh, st.range, st.style));
        wb.sheets.push(fresh);
        switchedSheet = wb.sheets.length - 1;
        notes.push(`新建表「${finalName}」`);
      } else if (act.type === "createChart" && act.labels?.length && act.series?.length) {
        setChartData({
          title: act.title || "AI 数据图表",
          initialKind: act.chartType ?? "bar",
          labels: act.labels,
          series: act.series,
        });
        notes.push("已生成图表");
      } else if (act.type === "sort" && act.col) {
        const colIdx = lettersToCol(act.col.trim());
        const target = wb.sheets[sheetIndex];
        if (target && colIdx >= 0) {
          const startR = target.frozenRows ?? 1;
          let maxR = startR - 1, maxC = 0;
          for (const k of Object.keys(target.cells)) { const [r, c] = k.split(",").map(Number); if (r > maxR) maxR = r; if (c > maxC) maxC = c; }
          const rows: Array<{ v: string | number; cells: Record<number, CellData> }> = [];
          for (let r = startR; r <= maxR; r++) {
            const m: Record<number, CellData> = {}; let any = false;
            for (let c = 0; c <= maxC; c++) { const cd = target.cells[cellKey(r, c)]; if (cd) { m[c] = cd; if (cd.raw) any = true; } }
            if (!any || m[0]?.raw === "总计" || m[0]?.raw === "合计") continue;
            const ev = evaluatorRef.current.evaluateCell(sheetIndex, r, colIdx).value;
            rows.push({ v: typeof ev === "number" ? ev : String(ev ?? ""), cells: m });
          }
          if (rows.length >= 2) {
            rows.sort((a, b) => (typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : String(a.v).localeCompare(String(b.v), "zh-CN")) * (act.asc === false ? -1 : 1));
            rows.forEach((row, i) => {
              for (let c = 0; c <= maxC; c++) delete target.cells[cellKey(startR + i, c)];
              for (const [cs, cd] of Object.entries(row.cells)) target.cells[cellKey(startR + i, Number(cs))] = cd;
            });
            notes.push(`已按 ${act.col} 列排序`);
          }
        }
      }
    }

    if (switchedSheet >= 0) {
      setSheetNames(wb.sheets.map((s) => s.name));
      setSheetIndex(switchedSheet);
      setActiveFilter(null);
    }
    if (needsMutation) bumpFull();
    const msg = notes.join(" · ") || "已执行 AI 方案";
    showToast(msg);
    return msg;
  }, [bumpFull, sheetIndex, showToast, snapStruct]);

  const handleSelectionChange = useCallback((info: SheetSelectionInfo) => {
    setSelection(info);
    setFormulaInput(info.rawValue);
  }, []);

  const isFrozen = Boolean(workbookRef.current.sheets[sheetIndex]?.frozenRows);

  return (
    <div className="h-screen w-screen flex flex-col bg-canvas text-ink overflow-hidden select-none">
      <EditorHeader
        kind="sheet" title={title} onTitleChange={(t) => { setTitle(t); setDirty(true); }} dirty={dirty} toast={toast}
        saving={saving} showAi={showAi} onToggleAi={() => setShowAi((v) => !v)} onSave={() => handleSave(false)} onOpenFile={handleOpen} onOpenSettings={onOpenSettings}
      />

      <Toolbar size="xs" tooltipPlacement="bottom" aria-label="表格格式工具栏" className="h-10 px-3 border-b border-line bg-panel/90 flex-nowrap overflow-x-auto shrink-0 w-full">
        <ToolbarGroup ariaLabel="历史记录">
          <ToolbarButton isIconOnly tooltip="撤销" shortcut={["⌘", "Z"]} onPress={handleUndo}><Undo2 className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton isIconOnly tooltip="重做" shortcut={["⌘", "⇧", "Z"]} onPress={handleRedo}><Redo2 className="w-3.5 h-3.5" /></ToolbarButton>
        </ToolbarGroup>

        <ToggleButtonGroup
          size="xs" selectionMode="multiple" aria-label="单元格字体样式"
          selectedKeys={new Set([...(selection.style.bold ? ["bold"] : []), ...(selection.style.italic ? ["italic"] : [])])}
          onSelectionChange={(keys) => {
            if (keys.has("bold") !== Boolean(selection.style.bold)) applyStyle({ bold: keys.has("bold") || undefined });
            else if (keys.has("italic") !== Boolean(selection.style.italic)) applyStyle({ italic: keys.has("italic") || undefined });
          }}
        >
          <ToggleButton id="bold" isIconOnly aria-label="加粗" tooltip="加粗" shortcut={["⌘", "B"]} tooltipPlacement="bottom"><Bold className="w-3.5 h-3.5" /></ToggleButton>
          <ToggleButton id="italic" isIconOnly aria-label="斜体" tooltip="斜体" tooltipPlacement="bottom"><Italic className="w-3.5 h-3.5" /></ToggleButton>
        </ToggleButtonGroup>

        <ToolbarGroup ariaLabel="单元格颜色">
          <ColorSwatchPopover ariaLabel="文字颜色" icon={<Palette className="w-3.5 h-3.5" />} colors={TXT_COLORS} onPick={(color) => applyStyle({ color })} />
          <ColorSwatchPopover ariaLabel="单元格填充色" icon={<PaintBucket className="w-3.5 h-3.5" />} colors={BG_COLORS} fallbackColor="#ffffff" onPick={(bg) => applyStyle({ bg })} />
        </ToolbarGroup>

        <SegmentedControl<"left" | "center" | "right">
          size="xs" iconOnly tooltipPlacement="bottom" layoutId="sheetAlignSeg" ariaLabel="水平对齐"
          value={selection.style.align ?? null} onChange={(align) => applyStyle({ align })}
          options={[
            { id: "left", ariaLabel: "左对齐", icon: <AlignLeft className="w-3.5 h-3.5" /> },
            { id: "center", ariaLabel: "居中对齐", icon: <AlignCenter className="w-3.5 h-3.5" /> },
            { id: "right", ariaLabel: "右对齐", icon: <AlignRight className="w-3.5 h-3.5" /> },
          ]}
        />

        <NativeSelect size="sm" value={selection.style.format ?? "general"} onChange={(e) => applyStyle({ format: e.target.value as NumberFormat })} className="w-[104px] h-7 text-[11.5px] shrink-0" aria-label="数字格式">
          <option value="general">常规</option><option value="number">千分位数字</option><option value="currency">人民币 (¥)</option><option value="percent">百分比 (%)</option>
        </NativeSelect>

        <SegmentedControl<"currency" | "percent">
          size="xs" iconOnly tooltipPlacement="bottom" layoutId="sheetNumFmtSeg" ariaLabel="快捷数字格式"
          value={selection.style.format === "currency" || selection.style.format === "percent" ? selection.style.format : null}
          onChange={(fmt) => applyStyle({ format: selection.style.format === fmt ? "general" : fmt })}
          options={[
            { id: "currency", ariaLabel: "人民币货币格式", icon: <span className="text-[12px] font-semibold leading-none">¥</span> },
            { id: "percent", ariaLabel: "百分比格式", icon: <Percent className="w-3.5 h-3.5" /> },
          ]}
        />

        <ToolbarGroup ariaLabel="行列与合并">
          <Popover placement="bottom start" offset={6} ariaLabel="插入或删除行列" dialogClassName="p-1.5 w-[132px]" trigger={<ToolbarButton ariaLabel="行列操作"><Rows3 className="w-3.5 h-3.5" /><span>行列</span></ToolbarButton>}>
            {({ close }) => (
              <div className="flex flex-col gap-0.5">
                {([["insertRow", "+ 在上方插入行"], ["deleteRow", "− 删除当前行"], ["insertCol", "+ 在左侧插入列"], ["deleteCol", "− 删除当前列"]] as const).map(([op, lbl]) => (
                  <Button key={op} size="sm" variant="ghost" onPress={() => { mutateRowCol(op); close(); }} className="justify-start h-7 px-2 text-[11.5px] w-full">{lbl}</Button>
                ))}
              </div>
            )}
          </Popover>
          <ToolbarButton isIconOnly tooltip="合并 / 取消合并单元格" onPress={toggleMerge}><Combine className="w-3.5 h-3.5" /></ToolbarButton>
        </ToolbarGroup>

        <ToolbarGroup ariaLabel="冻结排序筛选与图表">
          <ToolbarButton isActive={isFrozen} tooltip="冻结/取消冻结首行" onPress={() => { const s = workbookRef.current.sheets[sheetIndex]; if (!s) return; snapStruct(); s.frozenRows = s.frozenRows ? 0 : 1; bumpFull(); showToast(s.frozenRows ? "已冻结首行" : "已取消冻结"); }}>
            <PanelTop className="w-3.5 h-3.5" />冻结首行
          </ToolbarButton>
          <ToolbarButton isIconOnly tooltip="按当前列升序排列" onPress={() => sortActiveCol(true)}><ArrowDownAZ className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton isIconOnly tooltip="按当前列降序排列" onPress={() => sortActiveCol(false)}><ArrowUpZA className="w-3.5 h-3.5" /></ToolbarButton>
          <Popover placement="bottom start" offset={6} ariaLabel="按列筛选" dialogClassName="p-2.5 w-[224px]" trigger={<ToolbarButton isIconOnly isActive={Boolean(activeFilter?.excluded.size)} ariaLabel="按当前列筛选"><Filter className="w-3.5 h-3.5" /></ToolbarButton>}>
            {({ close }) => {
              const col = selection.activeCol, excluded = activeFilter?.col === col ? activeFilter.excluded : new Set<string>();
              const shown = distinctColVals.filter(([v]) => !filterSearch.trim() || v.toLowerCase().includes(filterSearch.trim().toLowerCase()));
              const toggleVal = (v: string) => { const n = new Set(excluded); if (n.has(v)) n.delete(v); else n.add(v); setActiveFilter(n.size ? { col, excluded: n } : null); };
              return (
                <div className="space-y-2 text-[12px]">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-mason-ink">筛选 {colToLetters(col)} 列</span>
                    <button type="button" onClick={() => { setActiveFilter(null); setFilterSearch(""); close(); }} className="text-[11px] text-sheet hover:underline cursor-pointer">清除筛选</button>
                  </div>
                  <Input size="sm" value={filterSearch} onChange={(e) => setFilterSearch(e.target.value)} placeholder="搜索筛选项…" className="h-7 text-[11.5px]" />
                  <div className="max-h-[168px] overflow-y-auto space-y-1 pr-1">
                    {!shown.length ? <div className="text-[11px] text-mason-muted py-2 text-center">无匹配项</div> : shown.map(([v, cnt]) => (
                      <div key={v} onClick={() => toggleVal(v)} className="flex items-center justify-between gap-2 px-1.5 py-1 rounded-mason-xs hover:bg-mason-hover cursor-pointer">
                        <div className="flex items-center gap-2 min-w-0">
                          <span onClick={(e) => e.stopPropagation()}><Checkbox aria-label={v} isSelected={!excluded.has(v)} onChange={() => toggleVal(v)} classNames={{ box: "size-3.5" }} /></span>
                          <span className="truncate text-mason-ink">{v}</span>
                        </div>
                        <span className="text-[10.5px] font-mason-mono text-mason-muted shrink-0">{cnt}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            }}
          </Popover>
          <ToolbarButton isIconOnly tooltip="从选区生成图表预览" onPress={openQuickChart}><BarChart3 className="w-3.5 h-3.5" /></ToolbarButton>
          <ToolbarButton tooltip="自适应当前列宽" onPress={() => gridRef.current?.autoFitColumn(selection.activeCol)}>自适应列宽</ToolbarButton>
        </ToolbarGroup>

        <div className="flex-1 min-w-2" />
        <ToolbarGroup ariaLabel="查找">
          <ToolbarButton isIconOnly isActive={showFind} tooltip="查找与替换" shortcut={["⌘", "F"]} onPress={() => setShowFind((v) => !v)}><Search className="w-3.5 h-3.5" /></ToolbarButton>
        </ToolbarGroup>
      </Toolbar>

      <AnimatePresence>
        {showFind && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 38, opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.14 }} className="px-3 border-b border-line bg-panel flex items-center gap-2 text-[12px] shrink-0 overflow-hidden">
            <Search className="w-3.5 h-3.5 text-ink-muted shrink-0" />
            <Input size="sm" value={findQuery} onChange={(e) => { setFindQuery(e.target.value); setFindCursor(0); }} onKeyDown={(e) => { if (e.key === "Enter") jumpMatch(e.shiftKey ? -1 : 1); if (e.key === "Escape") setShowFind(false); }} placeholder="查找单元格…" className="w-44 h-7 text-[12px]" autoFocus />
            <span className="text-[11px] font-mason-mono text-ink-muted tabular-nums w-12 text-center">{findMatches.length ? `${(findCursor % findMatches.length) + 1}/${findMatches.length}` : "0/0"}</span>
            <ToolbarButton isIconOnly size="xs" tooltip="上一个" onPress={() => jumpMatch(-1)}><ChevronUp className="w-3.5 h-3.5" /></ToolbarButton>
            <ToolbarButton isIconOnly size="xs" tooltip="下一个" onPress={() => jumpMatch(1)}><ChevronDown className="w-3.5 h-3.5" /></ToolbarButton>
            <Input size="sm" value={replaceQuery} onChange={(e) => setReplaceQuery(e.target.value)} placeholder="替换为…" className="w-40 h-7 text-[12px]" />
            <Button size="sm" variant="secondary" onPress={() => {
              const q = findQuery.trim(), sheet = workbookRef.current.sheets[sheetIndex]; if (!q || !sheet) return;
              const ups = Object.entries(sheet.cells).filter(([, cd]) => cd.raw.includes(q)).map(([k, cd]) => { const [r, c] = k.split(",").map(Number); return { r, c, raw: cd.raw.split(q).join(replaceQuery) }; });
              if (!ups.length) return showToast("未找到可替换内容");
              handleCellsMutate(ups); showToast(`已替换 ${ups.length} 个单元格`);
            }} className="h-7 text-[11.5px]">全部替换</Button>
            <button type="button" onClick={() => setShowFind(false)} className="lite-icon-btn w-7 h-7 ml-auto"><X className="w-3.5 h-3.5" /></button>
          </motion.div>
        )}
      </AnimatePresence>

      {hiddenRows && activeFilter && (
        <div className="h-7 px-3 border-b border-line bg-sheet/10 text-[11.5px] text-sheet flex items-center justify-between shrink-0">
          <span>已按 {colToLetters(activeFilter.col)} 列筛选（已隐藏 {hiddenRows.size} 行）</span>
          <button type="button" onClick={() => setActiveFilter(null)} className="font-medium hover:underline cursor-pointer">恢复全部</button>
        </div>
      )}

      <div className="h-9 px-2.5 border-b border-line bg-panel flex items-center gap-2 shrink-0">
        <div className="w-[68px] h-6 px-2 rounded-mason-xs mason-carved text-[12px] font-mason-mono font-medium text-mason-ink flex items-center justify-center tabular-nums shrink-0">{selection.address}</div>
        <div className="text-[12px] font-mason-mono italic text-mason-muted px-0.5 select-none">fx</div>
        <input
          type="text" value={formulaInput} onChange={(e) => setFormulaInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") { e.preventDefault(); handleCellsMutate([{ r: selection.activeRow, c: selection.activeCol, raw: formulaInput || null }]); gridRef.current?.focusGrid(); }
            else if (e.key === "Escape") { setFormulaInput(selection.rawValue); gridRef.current?.focusGrid(); }
          }}
          className="flex-1 h-6 px-2.5 rounded-mason-xs mason-carved text-[12.5px] font-mason-mono text-mason-ink focus:outline-none"
        />
        <Button size="sm" variant="secondary" onPress={() => { setShowAi(true); setPendingAiTask({ id: Date.now(), prompt: `当前选中区域 ${selection.address}。请结合表头和全表数据，为该单元格（或整列）编写准确的动态 Excel 公式，并用 setCells 动作让我一键写入（必要时顺便用 setStyles 设好格式）。` }); }} className="h-6 px-2 text-[11px] gap-1 shrink-0">
          <Calculator className="w-3 h-3" />公式
        </Button>
      </div>

      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <div className={`flex-1 min-w-0 flex flex-col transition-[margin] duration-200 ${showAi ? "mr-[332px]" : ""}`}>
          {loading ? <div className="flex-1 flex items-center justify-center text-[13px] text-ink-muted">正在解析工作簿…</div> : (
            <CanvasGrid
              ref={gridRef} workbookRef={workbookRef} evaluatorRef={evaluatorRef} sheetIndex={sheetIndex} version={version} isDark={isDark} hiddenRows={hiddenRows}
              onSelectionChange={handleSelectionChange}
              onCellsMutate={handleCellsMutate}
              onColumnResize={(c, w) => { const s = workbookRef.current.sheets[sheetIndex]; if (s) { s.colWidths[c] = w; setDirty(true); setVersion((v) => v + 1); } }}
            />
          )}
        </div>

        <AiSidebar
          isOpen={showAi} onClose={() => setShowAi(false)} mode="sheet" config={settings.ai}
          contextBadge={`${sheetNames[sheetIndex] ?? "Sheet1"} · ${selection.address}`} getContextPrompt={getAiContext} onOpenSettings={onOpenSettings}
          pendingTask={pendingAiTask} onClearPendingTask={() => setPendingAiTask(null)}
          onExecutePlan={executeAiPlan}
          onApplyFormula={(f) => { handleCellsMutate([{ r: selection.activeRow, c: selection.activeCol, raw: f }]); showToast(`已填入 ${f}`); }}
          onApplyTableData={(rows) => {
            const ups: Array<{ r: number; c: number; raw: string | null }> = [];
            rows.forEach((row, ri) => row.forEach((val, ci) => ups.push({ r: selection.activeRow + ri, c: selection.activeCol + ci, raw: val })));
            handleCellsMutate(ups); showToast(`已写入 ${rows.length} 行数据`);
          }}
        />
      </div>

      <footer className="h-9 px-2.5 border-t border-line bg-panel flex items-center justify-between gap-4 shrink-0">
        <Tabs variant="pill" size="sm" selectedKey={String(sheetIndex)} indicatorLayoutId="masonSheetTabPill" onSelectionChange={(key) => { const i = Number(key); if (!Number.isNaN(i) && renamingIdx === null) { setSheetIndex(i); setActiveFilter(null); gridRef.current?.setSelection(0, 0); } }} className="gap-0 min-w-0 max-w-full">
          <TabList
            aria-label="工作表切换" scrollable
            endContent={
              <ToolbarButton size="xs" isIconOnly tooltip="新增工作表" tooltipPlacement="top" onPress={() => {
                snapStruct();
                const ex = new Set(workbookRef.current.sheets.map((s) => s.name));
                let n = workbookRef.current.sheets.length + 1; while (ex.has(`Sheet${n}`)) n++;
                workbookRef.current.sheets.push({ id: `sheet-${Date.now()}`, name: `Sheet${n}`, cells: {}, colWidths: {}, rowHeights: {} });
                setSheetNames(workbookRef.current.sheets.map((s) => s.name)); setSheetIndex(workbookRef.current.sheets.length - 1); bumpFull();
              }}><Plus className="w-3.5 h-3.5" /></ToolbarButton>
            }
          >
            {sheetNames.map((name, idx) => (
              <Tab key={`${idx}-${name}`} id={String(idx)} className="group">
                <span className="inline-flex items-center gap-1.5" onDoubleClick={(e) => { e.stopPropagation(); setRenamingIdx(idx); setRenameDraft(name); }}>
                  {renamingIdx === idx ? (
                    <input
                      type="text" value={renameDraft} autoFocus onChange={(e) => setRenameDraft(e.target.value)} onClick={(e) => e.stopPropagation()}
                      onBlur={() => { const t = renameDraft.trim(); if (t) { snapStruct(); workbookRef.current.sheets[idx].name = t; setSheetNames(workbookRef.current.sheets.map((s) => s.name)); bumpFull(); } setRenamingIdx(null); }}
                      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setRenamingIdx(null); }}
                      className="w-20 bg-panel border border-mason-border rounded px-1 text-[11.5px] text-mason-ink focus:outline-none"
                    />
                  ) : <span>{name}</span>}
                  {sheetNames.length > 1 && renamingIdx !== idx && (
                    <span role="button" tabIndex={-1} onClick={(e) => { e.stopPropagation(); snapStruct(); workbookRef.current.sheets.splice(idx, 1); setSheetNames(workbookRef.current.sheets.map((s) => s.name)); setSheetIndex(Math.min(sheetIndex, workbookRef.current.sheets.length - 1)); bumpFull(); }} className="opacity-0 group-hover:opacity-100 hover:text-mason-rose cursor-pointer inline-flex items-center" title="删除此工作表">
                      <Trash2 className="w-3 h-3" />
                    </span>
                  )}
                </span>
              </Tab>
            ))}
          </TabList>
        </Tabs>

        <div className="flex items-center gap-3 text-[11px] text-ink-muted tabular-nums shrink-0">
          {selection.stats.numericCount > 1 && (
            <>
              <span>均值 <strong className="text-ink font-medium">{(Math.round(selection.stats.avg * 100) / 100).toLocaleString("zh-CN")}</strong></span>
              <span>计数 <strong className="text-ink font-medium">{selection.stats.count}</strong></span>
              <span>求和 <strong className="text-sheet font-semibold">{(Math.round(selection.stats.sum * 100) / 100).toLocaleString("zh-CN")}</strong></span>
            </>
          )}
        </div>
      </footer>

      <AnimatePresence>{chartData && <QuickChartModal data={chartData} isDark={isDark} onClose={() => setChartData(null)} />}</AnimatePresence>
    </div>
  );
}
