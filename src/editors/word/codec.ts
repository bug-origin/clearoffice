import type { DocBlock, LiteDoc, TextAlign, TextRun } from "@/types/document";

const HTML_ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (ch) => HTML_ESC[ch]);

function renderRunsToHtml(runs: TextRun[]): string {
  if (!runs.length) return "<br>";
  let html = "";
  for (const r of runs) {
    let c = escapeHtml(r.text).replace(/\n/g, "<br>");
    if (r.code) c = `<code>${c}</code>`;
    if (r.bold) c = `<strong>${c}</strong>`;
    if (r.italic) c = `<em>${c}</em>`;
    if (r.underline) c = `<u>${c}</u>`;
    if (r.strike) c = `<s>${c}</s>`;
    const st: string[] = [];
    if (r.color) st.push(`color:${r.color}`);
    if (r.highlight) st.push(`background-color:${r.highlight};padding:0 2px;border-radius:3px`);
    if (r.fontSize) st.push(`font-size:${r.fontSize}px`);
    if (st.length) c = `<span style="${st.join(";")}">${c}</span>`;
    if (r.link) c = `<a href="${escapeHtml(r.link)}" target="_blank" rel="noopener noreferrer">${c}</a>`;
    html += c;
  }
  return html || "<br>";
}

export function liteDocToHtml(doc: LiteDoc): string {
  if (!doc.blocks.length) return "<p><br></p>";
  return doc.blocks
    .map((b) => {
      switch (b.type) {
        case "heading": {
          const lvl = Math.min(4, Math.max(1, b.level));
          const st = b.align ? ` style="text-align:${b.align}"` : "";
          return `<h${lvl}${st}>${renderRunsToHtml(b.runs)}</h${lvl}>`;
        }
        case "paragraph":
          return `<p${b.align ? ` style="text-align:${b.align}"` : ""}>${renderRunsToHtml(b.runs)}</p>`;
        case "list": {
          const tag = b.ordered ? "ol" : "ul";
          return `<${tag}>${b.items.map((r) => `<li>${renderRunsToHtml(r)}</li>`).join("")}</${tag}>`;
        }
        case "quote":
          return `<blockquote>${renderRunsToHtml(b.runs)}</blockquote>`;
        case "code":
          return `<pre><code>${escapeHtml(b.text)}</code></pre>`;
        case "divider":
          return "<hr>";
        case "table":
          return `<table><tbody>${b.rows
            .map((row) => `<tr>${row.map((cell) => `<td>${renderRunsToHtml(cell)}</td>`).join("")}</tr>`)
            .join("")}</tbody></table>`;
        case "image":
          return `<p><img src="${escapeHtml(b.dataUrl)}" alt="${escapeHtml(b.alt ?? "")}"${
            b.width ? ` style="width:${b.width}px"` : ""
          }></p>`;
      }
    })
    .join("");
}

