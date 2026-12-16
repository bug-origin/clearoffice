import type { AppLanguage } from "@/types/app";
import type { CellStyle, LiteWorkbook, SheetSelectionInfo } from "@/types/sheet";
import type { RawAiSlide } from "@/editors/slides/slideAi";
import { WorkbookEvaluator, cellKey, colToLetters, formatCoord } from "@/editors/sheet/formula";
import { domToLiteDoc } from "@/editors/word/codec";
import { getActiveLang, tr, type MessageKey } from "@/i18n";

export type CopilotMode = "word" | "sheet" | "slides";

export type WordAction =
  | { type: "replaceText"; pairs: Array<{ find: string; replace: string; reason?: string }> }
  | { type: "replaceSelection"; markdown: string; summary?: string }
  | { type: "insertAtCursor"; markdown: string; position?: "cursor" | "top" | "end"; summary?: string }
  | { type: "replaceDocument"; title?: string; markdown: string; summary?: string };

export type SheetAction =
  | { type: "setCells"; sheet?: string; cells: Record<string, string>; summary?: string }
  | { type: "setStyles"; sheet?: string; range: string; style: Partial<CellStyle>; summary?: string }
  | { type: "addSheet"; name: string; cells: Record<string, string>; styles?: Array<{ range: string; style: Partial<CellStyle> }>; frozenRows?: number; summary?: string }
  | { type: "createChart"; title: string; chartType?: "bar" | "line" | "pie"; labels: string[]; series: Array<{ name: string; values: number[] }> }
  | { type: "sort"; col: string; asc?: boolean; summary?: string };

export type SlidesAction =
  | { type: "replaceDeck"; slides: RawAiSlide[]; summary?: string }
  | { type: "appendSlides"; slides: RawAiSlide[]; summary?: string }
  | { type: "updateSlide"; slideIndex?: number; slide: RawAiSlide; summary?: string }
  | { type: "applyTheme"; name?: string; background: string; ink?: string; muted?: string; accent?: string; cardBg?: string; border?: string }
  | { type: "setNotes"; items: Array<{ slideIndex: number; notes: string }> };

export type CopilotAction = WordAction | SheetAction | SlidesAction;

export interface CopilotPlan {
  summary?: string;
  actions: CopilotAction[];
}

export interface ParsedCopilotReply {
  displayText: string;
  plan: CopilotPlan | null;
  hasIncompleteBlock: boolean;
}

export interface QuickPrompt {
  label: string;
  desc: string;
  prompt: string;
}

export function getQuickPrompts(
  mode: CopilotMode,
  hasSelection = false,
  lang: AppLanguage = getActiveLang()
): QuickPrompt[] {
  const pick = (ids: string[]) =>
    ids.map((id) => ({
      label: tr(lang, `qp.${mode}.${id}.label` as MessageKey),
      desc: tr(lang, `qp.${mode}.${id}.desc` as MessageKey),
      prompt: tr(lang, `qp.${mode}.${id}.prompt` as MessageKey),
    }));
  if (mode === "word") {
    return pick(hasSelection ? ["polish", "concise", "translate", "toTable"] : ["proofread", "summary", "restructure", "continue"]);
  }
  if (mode === "sheet") {
    return pick(["audit", "formulas", "dashboard", "insights"]);
  }
  return pick(["deck", "upgrade", "theme", "notes"]);
}

