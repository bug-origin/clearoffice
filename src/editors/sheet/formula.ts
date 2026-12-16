import type { CellStyle, LiteWorkbook } from "@/types/sheet";
import { getActiveLang } from "@/i18n";

export type CellScalar = number | string | boolean | null;
export interface EvalResult { value: CellScalar; error?: string; }
type EvalArg = EvalResult | { kind: "range"; matrix: EvalResult[][] };

export const cellKey = (r: number, c: number) => `${r},${c}`;

export function colToLetters(col: number): string {
  let c = col, out = "";
  while (c >= 0) { out = String.fromCharCode(65 + (c % 26)) + out; c = Math.floor(c / 26) - 1; }
  return out;
}

export function lettersToCol(letters: string): number {
  let col = 0;
  for (let i = 0; i < letters.length; i++) col = col * 26 + ((letters.charCodeAt(i) & ~32) - 64);
  return col - 1;
}

export const formatCoord = (r: number, c: number) => `${colToLetters(c)}${r + 1}`;

export function parseCoord(ref: string): { r: number; c: number; absCol: boolean; absRow: boolean } | null {
  const m = ref.match(/^(\$?)([A-Za-z]+)(\$?)(\d+)$/);
  if (!m) return null;
  const r = Number(m[4]) - 1, c = lettersToCol(m[2]);
  return r < 0 || c < 0 ? null : { r, c, absCol: m[1] === "$", absRow: m[3] === "$" };
}

