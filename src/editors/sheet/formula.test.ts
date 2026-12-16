import { describe, expect, it } from "vitest";
import type { LiteWorkbook } from "@/types/sheet";
import { setActiveLang } from "@/i18n";
import {
  WorkbookEvaluator,
  colToLetters,
  formatDisplayValue,
  lettersToCol,
  shiftFormula,
} from "./formula";

function makeWorkbook(cells: Record<string, string>, extraSheets?: LiteWorkbook["sheets"]): LiteWorkbook {
  const mapped: LiteWorkbook["sheets"][0]["cells"] = {};
  for (const [k, raw] of Object.entries(cells)) {
    mapped[k] = { raw };
  }
  return {
    title: "Test",
    activeSheetIndex: 0,
    sheets: [
      {
        id: "s1",
        name: "Main",
        cells: mapped,
        colWidths: {},
        rowHeights: {},
      },
      ...(extraSheets ?? []),
    ],
  };
}

describe("Excel Formula Engine", () => {
  it("converts column indices and letters accurately", () => {
    expect(colToLetters(0)).toBe("A");
    expect(colToLetters(25)).toBe("Z");
    expect(colToLetters(26)).toBe("AA");
    expect(lettersToCol("AA")).toBe(26);
    expect(lettersToCol("AZ")).toBe(51);
  });

  it("evaluates arithmetic, ranges, SUM, AVERAGE, COUNTIF, SUMIF, and IF", () => {
    const wb = makeWorkbook({
      "0,0": "10",
      "1,0": "20",
      "2,0": "30",
      "3,0": "=SUM(A1:A3)",
      "4,0": "=AVERAGE(A1:A3)",
      "5,0": '=COUNTIF(A1:A3, ">15")',
      "6,0": '=SUMIF(A1:A3, ">=20")',
      "7,0": '=IF(A4>50, "Pass", "Fail")',
      "8,0": "=(A1+A2)*2-10/2",
    });

    const ev = new WorkbookEvaluator(wb);
    expect(ev.evaluateCell(0, 3, 0).value).toBe(60);
    expect(ev.evaluateCell(0, 4, 0).value).toBe(20);
    expect(ev.evaluateCell(0, 5, 0).value).toBe(2);
    expect(ev.evaluateCell(0, 6, 0).value).toBe(50);
    expect(ev.evaluateCell(0, 7, 0).value).toBe("Pass");
    expect(ev.evaluateCell(0, 8, 0).value).toBe(55);
  });

  it("supports VLOOKUP, INDEX/MATCH, and cross-sheet references", () => {
    const wb = makeWorkbook(
      {
        "0,0": "Apple",
        "0,1": "12",
        "1,0": "Banana",
        "1,1": "8",
        "2,0": '=VLOOKUP("Banana", A1:B2, 2, FALSE)',
        "3,0": '=INDEX(B1:B2, MATCH("Apple", A1:A2, 0))',
      },
      [
        {
          id: "s2",
          name: "Summary",
          cells: {
            "0,0": { raw: "=Main!B1+Main!B2" },
          },
          colWidths: {},
          rowHeights: {},
        },
      ]
    );

    const ev = new WorkbookEvaluator(wb);
    expect(ev.evaluateCell(0, 2, 0).value).toBe(8);
    expect(ev.evaluateCell(0, 3, 0).value).toBe(12);
    expect(ev.evaluateCell(1, 0, 0).value).toBe(20);
  });

  it("detects circular references and division by zero cleanly", () => {
    const wb = makeWorkbook({
      "0,0": "=B1+1",
      "0,1": "=A1+1",
      "1,0": "=10/0",
      "1,1": "=IFERROR(10/0, 99)",
    });
    const ev = new WorkbookEvaluator(wb);
    expect(ev.evaluateCell(0, 0, 0).error).toBe("#CYCLE!");
    expect(ev.evaluateCell(0, 1, 0).error).toBe("#DIV/0!");
    expect(ev.evaluateCell(0, 1, 1).value).toBe(99);
  });

  it("shifts relative references while keeping absolute $ references during auto-fill", () => {
    expect(shiftFormula("=C2*D2/$B$8", 1, 0)).toBe("=C3*D3/$B$8");
    expect(shiftFormula("=SUM(A1:A5)", 0, 2)).toBe("=SUM(C1:C5)");
  });

  it("formats currency and percentages cleanly", () => {
    expect(formatDisplayValue({ value: 0.256 }, { format: "percent" })).toBe("25.6%");
    setActiveLang("en");
    expect(formatDisplayValue({ value: 1234.5 }, { format: "currency" })).toBe("$1,234.50");
    setActiveLang("zh");
    expect(formatDisplayValue({ value: 1234.5 }, { format: "currency" })).toBe("¥1,234.50");
    setActiveLang("en");
  });

  it("performs O(affected) incremental dependency invalidation across chains", () => {
    const wb = makeWorkbook({
      "0,0": "10",
      "1,0": "=A1*2",
      "2,0": "=A2+5",
      "0,1": "999",
    });
    const ev = new WorkbookEvaluator(wb);
    expect(ev.evaluateCell(0, 2, 0).value).toBe(25);
    expect(ev.evaluateCell(0, 0, 1).value).toBe(999);

    // Mutate A1 -> invalidate only A1 + downstream A2, A3
    wb.sheets[0].cells["0,0"] = { raw: "50" };
    ev.invalidateCells(0, [{ r: 0, c: 0 }]);
    expect(ev.evaluateCell(0, 1, 0).value).toBe(100);
    expect(ev.evaluateCell(0, 2, 0).value).toBe(105);
    expect(ev.getDisplayValue(0, 2, 0).text).toBe("105");
  });

  it("evaluates SUMIFS, COUNTIFS, AVERAGEIF, XLOOKUP, IFNA, TEXTJOIN, and DATEDIF", () => {
    const wb = makeWorkbook({
      "0,0": "East", "0,1": "A", "0,2": "100",
      "1,0": "East", "1,1": "B", "1,2": "200",
      "2,0": "South", "2,1": "A", "2,2": "300",
      "3,0": '=SUMIFS(C1:C3, A1:A3, "East", B1:B3, "B")',
      "3,1": '=COUNTIFS(A1:A3, "East", C1:C3, ">=100")',
      "3,2": '=AVERAGEIF(A1:A3, "East", C1:C3)',
      "4,0": '=XLOOKUP("South", A1:A3, C1:C3, 0)',
      "4,1": '=IFNA(XLOOKUP("North", A1:A3, C1:C3), "Missing")',
      "4,2": '=TEXTJOIN("-", TRUE, A1, "", B1)',
      "5,0": '=DATEDIF("2026-01-01", "2026-01-31", "D")',
    });
    const ev = new WorkbookEvaluator(wb);
    expect(ev.evaluateCell(0, 3, 0).value).toBe(200);
    expect(ev.evaluateCell(0, 3, 1).value).toBe(2);
    expect(ev.evaluateCell(0, 3, 2).value).toBe(150);
    expect(ev.evaluateCell(0, 4, 0).value).toBe(300);
    expect(ev.evaluateCell(0, 4, 1).value).toBe("Missing");
    expect(ev.evaluateCell(0, 4, 2).value).toBe("East-A");
    expect(ev.evaluateCell(0, 5, 0).value).toBe(30);
  });
});