export function buildSystemPrompt(
  mode: CopilotMode,
  context: string,
  lang: AppLanguage = getActiveLang()
): string {
  const replyLangRule =
    lang === "zh"
      ? "1. Respond concisely in Simplified Chinese (2-6 short lines of insights or key changes, zero filler)."
      : "1. Respond concisely in English (or match the user's prompt language; 2-6 short lines of insights or key changes, zero filler).";
  const base =
    "You are the deeply integrated AI Copilot inside ClearOffice. Your goal is to directly complete the user's work rather than giving generic advice.\n" +
    "Rules:\n" +
    `${replyLangRule}\n` +
    "2. Whenever the request involves editing, filling, proofreading, formatting, creating sheets/charts, or generating/upgrading slides, you MUST append a valid ```clearoffice-actions JSON block at the end (strict JSON, no comments, no trailing commas) so the user can apply it in one click with undo.\n" +
    "3. If the user only asks a question requiring no document change, answer clearly without an action block.\n";

  if (mode === "word") {
    return `${base}
[Word Executable Action Protocol]
\`\`\`clearoffice-actions
{
  "summary": "One-sentence summary of the executable edit",
  "actions": [
    { "type": "replaceText", "pairs": [{ "find": "exact original snippet", "replace": "corrected text", "reason": "brief reason" }] },
    { "type": "replaceSelection", "markdown": "Rewritten Markdown replacing the current selection" },
    { "type": "insertAtCursor", "position": "cursor|top|end", "markdown": "Markdown to insert (headings, lists, tables, ☐ checklists)" },
    { "type": "replaceDocument", "title": "Optional new title", "markdown": "Reorganized full Markdown document" }
  ]
}
\`\`\`
Tips: Prefer replaceText for proofreading (make sure find matches verbatim); prefer replaceSelection for rewriting selected text.\n\n[Current Document Context]\n${context}`;
  }

  if (mode === "sheet") {
    return `${base}
[Excel Executable Action Protocol]
Supported built-in formulas (59 functions): SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, COUNTBLANK, MEDIAN, ROUND, ABS, IF, IFERROR, IFNA, AND, OR, NOT, SUMIF, SUMIFS, COUNTIF, COUNTIFS, AVERAGEIF, VLOOKUP, XLOOKUP, INDEX, MATCH, LEFT, RIGHT, MID, LEN, TRIM, CONCAT, TEXTJOIN, TODAY, NOW, DATEDIF, etc.
\`\`\`clearoffice-actions
{
  "summary": "One-sentence summary of the edit",
  "actions": [
    { "type": "setCells", "cells": { "D1": "Margin", "D2": "=B2-C2", "D8": "=SUM(D2:D7)" }, "summary": "Add margin formula column" },
    { "type": "setStyles", "range": "D2:D8", "style": { "format": "currency", "bold": true, "color": "#0F8A5F", "bg": "#E7F5EF", "align": "right" }, "summary": "Format as currency" },
    { "type": "addSheet", "name": "Summary", "frozenRows": 1, "cells": { "A1": "Category", "B1": "Total", "B2": "=SUM('Sheet1'!B2:B10)" }, "styles": [{ "range": "A1:B1", "style": { "bold": true, "bg": "#E7F5EF" } }] },
    { "type": "createChart", "title": "Key Metrics", "chartType": "bar|line|pie", "labels": ["Item 1", "Item 2"], "series": [{ "name": "Amount", "values": [120, 260] }] },
    { "type": "sort", "col": "D", "asc": false }
  ]
}
\`\`\`
Tips: Always write live Excel formulas starting with = for calculated columns/totals rather than hardcoded numbers. style.format options: "general"|"number"|"currency"|"percent".\n\n[Current Workbook Data Profile]\n${context}`;
  }

  return `${base}
[PPT Executable Action Protocol]
Slide object schemas (6 layouts):
- "cover" / "closing": { "layout": "cover", "title": "Main title", "subtitle": "Subtitle", "notes": "Speaker notes" }
- "metrics" (3-4 bold KPI cards): { "layout": "metrics", "title": "Slide title", "metrics": [{ "value": "+142%", "label": "YoY Growth", "detail": "Driven by enterprise" }], "notes": "" }
- "bullets": { "layout": "bullets", "title": "Slide title", "bullets": ["Concise point 1", "Concise point 2"], "notes": "" }
- "twoCol": { "layout": "twoCol", "title": "Slide title", "leftTitle": "Left heading", "leftBullets": [], "rightTitle": "Right heading", "rightBullets": [], "notes": "" }
- "table": { "layout": "table", "title": "Slide title", "table": [["Col 1","Col 2"],["Val 1","Val 2"]], "notes": "" }

\`\`\`clearoffice-actions
{
  "summary": "One-sentence summary of the slide changes",
  "actions": [
    { "type": "replaceDeck", "slides": [ /* Array of slide objects */ ] },
    { "type": "appendSlides", "slides": [ /* Array of new slide objects */ ] },
    { "type": "updateSlide", "slideIndex": 2, "slide": { /* Upgraded single slide; 1-based slideIndex, omit for current slide */ } },
    { "type": "applyTheme", "name": "Deep Ocean", "background": "#0F172A", "ink": "#F8FAFC", "muted": "#94A3B8", "accent": "#38BDF8", "cardBg": "#1E293B", "border": "#334155" },
    { "type": "setNotes", "items": [{ "slideIndex": 1, "notes": "Speaker script for slide 1" }] }
  ]
}
\`\`\`
Tips: Avoid walls of text; keep bullets crisp and leverage metrics / twoCol / table layouts for visual variety.\n\n[Current Presentation Context]\n${context}`;
}