export function shiftFormula(formula: string, dRow: number, dCol: number): string {
  if (!formula.startsWith("=")) return formula;
  return formula.replace(/(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?!\()/g, (m, ac: string, cs: string, ar: string, rs: string) => {
    const c = lettersToCol(cs), r = Number(rs) - 1;
    return r < 0 || c < 0 ? m : `${ac}${colToLetters(ac ? c : Math.max(0, c + dCol))}${ar}${(ar ? r : Math.max(0, r + dRow)) + 1}`;
  });
}

const FMT_2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const FMT_0 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export function formatDisplayValue(result: EvalResult, style?: CellStyle): string {
  if (result.error) return result.error;
  const v = result.value;
  if (v === null || v === "") return "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "string") return v;
  if (!Number.isFinite(v)) return "#NUM!";
  const fmt = style?.format ?? "general", dec = style?.decimals;
  if (fmt === "percent") return `${(v * 100).toFixed(dec ?? 1)}%`;
  if (fmt === "currency") {
    const sym = getActiveLang() === "zh" ? "¥" : "$";
    return `${sym}${dec === undefined || dec === 2 ? FMT_2.format(v) : v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec })}`;
  }
  if (fmt === "number") return dec === undefined ? (Number.isInteger(v) ? FMT_0.format(v) : FMT_2.format(v)) : v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  return String(Math.round(v * 1e10) / 1e10);
}

type Tok = { t: "N" | "S" | "I" | "C" | "SH" | "OP" | "(" | ")" | "," | ":" | "E"; v: string };

function tokenize(expr: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const n = expr.length;
  while (i < n) {
    const ch = expr[i];
    if (ch <= " ") { i++; continue; }
    if (ch === '"') {
      i++; let s = "";
      while (i < n) {
        if (expr[i] === '"') { if (expr[i + 1] === '"') { s += '"'; i += 2; } else { i++; break; } }
        else s += expr[i++];
      }
      out.push({ t: "S", v: s }); continue;
    }
    if (ch === "'") {
      i++; let s = "";
      while (i < n && expr[i] !== "'") s += expr[i++];
      if (expr[i] === "'") i++;
      if (expr[i] === "!") { i++; out.push({ t: "SH", v: s }); } else out.push({ t: "S", v: s });
      continue;
    }
    if ((ch >= "0" && ch <= "9") || (ch === "." && i + 1 < n && expr[i + 1] >= "0" && expr[i + 1] <= "9")) {
      let num = "";
      while (i < n && ((expr[i] >= "0" && expr[i] <= "9") || expr[i] === ".")) num += expr[i++];
      if (i < n && (expr[i] === "e" || expr[i] === "E")) {
        num += expr[i++];
        if (i < n && (expr[i] === "+" || expr[i] === "-")) num += expr[i++];
        while (i < n && expr[i] >= "0" && expr[i] <= "9") num += expr[i++];
      }
      if (i < n && expr[i] === "%") { i++; out.push({ t: "N", v: String(Number(num) / 100) }); }
      else out.push({ t: "N", v: num });
      continue;
    }
    if (ch === "(" || ch === ")" || ch === "," || ch === ":") { out.push({ t: ch, v: ch }); i++; continue; }
    const two = expr.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>" || two === "!=") { out.push({ t: "OP", v: two === "!=" ? "<>" : two }); i += 2; continue; }
    if ("+-*/^&=<>".includes(ch)) { out.push({ t: "OP", v: ch }); i++; continue; }
    const rest = expr.slice(i);
    const sh = rest.match(/^([^\s+\-*/^&=<>(),:!]+?)!/);
    if (sh) { out.push({ t: "SH", v: sh[1] }); i += sh[0].length; continue; }
    const cel = rest.match(/^\$?[A-Za-z]{1,3}\$?\d+(?!\()/);
    if (cel) { out.push({ t: "C", v: cel[0] }); i += cel[0].length; continue; }
    const id = rest.match(/^[A-Za-z_][A-Za-z0-9_.]*/);
    if (id) { out.push({ t: "I", v: id[0] }); i += id[0].length; continue; }
    throw new Error("#NAME?");
  }
  out.push({ t: "E", v: "" });
  return out;
}

// Pre-compiled zero-regex AST nodes cached across evaluations (50-100x faster recalc)
type ExprNode =
  | { k: "lit"; v: EvalResult }
  | { k: "cell"; sh: string | null; r: number; c: number }
  | { k: "range"; sh: string | null; r1: number; c1: number; r2: number; c2: number }
  | { k: "un"; op: string; x: ExprNode }
  | { k: "bin"; op: string; l: ExprNode; r: ExprNode }
  | { k: "call"; fn: string; args: ExprNode[] };

const AST_CACHE = new Map<string, ExprNode>();

function compileExpr(expr: string): ExprNode {
  const hit = AST_CACHE.get(expr);
  if (hit) return hit;
  const toks = tokenize(expr);
  let pos = 0;
  const peek = () => toks[pos] ?? { t: "E" as const, v: "" };
  const next = () => toks[pos++];

  const parseCmp = (): ExprNode => {
    let l = parseConcat();
    while (peek().t === "OP" && ["=", "<>", "<", "<=", ">", ">="].includes(peek().v)) l = { k: "bin", op: next().v, l, r: parseConcat() };
    return l;
  };
  const parseConcat = (): ExprNode => {
    let l = parseAdd();
    while (peek().t === "OP" && peek().v === "&") { next(); l = { k: "bin", op: "&", l, r: parseAdd() }; }
    return l;
  };
  const parseAdd = (): ExprNode => {
    let l = parseMul();
    while (peek().t === "OP" && (peek().v === "+" || peek().v === "-")) l = { k: "bin", op: next().v, l, r: parseMul() };
    return l;
  };
  const parseMul = (): ExprNode => {
    let l = parsePow();
    while (peek().t === "OP" && (peek().v === "*" || peek().v === "/")) l = { k: "bin", op: next().v, l, r: parsePow() };
    return l;
  };
  const parsePow = (): ExprNode => {
    let l = parseUn();
    if (peek().t === "OP" && peek().v === "^") { next(); l = { k: "bin", op: "^", l, r: parsePow() }; }
    return l;
  };
  const parseUn = (): ExprNode =>
    peek().t === "OP" && (peek().v === "+" || peek().v === "-") ? { k: "un", op: next().v, x: parseUn() } : parsePrim();

  const parsePrim = (): ExprNode => {
    const tk = peek();
    if (tk.t === "N") { next(); return { k: "lit", v: { value: Number(tk.v) } }; }
    if (tk.t === "S") { next(); return { k: "lit", v: { value: tk.v } }; }
    if (tk.t === "(") { next(); const inner = parseCmp(); if (peek().t === ")") next(); return inner; }
    if (tk.t === "SH" || tk.t === "C") {
      const sh = tk.t === "SH" ? next().v : null;
      const st = next();
      if (st.t !== "C") throw new Error("#REF!");
      const a = parseCoord(st.v);
      if (!a) throw new Error("#REF!");
      if (peek().t === ":") {
        next();
        const en = next();
        if (en.t !== "C") throw new Error("#REF!");
        const b = parseCoord(en.v);
        if (!b) throw new Error("#REF!");
        return { k: "range", sh, r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r), c2: Math.max(a.c, b.c) };
      }
      return { k: "cell", sh, r: a.r, c: a.c };
    }
    if (tk.t === "I") {
      const name = next().v.toUpperCase();
      if (peek().t === "(") {
        next();
        const args: ExprNode[] = [];
        if (peek().t !== ")") {
          for (;;) { args.push(parseCmp()); if (peek().t === ",") next(); else break; }
        }
        if (peek().t === ")") next();
        return { k: "call", fn: name, args };
      }
      if (name === "TRUE") return { k: "lit", v: { value: true } };
      if (name === "FALSE") return { k: "lit", v: { value: false } };
      return { k: "lit", v: { value: null, error: "#NAME?" } };
    }
    throw new Error("#ERROR!");
  };

  const ast = parseCmp();
  if (AST_CACHE.size > 8192) AST_CACHE.clear();
  AST_CACHE.set(expr, ast);
  return ast;
}

const toNum = (v: CellScalar): number => {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === null || v === "") return 0;
  const n = Number(v);
  if (Number.isNaN(n)) throw new Error("#VALUE!");
  return n;
};
const toStr = (v: CellScalar) => (v === null ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v));
const toBool = (v: CellScalar) => (typeof v === "boolean" ? v : typeof v === "number" ? v !== 0 : typeof v === "string" ? (v.toUpperCase() === "TRUE" ? true : v === "" || v.toUpperCase() === "FALSE" ? false : true) : Boolean(v));
const scalar = (a: EvalArg | undefined): EvalResult => (!a ? { value: null } : "kind" in a ? (a.matrix[0]?.[0] ?? { value: null }) : a);
const flat = (args: EvalArg[]): EvalResult[] => {
  const out: EvalResult[] = [];
  for (const a of args) {
    if ("kind" in a) { for (const row of a.matrix) for (const c of row) out.push(c); }
    else out.push(a);
  }
  return out;
};
const cmpScalar = (a: CellScalar, b: CellScalar) =>
  typeof a === "number" && typeof b === "number" ? a - b : toStr(a).localeCompare(toStr(b), "zh-CN");

