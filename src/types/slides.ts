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

export const SLIDE_BG_PRESETS = [
  { id: "porcelain", label: "精瓷白", bg: "#FFFFFF" },
  { id: "limestone", label: "暖石灰", bg: "#F6F5F1" },
  { id: "mist", label: "云雾蓝", bg: "#F1F5F9" },
  { id: "basalt", label: "玄武黑", bg: "#14171A" },
  { id: "midnight", label: "深海靛", bg: "#0F172A" },
  { id: "forest", label: "松墨绿", bg: "#0D1F1A" },
] as const;

export function isDarkColor(hex?: string): boolean {
  const c = hex?.trim().replace(/^#/, "") ?? "";
  if (c.length !== 6) return false;
  const r = parseInt(c.slice(0, 2), 16), g = parseInt(c.slice(2, 4), 16), b = parseInt(c.slice(4, 6), 16);
  return !Number.isNaN(r + g + b) && (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.45;
}

export const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export function createLayoutSlide(layout: SlideLayoutKind, bg = "#FFFFFF"): LiteSlide {
  const dark = isDarkColor(bg);
  const ink = dark ? "#F8FAFC" : "#14171A", muted = dark ? "#94A3B8" : "#525866";
  const accent = dark ? "#F59E0B" : "#D97706", cardBg = dark ? "#1F242B" : "#F8FAFC", border = dark ? "#334155" : "#E2E8F0";

  if (layout === "blank") return { id: uid("slide"), background: bg, elements: [] };
  if (layout === "title") {
    return {
      id: uid("slide"), background: bg,
      elements: [
        { id: uid("shp"), type: "shape", shapeKind: "roundRect", x: 420, y: 136, w: 120, h: 6, fill: accent },
        { id: uid("txt"), type: "text", x: 90, y: 168, w: 780, h: 110, text: "演示文稿主标题", fontSize: 44, bold: true, color: ink, align: "center", valign: "middle" },
        { id: uid("txt"), type: "text", x: 160, y: 294, w: 640, h: 64, text: "双击输入副标题、汇报人或日期信息", fontSize: 19, color: muted, align: "center" },
      ],
    };
  }
  if (layout === "twoCol") {
    return {
      id: uid("slide"), background: bg,
      elements: [
        { id: uid("txt"), type: "text", x: 60, y: 44, w: 840, h: 56, text: "双栏对比视图", fontSize: 30, bold: true, color: ink },
        { id: uid("txt"), type: "text", x: 60, y: 122, w: 404, h: 356, text: "左侧核心观点\n聚焦关键背景与痛点拆解\n用简洁的数据支撑结论", fontSize: 18, color: ink, bullet: true, fill: cardBg, stroke: border, borderRadius: 12 },
        { id: uid("txt"), type: "text", x: 496, y: 122, w: 404, h: 356, text: "右侧落地路径\n明确执行阶段与核心产出\n量化交付周期与验收标准", fontSize: 18, color: ink, bullet: true, fill: cardBg, stroke: border, borderRadius: 12 },
      ],
    };
  }
  if (layout === "table") {
    return {
      id: uid("slide"), background: bg,
      elements: [
        { id: uid("txt"), type: "text", x: 60, y: 44, w: 840, h: 56, text: "核心数据对比", fontSize: 30, bold: true, color: ink },
        {
          id: uid("tbl"), type: "table", x: 60, y: 128, w: 840, h: 320, headerRow: true, fontSize: 15,
          headerBg: dark ? "#27303F" : "#FEF3C7", borderColor: border, textColor: ink,
          rows: [["维度", "当前基线", "目标方案", "预期收益"], ["启动速度", "3.8 s", "< 0.3 s", "提升 10×"], ["安装包体积", "2.1 GB", "5 MB", "精简 99%"], ["AI 能力", "绑定订阅", "BYOK / 本机 Agent", "零门槛自由切换"]],
        },
      ],
    };
  }
  return {
    id: uid("slide"), background: bg,
    elements: [
      { id: uid("txt"), type: "text", x: 60, y: 44, w: 840, h: 56, text: "页面标题", fontSize: 30, bold: true, color: ink },
      { id: uid("shp"), type: "shape", shapeKind: "line", x: 60, y: 108, w: 840, h: 4, stroke: border, strokeWidth: 2 },
      { id: uid("txt"), type: "text", x: 60, y: 132, w: 840, h: 344, text: "第一条核心论点，双击即可直接编辑\n第二条关键事实或里程碑进展\n第三条后续行动与责任分工", fontSize: 20, color: ink, bullet: true },
    ],
  };
}