/** Parse AI reply into clean prose + optional structured executable CopilotPlan (streaming-safe) */
export function parseCopilotResponse(raw: string, isStreaming = false): ParsedCopilotReply {
  const openRe = /```(?:clearoffice-actions|actions)\s*\n?/i;
  const match = raw.match(openRe);
  if (!match || match.index === undefined) {
    return { displayText: raw.trim(), plan: null, hasIncompleteBlock: false };
  }

  const start = match.index;
  const afterOpen = raw.slice(start + match[0].length);
  const closeIdx = afterOpen.indexOf("```");

  if (closeIdx === -1) {
    // Still streaming the action block (or unclosed block) — hide raw JSON from user
    const before = raw.slice(0, start).trim();
    if (!isStreaming) {
      const salvaged = tryParsePlan(afterOpen.trim());
      if (salvaged) return { displayText: before, plan: salvaged, hasIncompleteBlock: false };
    }
    return { displayText: before, plan: null, hasIncompleteBlock: true };
  }

  const jsonBody = afterOpen.slice(0, closeIdx).trim();
  const rest = afterOpen.slice(closeIdx + 3).trim();
  const displayText = [raw.slice(0, start).trim(), rest].filter(Boolean).join("\n\n");
  const plan = tryParsePlan(jsonBody);
  return { displayText: displayText || plan?.summary || "", plan, hasIncompleteBlock: false };
}

function tryParsePlan(text: string): CopilotPlan | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    const actions: CopilotAction[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.actions)
      ? parsed.actions
      : parsed?.type
      ? [parsed]
      : [];
    const valid = actions.filter((a): a is CopilotAction => Boolean(a && typeof a === "object" && typeof a.type === "string"));
    if (!valid.length) return null;
    return { summary: typeof parsed?.summary === "string" ? parsed.summary : undefined, actions: valid };
  } catch {
    return null;
  }
}

export function describeAction(action: CopilotAction, lang: AppLanguage = getActiveLang()): string {
  switch (action.type) {
    case "replaceText":
      return tr(lang, "copilot.act.replaceText", { count: action.pairs?.length ?? 0 });
    case "replaceSelection":
      return action.summary || tr(lang, "copilot.act.replaceSelection");
    case "insertAtCursor":
      return (
        action.summary ||
        tr(lang, action.position === "top" ? "copilot.act.insertTop" : action.position === "end" ? "copilot.act.insertEnd" : "copilot.act.insertCursor")
      );
    case "replaceDocument":
      return action.summary || tr(lang, "copilot.act.replaceDocument");
    case "setCells":
      return action.summary || tr(lang, "copilot.act.setCells", { count: Object.keys(action.cells ?? {}).length });
    case "setStyles":
      return action.summary || tr(lang, "copilot.act.setStyles", { range: action.range });
    case "addSheet":
      return action.summary || tr(lang, "copilot.act.addSheet", { name: action.name, count: Object.keys(action.cells ?? {}).length });
    case "createChart":
      return tr(lang, "copilot.act.createChart", {
        chartType: tr(lang, action.chartType === "line" ? "chart.line" : action.chartType === "pie" ? "chart.pie" : "chart.bar"),
        title: action.title,
      });
    case "sort":
      return action.summary || tr(lang, "copilot.act.sort", { col: action.col, order: tr(lang, action.asc === false ? "copilot.act.sortDesc" : "copilot.act.sortAsc") });
    case "replaceDeck":
      return action.summary || tr(lang, "copilot.act.replaceDeck", { count: action.slides?.length ?? 0 });
    case "appendSlides":
      return action.summary || tr(lang, "copilot.act.appendSlides", { count: action.slides?.length ?? 0 });
    case "updateSlide":
      return action.summary || tr(lang, "copilot.act.updateSlide", { index: action.slideIndex ?? tr(lang, "copilot.act.currentSlide") });
    case "applyTheme":
      return tr(lang, "copilot.act.applyTheme", { name: action.name || action.background });
    case "setNotes":
      return tr(lang, "copilot.act.setNotes", { count: action.items?.length ?? 0 });
  }
}