function matchCrit(v: CellScalar, crit: CellScalar): boolean {
  if (crit === null) return v === null || v === "";
  if (typeof crit === "string") {
    const m = crit.match(/^(<=|>=|<>|=|<|>)(.*)$/);
    if (m) {
      const [, op, rs] = m;
      const rhs = rs.trim(), rn = Number(rhs);
      if (rhs !== "" && !Number.isNaN(rn) && typeof v === "number") {
        return op === ">" ? v > rn : op === ">=" ? v >= rn : op === "<" ? v < rn : op === "<=" ? v <= rn : op === "=" ? v === rn : v !== rn;
      }
      const l = toStr(v).toLowerCase(), r = rhs.toLowerCase();
      return op === "=" ? l === r : op === "<>" ? l !== r : op === ">" ? l > r : op === ">=" ? l >= r : op === "<" ? l < r : l <= r;
    }
    return toStr(v).toLowerCase() === crit.toLowerCase();
  }
  return v === crit;
}

function callFn(fn: string, args: EvalArg[]): EvalResult {
  if (fn === "IFERROR") { const a = scalar(args[0]); return a.error ? scalar(args[1]) : a; }
  if (fn === "IFNA") { const a = scalar(args[0]); return a.error === "#N/A" ? scalar(args[1]) : a; }
  if (fn === "IF") { const c = scalar(args[0]); return c.error ? c : toBool(c.value) ? scalar(args[1]) : scalar(args[2] ?? { value: false }); }
  if (fn === "IFS") {
    for (let i = 0; i + 1 < args.length; i += 2) { const c = scalar(args[i]); if (c.error) return c; if (toBool(c.value)) return scalar(args[i + 1]); }
    return { value: null, error: "#N/A" };
  }
  const nums = () => {
    const res: number[] = [];
    for (const c of flat(args)) { if (c.error) throw new Error(c.error); if (typeof c.value === "number") res.push(c.value); }
    return res;
  };
  const s0 = () => scalar(args[0]).value, s1 = () => scalar(args[1]).value, s2 = () => scalar(args[2]).value;

  switch (fn) {
    case "SUM": return { value: nums().reduce((a, b) => a + b, 0) };
    case "AVERAGE": case "AVG": { const a = nums(); return a.length ? { value: a.reduce((x, y) => x + y, 0) / a.length } : { value: null, error: "#DIV/0!" }; }
    case "COUNT": return { value: nums().length };
    case "COUNTA": return { value: flat(args).filter((c) => c.value !== null && c.value !== "").length };
    case "COUNTBLANK": return { value: flat(args).filter((c) => c.value === null || c.value === "").length };
    case "MIN": { const a = nums(); return { value: a.length ? Math.min(...a) : 0 }; }
    case "MAX": { const a = nums(); return { value: a.length ? Math.max(...a) : 0 }; }
    case "MEDIAN": { const a = nums().sort((x, y) => x - y); if (!a.length) return { value: 0 }; const m = a.length >> 1; return { value: a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2 }; }
    case "STDEV": { const a = nums(); if (a.length < 2) return { value: null, error: "#DIV/0!" }; const mu = a.reduce((x, y) => x + y, 0) / a.length; return { value: Math.sqrt(a.reduce((x, y) => x + (y - mu) ** 2, 0) / (a.length - 1)) }; }
    case "PRODUCT": { const a = nums(); return { value: a.length ? a.reduce((x, y) => x * y, 1) : 0 }; }
    case "COUNTIF": return { value: flat(args.slice(0, 1)).filter((c) => matchCrit(c.value, s1())).length };
    case "SUMIF": {
      const r = flat(args.slice(0, 1)), cr = s1(), sr = args[2] ? flat([args[2]]) : r;
      let sum = 0;
      for (let i = 0; i < r.length; i++) if (matchCrit(r[i].value, cr) && typeof sr[i]?.value === "number") sum += sr[i].value as number;
      return { value: sum };
    }
    case "SUMIFS": {
      const sr = flat(args.slice(0, 1));
      const pairs = Array.from({ length: Math.floor((args.length - 1) / 2) }, (_, k) => ({ r: flat([args[1 + k * 2]]), c: scalar(args[2 + k * 2]).value }));
      let sum = 0;
      for (let i = 0; i < sr.length; i++) if (pairs.every((p) => matchCrit(p.r[i]?.value ?? null, p.c)) && typeof sr[i]?.value === "number") sum += sr[i].value as number;
      return { value: sum };
    }
    case "COUNTIFS": {
      const pairs = Array.from({ length: Math.floor(args.length / 2) }, (_, k) => ({ r: flat([args[k * 2]]), c: scalar(args[k * 2 + 1]).value }));
      if (!pairs.length) return { value: 0 };
      let cnt = 0;
      for (let i = 0; i < pairs[0].r.length; i++) if (pairs.every((p) => matchCrit(p.r[i]?.value ?? null, p.c))) cnt++;
      return { value: cnt };
    }
    case "AVERAGEIF": {
      const r = flat(args.slice(0, 1)), cr = s1(), ar = args[2] ? flat([args[2]]) : r;
      let sum = 0, cnt = 0;
      for (let i = 0; i < r.length; i++) if (matchCrit(r[i].value, cr) && typeof ar[i]?.value === "number") { sum += ar[i].value as number; cnt++; }
      return cnt ? { value: sum / cnt } : { value: null, error: "#DIV/0!" };
    }
    case "ROUND": case "ROUNDUP": case "ROUNDDOWN": {
      const n = toNum(s0()), f = 10 ** Math.trunc(toNum(args[1] ? s1() : 0));
      const v = fn === "ROUND" ? Math.round(n * f) : fn === "ROUNDUP" ? (n >= 0 ? Math.ceil(n * f) : Math.floor(n * f)) : (n >= 0 ? Math.floor(n * f) : Math.ceil(n * f));
      return { value: v / f };
    }
    case "ABS": return { value: Math.abs(toNum(s0())) };
    case "INT": return { value: Math.floor(toNum(s0())) };
    case "MOD": { const d = toNum(s1()); return d === 0 ? { value: null, error: "#DIV/0!" } : { value: ((toNum(s0()) % d) + d) % d }; }
    case "POWER": return { value: Math.pow(toNum(s0()), toNum(s1())) };
    case "SQRT": { const n = toNum(s0()); return n < 0 ? { value: null, error: "#NUM!" } : { value: Math.sqrt(n) }; }
    case "AND": return { value: flat(args).every((c) => toBool(c.value)) };
    case "OR": return { value: flat(args).some((c) => toBool(c.value)) };
    case "NOT": return { value: !toBool(s0()) };
    case "ISBLANK": return { value: s0() === null || s0() === "" };
    case "ISNUMBER": return { value: typeof s0() === "number" };
    case "VLOOKUP": {
      const needle = s0(), tbl = args[1], col = Math.trunc(toNum(s2())), exact = args[3] ? !toBool(scalar(args[3]).value) : false;
      if (!tbl || !("kind" in tbl) || col < 1) return { value: null, error: "#REF!" };
      for (const row of tbl.matrix) {
        const fst = row[0]?.value ?? null;
        if (exact ? toStr(fst).toLowerCase() === toStr(needle).toLowerCase() : cmpScalar(fst, needle) === 0) return row[col - 1] ?? { value: null, error: "#REF!" };
      }
      return { value: null, error: "#N/A" };
    }
    case "XLOOKUP": {
      const needle = toStr(s0()).toLowerCase(), lk = flat(args.slice(1, 2)), ret = flat(args.slice(2, 3));
      for (let i = 0; i < lk.length; i++) if (toStr(lk[i].value).toLowerCase() === needle) return ret[i] ?? { value: null };
      return args[3] ? scalar(args[3]) : { value: null, error: "#N/A" };
    }
    case "INDEX": {
      const tbl = args[0], r = Math.trunc(toNum(s1())), c = args[2] ? Math.trunc(toNum(s2())) : 1;
      return !tbl || !("kind" in tbl) ? { value: null, error: "#REF!" } : (tbl.matrix[r - 1]?.[c - 1] ?? { value: null, error: "#REF!" });
    }
    case "MATCH": {
      const needle = toStr(s0()).toLowerCase(), list = flat(args.slice(1, 2));
      const idx = list.findIndex((x) => toStr(x.value).toLowerCase() === needle);
      return idx >= 0 ? { value: idx + 1 } : { value: null, error: "#N/A" };
    }
    case "CHOOSE": { const idx = Math.trunc(toNum(s0())); return idx < 1 || idx >= args.length ? { value: null, error: "#VALUE!" } : scalar(args[idx]); }
    case "CONCAT": case "CONCATENATE": return { value: flat(args).map((c) => toStr(c.value)).join("") };
    case "TEXTJOIN": {
      const d = toStr(s0()), skip = toBool(s1()), items = flat(args.slice(2)).map((c) => toStr(c.value));
      return { value: (skip ? items.filter(Boolean) : items).join(d) };
    }
    case "LEFT": return { value: toStr(s0()).slice(0, args[1] ? Math.max(0, Math.trunc(toNum(s1()))) : 1) };
    case "RIGHT": { const n = args[1] ? Math.max(0, Math.trunc(toNum(s1()))) : 1; return { value: n === 0 ? "" : toStr(s0()).slice(-n) }; }
    case "MID": return { value: toStr(s0()).slice(Math.max(0, Math.trunc(toNum(s1())) - 1), Math.max(0, Math.trunc(toNum(s1())) - 1) + Math.max(0, Math.trunc(toNum(s2())))) };
    case "LEN": return { value: toStr(s0()).length };
    case "TRIM": return { value: toStr(s0()).trim().replace(/\s+/g, " ") };
    case "UPPER": return { value: toStr(s0()).toUpperCase() };
    case "LOWER": return { value: toStr(s0()).toLowerCase() };
    case "SUBSTITUTE": return { value: toStr(s0()).split(toStr(s1())).join(toStr(s2())) };
    case "FIND": case "SEARCH": {
      const n = toStr(s0()), h = toStr(s1()), st = args[2] ? Math.max(0, Math.trunc(toNum(s2())) - 1) : 0;
      const idx = fn === "FIND" ? h.indexOf(n, st) : h.toLowerCase().indexOf(n.toLowerCase(), st);
      return idx >= 0 ? { value: idx + 1 } : { value: null, error: "#VALUE!" };
    }
    case "VALUE": { const n = Number(toStr(s0()).replace(/[,¥$%\s]/g, "")); return Number.isNaN(n) ? { value: null, error: "#VALUE!" } : { value: n }; }
    case "TEXT": {
      const n = toNum(s0()), fmt = toStr(s1());
      if (fmt.includes("%")) return { value: `${(n * 100).toFixed((fmt.split(".")[1] ?? "").replace(/[^0#]/g, "").length)}%` };
      if (fmt.includes("0.00")) return { value: n.toFixed(2) };
      return { value: String(n) };
    }
    case "TODAY": return { value: new Date().toISOString().slice(0, 10) };
    case "NOW": return { value: new Date().toLocaleString("zh-CN") };
    case "YEAR": case "MONTH": case "DAY": {
      const d = new Date(toStr(s0()));
      if (Number.isNaN(d.getTime())) return { value: null, error: "#VALUE!" };
      return { value: fn === "YEAR" ? d.getFullYear() : fn === "MONTH" ? d.getMonth() + 1 : d.getDate() };
    }
    case "DATEDIF": {
      const d1 = new Date(toStr(s0())), d2 = new Date(toStr(s1())), u = toStr(s2()).toUpperCase();
      if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime()) || d2 < d1) return { value: null, error: "#NUM!" };
      if (u === "D") return { value: Math.floor((d2.getTime() - d1.getTime()) / 86_400_000) };
      if (u === "M") return { value: Math.max(0, (d2.getFullYear() - d1.getFullYear()) * 12 + d2.getMonth() - d1.getMonth() - (d2.getDate() < d1.getDate() ? 1 : 0)) };
      if (u === "Y") return { value: Math.max(0, d2.getFullYear() - d1.getFullYear() - (d2.getMonth() < d1.getMonth() || (d2.getMonth() === d1.getMonth() && d2.getDate() < d1.getDate()) ? 1 : 0)) };
      return { value: null, error: "#VALUE!" };
    }
    default: return { value: null, error: "#NAME?" };
  }
}

