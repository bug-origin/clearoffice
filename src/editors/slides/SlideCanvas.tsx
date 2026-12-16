import { memo, useCallback, useEffect, useRef, useState } from "react";
import { isDarkColor, type LiteSlide, type SlideElement, type SlideShapeElement, type SlideTableElement, type SlideTextElement } from "@/types/slides";
import { useI18n } from "@/i18n";

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
const HANDLES: Array<{ k: ResizeHandle; cls: string; cur: string }> = [
  { k: "nw", cls: "-top-1.5 -left-1.5", cur: "nwse-resize" }, { k: "n", cls: "-top-1.5 left-1/2 -translate-x-1/2", cur: "ns-resize" },
  { k: "ne", cls: "-top-1.5 -right-1.5", cur: "nesw-resize" }, { k: "e", cls: "top-1/2 -right-1.5 -translate-y-1/2", cur: "ew-resize" },
  { k: "se", cls: "-bottom-1.5 -right-1.5", cur: "nwse-resize" }, { k: "s", cls: "-bottom-1.5 left-1/2 -translate-x-1/2", cur: "ns-resize" },
  { k: "sw", cls: "-bottom-1.5 -left-1.5", cur: "nesw-resize" }, { k: "w", cls: "top-1/2 -left-1.5 -translate-y-1/2", cur: "ew-resize" },
];

interface SlideStageProps {
  slide: LiteSlide; width: number; height: number; scale: number; interactive?: boolean;
  selectedIds?: string[]; editingId?: string | null;
  onSelectIds?: (ids: string[]) => void; onStartEdit?: (id: string) => void; onEndEdit?: () => void;
  onUpdateElement?: (id: string, patch: Partial<SlideElement>, commitHistory?: boolean) => void;
  onCommitElements?: (nextElements: SlideElement[]) => void;
  className?: string;
}

function renderText(el: SlideTextElement, ink: string) {
  const lines = el.text.split("\n");
  const justify = el.valign === "middle" ? "justify-center" : el.valign === "bottom" ? "justify-end" : "justify-start";
  return (
    <div className={`w-full h-full flex flex-col ${justify} overflow-hidden`} style={{
      padding: el.fill || el.stroke ? "14px 16px" : "6px 8px", fontSize: `${el.fontSize ?? 18}px`,
      fontWeight: el.bold ? 700 : 400, fontStyle: el.italic ? "italic" : "normal", textDecoration: el.underline ? "underline" : "none",
      color: el.color || ink, textAlign: el.align ?? "left", lineHeight: 1.38, whiteSpace: "pre-wrap", wordBreak: "break-word",
    }}>
      {el.bullet ? (
        <ul className="m-0 p-0 list-none space-y-1.5">
          {lines.map((line, i) => <li key={i} className="flex items-start gap-2">{line.trim() && <span className="shrink-0 opacity-75 select-none">•</span>}<span className="flex-1">{line || "\u00A0"}</span></li>)}
        </ul>
      ) : lines.map((line, i) => <div key={i} style={{ minHeight: "1.2em" }}>{line || "\u00A0"}</div>)}
    </div>
  );
}