/** Rich structured Markdown serializer for Word AI context (preserves headings, lists, tables, outline). */
export function serializeWordForAi(root: HTMLElement | null, title: string, selectedText: string): string {
  if (!root) return `Document title: ${title}\n(Empty document)`;
  const doc = domToLiteDoc(root, title);
  const flatRuns = (runs: Array<{ text: string; bold?: boolean }>) =>
    runs.map((r) => (r.bold ? `**${r.text}**` : r.text)).join("");

  const headings: string[] = [];
  const mdLines: string[] = [];
  for (const b of doc.blocks) {
    if (b.type === "heading") {
      const txt = flatRuns(b.runs).trim();
      if (txt) headings.push(`${"  ".repeat(b.level - 1)}- H${b.level} ${txt}`);
      mdLines.push(`${"#".repeat(b.level)} ${txt}`);
    } else if (b.type === "paragraph") {
      const txt = flatRuns(b.runs);
      if (txt.trim()) mdLines.push(txt);
    } else if (b.type === "list") {
      mdLines.push(b.items.map((it, i) => `${b.ordered ? `${i + 1}.` : "-"} ${flatRuns(it)}`).join("\n"));
    } else if (b.type === "quote") {
      mdLines.push(`> ${flatRuns(b.runs)}`);
    } else if (b.type === "code") {
      mdLines.push(`\`\`\`\n${b.text}\n\`\`\``);
    } else if (b.type === "table") {
      mdLines.push(b.rows.map((row) => `| ${row.map((c) => flatRuns(c)).join(" | ")} |`).join("\n"));
    } else if (b.type === "divider") {
      mdLines.push("---");
    } else if (b.type === "image") {
      mdLines.push(`[Image: ${b.alt || "embedded image"}]`);
    }
  }

  const body = mdLines.join("\n\n").slice(0, 7500);
  const parts = [`Document title: ${title}`];
  if (headings.length) parts.push(`[Outline]\n${headings.slice(0, 24).join("\n")}`);
  if (selectedText.trim()) parts.push(`[Selected Text]\n${selectedText.trim().slice(0, 2500)}`);
  parts.push(`[Document Content (Markdown)]\n${body || "(Empty document)"}`);
  return parts.join("\n\n");
}

/** Rich Spreadsheet Data Profiler: exact A1 coordinates, column schema stats, live formulas and formula error scan. */
export function serializeSheetForAi(
  wb: LiteWorkbook,
  ev: WorkbookEvaluator,
  sheetIndex: number,
  sel: SheetSelectionInfo
): string {
  const sheet = wb.sheets[sheetIndex];
  if (!sheet) return "(Empty workbook)";

  const keys = Object.keys(sheet.cells);
  let maxR = 0, maxC = 0;
  const colRows = new Map<number, number[]>();
  const errors: string[] = [];

  for (const k of keys) {
    const comma = k.indexOf(",");
    const r = Number(k.slice(0, comma)), c = Number(k.slice(comma + 1));
    if (r > maxR) maxR = r;
    if (c > maxC) maxC = c;
    let list = colRows.get(c);
    if (!list) { list = []; colRows.set(c, list); }
    list.push(r);
  }

  const scanMaxR = Math.min(maxR, 2000);
  const scanMaxC = Math.min(maxC, 25);

  const schemaLines: string[] = [];
  for (let c = 0; c <= scanMaxC; c++) {
    const rows = colRows.get(c);
    if (!rows?.length) continue;
    const letter = colToLetters(c);
    const header = ev.getDisplayValue(sheetIndex, 0, c).text || `Col ${letter}`;
    let numCnt = 0, txtCnt = 0, formulaCnt = 0, sum = 0, min = Infinity, max = -Infinity;
    const samples: string[] = [];
    for (const r of rows) {
      if (r === 0 || r > scanMaxR) continue;
      const cell = sheet.cells[cellKey(r, c)];
      if (!cell?.raw?.trim()) continue;
      if (cell.raw.trim().startsWith("=")) formulaCnt++;
      const res = ev.evaluateCell(sheetIndex, r, c);
      if (res.error && errors.length < 15) errors.push(`${formatCoord(r, c)}: ${res.error} (formula: ${cell.raw})`);
      if (typeof res.value === "number" && Number.isFinite(res.value)) {
        numCnt++; sum += res.value; if (res.value < min) min = res.value; if (res.value > max) max = res.value;
      } else if (res.value !== null && res.value !== "") {
        txtCnt++;
        const s = String(res.value);
        if (samples.length < 4 && !samples.includes(s)) samples.push(s);
      }
    }
    const stat = numCnt > 0
      ? `numeric(n=${numCnt}, sum=${Math.round(sum * 100) / 100}, avg=${Math.round((sum / numCnt) * 100) / 100}, range=${min}..${max})`
      : `text(n=${txtCnt}${samples.length ? `, samples: ${samples.join("/")}` : ""})`;
    schemaLines.push(`- Col ${letter} "${header}": ${stat}${formulaCnt ? `, ${formulaCnt} formula(s)` : ""}`);
  }

  const previewLines: string[] = [];
  for (let r = 0; r <= Math.min(maxR, 38); r++) {
    const items: string[] = [];
    for (let c = 0; c <= Math.min(maxC, 12); c++) {
      const cell = sheet.cells[cellKey(r, c)];
      if (!cell?.raw?.trim()) continue;
      const coord = formatCoord(r, c);
      const disp = ev.getDisplayValue(sheetIndex, r, c).text;
      items.push(cell.raw.trim().startsWith("=") ? `${coord}=${disp}[${cell.raw.trim()}]` : `${coord}=${disp}`);
    }
    if (items.length) previewLines.push(`Row ${r + 1}: ${items.join(" | ")}`);
  }

  const out = [
    `Workbook: ${wb.title} | Sheets: ${wb.sheets.map((s) => s.name).join(", ")}`,
    `Active sheet: ${sheet.name} (range A1:${formatCoord(maxR, maxC)}, ${keys.length} non-empty cells)`,
    `Selection: ${sel.address}${sel.rawValue ? ` (raw: ${sel.rawValue})` : ""}${sel.stats.numericCount > 1 ? ` | stats: count=${sel.stats.count}, sum=${Math.round(sel.stats.sum * 100) / 100}, avg=${Math.round(sel.stats.avg * 100) / 100}` : ""}`,
  ];
  if (errors.length) out.push(`[Formula Errors Detected]\n${errors.join("\n")}`);
  if (schemaLines.length) out.push(`[Column Schema Summary]\n${schemaLines.join("\n")}`);
  if (previewLines.length) out.push(`[Rows with Coordinates & Formulas]\n${previewLines.join("\n")}`);
  return out.join("\n\n").slice(0, 8000);
}