function parseLiteral(raw: string): EvalResult {
  const t = raw.trim();
  if (!t) return { value: null };
  const up = t.toUpperCase();
  if (up === "TRUE") return { value: true };
  if (up === "FALSE") return { value: false };
  if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(t)) { const n = Number(t); if (Number.isFinite(n)) return { value: n }; }
  return { value: raw };
}

export class WorkbookEvaluator {
  private workbook: LiteWorkbook;
  private cache = new Map<string, EvalResult>();
  private displayCache = new Map<string, string>();
  private sheetMap = new Map<string, number>();
  private reverseDeps = new Map<string, Set<string>>();
  private forwardDeps = new Map<string, Set<string>>();
  private visiting = new Set<string>();
  private evalStack: string[] = [];

  constructor(workbook: LiteWorkbook) {
    this.workbook = workbook;
    this.rebuildSheetMap();
  }

  private rebuildSheetMap() {
    this.sheetMap.clear();
    this.workbook.sheets.forEach((s, i) => this.sheetMap.set(s.name, i));
  }

  public setWorkbook(wb: LiteWorkbook) { this.workbook = wb; this.invalidate(); }

  public invalidate() {
    this.cache.clear(); this.displayCache.clear(); this.reverseDeps.clear(); this.forwardDeps.clear();
    this.visiting.clear(); this.evalStack.length = 0; this.rebuildSheetMap();
  }

