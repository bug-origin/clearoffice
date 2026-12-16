import { describe, expect, it } from "vitest";
import { parseAiSlidesOutput, serializeDeckForAi } from "./slideAi";
import { createLayoutSlide, DEFAULT_SLIDE_HEIGHT, DEFAULT_SLIDE_WIDTH, type LiteDeck } from "@/types/slides";

describe("slideAi parser", () => {
  it("parses fenced JSON slide specs into structured LiteSlides", () => {
    const raw = `Here is your generated presentation:
\`\`\`json
{
  "slides": [
    {"layout": "cover", "title": "Annual Engineering Review", "subtitle": "Core Platform Team", "notes": "Opening remarks"},
    {"layout": "bullets", "title": "Key Milestones", "bullets": ["Sub-second startup", "99% smaller bundle"]},
    {"layout": "table", "title": "Performance Comparison", "table": [["Metric", "Legacy", "New"], ["Cold Start", "4s", "0.2s"]]}
  ]
}
\`\`\``;
    const slides = parseAiSlidesOutput(raw, "#14171A");
    expect(slides).not.toBeNull();
    expect(slides).toHaveLength(3);
    expect(slides![0].background).toBe("#14171A");
    expect(slides![0].notes).toBe("Opening remarks");
    expect(slides![1].elements.some((e) => e.type === "text" && e.bullet)).toBe(true);
    expect(slides![2].elements.some((e) => e.type === "table")).toBe(true);
  });

  it("falls back to Markdown slides delimited by ---", () => {
    const md = `# Lightweight Open-Source Office
Fast desktop suite

---

## Core Features
- Native Word / Excel / PPT
- Standalone lightweight windows
> Notes: Emphasize the 5MB footprint

---

## Comparison
| Metric | Legacy | ClearOffice |
| --- | --- | --- |
| Size | 2GB | 5MB |`;

    const slides = parseAiSlidesOutput(md, "#FFFFFF");
    expect(slides).not.toBeNull();
    expect(slides).toHaveLength(3);
    expect(slides![1].notes).toBe("Emphasize the 5MB footprint");
    expect(slides![2].elements.some((e) => e.type === "table")).toBe(true);
  });

  it("serializes deck context cleanly for AI prompts", () => {
    const deck: LiteDeck = {
      title: "ClearOffice Launch Deck",
      width: DEFAULT_SLIDE_WIDTH,
      height: DEFAULT_SLIDE_HEIGHT,
      slides: [createLayoutSlide("title"), createLayoutSlide("bullets")],
    };
    const ctx = serializeDeckForAi(deck, 1);
    expect(ctx).toContain("ClearOffice Launch Deck");
    expect(ctx).toContain("Slide 2 (active)");
  });
});
