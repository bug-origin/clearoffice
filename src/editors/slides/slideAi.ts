import type { AppLanguage } from "@/types/app";
import { isDarkColor, uid, type LiteDeck, type LiteSlide, type SlideElement } from "@/types/slides";
import { getActiveLang, tr } from "@/i18n";

export interface RawAiMetric {
  value: string;
  label: string;
  detail?: string;
}

export interface RawAiSlide {
  layout?: "cover" | "bullets" | "twoCol" | "metrics" | "table" | "closing";
  title?: string; subtitle?: string; bullets?: string[];
  leftTitle?: string; leftBullets?: string[]; rightTitle?: string; rightBullets?: string[];
  metrics?: RawAiMetric[];
  table?: string[][]; notes?: string;
}

export function buildAiSlide(spec: RawAiSlide, idx: number, total: number, bg: string, lang: AppLanguage = getActiveLang()): LiteSlide {
  const dark = isDarkColor(bg);
  const ink = dark ? "#F8FAFC" : "#14171A", muted = dark ? "#94A3B8" : "#525866";
  const accent = dark ? "#F59E0B" : "#D97706", cardBg = dark ? "#1F242B" : "#F8FAFC", border = dark ? "#334155" : "#E2E8F0";
  const title = (spec.title ?? "").trim() || tr(lang, "slides.ai.slideN", { n: idx + 1 });
  const layout = spec.layout ?? (idx === 0 && !spec.bullets?.length && !spec.table && !spec.metrics?.length ? "cover"
    : spec.metrics && spec.metrics.length >= 2 ? "metrics"
    : spec.table && spec.table.length >= 2 ? "table"
    : spec.leftBullets?.length || spec.rightBullets?.length ? "twoCol"
    : idx === total - 1 && (spec.bullets?.length ?? 0) <= 1 && !spec.table ? "closing" : "bullets");

  const elements: SlideElement[] = [];
  if (layout === "cover" || layout === "closing") {
    elements.push(
      { id: uid("shp"), type: "shape", shapeKind: "roundRect", x: 420, y: 146, w: 120, h: 6, fill: accent },
      { id: uid("txt"), type: "text", x: 84, y: 176, w: 792, h: 112, text: title, fontSize: 42, bold: true, color: ink, align: "center", valign: "middle" }
    );
    const sub = (spec.subtitle ?? "").trim() || (spec.bullets ?? []).join(" · ");
    if (sub) elements.push({ id: uid("txt"), type: "text", x: 140, y: 300, w: 680, h: 72, text: sub, fontSize: 19, color: muted, align: "center" });
  } else {
    elements.push({ id: uid("txt"), type: "text", x: 60, y: 40, w: 840, h: 54, text: title, fontSize: 30, bold: true, color: ink });
    if (layout === "metrics" && spec.metrics?.length) {
      const cards = spec.metrics.slice(0, 4);
      const gap = 22, totalW = 840, cardW = Math.round((totalW - gap * (cards.length - 1)) / cards.length);
      cards.forEach((m, ci) => {
        const cx = 60 + ci * (cardW + gap);
        elements.push(
          { id: uid("shp"), type: "shape", shapeKind: "roundRect", x: cx, y: 136, w: cardW, h: 256, fill: cardBg, stroke: border, strokeWidth: 1.5 },
          { id: uid("shp"), type: "shape", shapeKind: "roundRect", x: cx + 20, y: 158, w: 36, h: 5, fill: accent },
          { id: uid("txt"), type: "text", x: cx + 20, y: 184, w: cardW - 40, h: 72, text: m.value || "—", fontSize: cards.length >= 4 ? 32 : 40, bold: true, color: accent, valign: "middle" },
          { id: uid("txt"), type: "text", x: cx + 20, y: 266, w: cardW - 40, h: 40, text: m.label || tr(lang, "slides.ai.metricDefault"), fontSize: 17, bold: true, color: ink },
          ...(m.detail ? [{ id: uid("txt"), type: "text" as const, x: cx + 20, y: 310, w: cardW - 40, h: 64, text: m.detail, fontSize: 13.5, color: muted }] : [])
        );
      });
      if (spec.subtitle) {
        elements.push({ id: uid("txt"), type: "text", x: 60, y: 422, w: 840, h: 48, text: spec.subtitle, fontSize: 15, color: muted });
      }
    } else if (layout === "twoCol") {
      const mkCol = (x: number, t?: string, b?: string[]): SlideElement => ({
        id: uid("txt"), type: "text", x, y: 118, w: 404, h: 364,
        text: [...(t ? [t] : []), ...(b ?? [])].join("\n") || tr(lang, "slides.ai.colPlaceholder"),
        fontSize: 18, color: ink, bullet: true, fill: cardBg, stroke: border, borderRadius: 12,
      });
      elements.push(mkCol(60, spec.leftTitle, spec.leftBullets), mkCol(496, spec.rightTitle, spec.rightBullets));
    } else if (layout === "table" && spec.table && spec.table.length >= 2) {
      elements.push({ id: uid("tbl"), type: "table", x: 60, y: 118, w: 840, h: 344, headerRow: true, fontSize: 15, headerBg: dark ? "#27303F" : "#FEF3C7", borderColor: border, textColor: ink, rows: spec.table });
    } else {
      const lines = (spec.bullets ?? []).map((s) => s.trim()).filter(Boolean);
      if (spec.subtitle && !lines.length) lines.push(spec.subtitle.trim());
      elements.push(
        { id: uid("shp"), type: "shape", shapeKind: "line", x: 60, y: 102, w: 840, h: 4, stroke: border, strokeWidth: 2 },
        { id: uid("txt"), type: "text", x: 60, y: 126, w: 840, h: 356, text: lines.join("\n") || tr(lang, "slides.ai.bulletsPlaceholder"), fontSize: lines.length > 5 ? 17 : 20, color: ink, bullet: lines.length > 1 }
      );
    }
  }
  return { id: uid("slide"), background: bg, elements, notes: spec.notes?.trim() || undefined };
}