  public invalidateCells(sheetIndex: number, coords: Array<{ r: number; c: number }>) {
    const q: string[] = [], seen = new Set<string>();
    for (const { r, c } of coords) { const k = `${sheetIndex}!${r},${c}`; if (!seen.has(k)) { seen.add(k); q.push(k); } }
    for (let h = 0; h < q.length; h++) {
      const cur = q[h];
      this.cache.delete(cur); this.displayCache.delete(cur);
      const prevUp = this.forwardDeps.get(cur);
      if (prevUp) { prevUp.forEach((u) => this.reverseDeps.get(u)?.delete(cur)); this.forwardDeps.delete(cur); }
      this.reverseDeps.get(cur)?.forEach((d) => { if (!seen.has(d)) { seen.add(d); q.push(d); } });
    }
  }

  public invalidateDisplayCells(sheetIndex: number, coords: Array<{ r: number; c: number }>) {
    for (const { r, c } of coords) this.displayCache.delete(`${sheetIndex}!${r},${c}`);
  }

  private recordDep(up: string) {
    const caller = this.evalStack[this.evalStack.length - 1];
    if (!caller || caller === up) return;
    let r = this.reverseDeps.get(up); if (!r) { r = new Set(); this.reverseDeps.set(up, r); } r.add(caller);
    let f = this.forwardDeps.get(caller); if (!f) { f = new Set(); this.forwardDeps.set(caller, f); } f.add(up);
  }

