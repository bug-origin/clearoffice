import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { CellRange, LiteWorkbook, MergeRange, SheetSelectionInfo, SheetTab } from "@/types/sheet";
import { WorkbookEvaluator, cellKey, colToLetters, formatCoord, formatDisplayValue, shiftFormula } from "./formula";

export const MAX_ROWS = 100000;
export const MAX_COLS = 100;
const ROW_HDR_W = 48, COL_HDR_H = 26, DEF_COL_W = 108, DEF_ROW_H = 28, MIN_COL_W = 44, MAX_COL_W = 480;
const F_REG = '400 13px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
const F_BOLD = '600 13px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
const F_ITAL = 'italic 400 13px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
const F_BI = 'italic 600 13px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
const F_HDR = '500 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';

/** Sparse prefix-sum index: O(log K) offset & O(log N * log K) hit-test even with 50k hidden rows */
export class AxisIndex {
  private keys: Int32Array;
  private pref: Float64Array;
  constructor(private defSize: number, custom: Record<number, number>, hidden?: Set<number>) {
    const map = new Map<number, number>();
    for (const k in custom) map.set(Number(k), custom[k] - defSize);
    hidden?.forEach((r) => map.set(r, -defSize));
    const sorted = Array.from(map.keys()).sort((a, b) => a - b);
    this.keys = Int32Array.from(sorted);
    this.pref = new Float64Array(sorted.length);
    let acc = 0;
    for (let i = 0; i < sorted.length; i++) { acc += map.get(sorted[i])!; this.pref[i] = acc; }
  }
  offset(idx: number): number {
    let base = idx * this.defSize;
    const keys = this.keys;
    if (!keys.length) return base;
    let lo = 0, hi = keys.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (keys[mid] < idx) lo = mid + 1; else hi = mid; }
    return lo > 0 ? base + this.pref[lo - 1] : base;
  }
  findAt(worldPos: number, maxCount: number, _sizeOf?: (i: number) => number): number {
    const pos = Math.max(0, worldPos);
    const keys = this.keys, n = keys.length, d = this.defSize;
    if (!n) return Math.min(maxCount - 1, Math.floor(pos / d));
    let lo = 0, hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((keys[mid] + 1) * d + this.pref[mid] <= pos) lo = mid + 1;
      else hi = mid;
    }
    const startIdx = lo > 0 ? keys[lo - 1] + 1 : 0;
    const startY = startIdx * d + (lo > 0 ? this.pref[lo - 1] : 0);
    const idx = startIdx + Math.floor((pos - startY) / d);
    if (lo < n && idx >= keys[lo]) return Math.min(maxCount - 1, keys[lo]);
    return Math.min(maxCount - 1, idx);
  }
}

export interface CanvasGridHandle {
  redraw: () => void;
  getSelection: () => { activeRow: number; activeCol: number; range: CellRange };
  setSelection: (r: number, c: number) => void;
  autoFitColumn: (col: number) => void;
  focusGrid: () => void;
}

interface CanvasGridProps {
  workbookRef: React.MutableRefObject<LiteWorkbook>;
  evaluatorRef: React.MutableRefObject<WorkbookEvaluator>;
  sheetIndex: number;
  version: number;
  isDark: boolean;
  hiddenRows?: Set<number>;
  onSelectionChange: (info: SheetSelectionInfo) => void;
  onCellsMutate: (updates: Array<{ r: number; c: number; raw: string | null }>) => void;
  onColumnResize: (col: number, width: number) => void;
}

const normRange = (r1: number, c1: number, r2: number, c2: number): CellRange => ({
  r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2),
});

const estWidth = (s: string) => {
  let w = 0;
  for (let i = 0; i < s.length; i++) w += s.charCodeAt(i) > 255 ? 13.5 : 8;
  return w;
};

