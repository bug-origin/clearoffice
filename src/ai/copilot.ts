import type { CellStyle, LiteWorkbook, SheetSelectionInfo } from "@/types/sheet";
import type { RawAiSlide } from "@/editors/slides/slideAi";
import { WorkbookEvaluator, cellKey, colToLetters, formatCoord } from "@/editors/sheet/formula";
import { domToLiteDoc } from "@/editors/word/codec";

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

export function getQuickPrompts(mode: CopilotMode, hasSelection = false): QuickPrompt[] {
  if (mode === "word") {
    return hasSelection
      ? [
          { label: "深度润色", desc: "保留原意并提升专业度", prompt: "请深度润色我当前选中的文本，提升清晰度与逻辑流畅度，直接给出对比说明并通过 replaceSelection 返回改写后的正文。" },
          { label: "精简提炼", desc: "压缩冗余，直击重点", prompt: "请将我当前选中的文本精简压缩 30%–50%，保留全部关键信息，通过 replaceSelection 返回结果。" },
          { label: "地道翻译", desc: "中英自动互译", prompt: "请将我当前选中的文本翻译为自然地道的英文（如原文为英文则译为中文），通过 replaceSelection 返回译文。" },
          { label: "转为表格", desc: "提炼结构化对照表", prompt: "请将我当前选中的文本整理为清晰的 Markdown 表格，通过 replaceSelection 替换。" },
        ]
      : [
          { label: "全篇纠错校对", desc: "错别字 / 语病 / 术语统一", prompt: "请仔细通读全篇文档，找出错别字、语病、标点问题和术语不统一之处，给出简明清单，并通过 replaceText 动作提供精确的一键修正对。" },
          { label: "提炼摘要+待办", desc: "核心结论与可执行清单", prompt: "请提炼全文核心结论（3 条）及可落地的行动待办（使用 ☐ 清单格式），并通过 insertAtCursor（position 设为 top）让我一键插入到文档开头。" },
          { label: "结构化重写", desc: "标题分层 + 表格 + 要点", prompt: "请保留文档全部事实与数据，将其重新组织为层次清晰的正式文档（含分级标题、要点列表或对比表格），通过 replaceDocument 提供一键更新。" },
          { label: "续写下一章", desc: "顺接语境自然拓展", prompt: "请基于全文逻辑与语气，自然续写下一节最有价值的实质内容（不要空话），通过 insertAtCursor（position 设为 end）提供一键追加。" },
        ];
  }
  if (mode === "sheet") {
    return [
      { label: "诊断并修复", desc: "查公式错 / 异常值并标红", prompt: "请深度诊断当前工作表：检查公式错误、异常离群值、缺失项和口径问题，用简明要点说明，并给出可直接执行的修复方案（setCells 修复错误 + setStyles 高亮异常项）。" },
      { label: "补全公式列", desc: "自动写动态公式与格式", prompt: "请根据当前表头和数据逻辑，判断最缺失或最有价值的衍生计算列（如合计/差额/占比/增长率/状态评级），使用 setCells 填入动态 Excel 公式（严禁写死计算结果），并用 setStyles 设好数字/货币/百分比格式。" },
      { label: "生成汇总看板", desc: "新建汇总表 + 动态公式", prompt: "请基于当前数据新建一张「汇总分析」工作表（使用 addSheet），包含分类汇总指标（尽量使用 SUMIF / COUNTIF / AVERAGEIF / SUM 等动态跨表公式）、加粗表头样式，并顺便生成一个最直观的图表（createChart）。" },
      { label: "深度洞察出图", desc: "业务结论 + 可视化图表", prompt: "请结合全表统计画像给出 3 条有业务价值的深度洞察与建议，同时通过 createChart 生成最适合呈现核心趋势或对比的图表（bar/line/pie）。" },
    ];
  }
  return [
    { label: "生成完整 PPT", desc: "6 页含 KPI 卡片与表格", prompt: "请围绕当前演示主题，规划并生成一套 6 页高质量完整演示文稿（涵盖 cover 封面、metrics 核心指标卡、bullets 核心洞察、twoCol 双栏对比、table 关键数据表、closing 总结），每页附带自然口语化演讲备注，通过 replaceDeck 输出。" },
    { label: "优化当前页", desc: "精简文字，升级高密度版式", prompt: "请审视当前正在编辑的这一页幻灯片，删去冗余长句，升级为更有视觉层次的版式（如 metrics 指标卡 / twoCol 双栏 / 精炼 bullets / table），通过 updateSlide 原地优化当前页。" },
    { label: "升级全套配色", desc: "AI 统一专业视觉主题", prompt: "请结合本演示文稿的主题气质，设计一套高级协调的视觉配色方案（背景、主文字、次文字、强调色、卡片底色、边框色），简述设计理由并通过 applyTheme 一键应用到全部页面。" },
    { label: "全套演讲稿", desc: "批量写入每页口语备注", prompt: "请为整套演示文稿的每一页撰写自然流畅、承上启下的演讲者备注（每页 80–120 字），通过 setNotes 一次性批量写入全部页面。" },
  ];
}