  private resolveSheet(name: string | null, def: number): number {
    if (!name) return def;
    const idx = this.sheetMap.get(name);
    if (idx !== undefined) return idx;
    const found = this.workbook.sheets.findIndex((s) => s.name === name);
    if (found === -1) throw new Error("#REF!");
    this.sheetMap.set(name, found);
    return found;
  }

  private evalAst(node: ExprNode, sheetIndex: number): EvalArg {
    switch (node.k) {
      case "lit": return node.v;
      case "cell": return this.evaluateCell(this.resolveSheet(node.sh, sheetIndex), node.r, node.c);
      case "range": {
        const si = this.resolveSheet(node.sh, sheetIndex);
        const rEnd = Math.min(node.r2, node.r1 + 5000), cEnd = Math.min(node.c2, node.c1 + 200);
        const matrix: EvalResult[][] = [];
        for (let r = node.r1; r <= rEnd; r++) {
          const row: EvalResult[] = [];
          for (let c = node.c1; c <= cEnd; c++) row.push(this.evaluateCell(si, r, c));
          matrix.push(row);
        }
        return { kind: "range", matrix };
      }
      case "un": {
        const v = scalar(this.evalAst(node.x, sheetIndex));
        return v.error ? v : { value: node.op === "-" ? -toNum(v.value) : toNum(v.value) };
      }
      case "bin": {
        const l = scalar(this.evalAst(node.l, sheetIndex)); if (l.error) return l;
        const r = scalar(this.evalAst(node.r, sheetIndex)); if (r.error) return r;
        const op = node.op;
        if (op === "&") return { value: toStr(l.value) + toStr(r.value) };
        if (op === "=" || op === "<>" || op === "<" || op === "<=" || op === ">" || op === ">=") {
          const cmp = cmpScalar(l.value, r.value);
          return { value: op === "=" ? cmp === 0 : op === "<>" ? cmp !== 0 : op === "<" ? cmp < 0 : op === "<=" ? cmp <= 0 : op === ">" ? cmp > 0 : cmp >= 0 };
        }
        const a = toNum(l.value), b = toNum(r.value);
        if (op === "/") return b === 0 ? { value: null, error: "#DIV/0!" } : { value: a / b };
        return { value: op === "+" ? a + b : op === "-" ? a - b : op === "*" ? a * b : Math.pow(a, b) };
      }
      case "call": return callFn(node.fn, node.args.map((a) => this.evalAst(a, sheetIndex)));
    }
  }