export function applyDeckTheme(
  deck: LiteDeck,
  theme: { background: string; ink?: string; muted?: string; accent?: string; cardBg?: string; border?: string }
): LiteDeck {
  const dark = isDarkColor(theme.background);
  const ink = theme.ink || (dark ? "#F8FAFC" : "#14171A");
  const muted = theme.muted || (dark ? "#94A3B8" : "#525866");
  const accent = theme.accent || (dark ? "#F59E0B" : "#D97706");
  const cardBg = theme.cardBg || (dark ? "#1F242B" : "#F8FAFC");
  const border = theme.border || (dark ? "#334155" : "#E2E8F0");

  return {
    ...deck,
    slides: deck.slides.map((s) => ({
      ...s,
      background: theme.background,
      elements: s.elements.map((el) => {
        if (el.type === "text") {
          const isSub = (el.fontSize ?? 18) <= 15 && !el.bold;
          return {
            ...el,
            color: isSub ? muted : ink,
            fill: el.fill ? cardBg : undefined,
            stroke: el.stroke ? border : undefined,
          };
        }
        if (el.type === "shape") {
          if (el.shapeKind === "line") return { ...el, stroke: border };
          const isAccentBar = el.h <= 12 || (el.w <= 140 && el.h <= 16);
          return {
            ...el,
            fill: isAccentBar ? accent : el.fill ? cardBg : undefined,
            stroke: isAccentBar ? undefined : el.stroke ? border : undefined,
            color: el.text ? (isAccentBar ? "#FFFFFF" : ink) : el.color,
          };
        }
        if (el.type === "table") {
          return { ...el, headerBg: cardBg, borderColor: border, textColor: ink };
        }
        return el;
      }),
    })),
  };
}

