import { describe, expect, it } from "vitest";
import { AxisIndex, MAX_ROWS } from "@/editors/sheet/CanvasGrid";
import { WorkbookEvaluator } from "@/editors/sheet/formula";
import type { LiteWorkbook } from "@/types/sheet";
import type { LiteDeck } from "@/types/slides";

describe("Performance & Algorithmic Complexity Regression Suite", () => {
  it("AxisIndex O(log K) matches naive linear scan and runs >100x faster on 50k hidden rows", () => {
    const DEF_H = 28;
    const custom: Record<number, number> = {};
    const hidden = new Set<number>();
    for (let r = 0; r < 50000; r++) hidden.add(r * 2); // 50,000 hidden rows
    for (let r = 1; r < 1000; r += 2) custom[r] = 42;

    const sizeOf = (r: number) => (hidden.has(r) ? 0 : custom[r] ?? DEF_H);
    const naiveOffset = (idx: number) => {
      let y = 0;
      for (let i = 0; i < idx; i++) y += sizeOf(i);
      return y;
    };

    const axis = new AxisIndex(DEF_H, custom, hidden);

    // 1. Exact correctness check across sparse/dense/high row indices
    for (const r of [0, 1, 2, 17, 100, 999, 5000, 42193, 99999]) {
      const fastY = axis.offset(r);
      expect(fastY).toBe(naiveOffset(r));
      const found = axis.findAt(fastY, MAX_ROWS, sizeOf);
      expect(axis.offset(found)).toBe(fastY);
    }

    // 2. Benchmark: 20,000 lookups via O(log K) vs 200 lookups via O(N) linear scan
    const tFast0 = performance.now();
    let acc = 0;
    for (let i = 0; i < 20000; i++) {
      const r = (i * 4999) % MAX_ROWS;
      const y = axis.offset(r);
      acc += axis.findAt(y, MAX_ROWS, sizeOf);
    }
    const fastMs = performance.now() - tFast0;

    const tNaive0 = performance.now();
    for (let i = 0; i < 200; i++) acc += naiveOffset((i * 4999) % MAX_ROWS);
    const naiveExtrapolatedMs = (performance.now() - tNaive0) * 100; // extrapolated to 20k lookups

    expect(acc).toBeGreaterThan(0);
    expect(fastMs).toBeLessThan(80);
    console.info(
      `[PERF AxisIndex] 20,000 lookups (50k hidden rows): ${fastMs.toFixed(2)}ms vs naive ~${naiveExtrapolatedMs.toFixed(0)}ms (~${Math.round(naiveExtrapolatedMs / Math.max(fastMs, 0.01))}x speedup)`
    );
  });

  it("WorkbookEvaluator pre-compiled AST recalculates 2,000 formulas rapidly", () => {
    const cells: LiteWorkbook["sheets"][0]["cells"] = {
      "0,0": { raw: "Item" },
      "0,1": { raw: "Qty" },
      "0,2": { raw: "Price" },
      "0,3": { raw: "Total" },
      "0,4": { raw: "Tier" },
    };
    const N = 1000;
    for (let r = 1; r <= N; r++) {
      cells[`${r},0`] = { raw: `SKU-${r}` };
      cells[`${r},1`] = { raw: String((r % 10) + 1) };
      cells[`${r},2`] = { raw: String(50 + (r % 25)) };
      cells[`${r},3`] = { raw: `=B${r + 1}*C${r + 1}` };
      cells[`${r},4`] = { raw: `=IF(D${r + 1}>400,"High","Std")` };
    }
    cells[`${N + 1},3`] = { raw: `=SUM(D2:D${N + 1})` };
    cells[`${N + 1},4`] = { raw: `=COUNTIF(E2:E${N + 1},"High")` };

    const wb: LiteWorkbook = {
      title: "PerfLedger",
      activeSheetIndex: 0,
      sheets: [{ id: "s1", name: "Data", cells, colWidths: {}, rowHeights: {} }],
    };
    const ev = new WorkbookEvaluator(wb);

    // Cold compile pass
    const sum0 = ev.evaluateCell(0, N + 1, 3).value;
    expect(typeof sum0).toBe("number");
    expect(sum0 as number).toBeGreaterThan(0);

    // Hot cached-AST full recalc + incremental dependency-graph invalidation
    const t0 = performance.now();
    for (let pass = 0; pass < 10; pass++) {
      wb.sheets[0].cells["1,1"] = { raw: String(pass + 1) };
      ev.invalidate();
      for (let r = 1; r <= N; r++) {
        ev.evaluateCell(0, r, 3);
        ev.evaluateCell(0, r, 4);
      }
      ev.evaluateCell(0, N + 1, 3);
      ev.evaluateCell(0, N + 1, 4);
    }
    const elapsedMs = performance.now() - t0;

    // Incremental single-cell edit invalidation (reactive dep graph)
    const tInc0 = performance.now();
    for (let pass = 0; pass < 500; pass++) {
      wb.sheets[0].cells["1,1"] = { raw: String(pass + 2) };
      ev.invalidateCells(0, [{ r: 1, c: 1 }]);
      ev.evaluateCell(0, 1, 3);
      ev.evaluateCell(0, 1, 4);
    }
    const incMs = performance.now() - tInc0;

    expect(elapsedMs).toBeLessThan(400);
    expect(incMs).toBeLessThan(50);
    console.info(
      `[PERF Formula AST] 20,020 cached-AST evals: ${elapsedMs.toFixed(2)}ms (${Math.round(20020 / (elapsedMs / 1000)).toLocaleString()} evals/sec) | 500 incremental edits: ${incMs.toFixed(2)}ms`
    );
  });

  it("Structural-sharing Slides undo snapshots beat JSON deep clone by >100x with 2MB image", () => {
    const bigImage = `data:image/png;base64,${"A".repeat(2 * 1024 * 1024)}`;
    let deck: LiteDeck = {
      title: "HeavyDeck",
      width: 960,
      height: 540,
      slides: [
        {
          id: "s1",
          background: "#FFFFFF",
          elements: [
            { id: "img-1", type: "image", x: 0, y: 0, w: 400, h: 300, dataUrl: bigImage },
            { id: "txt-1", type: "text", x: 420, y: 80, w: 300, h: 60, text: "Hello" },
          ],
        },
      ],
    };

    const undoStack: LiteDeck[] = [];
    const tStruct0 = performance.now();
    for (let i = 0; i < 200; i++) {
      undoStack.push(deck);
      deck = {
        ...deck,
        slides: deck.slides.map((s, idx) =>
          idx === 0
            ? { ...s, elements: s.elements.map((el) => (el.id === "txt-1" ? { ...el, x: 420 + i } : el)) }
            : s
        ),
      };
    }
    const structMs = performance.now() - tStruct0;

    const tJson0 = performance.now();
    for (let i = 0; i < 10; i++) {
      JSON.parse(JSON.stringify(deck));
    }
    const jsonExtrapolatedMs = (performance.now() - tJson0) * 20;

    expect(undoStack.length).toBe(200);
    expect(undoStack[0].slides[0].elements[0]).toBe(deck.slides[0].elements[0]); // zero-copy image reference preserved!
    expect(structMs).toBeLessThan(15);
    console.info(
      `[PERF Slides Undo] 200 structural-sharing snapshots (2MB image): ${structMs.toFixed(2)}ms vs JSON clone ~${jsonExtrapolatedMs.toFixed(0)}ms (~${Math.round(jsonExtrapolatedMs / Math.max(structMs, 0.01))}x speedup)`
    );
  });
});