function darkColor(hex: string, isBg: boolean, cache: Map<string, string>): string {
  const hit = cache.get(hex);
  if (hit) return hit;
  const c = hex.trim().replace(/^#/, "");
  let res = hex;
  if (c.length === 6) {
    const r = parseInt(c.slice(0, 2), 16), g = parseInt(c.slice(2, 4), 16), b = parseInt(c.slice(4, 6), 16);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    if (isBg && lum > 0.72) res = `rgb(${Math.round(r * 0.22 + 12)},${Math.round(g * 0.24 + 14)},${Math.round(b * 0.26 + 18)})`;
    else if (!isBg && lum < 0.48) res = `rgb(${Math.min(255, Math.round(r + (255 - r) * 0.55))},${Math.min(255, Math.round(g + (255 - g) * 0.55))},${Math.min(255, Math.round(b + (255 - b) * 0.55))})`;
  }
  cache.set(hex, res);
  return res;
}

export const CanvasGrid = forwardRef<CanvasGridHandle, CanvasGridProps>(function CanvasGrid(
  { workbookRef, evaluatorRef, sheetIndex, version, isDark, hiddenRows, onSelectionChange, onCellsMutate, onColumnResize },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const editorInputRef = useRef<HTMLInputElement>(null);

  const stRef = useRef({
    scrollX: 0, scrollY: 0, targetScrollX: 0, targetScrollY: 0, scrollbarAlpha: 0, lastScrollTs: 0, lastFrameTs: 0,
    activeRow: 0, activeCol: 0, anchorRow: 0, anchorCol: 0, endRow: 0, endCol: 0,
    visSelX1: 0, visSelY1: 0, visSelX2: DEF_COL_W, visSelY2: DEF_ROW_H, visSelInit: false, glide: false,
    dragMode: "none" as "none" | "select" | "resizeCol" | "fill", resizeCol: -1, resizeStartX: 0, resizeStartW: 0,
    fillTarget: null as CellRange | null, viewportW: 900, viewportH: 600, rafId: 0,
  });

  const [editing, setEditing] = useState({ active: false, r: 0, c: 0, x: 0, y: 0, w: DEF_COL_W, h: DEF_ROW_H, value: "" });
  const editRef = useRef(editing);
  editRef.current = editing;
  const darkBgCache = useRef(new Map<string, string>());
  const darkTxtCache = useRef(new Map<string, string>());

  const onSelRef = useRef(onSelectionChange); onSelRef.current = onSelectionChange;
  const onMutRef = useRef(onCellsMutate); onMutRef.current = onCellsMutate;
  const onColResizeRef = useRef(onColumnResize); onColResizeRef.current = onColumnResize;
  const getSheet = useCallback((): SheetTab => workbookRef.current.sheets[sheetIndex] ?? workbookRef.current.sheets[0], [workbookRef, sheetIndex]);

  // Cached O(log K) geometry + O(1) merge lookup rebuilt ONLY on sheet/version/filter changes
  const geom = useMemo(() => {
    const sheet = getSheet();
    const rowIdx = new AxisIndex(DEF_ROW_H, sheet.rowHeights, hiddenRows);
    const colIdx = new AxisIndex(DEF_COL_W, sheet.colWidths);
    const mergeCovered = new Set<string>();
    const merges: MergeRange[] = sheet.merges ?? [];
    for (const m of merges) {
      for (let r = m.r1; r <= m.r2; r++) for (let c = m.c1; c <= m.c2; c++) mergeCovered.add(cellKey(r, c));
    }
    return { rowIdx, colIdx, merges, mergeCovered };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getSheet, version, hiddenRows]);
  const geomRef = useRef(geom);
  geomRef.current = geom;

  const getColW = useCallback((c: number) => getSheet().colWidths[c] ?? DEF_COL_W, [getSheet]);
  const getRowH = useCallback((r: number) => (hiddenRows?.has(r) ? 0 : getSheet().rowHeights[r] ?? DEF_ROW_H), [getSheet, hiddenRows]);
  const getColX = useCallback((c: number) => geomRef.current.colIdx.offset(c), []);
  const getRowY = useCallback((r: number) => geomRef.current.rowIdx.offset(r), []);
  const findColAtX = useCallback((wx: number) => geomRef.current.colIdx.findAt(wx, MAX_COLS, getColW), [getColW]);
  const findRowAtY = useCallback((wy: number) => geomRef.current.rowIdx.findAt(wy, MAX_ROWS, getRowH), [getRowH]);
  const getFrozenH = useCallback(() => { const fr = getSheet().frozenRows ?? 0; return fr > 0 ? getRowY(fr) : 0; }, [getSheet, getRowY]);

  const emitSelection = useCallback(() => {
    const st = stRef.current, sheet = getSheet(), ev = evaluatorRef.current;
    const range = normRange(st.anchorRow, st.anchorCol, st.endRow, st.endCol);
    const cell = sheet.cells[cellKey(st.activeRow, st.activeCol)];
    const evalRes = ev.evaluateCell(sheetIndex, st.activeRow, st.activeCol);
    let count = 0, numericCount = 0, sum = 0, min = Infinity, max = -Infinity;
    for (let r = range.r1; r <= Math.min(range.r2, range.r1 + 500); r++) {
      if (hiddenRows?.has(r)) continue;
      for (let c = range.c1; c <= Math.min(range.c2, range.c1 + 40); c++) {
        const cd = sheet.cells[cellKey(r, c)];
        if (!cd || !cd.raw) continue;
        count++;
        const v = ev.evaluateCell(sheetIndex, r, c).value;
        if (typeof v === "number" && Number.isFinite(v)) { numericCount++; sum += v; if (v < min) min = v; if (v > max) max = v; }
      }
    }
    onSelRef.current({
      activeRow: st.activeRow, activeCol: st.activeCol, range,
      address: range.r1 === range.r2 && range.c1 === range.c2 ? formatCoord(range.r1, range.c1) : `${formatCoord(range.r1, range.c1)}:${formatCoord(range.r2, range.c2)}`,
      rawValue: cell?.raw ?? "", displayValue: formatDisplayValue(evalRes, cell?.style), style: cell?.style ?? {},
      stats: { count, numericCount, sum, avg: numericCount ? sum / numericCount : 0, min: numericCount ? min : 0, max: numericCount ? max : 0 },
    });
  }, [evaluatorRef, getSheet, hiddenRows, sheetIndex]);

  const draw = useCallback((nowTs: number): boolean => {
    const canvas = canvasRef.current;
    if (!canvas) return false;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;

    const st = stRef.current, sheet = getSheet(), ev = evaluatorRef.current, g = geomRef.current;
    const dt = st.lastFrameTs > 0 ? Math.min(0.05, (nowTs - st.lastFrameTs) / 1000) : 0.016;
    st.lastFrameTs = nowTs;
    let more = false;

    const dx = st.targetScrollX - st.scrollX, dy = st.targetScrollY - st.scrollY;
    if (Math.abs(dx) > 0.35 || Math.abs(dy) > 0.35) {
      const f = 1 - Math.exp(-26 * dt);
      st.scrollX += dx * f; st.scrollY += dy * f; more = true;
    } else { st.scrollX = st.targetScrollX; st.scrollY = st.targetScrollY; }

    if (st.scrollbarAlpha > 0.01) {
      if (nowTs - st.lastScrollTs > 700) { st.scrollbarAlpha = Math.max(0, st.scrollbarAlpha - dt * 3.2); if (st.scrollbarAlpha > 0.01) more = true; }
      else more = true;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2), W = st.viewportW, H = st.viewportH;
    const tw = Math.floor(W * dpr), th = Math.floor(H * dpr);
    if (canvas.width !== tw || canvas.height !== th) { canvas.width = tw; canvas.height = th; }

    ctx.save(); ctx.scale(dpr, dpr);
    const bgCanvas = isDark ? "#13151A" : "#FFFFFF", bgHdr = isDark ? "#1A1D24" : "#F6F7F9", bgHdrAct = isDark ? "#232A35" : "#E5F3ED";
    const gridLine = isDark ? "#252932" : "#E8EAEE", hdrBdr = isDark ? "#2E3340" : "#DCDEE4";
    const ink = isDark ? "#EEF0F4" : "#14171A", inkMut = isDark ? "#8B93A3" : "#6E7781";
    const accent = isDark ? "#10B981" : "#0F8A5F", selFill = isDark ? "rgba(16,185,129,0.14)" : "rgba(15,138,95,0.09)";

    ctx.fillStyle = bgCanvas; ctx.fillRect(0, 0, W, H);
    const frozenRows = sheet.frozenRows ?? 0, frozenH = getFrozenH();

    const visCols: Array<{ c: number; x: number; w: number }> = [];
    for (let c = findColAtX(st.scrollX), x = ROW_HDR_W + getColX(c) - st.scrollX; c < MAX_COLS && x <= W; c++) {
      const w = getColW(c); visCols.push({ c, x, w }); x += w;
    }
    const visBody: Array<{ r: number; y: number; h: number }> = [];
    for (let r = Math.max(frozenRows, findRowAtY(st.scrollY + frozenH)), y = COL_HDR_H + getRowY(r) - st.scrollY; r < MAX_ROWS && y <= H; r++) {
      const h = getRowH(r); if (h > 0 && y + h > COL_HDR_H + frozenH) visBody.push({ r, y, h }); y += h;
    }
    const visFrozen: Array<{ r: number; y: number; h: number }> = [];
    for (let r = 0, fy = COL_HDR_H; r < frozenRows; r++) { const h = getRowH(r); visFrozen.push({ r, y: fy, h }); fy += h; }

    const sel = normRange(st.anchorRow, st.anchorCol, st.endRow, st.endCol);
    const tx1 = getColX(sel.c1), tx2 = getColX(sel.c2) + getColW(sel.c2), ty1 = getRowY(sel.r1), ty2 = getRowY(sel.r2) + getRowH(sel.r2);
    if (!st.visSelInit || !st.glide) {
      st.visSelX1 = tx1; st.visSelX2 = tx2; st.visSelY1 = ty1; st.visSelY2 = ty2; st.visSelInit = true;
    } else {
      const f = 1 - Math.exp(-34 * dt);
      st.visSelX1 += (tx1 - st.visSelX1) * f; st.visSelX2 += (tx2 - st.visSelX2) * f; st.visSelY1 += (ty1 - st.visSelY1) * f; st.visSelY2 += (ty2 - st.visSelY2) * f;
      if (Math.abs(tx1 - st.visSelX1) > 0.4 || Math.abs(ty1 - st.visSelY1) > 0.4 || Math.abs(tx2 - st.visSelX2) > 0.4 || Math.abs(ty2 - st.visSelY2) > 0.4) more = true;
      else { st.visSelX1 = tx1; st.visSelX2 = tx2; st.visSelY1 = ty1; st.visSelY2 = ty2; st.glide = false; }
    }

    const drawTextCell = (r: number, c: number, x: number, y: number, w: number, h: number, activeFontRef: { f: string }, forceClip: boolean) => {
      const cell = sheet.cells[cellKey(r, c)];
      if (!cell || !cell.raw) return;
      const { text, isNumeric, hasError } = ev.getDisplayValue(sheetIndex, r, c);
      if (!text) return;
      const s = cell.style;
      const want = s?.bold ? (s?.italic ? F_BI : F_BOLD) : s?.italic ? F_ITAL : F_REG;
      if (activeFontRef.f !== want) { ctx.font = want; activeFontRef.f = want; }
      ctx.fillStyle = hasError ? "#EF4444" : s?.color ? (isDark ? darkColor(s.color, false, darkTxtCache.current) : s.color) : ink;
      const align = s?.align ?? (isNumeric ? "right" : "left");
      const clip = forceClip || estWidth(text) > w - 14;
      if (clip) { ctx.save(); ctx.beginPath(); ctx.rect(x + 6, y + 1, Math.max(0, w - 12), Math.max(0, h - 2)); ctx.clip(); }
      const my = y + h * 0.5 + 0.5;
      ctx.textAlign = align;
      ctx.fillText(text, align === "right" ? x + w - 8 : align === "center" ? x + w * 0.5 : x + 8, my);
      if (clip) ctx.restore();
    };

    const drawBand = (rows: Array<{ r: number; y: number; h: number }>, clipTop: number, clipBot: number, isFrozen: boolean) => {
      ctx.save();
      ctx.beginPath(); ctx.rect(ROW_HDR_W, clipTop, W - ROW_HDR_W, Math.max(0, clipBot - clipTop)); ctx.clip();

      for (const { r, y, h } of rows) {
        for (const { c, x, w } of visCols) {
          const bg = sheet.cells[cellKey(r, c)]?.style?.bg;
          if (bg) { ctx.fillStyle = isDark ? darkColor(bg, true, darkBgCache.current) : bg; ctx.fillRect(x, y, w, h); }
          if (r >= sel.r1 && r <= sel.r2 && c >= sel.c1 && c <= sel.c2 && !(r === st.activeRow && c === st.activeCol)) {
            ctx.fillStyle = selFill; ctx.fillRect(x, y, w, h);
          }
        }
      }

      ctx.strokeStyle = gridLine; ctx.lineWidth = 1; ctx.beginPath();
      for (const col of visCols) { const px = Math.floor(col.x + col.w) + 0.5; ctx.moveTo(px, clipTop); ctx.lineTo(px, clipBot); }
      for (const row of rows) { const py = Math.floor(row.y + row.h) + 0.5; ctx.moveTo(ROW_HDR_W, py); ctx.lineTo(W, py); }
      ctx.stroke();

      const fontRef = { f: "" };
      ctx.textBaseline = "middle";
      for (const { r, y, h } of rows) {
        for (const { c, x, w } of visCols) {
          if (g.mergeCovered.size && g.mergeCovered.has(cellKey(r, c))) continue;
          drawTextCell(r, c, x, y, w, h, fontRef, false);
        }
      }

      for (const m of g.merges) {
        if (isFrozen ? m.r1 >= frozenRows : m.r2 < frozenRows) continue;
        const mx = ROW_HDR_W + getColX(m.c1) - st.scrollX, mw = getColX(m.c2) + getColW(m.c2) - getColX(m.c1);
        const my = (m.r1 < frozenRows ? COL_HDR_H + getRowY(m.r1) : COL_HDR_H + getRowY(m.r1) - st.scrollY);
        const mh = getRowY(m.r2) + getRowH(m.r2) - getRowY(m.r1);
        if (mx + mw < ROW_HDR_W || mx > W || my + mh < clipTop || my > clipBot || mh <= 0) continue;
        const bg = sheet.cells[cellKey(m.r1, m.c1)]?.style?.bg;
        ctx.fillStyle = bg ? (isDark ? darkColor(bg, true, darkBgCache.current) : bg) : bgCanvas;
        ctx.fillRect(mx + 0.5, my + 0.5, Math.max(0, mw - 1), Math.max(0, mh - 1));
        if (m.r1 <= sel.r2 && m.r2 >= sel.r1 && m.c1 <= sel.c2 && m.c2 >= sel.c1 && !(m.r1 === st.activeRow && m.c1 === st.activeCol)) {
          ctx.fillStyle = selFill; ctx.fillRect(mx + 0.5, my + 0.5, Math.max(0, mw - 1), Math.max(0, mh - 1));
        }
        ctx.strokeStyle = gridLine; ctx.lineWidth = 1; ctx.strokeRect(Math.floor(mx) + 0.5, Math.floor(my) + 0.5, mw, mh);
        drawTextCell(m.r1, m.c1, mx, my, mw, mh, fontRef, true);
      }

      const sx1 = ROW_HDR_W + st.visSelX1 - st.scrollX, sx2 = ROW_HDR_W + st.visSelX2 - st.scrollX;
      const sy1 = isFrozen ? COL_HDR_H + st.visSelY1 : COL_HDR_H + st.visSelY1 - st.scrollY;
      const sy2 = isFrozen ? COL_HDR_H + st.visSelY2 : COL_HDR_H + st.visSelY2 - st.scrollY;
      if ((isFrozen ? sel.r1 < frozenRows : sel.r2 >= frozenRows) && sy2 >= clipTop && sy1 <= clipBot) {
        ctx.strokeStyle = accent; ctx.lineWidth = 2;
        ctx.strokeRect(sx1 + 0.5, sy1 + 0.5, Math.max(0, sx2 - sx1 - 1), Math.max(0, sy2 - sy1 - 1));
        if (sel.r1 !== sel.r2 || sel.c1 !== sel.c2) {
          const ax = ROW_HDR_W + getColX(st.activeCol) - st.scrollX;
          const ay = st.activeRow < frozenRows ? COL_HDR_H + getRowY(st.activeRow) : COL_HDR_H + getRowY(st.activeRow) - st.scrollY;
          ctx.lineWidth = 1; ctx.strokeRect(ax + 1, ay + 1, getColW(st.activeCol) - 2, getRowH(st.activeRow) - 2);
        }
        ctx.fillStyle = accent; ctx.fillRect(sx2 - 4, sy2 - 4, 7, 7);
        ctx.strokeStyle = bgCanvas; ctx.lineWidth = 1.25; ctx.strokeRect(sx2 - 4, sy2 - 4, 7, 7);
      }

      if (st.dragMode === "fill" && st.fillTarget) {
        const ft = st.fillTarget;
        const fx1 = ROW_HDR_W + getColX(ft.c1) - st.scrollX, fx2 = ROW_HDR_W + getColX(ft.c2) + getColW(ft.c2) - st.scrollX;
        const fy1 = ft.r1 < frozenRows ? COL_HDR_H + getRowY(ft.r1) : COL_HDR_H + getRowY(ft.r1) - st.scrollY;
        const fy2 = (ft.r2 < frozenRows ? COL_HDR_H + getRowY(ft.r2) : COL_HDR_H + getRowY(ft.r2) - st.scrollY) + getRowH(ft.r2);
        ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = accent; ctx.lineWidth = 1.5;
        ctx.strokeRect(fx1 + 1, fy1 + 1, fx2 - fx1 - 2, fy2 - fy1 - 2); ctx.restore();
      }
      ctx.restore();
    };

    drawBand(visBody, COL_HDR_H + frozenH, H, false);
    if (frozenRows > 0) {
      ctx.fillStyle = bgCanvas; ctx.fillRect(ROW_HDR_W, COL_HDR_H, W - ROW_HDR_W, frozenH);
      drawBand(visFrozen, COL_HDR_H, COL_HDR_H + frozenH, true);
      ctx.strokeStyle = accent; ctx.globalAlpha = 0.32; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, COL_HDR_H + frozenH); ctx.lineTo(W, COL_HDR_H + frozenH); ctx.stroke(); ctx.globalAlpha = 1;
    }

    // Headers
    ctx.fillStyle = bgHdr; ctx.fillRect(ROW_HDR_W, 0, W - ROW_HDR_W, COL_HDR_H);
    ctx.font = F_HDR; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.strokeStyle = hdrBdr; ctx.lineWidth = 1;
    ctx.beginPath();
    for (const { c, x, w } of visCols) {
      const act = c >= sel.c1 && c <= sel.c2;
      if (act) { ctx.fillStyle = bgHdrAct; ctx.fillRect(x, 0, w, COL_HDR_H); }
      ctx.fillStyle = act ? accent : inkMut; ctx.fillText(colToLetters(c), x + w * 0.5, COL_HDR_H * 0.5 + 0.5);
      const px = Math.floor(x + w) + 0.5; ctx.moveTo(px, 0); ctx.lineTo(px, COL_HDR_H);
    }
    ctx.moveTo(0, COL_HDR_H - 0.5); ctx.lineTo(W, COL_HDR_H - 0.5); ctx.stroke();

    ctx.fillStyle = bgHdr; ctx.fillRect(0, COL_HDR_H, ROW_HDR_W, H - COL_HDR_H);
    ctx.beginPath();
    for (const { r, y, h } of [...visBody, ...visFrozen]) {
      const act = r >= sel.r1 && r <= sel.r2;
      if (act) { ctx.fillStyle = bgHdrAct; ctx.fillRect(0, y, ROW_HDR_W, h); }
      ctx.fillStyle = act ? accent : inkMut; ctx.fillText(String(r + 1), ROW_HDR_W * 0.5, y + h * 0.5 + 0.5);
      const py = Math.floor(y + h) + 0.5; ctx.moveTo(0, py); ctx.lineTo(ROW_HDR_W, py);
    }
    ctx.moveTo(ROW_HDR_W - 0.5, 0); ctx.lineTo(ROW_HDR_W - 0.5, H); ctx.stroke();
    ctx.fillStyle = bgHdr; ctx.fillRect(0, 0, ROW_HDR_W - 1, COL_HDR_H - 1);

    if (st.scrollbarAlpha > 0.01) {
      ctx.fillStyle = isDark ? `rgba(180,190,210,${(0.32 * st.scrollbarAlpha).toFixed(3)})` : `rgba(80,90,105,${(0.28 * st.scrollbarAlpha).toFixed(3)})`;
      const maxY = Math.max(1, getRowY(MAX_ROWS - 1) + DEF_ROW_H - (H - COL_HDR_H));
      const vH = Math.max(28, ((H - COL_HDR_H) / (maxY + H)) * (H - COL_HDR_H - 8));
      const vY = COL_HDR_H + 4 + (st.scrollY / maxY) * Math.max(1, H - COL_HDR_H - vH - 8);
      ctx.beginPath(); ctx.roundRect(W - 8, vY, 5, vH, 3); ctx.fill();
    }
    ctx.restore();
    return more;
  }, [evaluatorRef, findColAtX, findRowAtY, getColW, getColX, getFrozenH, getRowH, getRowY, getSheet, isDark, sheetIndex]);

  const drawRef = useRef(draw); drawRef.current = draw;
  const scheduleDraw = useCallback(() => {
    const st = stRef.current;
    if (st.rafId) return;
    const tick = (ts: number) => { st.rafId = 0; if (drawRef.current(ts) && !st.rafId) st.rafId = requestAnimationFrame(tick); };
    st.rafId = requestAnimationFrame(tick);
  }, []);

  useEffect(() => { scheduleDraw(); emitSelection(); }, [version, sheetIndex, isDark, hiddenRows, scheduleDraw, emitSelection]);

  useEffect(() => {
    const el = containerRef.current; if (!el) return;
    const sync = () => { if (el.clientWidth && el.clientHeight) { stRef.current.viewportW = el.clientWidth; stRef.current.viewportH = el.clientHeight; scheduleDraw(); } };
    sync();
    const ro = new ResizeObserver((e) => { stRef.current.viewportW = e[0].contentRect.width; stRef.current.viewportH = e[0].contentRect.height; scheduleDraw(); });
    ro.observe(el);
    return () => { ro.disconnect(); if (stRef.current.rafId) { cancelAnimationFrame(stRef.current.rafId); stRef.current.rafId = 0; } };
  }, [scheduleDraw]);

  const ensureVisible = useCallback((r: number, c: number, smooth = true) => {
    const st = stRef.current, fr = getSheet().frozenRows ?? 0, fH = getFrozenH();
    const cx = getColX(c), cw = getColW(c), visW = st.viewportW - ROW_HDR_W;
    let nx = st.targetScrollX, ny = st.targetScrollY;
    if (cx < nx) nx = cx; else if (cx + cw > nx + visW) nx = Math.max(0, cx + cw - visW + 16);
    if (r >= fr) {
      const ry = getRowY(r), rh = getRowH(r), visH = st.viewportH - COL_HDR_H;
      if (ry < ny + fH) ny = Math.max(0, ry - fH); else if (ry + rh > ny + visH) ny = Math.max(0, ry + rh - visH + 16);
    }
    st.targetScrollX = nx; st.targetScrollY = ny;
    if (!smooth) { st.scrollX = nx; st.scrollY = ny; }
  }, [getColW, getColX, getFrozenH, getRowH, getRowY, getSheet]);

  const openEditor = useCallback((r: number, c: number, override?: string) => {
    ensureVisible(r, c, false); stRef.current.glide = false; scheduleDraw();
    const st = stRef.current, fr = getSheet().frozenRows ?? 0;
    setEditing({
      active: true, r, c, x: ROW_HDR_W + getColX(c) - st.scrollX,
      y: r < fr ? COL_HDR_H + getRowY(r) : COL_HDR_H + getRowY(r) - st.scrollY,
      w: Math.max(getColW(c), 120), h: Math.max(DEF_ROW_H, getRowH(r)),
      value: override !== undefined ? override : (getSheet().cells[cellKey(r, c)]?.raw ?? ""),
    });
    requestAnimationFrame(() => { const inp = editorInputRef.current; if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } });
  }, [ensureVisible, getColW, getColX, getRowH, getRowY, getSheet, scheduleDraw]);

  const commitEditor = useCallback((move?: "down" | "up" | "right" | "left") => {
    const ed = editRef.current; if (!ed.active) return;
    setEditing((p) => ({ ...p, active: false }));
    if (ed.value !== (getSheet().cells[cellKey(ed.r, ed.c)]?.raw ?? "")) onMutRef.current([{ r: ed.r, c: ed.c, raw: ed.value || null }]);
    if (move) {
      const st = stRef.current;
      const nr = move === "down" ? Math.min(MAX_ROWS - 1, ed.r + 1) : move === "up" ? Math.max(0, ed.r - 1) : ed.r;
      const nc = move === "right" ? Math.min(MAX_COLS - 1, ed.c + 1) : move === "left" ? Math.max(0, ed.c - 1) : ed.c;
      st.activeRow = st.anchorRow = st.endRow = nr; st.activeCol = st.anchorCol = st.endCol = nc;
      st.glide = false; ensureVisible(nr, nc, true); scheduleDraw(); emitSelection();
    }
    containerRef.current?.focus();
  }, [emitSelection, ensureVisible, getSheet, scheduleDraw]);

  const autoFitColumn = useCallback((col: number) => {
    const ctx = canvasRef.current?.getContext("2d"); if (!ctx) return;
    ctx.font = F_BOLD;
    let maxW = 72;
    for (const key of Object.keys(getSheet().cells)) {
      const comma = key.indexOf(",");
      if (Number(key.slice(comma + 1)) !== col) continue;
      const w = ctx.measureText(evaluatorRef.current.getDisplayValue(sheetIndex, Number(key.slice(0, comma)), col).text).width + 24;
      if (w > maxW) maxW = w;
    }
    onColResizeRef.current(col, Math.min(MAX_COL_W, Math.max(MIN_COL_W, Math.ceil(maxW))));
  }, [evaluatorRef, getSheet, sheetIndex]);

  useImperativeHandle(ref, () => ({
    redraw: scheduleDraw,
    getSelection: () => { const st = stRef.current; return { activeRow: st.activeRow, activeCol: st.activeCol, range: normRange(st.anchorRow, st.anchorCol, st.endRow, st.endCol) }; },
    setSelection: (r: number, c: number) => {
      const st = stRef.current;
      st.activeRow = st.anchorRow = st.endRow = r; st.activeCol = st.anchorCol = st.endCol = c;
      st.glide = false; ensureVisible(r, c, true); scheduleDraw(); emitSelection();
    },
    autoFitColumn, focusGrid: () => containerRef.current?.focus(),
  }), [autoFitColumn, emitSelection, ensureVisible, scheduleDraw]);

  const hitTest = useCallback((clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect(); if (!rect) return null;
    const x = clientX - rect.left, y = clientY - rect.top, st = stRef.current, fr = getSheet().frozenRows ?? 0, fH = getFrozenH();
    if (y <= COL_HDR_H && x > ROW_HDR_W) {
      const wx = x - ROW_HDR_W + st.scrollX, col = findColAtX(wx);
      if (Math.abs(wx - (getColX(col) + getColW(col))) <= 5) return { zone: "colResize" as const, col };
      if (col > 0 && Math.abs(wx - getColX(col)) <= 5) return { zone: "colResize" as const, col: col - 1 };
      return { zone: "colHeader" as const, col };
    }
    if (x <= ROW_HDR_W && y > COL_HDR_H) return { zone: "rowHeader" as const, row: findRowAtY(y - COL_HDR_H < fH ? y - COL_HDR_H : y - COL_HDR_H + st.scrollY) };
    if (x > ROW_HDR_W && y > COL_HDR_H) {
      const sel = normRange(st.anchorRow, st.anchorCol, st.endRow, st.endCol);
      const sx2 = ROW_HDR_W + getColX(sel.c2) + getColW(sel.c2) - st.scrollX;
      const sy2 = (sel.r2 < fr ? COL_HDR_H + getRowY(sel.r2) : COL_HDR_H + getRowY(sel.r2) - st.scrollY) + getRowH(sel.r2);
      if (Math.abs(x - sx2) <= 7 && Math.abs(y - sy2) <= 7) return { zone: "fillHandle" as const };
      return { zone: "cell" as const, col: findColAtX(x - ROW_HDR_W + st.scrollX), row: findRowAtY(y - COL_HDR_H < fH ? y - COL_HDR_H : y - COL_HDR_H + st.scrollY) };
    }
    return null;
  }, [findColAtX, findRowAtY, getColW, getColX, getFrozenH, getRowH, getRowY, getSheet]);

  useEffect(() => {
    const el = containerRef.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault(); if (editRef.current.active) commitEditor();
      const st = stRef.current, mult = e.deltaMode === 1 ? 28 : e.deltaMode === 2 ? st.viewportH * 0.85 : 1;
      const dx = (e.shiftKey && Math.abs(e.deltaX) < 1 ? e.deltaY : e.deltaX) * mult;
      const dy = (e.shiftKey && Math.abs(e.deltaX) < 1 ? 0 : e.deltaY) * mult;
      const maxX = Math.max(0, getColX(MAX_COLS - 1) + DEF_COL_W - (st.viewportW - ROW_HDR_W));
      const maxY = Math.max(0, getRowY(MAX_ROWS - 1) + DEF_ROW_H - (st.viewportH - COL_HDR_H));
      st.targetScrollX = Math.min(maxX, Math.max(0, st.targetScrollX + dx));
      st.targetScrollY = Math.min(maxY, Math.max(0, st.targetScrollY + dy));
      if (e.deltaMode === 0) { st.scrollX = st.targetScrollX; st.scrollY = st.targetScrollY; }
      st.scrollbarAlpha = 1; st.lastScrollTs = performance.now(); scheduleDraw();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [commitEditor, getColX, getRowY, scheduleDraw]);

  useEffect(() => {
    const onUp = () => {
      const st = stRef.current;
      if (st.dragMode === "resizeCol") { const col = st.resizeCol; st.dragMode = "none"; onColResizeRef.current(col, getColW(col)); return; }
      if (st.dragMode === "select") { st.dragMode = "none"; emitSelection(); return; }
      if (st.dragMode === "fill" && st.fillTarget) {
        const src = normRange(st.anchorRow, st.anchorCol, st.endRow, st.endCol), dst = st.fillTarget;
        st.dragMode = "none"; st.fillTarget = null;
        const sheet = getSheet(), updates: Array<{ r: number; c: number; raw: string | null }> = [];
        const sR = src.r2 - src.r1 + 1, sC = src.c2 - src.c1 + 1;
        for (let r = dst.r1; r <= dst.r2; r++) for (let c = dst.c1; c <= dst.c2; c++) {
          if (r >= src.r1 && r <= src.r2 && c >= src.c1 && c <= src.c2) continue;
          const sr = src.r1 + (((r - src.r1) % sR) + sR) % sR, sc = src.c1 + (((c - src.c1) % sC) + sC) % sC;
          const base = sheet.cells[cellKey(sr, sc)]?.raw ?? ""; if (!base) continue;
          let nextVal = base;
          if (base.startsWith("=")) nextVal = shiftFormula(base, r - sr, c - sc);
          else if (sR >= 2 && sc === c && !Number.isNaN(Number(base))) {
            const v0 = Number(sheet.cells[cellKey(src.r1, sc)]?.raw), v1 = Number(sheet.cells[cellKey(src.r1 + 1, sc)]?.raw);
            if (!Number.isNaN(v0) && !Number.isNaN(v1)) nextVal = String(v0 + (v1 - v0) * (r - src.r1));
          }
          updates.push({ r, c, raw: nextVal });
        }
        if (updates.length) { st.anchorRow = dst.r1; st.anchorCol = dst.c1; st.endRow = dst.r2; st.endCol = dst.c2; st.glide = false; onMutRef.current(updates); }
        else scheduleDraw();
      }
    };
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, [emitSelection, getColW, getSheet, scheduleDraw]);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (editRef.current.active) commitEditor();
    containerRef.current?.focus();
    const hit = hitTest(e.clientX, e.clientY); if (!hit) return;
    const st = stRef.current;
    if (hit.zone === "colResize") { st.dragMode = "resizeCol"; st.resizeCol = hit.col; st.resizeStartX = e.clientX; st.resizeStartW = getColW(hit.col); return; }
    if (hit.zone === "fillHandle") { st.dragMode = "fill"; st.glide = false; st.fillTarget = normRange(st.anchorRow, st.anchorCol, st.endRow, st.endCol); scheduleDraw(); return; }
    if (hit.zone === "colHeader") { st.activeRow = st.anchorRow = 0; st.endRow = 200; st.activeCol = st.anchorCol = st.endCol = hit.col; st.glide = false; scheduleDraw(); emitSelection(); return; }
    if (hit.zone === "rowHeader") { st.activeRow = st.anchorRow = st.endRow = hit.row; st.activeCol = st.anchorCol = 0; st.endCol = 25; st.glide = false; scheduleDraw(); emitSelection(); return; }
    st.dragMode = "select";
    if (e.shiftKey) { st.endRow = hit.row; st.endCol = hit.col; st.glide = true; }
    else { const jumped = st.activeRow !== hit.row || st.activeCol !== hit.col; st.activeRow = st.anchorRow = st.endRow = hit.row; st.activeCol = st.anchorCol = st.endCol = hit.col; st.glide = jumped; }
    scheduleDraw(); emitSelection();
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const st = stRef.current;
    if (st.dragMode === "resizeCol") {
      getSheet().colWidths[st.resizeCol] = Math.min(MAX_COL_W, Math.max(MIN_COL_W, Math.round(st.resizeStartW + (e.clientX - st.resizeStartX))));
      geomRef.current = { ...geomRef.current, colIdx: new AxisIndex(DEF_COL_W, getSheet().colWidths) };
      st.glide = false; scheduleDraw(); return;
    }
    const hit = hitTest(e.clientX, e.clientY);
    if (st.dragMode === "select" && hit?.zone === "cell" && (st.endRow !== hit.row || st.endCol !== hit.col)) {
      st.endRow = hit.row; st.endCol = hit.col; st.glide = false; scheduleDraw(); return;
    }
    if (st.dragMode === "fill" && hit?.zone === "cell") {
      const b = normRange(st.anchorRow, st.anchorCol, st.endRow, st.endCol);
      st.fillTarget = normRange(Math.min(b.r1, hit.row), Math.min(b.c1, hit.col), Math.max(b.r2, hit.row), Math.max(b.c2, hit.col));
      scheduleDraw(); return;
    }
    if (containerRef.current) containerRef.current.style.cursor = hit?.zone === "colResize" ? "col-resize" : hit?.zone === "fillHandle" ? "crosshair" : "cell";
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (editRef.current.active) return;
    const st = stRef.current, mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    if (mod && (k === "c" || k === "x")) {
      e.preventDefault();
      const rng = normRange(st.anchorRow, st.anchorCol, st.endRow, st.endCol), sheet = getSheet(), lines: string[] = [], clears: Array<{ r: number; c: number; raw: string | null }> = [];
      for (let r = rng.r1; r <= rng.r2; r++) {
        const cols: string[] = [];
        for (let c = rng.c1; c <= rng.c2; c++) { cols.push(sheet.cells[cellKey(r, c)]?.raw ?? ""); if (k === "x") clears.push({ r, c, raw: null }); }
        lines.push(cols.join("\t"));
      }
      navigator.clipboard?.writeText(lines.join("\n"));
      if (clears.length) onCellsMutate(clears);
      return;
    }
    if (mod && k === "v") {
      e.preventDefault();
      navigator.clipboard?.readText().then((txt) => {
        if (!txt) return;
        const rows = txt.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
        const updates: Array<{ r: number; c: number; raw: string | null }> = [];
        rows.forEach((line, ri) => line.split("\t").forEach((val, ci) => updates.push({ r: Math.min(MAX_ROWS - 1, st.activeRow + ri), c: Math.min(MAX_COLS - 1, st.activeCol + ci), raw: val || null })));
        if (updates.length) {
          st.anchorRow = st.activeRow; st.anchorCol = st.activeCol;
          st.endRow = Math.min(MAX_ROWS - 1, st.activeRow + rows.length - 1);
          st.endCol = Math.min(MAX_COLS - 1, st.activeCol + (rows[0]?.split("\t").length ?? 1) - 1);
          st.glide = false; onCellsMutate(updates);
        }
      });
      return;
    }
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault(); st.glide = false;
      const dr = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0, dc = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (e.shiftKey) { st.endRow = Math.min(MAX_ROWS - 1, Math.max(0, st.endRow + dr)); st.endCol = Math.min(MAX_COLS - 1, Math.max(0, st.endCol + dc)); ensureVisible(st.endRow, st.endCol, true); }
      else { st.activeRow = st.anchorRow = st.endRow = Math.min(MAX_ROWS - 1, Math.max(0, st.activeRow + dr)); st.activeCol = st.anchorCol = st.endCol = Math.min(MAX_COLS - 1, Math.max(0, st.activeCol + dc)); ensureVisible(st.activeRow, st.activeCol, true); }
      scheduleDraw(); emitSelection(); return;
    }
    if (e.key === "Tab") { e.preventDefault(); st.glide = false; const nc = Math.min(MAX_COLS - 1, Math.max(0, st.activeCol + (e.shiftKey ? -1 : 1))); st.activeCol = st.anchorCol = st.endCol = nc; ensureVisible(st.activeRow, nc, true); scheduleDraw(); emitSelection(); return; }
    if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); openEditor(st.activeRow, st.activeCol); return; }
    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      const rng = normRange(st.anchorRow, st.anchorCol, st.endRow, st.endCol), updates: Array<{ r: number; c: number; raw: string | null }> = [];
      for (let r = rng.r1; r <= rng.r2; r++) for (let c = rng.c1; c <= rng.c2; c++) if (getSheet().cells[cellKey(r, c)]) updates.push({ r, c, raw: null });
      if (updates.length) onCellsMutate(updates);
      return;
    }
    if (!mod && !e.altKey && e.key.length === 1) { e.preventDefault(); openEditor(st.activeRow, st.activeCol, e.key); }
  };

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onDoubleClick={(e) => { const h = hitTest(e.clientX, e.clientY); if (h?.zone === "colResize") autoFitColumn(h.col); else if (h?.zone === "cell") openEditor(h.row, h.col); }}
      onKeyDown={handleKeyDown}
      className="relative flex-1 min-h-0 w-full overflow-hidden focus:outline-none select-none"
      style={{ contain: "strict" }}
    >
      <canvas ref={canvasRef} className="block w-full h-full" />
      {editing.active && (
        <input
          ref={editorInputRef}
          type="text"
          value={editing.value}
          onChange={(e) => setEditing((p) => ({ ...p, value: e.target.value }))}
          onBlur={() => commitEditor()}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") { e.preventDefault(); commitEditor(e.shiftKey ? "up" : "down"); }
            else if (e.key === "Tab") { e.preventDefault(); commitEditor(e.shiftKey ? "left" : "right"); }
            else if (e.key === "Escape") { e.preventDefault(); setEditing((p) => ({ ...p, active: false })); containerRef.current?.focus(); }
          }}
          style={{ transform: `translate3d(${editing.x}px, ${editing.y}px, 0)`, minWidth: editing.w, height: editing.h }}
          className="absolute left-0 top-0 z-20 px-2 text-[13px] bg-panel text-ink border-2 border-sheet shadow-md focus:outline-none font-sans"
        />
      )}
    </div>
  );
});
