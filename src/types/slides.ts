import type { AppLanguage } from "./app";
import { getActiveLang, tr, type MessageKey } from "@/i18n";

export type SlideShapeKind = "rect" | "roundRect" | "ellipse" | "rightArrow" | "triangle" | "line";
export type SlideTextAlign = "left" | "center" | "right";
export type SlideTextVAlign = "top" | "middle" | "bottom";
export type SlideLayoutKind = "blank" | "title" | "bullets" | "twoCol" | "table";

export interface SlideElementBase { id: string; x: number; y: number; w: number; h: number; rotation?: number; }
export interface SlideTextElement extends SlideElementBase {
  type: "text"; text: string; fontSize?: number; bold?: boolean; italic?: boolean; underline?: boolean;
  color?: string; align?: SlideTextAlign; valign?: SlideTextVAlign; bullet?: boolean; fill?: string; stroke?: string; borderRadius?: number;
}
export interface SlideShapeElement extends SlideElementBase {
  type: "shape"; shapeKind: SlideShapeKind; fill?: string; stroke?: string; strokeWidth?: number;
  text?: string; fontSize?: number; bold?: boolean; italic?: boolean; color?: string; align?: SlideTextAlign;
}
export interface SlideImageElement extends SlideElementBase { type: "image"; dataUrl: string; alt?: string; borderRadius?: number; }
export interface SlideTableElement extends SlideElementBase {
  type: "table"; rows: string[][]; headerRow?: boolean; fontSize?: number; headerBg?: string; borderColor?: string; textColor?: string;
}
export type SlideElement = SlideTextElement | SlideShapeElement | SlideImageElement | SlideTableElement;
export interface LiteSlide { id: string; background?: string; elements: SlideElement[]; notes?: string; }
export interface LiteDeck { title: string; width: number; height: number; slides: LiteSlide[]; }

export const DEFAULT_SLIDE_WIDTH = 960;
export const DEFAULT_SLIDE_HEIGHT = 540;

export const SLIDE_BG_PRESETS: ReadonlyArray<{ id: string; labelKey: MessageKey; bg: string }> = [
  { id: "porcelain", labelKey: "slides.bg.porcelain", bg: "#FFFFFF" },
  { id: "limestone", labelKey: "slides.bg.limestone", bg: "#F6F5F1" },
  { id: "mist", labelKey: "slides.bg.mist", bg: "#F1F5F9" },
  { id: "basalt", labelKey: "slides.bg.basalt", bg: "#14171A" },
  { id: "midnight", labelKey: "slides.bg.midnight", bg: "#0F172A" },
  { id: "forest", labelKey: "slides.bg.forest", bg: "#0D1F1A" },
];

export function isDarkColor(hex?: string): boolean {
  const c = hex?.trim().replace(/^#/, "") ?? "";
  if (c.length !== 6) return false;
  const r = parseInt(c.slice(0, 2), 16), g = parseInt(c.slice(2, 4), 16), b = parseInt(c.slice(4, 6), 16);
  return !Number.isNaN(r + g + b) && (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.45;
}

export const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export function createLayoutSlide(layout: SlideLayoutKind, bg = "#FFFFFF", lang: AppLanguage = getActiveLang()): LiteSlide {
  const dark = isDarkColor(bg);
  const ink = dark ? "#F8FAFC" : "#14171A", muted = dark ? "#94A3B8" : "#525866";
  const accent = dark ? "#F59E0B" : "#D97706", cardBg = dark ? "#1F242B" : "#F8FAFC", border = dark ? "#334155" : "#E2E8F0";

  if (layout === "blank") return { id: uid("slide"), background: bg, elements: [] };
  if (layout === "title") {
    return {
      id: uid("slide"), background: bg,
      elements: [
        { id: uid("shp"), type: "shape", shapeKind: "roundRect", x: 420, y: 136, w: 120, h: 6, fill: accent },
        { id: uid("txt"), type: "text", x: 90, y: 168, w: 780, h: 110, text: tr(lang, "slides.tpl.title"), fontSize: 44, bold: true, color: ink, align: "center", valign: "middle" },
        { id: uid("txt"), type: "text", x: 160, y: 294, w: 640, h: 64, text: tr(lang, "slides.tpl.subtitle"), fontSize: 19, color: muted, align: "center" },
      ],
    };
  }
  if (layout === "twoCol") {
    return {
      id: uid("slide"), background: bg,
      elements: [
        { id: uid("txt"), type: "text", x: 60, y: 44, w: 840, h: 56, text: tr(lang, "slides.tpl.twoColTitle"), fontSize: 30, bold: true, color: ink },
        { id: uid("txt"), type: "text", x: 60, y: 122, w: 404, h: 356, text: tr(lang, "slides.tpl.twoColLeft"), fontSize: 18, color: ink, bullet: true, fill: cardBg, stroke: border, borderRadius: 12 },
        { id: uid("txt"), type: "text", x: 496, y: 122, w: 404, h: 356, text: tr(lang, "slides.tpl.twoColRight"), fontSize: 18, color: ink, bullet: true, fill: cardBg, stroke: border, borderRadius: 12 },
      ],
    };
  }
  if (layout === "table") {
    return {
      id: uid("slide"), background: bg,
      elements: [
        { id: uid("txt"), type: "text", x: 60, y: 44, w: 840, h: 56, text: tr(lang, "slides.tpl.tableTitle"), fontSize: 30, bold: true, color: ink },
        {
          id: uid("tbl"), type: "table", x: 60, y: 128, w: 840, h: 320, headerRow: true, fontSize: 15,
          headerBg: dark ? "#27303F" : "#FEF3C7", borderColor: border, textColor: ink,
          rows: [
            tr(lang, "slides.tpl.compareHeader").split("|"),
            tr(lang, "slides.tpl.compareRow1").split("|"),
            tr(lang, "slides.tpl.compareRow2").split("|"),
            tr(lang, "slides.tpl.compareRow3").split("|"),
          ],
        },
      ],
    };
  }
  return {
    id: uid("slide"), background: bg,
    elements: [
      { id: uid("txt"), type: "text", x: 60, y: 44, w: 840, h: 56, text: tr(lang, "slides.tpl.bulletsTitle"), fontSize: 30, bold: true, color: ink },
      { id: uid("shp"), type: "shape", shapeKind: "line", x: 60, y: 108, w: 840, h: 4, stroke: border, strokeWidth: 2 },
      { id: uid("txt"), type: "text", x: 60, y: 132, w: 840, h: 344, text: tr(lang, "slides.tpl.bulletsBody"), fontSize: 20, color: ink, bullet: true },
    ],
  };
}
