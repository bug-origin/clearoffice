import { describe, expect, it } from "vitest";
import {
  computeTextDiff,
  describeAction,
  parseCopilotResponse,
  parseRangeRef,
  serializeSheetForAi,
} from "./copilot";
import { applyDeckTheme, buildAiSlide, serializeDeckForAi } from "@/editors/slides/slideAi";
import { WorkbookEvaluator } from "@/editors/sheet/formula";
import type { LiteWorkbook, SheetSelectionInfo } from "@/types/sheet";
import type { LiteDeck } from "@/types/slides";

describe("AI Copilot v2 Protocol, Serializers & Diff Engine", () => {
  it("parses clearoffice-actions blocks cleanly and hides raw JSON while streaming", () => {
    const partial = 'Analysis complete: found 2 issues.\n\n```clearoffice-actions\n{"summary":"Fix formulas","actions":[{"type":"setCells"';
    const streaming = parseCopilotResponse(partial, true);
    expect(streaming.displayText).toBe("Analysis complete: found 2 issues.");
    expect(streaming.plan).toBeNull();
    expect(streaming.hasIncompleteBlock).toBe(true);

    const complete =
      'Found division by zero in D3. Wrap with IFERROR and highlight.\n\n```clearoffice-actions\n' +
      JSON.stringify({
        summary: "Fix D3 division error and highlight",
        actions: [
          { type: "setCells", cells: { D3: "=IFERROR(B3/C3,0)" } },
          { type: "setStyles", range: "D3", style: { bg: "#FEF3C7", bold: true } },
        ],
      }) +
      "\n```";
    const done = parseCopilotResponse(complete, false);
    expect(done.hasIncompleteBlock).toBe(false);
    expect(done.displayText).toBe("Found division by zero in D3. Wrap with IFERROR and highlight.");
    expect(done.plan?.actions.length).toBe(2);
    expect(describeAction(done.plan!.actions[0], "en")).toContain("1 cell");
    expect(describeAction(done.plan!.actions[1], "en")).toContain("D3");
  });

  it("profiles full Excel column statistics, live formulas, and detects formula errors", () => {
    const wb: LiteWorkbook = {
      title: "Quarterly Revenue",
      activeSheetIndex: 0,
      sheets: [
        {
          id: "s1",
          name: "Sales",
          colWidths: {},
          rowHeights: {},
          cells: {
            "0,0": { raw: "Product" },
            "0,1": { raw: "Revenue" },
            "0,2": { raw: "Cost" },
            "0,3": { raw: "Margin" },
            "1,0": { raw: "Pro" },
            "1,1": { raw: "1000" },
            "1,2": { raw: "400" },
            "1,3": { raw: "=(B2-C2)/B2" },
            "2,0": { raw: "Free" },
            "2,1": { raw: "0" },
            "2,2": { raw: "50" },
            "2,3": { raw: "=(B3-C3)/B3" },
          },
        },
      ],
    };
    const ev = new WorkbookEvaluator(wb);
    const sel: SheetSelectionInfo = {
      activeRow: 2,
      activeCol: 3,
      range: { r1: 2, c1: 3, r2: 2, c2: 3 },
      address: "D3",
      rawValue: "=(B3-C3)/B3",
      displayValue: "#DIV/0!",
      style: {},
      stats: { count: 1, numericCount: 0, sum: 0, avg: 0, min: 0, max: 0 },
    };

    const ctx = serializeSheetForAi(wb, ev, 0, sel);
    expect(ctx).toContain("[Formula Errors Detected]");
    expect(ctx).toContain("D3: #DIV/0!");
    expect(ctx).toContain('Col B "Revenue": numeric(n=2, sum=1000');
    expect(ctx).toContain("D2=0.6[=(B2-C2)/B2]");
  });

  it("computes accurate word-level diff spans", () => {
    const before = "We plan to release version 1.0 next week.";
    const after = "We will release ClearOffice 2.0 this Friday.";
    const spans = computeTextDiff(before, after);
    expect(spans.filter((s) => s.kind !== "add").map((s) => s.text).join("")).toBe(before);
    expect(spans.filter((s) => s.kind !== "del").map((s) => s.text).join("")).toBe(after);
    expect(spans.some((s) => s.kind === "del" && s.text.includes("plan"))).toBe(true);
    expect(spans.some((s) => s.kind === "add" && s.text.includes("ClearOffice"))).toBe(true);
    expect(spans.some((s) => s.kind === "same" && s.text.includes("release"))).toBe(true);
  });

  it("builds metrics KPI slide layout, applies coherent deck themes, and serializes context", () => {
    const kpiSlide = buildAiSlide(
      {
        layout: "metrics",
        title: "Core Growth Metrics",
        metrics: [
          { value: "+142%", label: "Annual Revenue Growth", detail: "Driven by enterprise" },
          { value: "5.0 MB", label: "Bundle Size", detail: "Instant cold startup" },
          { value: "99.9%", label: "Reliability", detail: "Zero crashes" },
        ],
        notes: "Emphasize growth and lightweight footprint",
      },
      1,
      4,
      "#FFFFFF",
      "en"
    );
    expect(kpiSlide.elements.some((e) => e.type === "text" && e.text === "+142%")).toBe(true);
    expect(kpiSlide.notes).toBe("Emphasize growth and lightweight footprint");

    const deck: LiteDeck = { title: "Demo", width: 960, height: 540, slides: [kpiSlide] };
    const themed = applyDeckTheme(deck, { background: "#0F172A", ink: "#F8FAFC", accent: "#38BDF8" });
    expect(themed.slides[0].background).toBe("#0F172A");
    expect(themed.slides[0].elements.some((e) => e.type === "shape" && e.fill === "#38BDF8")).toBe(true);

    const ctx = serializeDeckForAi(themed, 0);
    expect(ctx).toContain("bg:#0F172A");
  });

  it("parses Excel A1 and range references accurately", () => {
    expect(parseRangeRef("D3")).toEqual({ r1: 2, c1: 3, r2: 2, c2: 3 });
    expect(parseRangeRef("$A$1:E10")).toEqual({ r1: 0, c1: 0, r2: 9, c2: 4 });
    expect(parseRangeRef("invalid")).toBeNull();
  });
});