export function parseAiSlidesOutput(text: string, defaultBg = "#FFFFFF"): LiteSlide[] | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const candidate = (trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? trimmed).trim();
  if (candidate.startsWith("{") || candidate.startsWith("[")) {
    try {
      const p = JSON.parse(candidate);
      const raw: RawAiSlide[] = Array.isArray(p) ? p : Array.isArray(p?.slides) ? p.slides : [];
      if (raw.length) return raw.map((s, i) => buildAiSlide(s, i, raw.length, defaultBg));
    } catch { /* fallback to markdown */ }
  }
  const norm = trimmed.replace(/\r\n/g, "\n");
  const chunks = /^\s*---+\s*$/m.test(norm)
    ? norm.split(/^\s*---+\s*$/m).map((c) => c.trim()).filter(Boolean)
    : (() => { const h = norm.split(/(?=^#{1,2}\s+)/m).map((c) => c.trim()).filter(Boolean); return h.length >= 2 ? h : []; })();

  const specs: RawAiSlide[] = [];
  for (const ch of chunks) {
    let title = "", subtitle = "", notes = "";
    const bullets: string[] = [], table: string[][] = [];
    for (const line of ch.split("\n").map((l) => l.trim()).filter(Boolean)) {
      if (/^#{1,3}\s+/.test(line) && !title) title = line.replace(/^#{1,3}\s+/, "").replace(/^\*\*|\*\*$/g, "").trim();
      else if (line.startsWith(">")) { const q = line.replace(/^>\s*/, "").replace(/^(?:notes?|speaker notes?)\s*:\s*/i, "").trim(); notes = notes ? `${notes}\n${q}` : q; }
      else if (line.startsWith("|") && line.endsWith("|")) { const c = line.slice(1, -1).split("|").map((x) => x.trim()); if (!c.every((x) => /^[-:\s]+$/.test(x))) table.push(c); }
      else if (/^([-*•]|\d+\.)\s+/.test(line)) bullets.push(line.replace(/^([-*•]|\d+\.)\s+/, "").replace(/\*\*/g, "").trim());
      else if (!title) title = line.replace(/\*\*/g, "").trim();
      else if (!subtitle && !bullets.length && !table.length) subtitle = line.replace(/\*\*/g, "").trim();
      else bullets.push(line.replace(/\*\*/g, "").trim());
    }
    if (title || bullets.length || table.length >= 2) {
      specs.push({ title, subtitle: subtitle || undefined, bullets: bullets.length ? bullets : undefined, table: table.length >= 2 ? table : undefined, notes: notes || undefined });
    }
  }
  return specs.length ? specs.map((s, i) => buildAiSlide(s, i, specs.length, defaultBg)) : null;
}

export function serializeDeckForAi(deck: LiteDeck, activeIndex: number): string {
  const out = [`Deck title: ${deck.title}`, `Total slides: ${deck.slides.length}, currently editing: slide ${activeIndex + 1}`];
  deck.slides.forEach((s, i) => {
    const lines = s.elements.map((e) =>
      e.type === "text" ? e.text.trim()
        : e.type === "shape" && e.text?.trim() ? `[Shape] ${e.text.trim()}`
        : e.type === "table" && e.rows.length ? `[Table ${e.rows.length}x${e.rows[0]?.length ?? 0}] ${e.rows[0]?.join(" | ")}` : ""
    ).filter(Boolean);
    const charCount = lines.join("").length;
    const density = charCount > 180 ? " [dense text - consider tightening]" : "";
    if (s.notes?.trim()) lines.push(`[Notes] ${s.notes.trim()}`);
    out.push(`--- Slide ${i + 1}${i === activeIndex ? " (active)" : ""} | bg:${s.background || "#FFFFFF"} | elements:${s.elements.length} | ${charCount} chars${density} ---\n${lines.join("\n") || "(Empty slide)"}`);
  });
  return out.join("\n\n").slice(0, 7500);
}