function rgbToHex(color: string): string | undefined {
  const c = color.trim();
  if (!c || c === "transparent" || c === "rgba(0, 0, 0, 0)") return undefined;
  if (c.startsWith("#")) {
    if (c.length === 4) return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`.toUpperCase();
    return c.length === 7 ? c.toUpperCase() : undefined;
  }
  const m = c.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (!m) return undefined;
  return `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

const VALID_ALIGNS = new Set<TextAlign>(["left", "center", "right", "justify"]);
const extractAlign = (el: HTMLElement): TextAlign | undefined => {
  const a = el.style?.textAlign as TextAlign;
  return VALID_ALIGNS.has(a) ? a : undefined;
};

function mergeAdjacentRuns(runs: TextRun[]): TextRun[] {
  const out: TextRun[] = [];
  for (const r of runs) {
    const p = out[out.length - 1];
    if (
      p &&
      p.bold === r.bold &&
      p.italic === r.italic &&
      p.underline === r.underline &&
      p.strike === r.strike &&
      p.code === r.code &&
      p.color === r.color &&
      p.highlight === r.highlight &&
      p.fontSize === r.fontSize &&
      p.link === r.link
    ) {
      p.text += r.text;
    } else {
      out.push({ ...r });
    }
  }
  return out.length ? out : [{ text: "" }];
}

function extractRuns(node: Node, inherited: Partial<TextRun> = {}): TextRun[] {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? "";
    return text.length ? [{ ...inherited, text }] : [];
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return [];
  const el = node as HTMLElement;
  const tag = el.tagName.toUpperCase();
  if (tag === "BR") return [{ ...inherited, text: "\n" }];

  const next: Partial<TextRun> = { ...inherited };
  if (tag === "STRONG" || tag === "B") next.bold = true;
  if (tag === "EM" || tag === "I") next.italic = true;
  if (tag === "U") next.underline = true;
  if (tag === "S" || tag === "STRIKE" || tag === "DEL") next.strike = true;
  if (tag === "CODE") next.code = true;
  if (tag === "A") {
    const href = el.getAttribute("href");
    if (href) next.link = href;
  }
  const st = el.style;
  if (st) {
    if (st.fontWeight === "bold" || Number(st.fontWeight) >= 600) next.bold = true;
    if (st.fontStyle === "italic") next.italic = true;
    if (st.textDecoration?.includes("underline")) next.underline = true;
    if (st.textDecoration?.includes("line-through")) next.strike = true;
    const fg = st.color ? rgbToHex(st.color) : undefined;
    if (fg) next.color = fg;
    const bg = st.backgroundColor ? rgbToHex(st.backgroundColor) : undefined;
    if (bg) next.highlight = bg;
    if (st.fontSize) {
      const sz = parseFloat(st.fontSize);
      if (!Number.isNaN(sz) && sz > 0) next.fontSize = Math.round(sz);
    }
  }

  const runs: TextRun[] = [];
  for (let child = el.firstChild; child; child = child.nextSibling) {
    runs.push(...extractRuns(child, next));
  }
  return mergeAdjacentRuns(runs);
}

export function domToLiteDoc(root: HTMLElement, title: string): LiteDoc {
  const blocks: DocBlock[] = [];
  let seq = 0;
  const nextId = () => `b-${++seq}`;

  const pushNode = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = node.textContent ?? "";
      if (txt.trim()) blocks.push({ id: nextId(), type: "paragraph", runs: [{ text: txt }] });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();

    if (/^H[1-4]$/.test(tag)) {
      blocks.push({ id: nextId(), type: "heading", level: Number(tag[1]) as 1 | 2 | 3 | 4, align: extractAlign(el), runs: extractRuns(el) });
    } else if (tag === "UL" || tag === "OL") {
      const items = Array.from(el.children).filter((c) => c.tagName.toUpperCase() === "LI").map((li) => extractRuns(li));
      if (items.length) blocks.push({ id: nextId(), type: "list", ordered: tag === "OL", items });
    } else if (tag === "BLOCKQUOTE") {
      blocks.push({ id: nextId(), type: "quote", runs: extractRuns(el) });
    } else if (tag === "PRE") {
      blocks.push({ id: nextId(), type: "code", text: el.textContent ?? "" });
    } else if (tag === "HR") {
      blocks.push({ id: nextId(), type: "divider" });
    } else if (tag === "TABLE") {
      const rows = Array.from(el.querySelectorAll("tr"))
        .map((tr) => Array.from(tr.children).filter((c) => c.tagName === "TD" || c.tagName === "TH").map((c) => extractRuns(c)))
        .filter((r) => r.length > 0);
      if (rows.length) blocks.push({ id: nextId(), type: "table", rows });
    } else if (tag === "IMG") {
      const src = el.getAttribute("src");
      if (src) {
        const rawW = parseFloat(el.style.width || el.getAttribute("width") || "");
        const renderedW = Math.round(el.getBoundingClientRect().width);
        const width =
          !Number.isNaN(rawW) && rawW > 0
            ? el.style.width.endsWith("%") ? Math.round((rawW / 100) * 660) : Math.round(rawW)
            : renderedW > 0 ? Math.min(680, renderedW) : undefined;
        blocks.push({ id: nextId(), type: "image", dataUrl: src, alt: el.getAttribute("alt") ?? undefined, width });
      }
    } else if ((tag === "P" || tag === "DIV") && el.children.length === 1 && el.children[0].tagName === "IMG" && !(el.textContent ?? "").trim()) {
      pushNode(el.children[0]);
    } else {
      const runs = extractRuns(el);
      if (runs.length === 1 && runs[0].text === "\n") runs[0].text = "";
      blocks.push({ id: nextId(), type: "paragraph", align: extractAlign(el), runs });
    }
  };

  for (let child = root.firstChild; child; child = child.nextSibling) pushNode(child);
  if (!blocks.length) blocks.push({ id: "b-1", type: "paragraph", runs: [{ text: "" }] });
  return { title, blocks };
}

export interface OutlineItem {
  id: string;
  level: number;
  text: string;
  element: HTMLElement;
}

export function extractOutline(root: HTMLElement): OutlineItem[] {
  const items: OutlineItem[] = [];
  root.querySelectorAll("h1, h2, h3, h4").forEach((h, i) => {
    const el = h as HTMLElement;
    const text = (el.textContent ?? "").trim();
    if (text) items.push({ id: `outline-${i}`, level: Number(el.tagName[1]), text, element: el });
  });
  return items;
}

export interface DocStats {
  chars: number;
  words: number;
  paragraphs: number;
  readMinutes: number;
}

export function computeDocStats(root: HTMLElement): DocStats {
  const text = (root.textContent || "").trim();
  if (!text) return { chars: 0, words: 0, paragraphs: 0, readMinutes: 0 };
  let chars = 0, cjk = 0, latin = 0, inWord = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 32) { inWord = false; continue; }
    chars++;
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3040 && code <= 0x30ff) || (code >= 0xac00 && code <= 0xd7af)) {
      cjk++;
      inWord = false;
    } else if (!inWord) {
      latin++;
      inWord = true;
    }
  }
  const words = cjk + latin;
  return { chars, words, paragraphs: root.childElementCount, readMinutes: Math.max(1, Math.ceil(words / 320)) };
}

