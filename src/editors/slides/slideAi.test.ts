import { describe, expect, it } from "vitest";
import { parseAiSlidesOutput, serializeDeckForAi } from "./slideAi";
import { createLayoutSlide, DEFAULT_SLIDE_HEIGHT, DEFAULT_SLIDE_WIDTH, type LiteDeck } from "@/types/slides";

describe("slideAi parser", () => {
  it("parses fenced JSON slide specs into structured LiteSlides", () => {
    const raw = `这是为您生成的演示文稿：
\`\`\`json
{
  "slides": [
    {"layout": "cover", "title": "年度技术回顾", "subtitle": "核心架构组", "notes": "开场白"},
    {"layout": "bullets", "title": "核心里程碑", "bullets": ["毫秒级启动", "体积压缩 99%"]},
    {"layout": "table", "title": "性能对比", "table": [["项", "旧版", "新版"], ["冷启动", "4s", "0.2s"]]}
  ]
}
\`\`\``;
    const slides = parseAiSlidesOutput(raw, "#14171A");
    expect(slides).not.toBeNull();
    expect(slides).toHaveLength(3);
    expect(slides![0].background).toBe("#14171A");
    expect(slides![0].notes).toBe("开场白");
    expect(slides![1].elements.some((e) => e.type === "text" && e.bullet)).toBe(true);
    expect(slides![2].elements.some((e) => e.type === "table")).toBe(true);
  });

  it("falls back to Markdown slides delimited by ---", () => {
    const md = `# 开源办公新体验
轻量化桌面套件

---

## 核心特性
- 原生 Word / Excel / PPT
- 独立窗口低占用
> 演讲稿：重点强调 5MB 体积

---

## 数据对比
| 维度 | 传统 | ClearOffice |
| --- | --- | --- |
| 体积 | 2GB | 5MB |`;

    const slides = parseAiSlidesOutput(md, "#FFFFFF");
    expect(slides).not.toBeNull();
    expect(slides).toHaveLength(3);
    expect(slides![1].notes).toBe("重点强调 5MB 体积");
    expect(slides![2].elements.some((e) => e.type === "table")).toBe(true);
  });

  it("serializes deck context cleanly for AI prompts", () => {
    const deck: LiteDeck = {
      title: "ClearOffice 产品发布演示",
      width: DEFAULT_SLIDE_WIDTH,
      height: DEFAULT_SLIDE_HEIGHT,
      slides: [createLayoutSlide("title"), createLayoutSlide("bullets")],
    };
    const ctx = serializeDeckForAi(deck, 1);
    expect(ctx).toContain("ClearOffice 产品发布演示");
    expect(ctx).toContain("第 2 页（当前页）");
  });
});