function renderShape(el: SlideShapeElement, ink: string) {
  const fill = el.fill && el.fill !== "transparent" ? el.fill : "none";
  const stroke = el.stroke && el.stroke !== "transparent" ? el.stroke : "none";
  const sw = Math.max(1, el.strokeWidth ?? 2);
  if (el.shapeKind === "line") return <div className="w-full h-full flex items-center"><div className="w-full rounded-full" style={{ height: `${sw}px`, backgroundColor: stroke === "none" ? "#64748B" : stroke }} /></div>;
  if (el.shapeKind === "rightArrow" || el.shapeKind === "triangle") {
    return (
      <div className="w-full h-full relative flex items-center justify-center">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full overflow-visible">
          <polygon points={el.shapeKind === "rightArrow" ? "2,28 62,28 62,6 98,50 62,94 62,72 2,72" : "50,4 96,94 4,94"} fill={fill} stroke={stroke} strokeWidth={stroke === "none" ? 0 : sw * 1.4} vectorEffect="non-scaling-stroke" />
        </svg>
        {el.text && <span className="relative z-10 px-3 text-center leading-snug" style={{ color: el.color || ink, fontSize: `${el.fontSize ?? 15}px`, fontWeight: el.bold ? 700 : 500, fontStyle: el.italic ? "italic" : "normal" }}>{el.text}</span>}
      </div>
    );
  }
  return (
    <div className="w-full h-full flex items-center justify-center px-3 py-2 overflow-hidden" style={{
      backgroundColor: fill === "none" ? "transparent" : fill, border: stroke === "none" ? "none" : `${sw}px solid ${stroke}`,
      borderRadius: el.shapeKind === "ellipse" ? "9999px" : el.shapeKind === "roundRect" ? "14px" : "2px",
      color: el.color || ink, fontSize: `${el.fontSize ?? 16}px`, fontWeight: el.bold ? 700 : 500,
      fontStyle: el.italic ? "italic" : "normal", textAlign: el.align ?? "center", lineHeight: 1.3, whiteSpace: "pre-wrap", wordBreak: "break-word",
    }}>{el.text || null}</div>
  );
}