export interface DiffSpan {
  kind: "same" | "del" | "add";
  text: string;
}

/** Lightweight LCS token diff (handles CJK chars + Latin words) for inline Before/After preview */
export function computeTextDiff(before: string, after: string): DiffSpan[] {
  const tokenize = (s: string) => s.match(/[\u4e00-\u9fff]|[A-Za-z0-9_]+|\s+|[^\s]/g) ?? [];
  const a = tokenize(before), b = tokenize(after);
  if (a.length * b.length > 60_000) {
    return [{ kind: "del", text: before }, { kind: "add", text: after }];
  }
  const m = a.length, n = b.length;
  const dp = new Int32Array((m + 1) * (n + 1));
  const W = n + 1;
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i * W + j] = a[i] === b[j] ? dp[(i + 1) * W + (j + 1)] + 1 : Math.max(dp[(i + 1) * W + j], dp[i * W + (j + 1)]);
    }
  }
  const spans: DiffSpan[] = [];
  const push = (kind: DiffSpan["kind"], text: string) => {
    const last = spans[spans.length - 1];
    if (last && last.kind === kind) last.text += text;
    else spans.push({ kind, text });
  };
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) { push("same", a[i]); i++; j++; }
    else if (dp[(i + 1) * W + j] >= dp[i * W + (j + 1)]) { push("del", a[i++]); }
    else { push("add", b[j++]); }
  }
  while (i < m) push("del", a[i++]);
  while (j < n) push("add", b[j++]);
  return spans;
}

/** Parse A1 or A1:D10 range string into 0-based bounds */
export function parseRangeRef(ref: string): { r1: number; c1: number; r2: number; c2: number } | null {
  const parseOne = (s: string) => {
    const m = s.trim().match(/^\$?([A-Za-z]{1,3})\$?(\d+)$/);
    if (!m) return null;
    let c = 0;
    for (let i = 0; i < m[1].length; i++) c = c * 26 + ((m[1].charCodeAt(i) & ~32) - 64);
    const r = Number(m[2]) - 1;
    return r >= 0 && c > 0 ? { r, c: c - 1 } : null;
  };
  const [a, b] = ref.split(":");
  const p1 = parseOne(a);
  if (!p1) return null;
  const p2 = b ? parseOne(b) : p1;
  if (!p2) return null;
  return { r1: Math.min(p1.r, p2.r), c1: Math.min(p1.c, p2.c), r2: Math.max(p1.r, p2.r), c2: Math.max(p1.c, p2.c) };
}