export function buildSystemPrompt(mode: CopilotMode, context: string): string {
  const base =
    "你是 ClearOffice 深度集成的智能办公副驾驶（Copilot）。你的目标是真正帮用户把活干完，而不只是泛泛给建议。\n" +
    "原则：\n" +
    "1. 先用简洁、有洞察力的中文总结结论或改动要点（2–6 行，禁止客套废话）。\n" +
    "2. 只要用户需求涉及修改、填充、纠错、格式化、建表、画图、生成或改写页面，**必须在回复末尾附上一个标准 ```clearoffice-actions 代码块**（严格合法 JSON，无注释无尾逗号），让用户一键执行并支持撤销。\n" +
    "3. 若只是纯问答咨询且无需改动文档，则直接清晰作答，不输出代码块。\n";

  if (mode === "word") {
    return `${base}
【Word 可执行动作协议】
\`\`\`clearoffice-actions
{
  "summary": "一句话概括本次可执行改动",
  "actions": [
    { "type": "replaceText", "pairs": [{ "find": "精确原文片段", "replace": "修改后文本", "reason": "简短原因" }] },
    { "type": "replaceSelection", "markdown": "替换当前选中内容的 Markdown" },
    { "type": "insertAtCursor", "position": "cursor|top|end", "markdown": "要插入的 Markdown（支持标题/列表/表格/☐ 待办）" },
    { "type": "replaceDocument", "title": "可选新标题", "markdown": "重组后的完整 Markdown 文档" }
  ]
}
\`\`\`
提示：校对纠错优先用 replaceText（确保 find 与原文逐字一致）；改写选中段落优先用 replaceSelection。\n\n【当前文档上下文】\n${context}`;
  }

  if (mode === "sheet") {
    return `${base}
【Excel 可执行动作协议】
支持的内置公式：SUM/AVERAGE/MIN/MAX/COUNT/COUNTA/COUNTBLANK/MEDIAN/ROUND/ABS/IF/IFERROR/IFNA/AND/OR/NOT/SUMIF/SUMIFS/COUNTIF/COUNTIFS/AVERAGEIF/VLOOKUP/XLOOKUP/INDEX/MATCH/LEFT/RIGHT/MID/LEN/TRIM/CONCAT/TEXTJOIN/TODAY/NOW/DATEDIF 等 59 个函数。
\`\`\`clearoffice-actions
{
  "summary": "一句话概括改动",
  "actions": [
    { "type": "setCells", "cells": { "D1": "毛利", "D2": "=B2-C2", "D8": "=SUM(D2:D7)" }, "summary": "写入毛利公式列" },
    { "type": "setStyles", "range": "D2:D8", "style": { "format": "currency", "bold": true, "color": "#0F8A5F", "bg": "#E7F5EF", "align": "right" }, "summary": "设置货币格式" },
    { "type": "addSheet", "name": "汇总分析", "frozenRows": 1, "cells": { "A1": "分类", "B1": "合计", "B2": "=SUM('原表名'!B2:B10)" }, "styles": [{ "range": "A1:B1", "style": { "bold": true, "bg": "#E7F5EF" } }] },
    { "type": "createChart", "title": "核心指标对比", "chartType": "bar|line|pie", "labels": ["项1", "项2"], "series": [{ "name": "金额", "values": [120, 260] }] },
    { "type": "sort", "col": "D", "asc": false }
  ]
}
\`\`\`
提示：凡是计算列/汇总行必须写以 = 开头的动态 Excel 公式，绝不要只填静态数字；style.format 可选 "general"|"number"|"currency"|"percent"。\n\n【当前工作簿数据画像】\n${context}`;
  }

  return `${base}
【PPT 可执行动作协议】
单页 Slide 对象结构（支持 6 种专业版式）：
- "cover" / "closing": { "layout": "cover", "title": "主标题", "subtitle": "副标题", "notes": "备注" }
- "metrics"（3–4 个大数字 KPI 卡片，极具视觉冲击力）: { "layout": "metrics", "title": "页标题", "metrics": [{ "value": "+142%", "label": "年营收增速", "detail": "企业版驱动" }], "notes": "" }
- "bullets": { "layout": "bullets", "title": "页标题", "bullets": ["短句要点1", "短句要点2"], "notes": "" }
- "twoCol": { "layout": "twoCol", "title": "页标题", "leftTitle": "左栏标题", "leftBullets": [], "rightTitle": "右栏标题", "rightBullets": [], "notes": "" }
- "table": { "layout": "table", "title": "页标题", "table": [["列1","列2"],["值1","值2"]], "notes": "" }

\`\`\`clearoffice-actions
{
  "summary": "一句话概括本次演示改动",
  "actions": [
    { "type": "replaceDeck", "slides": [ /* Slide 对象数组 */ ] },
    { "type": "appendSlides", "slides": [ /* 新增 Slide 数组 */ ] },
    { "type": "updateSlide", "slideIndex": 2, "slide": { /* 优化后的单页 Slide，slideIndex 为 1-based，省略则更新当前页 */ } },
    { "type": "applyTheme", "name": "深海科技", "background": "#0F172A", "ink": "#F8FAFC", "muted": "#94A3B8", "accent": "#38BDF8", "cardBg": "#1E293B", "border": "#334155" },
    { "type": "setNotes", "items": [{ "slideIndex": 1, "notes": "第一页演讲备注" }] }
  ]
}
\`\`\`
提示：PPT 严禁大段文字堆砌，每条要点控制在 18 字内；尽量善用 metrics / twoCol / table 让每页有视觉变化。\n\n【当前演示文稿上下文】\n${context}`;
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

export function describeAction(action: CopilotAction): string {
  switch (action.type) {
    case "replaceText":
      return `精确修正 ${action.pairs?.length ?? 0} 处文档内容`;
    case "replaceSelection":
      return action.summary || "替换当前选中文本";
    case "insertAtCursor":
      return action.summary || (action.position === "top" ? "在文档开头插入内容" : action.position === "end" ? "在文档末尾追加内容" : "在光标处插入内容");
    case "replaceDocument":
      return action.summary || "结构化重写整篇文档";
    case "setCells":
      return action.summary || `写入 ${Object.keys(action.cells ?? {}).length} 个单元格 / 公式`;
    case "setStyles":
      return action.summary || `设置 ${action.range} 单元格样式`;
    case "addSheet":
      return action.summary || `新建工作表「${action.name}」（${Object.keys(action.cells ?? {}).length} 格）`;
    case "createChart":
      return `生成${action.chartType === "line" ? "折线图" : action.chartType === "pie" ? "饼图" : "柱状图"}「${action.title}」`;
    case "sort":
      return action.summary || `按 ${action.col} 列${action.asc === false ? "降序" : "升序"}排序`;
    case "replaceDeck":
      return action.summary || `生成并应用整套 ${action.slides?.length ?? 0} 页幻灯片`;
    case "appendSlides":
      return action.summary || `追加 ${action.slides?.length ?? 0} 页新幻灯片`;
    case "updateSlide":
      return action.summary || `原地优化第 ${action.slideIndex ?? "当前"} 页排版`;
    case "applyTheme":
      return `全套切换配色主题「${action.name || action.background}」`;
    case "setNotes":
      return `批量写入 ${action.items?.length ?? 0} 页演讲者备注`;
  }
}

/** Rich structured Markdown serializer for Word AI context (preserves headings, lists, tables, outline!) */
export function serializeWordForAi(root: HTMLElement | null, title: string, selectedText: string): string {
  if (!root) return `文档标题：${title}\n（空白文档）`;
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
      mdLines.push(`[图片: ${b.alt || "嵌入图片"}]`);
    }
  }

  const body = mdLines.join("\n\n").slice(0, 7500);
  const parts = [`文档标题：${title}`];
  if (headings.length) parts.push(`【大纲结构】\n${headings.slice(0, 24).join("\n")}`);
  if (selectedText.trim()) parts.push(`【用户当前划选的文本】\n${selectedText.trim().slice(0, 2500)}`);
  parts.push(`【文档内容（Markdown 结构）】\n${body || "（当前为空白文档）"}`);
  return parts.join("\n\n");
}