function SlideTable({ el, ink, border, interactive, selected, onCell }: { el: SlideTableElement; ink: string; border: string; interactive: boolean; selected: boolean; onCell?: (r: number, c: number, v: string) => void }) {
  const [edit, setEdit] = useState<{ r: number; c: number } | null>(null);
  useEffect(() => { if (!selected) setEdit(null); }, [selected]);
  const bc = el.borderColor || border, tc = el.textColor || ink, hbg = el.headerBg || "rgba(217,119,6,0.12)", hdr = el.headerRow ?? true;
  return (
    <div className="w-full h-full overflow-hidden rounded-[6px]" style={{ border: `1px solid ${bc}` }}>
      <table className="w-full h-full border-collapse table-fixed" style={{ fontSize: `${el.fontSize ?? 14}px`, color: tc }}>
        <tbody>
          {el.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => {
                const isHdr = hdr && r === 0, isEd = edit?.r === r && edit?.c === c;
                return (
                  <td key={c} onDoubleClick={(e) => { if (interactive) { e.stopPropagation(); setEdit({ r, c }); } }} style={{ border: `1px solid ${bc}`, backgroundColor: isHdr ? hbg : "transparent", fontWeight: isHdr ? 600 : 400, padding: "6px 10px", verticalAlign: "middle", overflow: "hidden" }}>
                    {isEd ? (
                      <input autoFocus value={cell} onPointerDown={(e) => e.stopPropagation()} onChange={(e) => onCell?.(r, c, e.target.value)} onBlur={() => setEdit(null)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" || e.key === "Escape") setEdit(null); }} className="w-full bg-transparent outline-none" style={{ color: tc, fontSize: `${el.fontSize ?? 14}px`, fontWeight: isHdr ? 600 : 400 }} />
                    ) : <span className="block truncate">{cell || "\u00A0"}</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const SlideStage = memo(function SlideStage({
  slide, width, height, scale, interactive = false, selectedIds = [], editingId = null,
  onSelectIds, onStartEdit, onEndEdit, onUpdateElement, onCommitElements, className = "",
}: SlideStageProps) {
  const { t } = useI18n();
  const bg = slide.background || "#FFFFFF", dark = isDarkColor(bg);
  const ink = dark ? "#F8FAFC" : "#14171A", border = dark ? "#334155" : "#CBD5E1";

  const stageRef = useRef<HTMLDivElement>(null);
  const nodeMapRef = useRef(new Map<string, HTMLDivElement>());
  const [guides, setGuides] = useState<Array<{ o: "v" | "h"; p: number }>>([]);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);

  // Zero-React-rerender GPU compositor drag/resize/rotate state (commits ONCE on pointerup = 100x fewer React renders!)
  const dragRef = useRef<{
    kind: "move" | "resize" | "rotate" | "marquee";
    handle?: ResizeHandle; id?: string;
    origins?: Record<string, { x: number; y: number; rot?: number }>;
    bbox?: { x: number; y: number; w: number; h: number };
    lastDx: number; lastDy: number; lastBox?: { x: number; y: number; w: number; h: number }; lastRot?: number;
    sx: number; sy: number; sl: number; st: number; ox: number; oy: number; ow: number; oh: number; cx: number; cy: number;
    moved: boolean;
  } | null>(null);

  const slideRef = useRef(slide); slideRef.current = slide;
  const selRef = useRef(selectedIds); selRef.current = selectedIds;

  const startMove = useCallback((e: React.PointerEvent, el: SlideElement) => {
    if (!interactive || editingId === el.id) return;
    e.stopPropagation();
    let ids: string[];
    if (e.shiftKey) { ids = selRef.current.includes(el.id) ? selRef.current.filter((i) => i !== el.id) : [...selRef.current, el.id]; onSelectIds?.(ids); return; }
    if (selRef.current.includes(el.id)) ids = selRef.current; else { ids = [el.id]; onSelectIds?.(ids); }
    if (editingId && editingId !== el.id) onEndEdit?.();

    const origins: Record<string, { x: number; y: number; rot?: number }> = {};
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const item of slideRef.current.elements) if (ids.includes(item.id)) {
      origins[item.id] = { x: item.x, y: item.y, rot: item.rotation };
      minX = Math.min(minX, item.x); minY = Math.min(minY, item.y); maxX = Math.max(maxX, item.x + item.w); maxY = Math.max(maxY, item.y + item.h);
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { kind: "move", id: el.id, origins, bbox: { x: minX, y: minY, w: maxX - minX, h: maxY - minY }, lastDx: 0, lastDy: 0, sx: e.clientX, sy: e.clientY, sl: 0, st: 0, ox: el.x, oy: el.y, ow: el.w, oh: el.h, cx: 0, cy: 0, moved: false };
  }, [interactive, editingId, onSelectIds, onEndEdit]);

  const startResize = useCallback((e: React.PointerEvent, el: SlideElement, handle: ResizeHandle) => {
    if (!interactive) return;
    e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { kind: "resize", handle, id: el.id, lastDx: 0, lastDy: 0, sx: e.clientX, sy: e.clientY, sl: 0, st: 0, ox: el.x, oy: el.y, ow: el.w, oh: el.h, cx: 0, cy: 0, moved: false };
  }, [interactive]);

  const startRotate = useCallback((e: React.PointerEvent, el: SlideElement) => {
    if (!interactive) return;
    e.stopPropagation();
    const rect = stageRef.current?.getBoundingClientRect(); if (!rect) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { kind: "rotate", id: el.id, lastDx: 0, lastDy: 0, sx: e.clientX, sy: e.clientY, sl: 0, st: 0, ox: el.x, oy: el.y, ow: el.w, oh: el.h, cx: rect.left + (el.x + el.w / 2) * scale, cy: rect.top + (el.y + el.h / 2) * scale, moved: false };
  }, [interactive, scale]);

  const startMarquee = useCallback((e: React.PointerEvent) => {
    if (!interactive) return;
    const rect = stageRef.current?.getBoundingClientRect(); if (!rect) return;
    onSelectIds?.([]); onEndEdit?.();
    const x = (e.clientX - rect.left) / scale, y = (e.clientY - rect.top) / scale;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { kind: "marquee", lastDx: 0, lastDy: 0, sx: e.clientX, sy: e.clientY, sl: rect.left, st: rect.top, ox: x, oy: y, ow: 0, oh: 0, cx: 0, cy: 0, moved: false };
    setMarquee({ x1: x, y1: y, x2: x, y2: y });
  }, [interactive, scale, onSelectIds, onEndEdit]);

  const onMove = useCallback((e: React.PointerEvent) => {
    const d = dragRef.current; if (!d) return;
    if (d.kind === "marquee") {
      const cx = (e.clientX - d.sl) / scale, cy = (e.clientY - d.st) / scale;
      if (Math.abs(cx - d.ox) > 3 || Math.abs(cy - d.oy) > 3) d.moved = true;
      const box = { x1: Math.min(d.ox, cx), y1: Math.min(d.oy, cy), x2: Math.max(d.ox, cx), y2: Math.max(d.oy, cy) };
      setMarquee(box);
      if (d.moved) onSelectIds?.(slideRef.current.elements.filter((el) => el.x < box.x2 && el.x + el.w > box.x1 && el.y < box.y2 && el.y + el.h > box.y1).map((el) => el.id));
      return;
    }
    if (d.kind === "rotate" && d.id) {
      d.moved = true;
      let deg = (Math.atan2(e.clientY - d.cy, e.clientX - d.cx) * 180) / Math.PI + 90;
      if (deg < 0) deg += 360;
      deg = e.shiftKey ? Math.round(deg / 15) * 15 : Math.round(([0, 90, 180, 270, 360].find((c) => Math.abs(deg - c) <= 3) ?? deg) % 360);
      d.lastRot = deg;
      const node = nodeMapRef.current.get(d.id);
      if (node) node.style.transform = deg ? `rotate(${deg}deg)` : "";
      return;
    }
    const dx = (e.clientX - d.sx) / scale, dy = (e.clientY - d.sy) / scale;
    if (Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5) d.moved = true;
    if (!d.moved) return;

    if (d.kind === "move" && d.origins && d.bbox) {
      let adx = dx, ady = dy;
      const { x: bx, y: by, w: bw, h: bh } = d.bbox, nx = bx + dx, ny = by + dy;
      const xT = [width / 2, 60, width - 60], yT = [height / 2, 44, height - 44];
      for (const o of slideRef.current.elements) if (!d.origins[o.id]) { xT.push(o.x, o.x + o.w / 2, o.x + o.w); yT.push(o.y, o.y + o.h / 2, o.y + o.h); }
      const g: Array<{ o: "v" | "h"; p: number }> = [];
      for (const t of xT) {
        if (Math.abs(nx + bw / 2 - t) <= 6) { adx = t - bw / 2 - bx; g.push({ o: "v", p: t }); break; }
        if (Math.abs(nx - t) <= 6) { adx = t - bx; g.push({ o: "v", p: t }); break; }
        if (Math.abs(nx + bw - t) <= 6) { adx = t - bw - bx; g.push({ o: "v", p: t }); break; }
      }
      for (const t of yT) {
        if (Math.abs(ny + bh / 2 - t) <= 6) { ady = t - bh / 2 - by; g.push({ o: "h", p: t }); break; }
        if (Math.abs(ny - t) <= 6) { ady = t - by; g.push({ o: "h", p: t }); break; }
        if (Math.abs(ny + bh - t) <= 6) { ady = t - bh - by; g.push({ o: "h", p: t }); break; }
      }
      d.lastDx = Math.round(adx); d.lastDy = Math.round(ady);
      // Pure GPU transform update: 0 React re-renders during drag!
      for (const [id, orig] of Object.entries(d.origins)) {
        const node = nodeMapRef.current.get(id);
        if (node) node.style.transform = `translate3d(${d.lastDx}px, ${d.lastDy}px, 0)${orig.rot ? ` rotate(${orig.rot}deg)` : ""}`;
      }
      setGuides((prev) => (prev.length === g.length && prev.every((p, i) => p.o === g[i].o && p.p === g[i].p) ? prev : g));
    } else if (d.kind === "resize" && d.handle && d.id) {
      let nx = d.ox, ny = d.oy, nw = d.ow, nh = d.oh;
      if (d.handle.includes("e")) nw = Math.max(28, d.ow + dx);
      if (d.handle.includes("s")) nh = Math.max(14, d.oh + dy);
      if (d.handle.includes("w")) { const cd = Math.min(dx, d.ow - 28); nx = d.ox + cd; nw = d.ow - cd; }
      if (d.handle.includes("n")) { const cd = Math.min(dy, d.oh - 14); ny = d.oy + cd; nh = d.oh - cd; }
      d.lastBox = { x: Math.round(nx), y: Math.round(ny), w: Math.round(nw), h: Math.round(nh) };
      const node = nodeMapRef.current.get(d.id);
      if (node) { node.style.left = `${d.lastBox.x}px`; node.style.top = `${d.lastBox.y}px`; node.style.width = `${d.lastBox.w}px`; node.style.height = `${d.lastBox.h}px`; }
    }
  }, [scale, width, height, onSelectIds]);

  const onUp = useCallback(() => {
    const d = dragRef.current; if (!d) return;
    dragRef.current = null; setGuides([]); setMarquee(null);
    if (!d.moved || d.kind === "marquee") return;
    if (d.kind === "move" && d.origins) {
      for (const [id, orig] of Object.entries(d.origins)) {
        const node = nodeMapRef.current.get(id);
        if (node) node.style.transform = orig.rot ? `rotate(${orig.rot}deg)` : "";
      }
      onCommitElements?.(slideRef.current.elements.map((el) => (d.origins![el.id] ? { ...el, x: el.x + d.lastDx, y: el.y + d.lastDy } : el)));
    } else if (d.kind === "resize" && d.id && d.lastBox) {
      onCommitElements?.(slideRef.current.elements.map((el) => (el.id === d.id ? { ...el, ...d.lastBox } : el)));
    } else if (d.kind === "rotate" && d.id && d.lastRot !== undefined) {
      onCommitElements?.(slideRef.current.elements.map((el) => (el.id === d.id ? { ...el, rotation: d.lastRot || undefined } : el)));
    }
  }, [onCommitElements]);

  return (
    <div ref={stageRef} className={`relative overflow-hidden ${className}`} style={{ width: `${width * scale}px`, height: `${height * scale}px` }} onPointerDown={startMarquee} onPointerMove={onMove} onPointerUp={onUp}>
      <div className="origin-top-left relative select-none" style={{ width: `${width}px`, height: `${height}px`, transform: `scale(${scale})`, backgroundColor: bg }}>
        {slide.elements.map((el) => {
          const isSel = interactive && selectedIds.includes(el.id), isSole = isSel && selectedIds.length === 1, isEd = interactive && editingId === el.id;
          return (
            <div
              key={el.id}
              ref={(node) => { if (node) nodeMapRef.current.set(el.id, node); else nodeMapRef.current.delete(el.id); }}
              onPointerDown={(e) => startMove(e, el)} onPointerMove={onMove} onPointerUp={onUp}
              onDoubleClick={(e) => { if (interactive && (el.type === "text" || (el.type === "shape" && el.shapeKind !== "line"))) { e.stopPropagation(); onSelectIds?.([el.id]); onStartEdit?.(el.id); } }}
              style={{
                position: "absolute", left: `${el.x}px`, top: `${el.y}px`, width: `${el.w}px`, height: `${el.h}px`,
                transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined, cursor: interactive ? (isEd ? "text" : "move") : "default",
                backgroundColor: el.type === "text" && el.fill && el.fill !== "transparent" ? el.fill : undefined,
                border: el.type === "text" && el.stroke && el.stroke !== "transparent" ? `1.5px solid ${el.stroke}` : undefined,
                borderRadius: el.type === "text" && el.borderRadius ? `${el.borderRadius}px` : undefined,
              }}
              className={isSel ? "outline-[2px] outline-slides outline-offset-[1px]" : interactive ? "hover:outline-[1px] hover:outline-slides/45" : ""}
            >
              {el.type === "text" && (isEd ? (
                <textarea autoFocus value={el.text} onPointerDown={(e) => e.stopPropagation()} onChange={(e) => onUpdateElement?.(el.id, { text: e.target.value }, false)} onBlur={() => onEndEdit?.()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") onEndEdit?.(); }} className="w-full h-full bg-transparent resize-none outline-none" style={{ padding: el.fill || el.stroke ? "14px 16px" : "6px 8px", fontSize: `${el.fontSize ?? 18}px`, fontWeight: el.bold ? 700 : 400, fontStyle: el.italic ? "italic" : "normal", textDecoration: el.underline ? "underline" : "none", color: el.color || ink, textAlign: el.align ?? "left", lineHeight: 1.38 }} />
              ) : renderText(el, ink))}

              {el.type === "shape" && (isEd && el.shapeKind !== "line" ? (
                <div className="w-full h-full flex items-center justify-center px-3 py-2" style={{ backgroundColor: el.shapeKind !== "rightArrow" && el.shapeKind !== "triangle" && el.fill && el.fill !== "transparent" ? el.fill : "transparent", border: el.shapeKind !== "rightArrow" && el.shapeKind !== "triangle" && el.stroke && el.stroke !== "transparent" ? `${el.strokeWidth ?? 2}px solid ${el.stroke}` : "none", borderRadius: el.shapeKind === "ellipse" ? "9999px" : el.shapeKind === "roundRect" ? "14px" : "2px" }}>
                  <textarea autoFocus value={el.text ?? ""} onPointerDown={(e) => e.stopPropagation()} onChange={(e) => onUpdateElement?.(el.id, { text: e.target.value }, false)} onBlur={() => onEndEdit?.()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") onEndEdit?.(); }} className="w-full bg-transparent resize-none outline-none text-center" style={{ color: el.color || ink, fontSize: `${el.fontSize ?? 16}px`, fontWeight: el.bold ? 700 : 500, fontStyle: el.italic ? "italic" : "normal", lineHeight: 1.3 }} />
                </div>
              ) : renderShape(el, ink))}

              {el.type === "image" && <img src={el.dataUrl} alt={el.alt ?? t("slides.imageAlt")} draggable={false} className="w-full h-full object-cover block" style={{ borderRadius: el.borderRadius ? `${el.borderRadius}px` : undefined }} />}

              {el.type === "table" && <SlideTable el={el} ink={ink} border={border} interactive={interactive} selected={isSel} onCell={(r, c, v) => onUpdateElement?.(el.id, { rows: el.rows.map((row, ri) => (ri === r ? row.map((cell, ci) => (ci === c ? v : cell)) : row)) }, true)} />}

              {isSole && !isEd && (
                <>
                  <div onPointerDown={(e) => startRotate(e, el)} onPointerMove={onMove} onPointerUp={onUp} title={t("slides.rotateHint")} className="absolute -top-7 left-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white border-[2px] border-slides shadow-sm cursor-grab active:cursor-grabbing z-20">
                    <div className="absolute top-full left-1/2 -translate-x-1/2 w-[1.5px] h-4 bg-slides pointer-events-none" />
                  </div>
                  {HANDLES.map((h) => <div key={h.k} onPointerDown={(e) => startResize(e, el, h.k)} onPointerMove={onMove} onPointerUp={onUp} style={{ cursor: h.cur }} className={`absolute ${h.cls} w-3 h-3 rounded-full bg-white border-[2px] border-slides shadow-sm z-20`} />)}
                </>
              )}
            </div>
          );
        })}

        {interactive && marquee && (marquee.x2 - marquee.x1 > 2 || marquee.y2 - marquee.y1 > 2) && (
          <div className="absolute border border-slides bg-slides/12 pointer-events-none z-30 rounded-[2px]" style={{ left: `${marquee.x1}px`, top: `${marquee.y1}px`, width: `${marquee.x2 - marquee.x1}px`, height: `${marquee.y2 - marquee.y1}px` }} />
        )}
        {interactive && guides.map((g, i) => <div key={i} className={`absolute bg-slides pointer-events-none z-30 ${g.o === "v" ? "top-0 bottom-0 w-[1px]" : "left-0 right-0 h-[1px]"}`} style={g.o === "v" ? { left: `${g.p}px` } : { top: `${g.p}px` }} />)}
      </div>
    </div>
  );
});