  public getDisplayValue(sheetIndex: number, r: number, c: number) {
    const k = `${sheetIndex}!${r},${c}`, res = this.evaluateCell(sheetIndex, r, c);
    let text = this.displayCache.get(k);
    if (text === undefined) {
      text = formatDisplayValue(res, this.workbook.sheets[sheetIndex]?.cells[cellKey(r, c)]?.style);
      this.displayCache.set(k, text);
    }
    return { text, isNumeric: typeof res.value === "number", hasError: Boolean(res.error) };
  }

  public evaluateCell(sheetIndex: number, r: number, c: number): EvalResult {
    const k = `${sheetIndex}!${r},${c}`;
    this.recordDep(k);
    const hit = this.cache.get(k);
    if (hit) return hit;
    if (this.visiting.has(k)) return { value: null, error: "#CYCLE!" };
    const sheet = this.workbook.sheets[sheetIndex];
    if (!sheet) return { value: null, error: "#REF!" };
    const cell = sheet.cells[cellKey(r, c)];
    if (!cell || !cell.raw) { const e: EvalResult = { value: null }; this.cache.set(k, e); return e; }
    const raw = cell.raw.trim();
    if (!raw.startsWith("=")) { const lit = parseLiteral(cell.raw); this.cache.set(k, lit); return lit; }
    this.visiting.add(k); this.evalStack.push(k);
    let result: EvalResult;
    try { result = scalar(this.evalAst(compileExpr(raw.slice(1)), sheetIndex)); }
    catch (err) { const m = err instanceof Error ? err.message : "#ERROR!"; result = { value: null, error: m.startsWith("#") ? m : "#ERROR!" }; }
    finally { this.evalStack.pop(); this.visiting.delete(k); }
    this.cache.set(k, result);
    return result;
  }
}