export function markdownFragmentToHtml(md: string): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  const inline = (s: string) =>
    escapeHtml(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");

  for (let i = 0; i < lines.length; ) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }
    if (line.startsWith("```")) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith("```"); i++) code.push(lines[i]);
      if (i < lines.length) i++;
      out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
    } else if (line === "---" || line === "***") {
      out.push("<hr>"); i++;
    } else if (/^(#{1,4})\s+(.+)$/.test(line)) {
      const [, hashes, body] = line.match(/^(#{1,4})\s+(.+)$/)!;
      out.push(`<h${hashes.length}>${inline(body)}</h${hashes.length}>`); i++;
    } else if (line.startsWith("> ")) {
      out.push(`<blockquote>${inline(line.slice(2))}</blockquote>`); i++;
    } else if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
      const ordered = /^\d+\.\s+/.test(line);
      const re = ordered ? /^\d+\.\s+/ : /^[-*]\s+/;
      const items: string[] = [];
      while (i < lines.length && re.test(lines[i].trim())) {
        items.push(`<li>${inline(lines[i].trim().replace(re, ""))}</li>`);
        i++;
      }
      out.push(ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
    } else if (line.startsWith("|") && line.endsWith("|")) {
      const rows: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("|") && lines[i].trim().endsWith("|")) {
        const cells = lines[i].trim().slice(1, -1).split("|").map((c) => c.trim());
        if (!cells.every((c) => /^[-:\s]+$/.test(c))) {
          rows.push(`<tr>${cells.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`);
        }
        i++;
      }
      if (rows.length) out.push(`<table><tbody>${rows.join("")}</tbody></table>`);
    } else {
      out.push(`<p>${inline(line)}</p>`); i++;
    }
  }
  return out.join("");
}
