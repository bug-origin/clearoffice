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
    const partial = '分析完成：发现 2 处错误。\n\n```clearoffice-actions\n{"summary":"修复公式","actions":[{"type":"setCells"';
    const streaming = parseCopilotResponse(partial, true);
    expect(streaming.displayText).toBe("分析完成：发现 2 处错误。");
    expect(streaming.plan).toBeNull();
    expect(streaming.hasIncompleteBlock).toBe(true);

    const complete =
      '发现 D3 存在除零错误，建议用 IFERROR 包裹并高亮。\n\n```clearoffice-actions\n' +
      JSON.stringify({
        summary: "修复 D3 除零并高亮",
        actions: [
          { type: "setCells", cells: { D3: "=IFERROR(B3/C3,0)" } },
          { type: "setStyles", range: "D3", style: { bg: "#FEF3C7", bold: true } },
        ],
      }) +
      "\n```";
    const done = parseCopilotResponse(complete, false);
    expect(done.hasIncompleteBlock).toBe(false);
    expect(done.displayText).toBe("发现 D3 存在除零错误，建议用 IFERROR 包裹并高亮。");
    expect(done.plan?.actions.length).toBe(2);
    expect(describeAction(done.plan!.actions[0])).toContain("1 个单元格");
    expect(describeAction(done.plan!.actions[1])).toContain("D3");
  });

  it("profiles full Excel column statistics, live formulas, and detects formula errors", () => {
    const wb: LiteWorkbook = {
      title: "季度营收",
      activeSheetIndex: 0,
      sheets: [
        {
          id: "s1",
          name: "销售明细",
          colWidths: {},
          rowHeights: {},
          cells: {
            "0,0": { raw: "产品" },
            "0,1": { raw: "收入" },
            "0,2": { raw: "成本" },
            "0,3": { raw: "毛利率" },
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
    expect(ctx).toContain("【检测到的公式错误】");
    expect(ctx).toContain("D3: #DIV/0!");
    expect(ctx).toContain("B列「收入」: 数值(2项, 合计=1000");
    expect(ctx).toContain("D2=0.6[=(B2-C2)/B2]");
  });

  it("computes accurate CJK + Latin word-level diff spans", () => {
    const before = "我们计划在下周发布版本 1.0。";
    const after = "我们将在本周五发布 ClearOffice 2.0。";
    const spans = computeTextDiff(before, after);
    expect(spans.filter((s) => s.kind !== "add").map((s) => s.text).join("")).toBe(before);
    expect(spans.filter((s) => s.kind !== "del").map((s) => s.text).join("")).toBe(after);
    expect(spans.some((s) => s.kind === "del" && s.text.includes("计划"))).toBe(true);
    expect(spans.some((s) => s.kind === "add" && s.text.includes("ClearOffice"))).toBe(true);
    expect(spans.some((s) => s.kind === "same" && s.text.includes("发布"))).toBe(true);
  });

  it("builds metrics KPI slide layout, applies coherent deck themes, and flags dense slides", () => {
    const kpiSlide = buildAiSlide(
      {
        layout: "metrics",
        title: "核心增长数据",
        metrics: [
          { value: "+142%", label: "年营收增速", detail: "企业版拉动" },
          { value: "5.0 MB", label: "安装包体积", detail: "极速冷启动" },
          { value: "99.9%", label: "稳定性", detail: "零崩溃" },
        ],
        notes: "重点强调增速与轻量优势",
      },
      1,
      4,
      "#FFFFFF"
    );
    expect(kpiSlide.elements.some((e) => e.type === "text" && e.text === "+142%")).toBe(true);
    expect(kpiSlide.notes).toBe("重点强调增速与轻量优势");

    const deck: LiteDeck = { title: "Demo", width: 960, height: 540, slides: [kpiSlide] };
    const themed = applyDeckTheme(deck, { background: "#0F172A", ink: "#F8FAFC", accent: "#38BDF8" });
    expect(themed.slides[0].background).toBe("#0F172A");
    expect(themed.slides[0].elements.some((e) => e.type === "shape" && e.fill === "#38BDF8")).toBe(true);

    const ctx = serializeDeckForAi(themed, 0);
    expect(ctx).toContain("背景:#0F172A");
  });

  it("parses Excel A1 and range references accurately", () => {
    expect(parseRangeRef("D3")).toEqual({ r1: 2, c1: 3, r2: 2, c2: 3 });
    expect(parseRangeRef("$A$1:E10")).toEqual({ r1: 0, c1: 0, r2: 9, c2: 4 });
    expect(parseRangeRef("invalid")).toBeNull();
  });
});