/** Rich Spreadsheet Data Profiler: exact A1 coordinates, column schema stats, live formulas AND formula error scan */
export function serializeSheetForAi(
  wb: LiteWorkbook,
  ev: WorkbookEvaluator,
  sheetIndex: number,
  sel: SheetSelectionInfo
): string {
  const sheet = wb.sheets[sheetIndex];
  if (!sheet) return "（空工作簿）";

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

  // 1. Per-column schema & statistical summary across ALL rows
  const schemaLines: string[] = [];
  for (let c = 0; c <= scanMaxC; c++) {
    const rows = colRows.get(c);
    if (!rows?.length) continue;
    const letter = colToLetters(c);
    const header = ev.getDisplayValue(sheetIndex, 0, c).text || `列${letter}`;
    let numCnt = 0, txtCnt = 0, formulaCnt = 0, sum = 0, min = Infinity, max = -Infinity;
    const samples: string[] = [];
    for (const r of rows) {
      if (r === 0 || r > scanMaxR) continue;
      const cell = sheet.cells[cellKey(r, c)];
      if (!cell?.raw?.trim()) continue;
      if (cell.raw.trim().startsWith("=")) formulaCnt++;
      const res = ev.evaluateCell(sheetIndex, r, c);
      if (res.error && errors.length < 15) errors.push(`${formatCoord(r, c)}: ${res.error} (公式: ${cell.raw})`);
      if (typeof res.value === "number" && Number.isFinite(res.value)) {
        numCnt++; sum += res.value; if (res.value < min) min = res.value; if (res.value > max) max = res.value;
      } else if (res.value !== null && res.value !== "") {
        txtCnt++;
        const s = String(res.value);
        if (samples.length < 4 && !samples.includes(s)) samples.push(s);
      }
    }
    const stat = numCnt > 0
      ? `数值(${numCnt}项, 合计=${Math.round(sum * 100) / 100}, 均值=${Math.round((sum / numCnt) * 100) / 100}, 范围=${min}..${max})`
      : `文本(${txtCnt}项${samples.length ? `, 示例: ${samples.join("/")}` : ""})`;
    schemaLines.push(`- ${letter}列「${header}」: ${stat}${formulaCnt ? `, 含${formulaCnt}个公式` : ""}`);
  }

  // 2. Coordinate-tagged table preview (first 38 rows, showing both value & formula)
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
    if (items.length) previewLines.push(`第${r + 1}行: ${items.join(" | ")}`);
  }

  const out = [
    `工作簿：${wb.title} | 全部工作表：${wb.sheets.map((s) => s.name).join("、")}`,
    `当前表：${sheet.name}（数据范围 A1:${formatCoord(maxR, maxC)}，共 ${keys.length} 非空单元格）`,
    `当前选区：${sel.address}${sel.rawValue ? `（内容: ${sel.rawValue}）` : ""}${sel.stats.numericCount > 1 ? ` | 选区统计: 计数=${sel.stats.count}, 求和=${Math.round(sel.stats.sum * 100) / 100}, 均值=${Math.round(sel.stats.avg * 100) / 100}` : ""}`,
  ];
  if (errors.length) out.push(`【检测到的公式错误】\n${errors.join("\n")}`);
  if (schemaLines.length) out.push(`【全表列结构画像】\n${schemaLines.join("\n")}`);
  if (previewLines.length) out.push(`【数据明细（带坐标与公式）】\n${previewLines.join("\n")}`);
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
