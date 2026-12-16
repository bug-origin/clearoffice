use super::pdf::{self, PdfPageSpec};
use super::{
    docx, pptx, write_xml_escaped, xlsx, CellData, CellStyle, DocBlock, LiteDeck, LiteDoc,
    LiteSlide, LiteWorkbook, MergeRange, SheetTab, SlideElement, TextRun,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::time::Instant;
use tauri::AppHandle;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertResult {
    pub input_path: String,
    pub output_path: String,
    pub source_ext: String,
    pub target_ext: String,
    pub output_bytes: u64,
    pub elapsed_ms: u64,
}

fn norm_ext(raw: &str) -> String {
    match raw.trim().trim_start_matches('.').to_ascii_lowercase().as_str() {
        "markdown" => "md".into(),
        "htm" => "html".into(),
        other => other.into(),
    }
}

fn ext_from_path(path: &Path) -> String {
    path.extension()
        .and_then(|s| s.to_str())
        .map(norm_ext)
        .unwrap_or_default()
}

pub fn resolve_output_path(
    input: &Path,
    target_ext: &str,
    output_dir: Option<&Path>,
    overwrite: bool,
) -> PathBuf {
    let ext = norm_ext(target_ext);
    let dir = output_dir
        .filter(|d| !d.as_os_str().is_empty())
        .or_else(|| input.parent())
        .unwrap_or_else(|| Path::new("."));
    let stem = input
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("converted");
    let first = dir.join(format!("{stem}.{ext}"));
    if overwrite && first != input {
        return first;
    }
    if first != input && !first.exists() {
        return first;
    }
    for n in 1..=999 {
        let candidate = dir.join(format!("{stem} ({n}).{ext}"));
        if candidate != input && !candidate.exists() {
            return candidate;
        }
    }
    dir.join(format!("{stem}_converted.{ext}"))
}

// ── Unified File Conversion Entrypoints ───────────────────────────────────

pub async fn convert_file(
    app: &AppHandle,
    input_path: PathBuf,
    target_ext: String,
    output_dir: Option<PathBuf>,
    overwrite: bool,
) -> Result<ConvertResult, String> {
    let started = Instant::now();
    if !input_path.is_file() {
        return Err(format!("Source file not found: {}", input_path.display()));
    }
    let src_ext = ext_from_path(&input_path);
    let dst_ext = norm_ext(&target_ext);
    if src_ext.is_empty() || dst_ext.is_empty() {
        return Err("Missing source or target file extension".into());
    }

    let out_path = resolve_output_path(&input_path, &dst_ext, output_dir.as_deref(), overwrite);
    if let Some(parent) = out_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create output directory: {e}"))?;
        }
    }

    if dst_ext == "pdf" {
        let (html, spec) = tokio::task::spawn_blocking({
            let inp = input_path.clone();
            let s = src_ext.clone();
            move || build_html_for_pdf(&inp, &s)
        })
        .await
        .map_err(|e| format!("Conversion worker failed: {e}"))??;
        pdf::render_html_to_pdf(app, html, spec, out_path.clone()).await?;
    } else {
        let inp = input_path.clone();
        let out = out_path.clone();
        let s = src_ext.clone();
        let d = dst_ext.clone();
        tokio::task::spawn_blocking(move || convert_file_non_pdf(&inp, &s, &out, &d))
            .await
            .map_err(|e| format!("Conversion worker failed: {e}"))??;
    }

    let output_bytes = std::fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
    Ok(ConvertResult {
        input_path: input_path.to_string_lossy().into_owned(),
        output_path: out_path.to_string_lossy().into_owned(),
        source_ext: src_ext,
        target_ext: dst_ext,
        output_bytes,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

pub async fn export_document(
    app: &AppHandle,
    doc: LiteDoc,
    output_path: PathBuf,
) -> Result<ConvertResult, String> {
    let started = Instant::now();
    let dst_ext = ext_from_path(&output_path);
    if dst_ext == "pdf" {
        let html = doc_to_html(&doc);
        pdf::render_html_to_pdf(app, html, PdfPageSpec::a4_portrait(), output_path.clone()).await?;
    } else {
        let out = output_path.clone();
        let ext = dst_ext.clone();
        tokio::task::spawn_blocking(move || write_doc_as(&doc, &out, &ext))
            .await
            .map_err(|e| format!("Export failed: {e}"))??;
    }
    let output_bytes = std::fs::metadata(&output_path).map(|m| m.len()).unwrap_or(0);
    Ok(ConvertResult {
        input_path: String::new(),
        output_path: output_path.to_string_lossy().into_owned(),
        source_ext: "docx".into(),
        target_ext: dst_ext,
        output_bytes,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

pub async fn export_workbook(
    app: &AppHandle,
    wb: LiteWorkbook,
    output_path: PathBuf,
) -> Result<ConvertResult, String> {
    let started = Instant::now();
    let dst_ext = ext_from_path(&output_path);
    if dst_ext == "pdf" {
        let html = workbook_to_html(&wb);
        pdf::render_html_to_pdf(app, html, PdfPageSpec::a4_landscape(), output_path.clone()).await?;
    } else {
        let out = output_path.clone();
        let ext = dst_ext.clone();
        tokio::task::spawn_blocking(move || write_workbook_as(&wb, &out, &ext))
            .await
            .map_err(|e| format!("Export failed: {e}"))??;
    }
    let output_bytes = std::fs::metadata(&output_path).map(|m| m.len()).unwrap_or(0);
    Ok(ConvertResult {
        input_path: String::new(),
        output_path: output_path.to_string_lossy().into_owned(),
        source_ext: "xlsx".into(),
        target_ext: dst_ext,
        output_bytes,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

pub async fn export_deck(
    app: &AppHandle,
    deck: LiteDeck,
    output_path: PathBuf,
) -> Result<ConvertResult, String> {
    let started = Instant::now();
    let dst_ext = ext_from_path(&output_path);
    if dst_ext == "pdf" {
        let spec = PdfPageSpec::slide(deck.width, deck.height);
        let html = deck_to_html(&deck);
        pdf::render_html_to_pdf(app, html, spec, output_path.clone()).await?;
    } else {
        let out = output_path.clone();
        let ext = dst_ext.clone();
        tokio::task::spawn_blocking(move || write_deck_as(&deck, &out, &ext))
            .await
            .map_err(|e| format!("Export failed: {e}"))??;
    }
    let output_bytes = std::fs::metadata(&output_path).map(|m| m.len()).unwrap_or(0);
    Ok(ConvertResult {
        input_path: String::new(),
        output_path: output_path.to_string_lossy().into_owned(),
        source_ext: "pptx".into(),
        target_ext: dst_ext,
        output_bytes,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

fn build_html_for_pdf(input: &Path, src_ext: &str) -> Result<(String, PdfPageSpec), String> {
    match src_ext {
        "docx" | "md" | "txt" => {
            let doc = read_any_doc(input, src_ext)?;
            Ok((doc_to_html(&doc), PdfPageSpec::a4_portrait()))
        }
        "html" => {
            let raw = std::fs::read_to_string(input).map_err(|e| format!("Failed to read HTML: {e}"))?;
            let wrapped = if raw.to_ascii_lowercase().contains("<html") {
                raw
            } else {
                wrap_doc_html_shell(
                    input.file_stem().and_then(|s| s.to_str()).unwrap_or("Document"),
                    &raw,
                )
            };
            Ok((wrapped, PdfPageSpec::a4_portrait()))
        }
        "xlsx" | "csv" | "tsv" | "json" => {
            let wb = read_any_workbook(input, src_ext, true)?;
            Ok((workbook_to_html(&wb), PdfPageSpec::a4_landscape()))
        }
        "pptx" => {
            let title = input.file_stem().and_then(|s| s.to_str()).unwrap_or("Presentation");
            let deck = pptx::read_pptx(input, title)?;
            let spec = PdfPageSpec::slide(deck.width, deck.height);
            Ok((deck_to_html(&deck), spec))
        }
        _ => Err(format!("Cannot convert .{src_ext} to .pdf")),
    }
}

pub fn convert_file_non_pdf(
    input: &Path,
    src_ext: &str,
    output: &Path,
    dst_ext: &str,
) -> Result<(), String> {
    match src_ext {
        "docx" | "md" | "txt" | "html" | "pdf" => {
            let doc = read_any_doc(input, src_ext)?;
            write_doc_as(&doc, output, dst_ext)
        }
        "xlsx" | "csv" | "tsv" | "json" => {
            let prefer_cached = dst_ext != "xlsx";
            let wb = read_any_workbook(input, src_ext, prefer_cached)?;
            write_workbook_as(&wb, output, dst_ext)
        }
        "pptx" => {
            let title = input.file_stem().and_then(|s| s.to_str()).unwrap_or("Presentation");
            let deck = pptx::read_pptx(input, title)?;
            write_deck_as(&deck, output, dst_ext)
        }
        _ => Err(format!("Unsupported source format: .{src_ext}")),
    }
}

fn read_any_doc(path: &Path, ext: &str) -> Result<LiteDoc, String> {
    let title = path.file_stem().and_then(|s| s.to_str()).unwrap_or("Document");
    match ext {
        "docx" => docx::read_docx(path, title),
        "md" => {
            let content = std::fs::read_to_string(path).map_err(|e| format!("Failed to read Markdown: {e}"))?;
            Ok(docx::markdown_to_doc(&content, title))
        }
        "txt" => {
            let content = std::fs::read_to_string(path).map_err(|e| format!("Failed to read text file: {e}"))?;
            let blocks = content
                .lines()
                .enumerate()
                .map(|(i, line)| DocBlock::Paragraph {
                    id: format!("txt-{i}"),
                    align: None,
                    runs: vec![TextRun::plain(line)],
                })
                .collect();
            Ok(LiteDoc { title: title.into(), blocks })
        }
        "html" => {
            let content = std::fs::read_to_string(path).map_err(|e| format!("Failed to read HTML: {e}"))?;
            Ok(html_to_doc(&content, title))
        }
        "pdf" => pdf::pdf_to_doc(path, title),
        _ => Err(format!("Unsupported document source: .{ext}")),
    }
}

fn write_doc_as(doc: &LiteDoc, output: &Path, dst_ext: &str) -> Result<(), String> {
    match dst_ext {
        "docx" => docx::write_docx(output, doc),
        "md" => std::fs::write(output, docx::doc_to_markdown(doc))
            .map_err(|e| format!("Failed to write Markdown: {e}")),
        "txt" => std::fs::write(output, docx::doc_to_plain_text(doc))
            .map_err(|e| format!("Failed to write plain text: {e}")),
        "html" => std::fs::write(output, doc_to_html(doc))
            .map_err(|e| format!("Failed to write HTML: {e}")),
        "pptx" => pptx::write_pptx(output, &doc_to_deck(doc)),
        _ => Err(format!("Unsupported document target format: .{dst_ext}")),
    }
}

fn read_any_workbook(path: &Path, ext: &str, prefer_cached: bool) -> Result<LiteWorkbook, String> {
    let title = path.file_stem().and_then(|s| s.to_str()).unwrap_or("Spreadsheet");
    match ext {
        "xlsx" => {
            if prefer_cached {
                xlsx::read_xlsx_with_cached_values(path, title)
            } else {
                xlsx::read_xlsx(path, title)
            }
        }
        "csv" => {
            let content = std::fs::read_to_string(path).map_err(|e| format!("Failed to read CSV: {e}"))?;
            Ok(xlsx::delimited_to_workbook(&content, ',', title))
        }
        "tsv" => {
            let content = std::fs::read_to_string(path).map_err(|e| format!("Failed to read TSV: {e}"))?;
            Ok(xlsx::delimited_to_workbook(&content, '\t', title))
        }
        "json" => {
            let content = std::fs::read_to_string(path).map_err(|e| format!("Failed to read JSON: {e}"))?;
            json_to_workbook(&content, title)
        }
        _ => Err(format!("Unsupported spreadsheet source: .{ext}")),
    }
}

fn write_workbook_as(wb: &LiteWorkbook, output: &Path, dst_ext: &str) -> Result<(), String> {
    match dst_ext {
        "xlsx" => xlsx::write_xlsx(output, wb),
        "csv" => {
            let csv = xlsx::workbook_to_delimited(wb, ',');
            let mut bytes = Vec::with_capacity(3 + csv.len());
            bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            bytes.extend_from_slice(csv.as_bytes());
            std::fs::write(output, bytes).map_err(|e| format!("Failed to write CSV: {e}"))
        }
        "tsv" => std::fs::write(output, xlsx::workbook_to_delimited(wb, '\t'))
            .map_err(|e| format!("Failed to write TSV: {e}")),
        "json" => std::fs::write(output, workbook_to_json(wb)?)
            .map_err(|e| format!("Failed to write JSON: {e}")),
        "md" => std::fs::write(output, workbook_to_markdown(wb))
            .map_err(|e| format!("Failed to write Markdown: {e}")),
        "html" => std::fs::write(output, workbook_to_html(wb))
            .map_err(|e| format!("Failed to write HTML: {e}")),
        "docx" => docx::write_docx(output, &workbook_to_doc(wb)),
        _ => Err(format!("Unsupported spreadsheet target format: .{dst_ext}")),
    }
}

fn write_deck_as(deck: &LiteDeck, output: &Path, dst_ext: &str) -> Result<(), String> {
    match dst_ext {
        "pptx" => pptx::write_pptx(output, deck),
        "docx" => docx::write_docx(output, &deck_to_doc(deck)),
        "md" => std::fs::write(output, deck_to_markdown(deck))
            .map_err(|e| format!("Failed to write Markdown: {e}")),
        "txt" => std::fs::write(output, deck_to_plain_text(deck))
            .map_err(|e| format!("Failed to write text: {e}")),
        "html" => std::fs::write(output, deck_to_html(deck))
            .map_err(|e| format!("Failed to write HTML: {e}")),
        _ => Err(format!("Unsupported presentation target format: .{dst_ext}")),
    }
}

// ── Document <-> HTML ─────────────────────────────────────────────────────

fn escape_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 16);
    write_xml_escaped(&mut out, s);
    out
}

fn runs_to_html(runs: &[TextRun]) -> String {
    let mut out = String::new();
    for r in runs {
        let mut s = escape_html(&r.text).replace('\n', "<br/>");
        if r.code.unwrap_or(false) {
            s = format!("<code>{s}</code>");
        }
        if r.bold.unwrap_or(false) {
            s = format!("<strong>{s}</strong>");
        }
        if r.italic.unwrap_or(false) {
            s = format!("<em>{s}</em>");
        }
        if r.underline.unwrap_or(false) {
            s = format!("<u>{s}</u>");
        }
        if r.strike.unwrap_or(false) {
            s = format!("<s>{s}</s>");
        }
        let mut styles = Vec::new();
        if let Some(c) = r.color.as_deref().filter(|v| !v.is_empty()) {
            styles.push(format!("color:{}", escape_html(c)));
        }
        if let Some(bg) = r.highlight.as_deref().filter(|v| !v.is_empty() && *v != "transparent") {
            styles.push(format!("background-color:{};padding:0 2px;border-radius:2px", escape_html(bg)));
        }
        if let Some(fs) = r.font_size.filter(|&v| v > 6.0 && v < 120.0) {
            styles.push(format!("font-size:{fs:.1}px"));
        }
        if !styles.is_empty() {
            s = format!("<span style=\"{}\">{s}</span>", styles.join(";"));
        }
        if let Some(url) = r.link.as_deref().filter(|u| !u.is_empty()) {
            s = format!("<a href=\"{}\">{s}</a>", escape_html(url));
        }
        out.push_str(&s);
    }
    if out.is_empty() {
        out.push_str("&nbsp;");
    }
    out
}

fn wrap_doc_html_shell(title: &str, body_html: &str) -> String {
    format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{}</title>
<style>
@page {{ size: A4; margin: 16mm 15mm; }}
* {{ box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
html, body {{ margin: 0; padding: 0; background: #FFFFFF; color: #18181B; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif; font-size: 14.5px; line-height: 1.72; }}
main {{ max-width: 780px; margin: 0 auto; padding: 36px 40px; }}
@media print {{ main {{ max-width: none; padding: 0; }} }}
h1, h2, h3, h4 {{ color: #0F172A; line-height: 1.32; margin: 1.35em 0 0.5em; font-weight: 700; page-break-after: avoid; }}
h1:first-child, h2:first-child {{ margin-top: 0; }}
h1 {{ font-size: 26px; letter-spacing: -0.02em; }}
h2 {{ font-size: 20px; border-bottom: 1px solid #E4E4E7; padding-bottom: 6px; }}
h3 {{ font-size: 16.5px; }}
h4 {{ font-size: 15px; }}
p {{ margin: 0 0 0.85em; }}
ul, ol {{ margin: 0 0 0.95em; padding-left: 1.6em; }}
li {{ margin: 0.25em 0; }}
blockquote {{ margin: 0 0 1em; padding: 10px 14px; border-left: 3px solid #94A3B8; background: #F8FAFC; color: #475569; border-radius: 0 6px 6px 0; }}
pre {{ margin: 0 0 1em; padding: 12px 14px; background: #F4F4F5; border: 1px solid #E4E4E7; border-radius: 6px; overflow-x: auto; font-size: 12.5px; line-height: 1.55; page-break-inside: avoid; }}
code {{ font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: 0.9em; background: #F4F4F5; padding: 1px 4px; border-radius: 4px; }}
pre code {{ background: transparent; padding: 0; }}
hr {{ border: none; border-top: 1px solid #E4E4E7; margin: 1.4em 0; }}
table {{ width: 100%; border-collapse: collapse; margin: 0 0 1.1em; font-size: 13.5px; page-break-inside: auto; }}
tr {{ page-break-inside: avoid; }}
th, td {{ border: 1px solid #D4D4D8; padding: 7px 10px; text-align: left; vertical-align: top; }}
tr:first-child td, th {{ background: #F4F4F5; font-weight: 600; color: #18181B; }}
img {{ max-width: 100%; height: auto; border-radius: 6px; margin: 0.6em 0; display: block; page-break-inside: avoid; }}
a {{ color: #2563EB; text-decoration: underline; }}
</style>
</head>
<body><main>{}</main></body>
</html>"#,
        escape_html(title),
        body_html
    )
}

pub fn doc_to_html(doc: &LiteDoc) -> String {
    let mut body = String::with_capacity(doc.blocks.len() * 128);
    let align_attr = |a: &Option<String>| -> String {
        match a.as_deref() {
            Some("center") => " style=\"text-align:center\"".into(),
            Some("right") => " style=\"text-align:right\"".into(),
            Some("justify") | Some("full") => " style=\"text-align:justify\"".into(),
            _ => String::new(),
        }
    };

    for block in &doc.blocks {
        match block {
            DocBlock::Heading { level, align, runs, .. } => {
                let lv = (*level).clamp(1, 4);
                let _ = write!(body, "<h{lv}{}>{}</h{lv}>\n", align_attr(align), runs_to_html(runs));
            }
            DocBlock::Paragraph { align, runs, .. } => {
                let _ = write!(body, "<p{}>{}</p>\n", align_attr(align), runs_to_html(runs));
            }
            DocBlock::List { ordered, items, .. } => {
                let tag = if *ordered { "ol" } else { "ul" };
                let _ = writeln!(body, "<{tag}>");
                for it in items {
                    let _ = writeln!(body, "<li>{}</li>", runs_to_html(it));
                }
                let _ = writeln!(body, "</{tag}>");
            }
            DocBlock::Quote { runs, .. } => {
                let _ = writeln!(body, "<blockquote>{}</blockquote>", runs_to_html(runs));
            }
            DocBlock::Code { text, .. } => {
                let _ = writeln!(body, "<pre><code>{}</code></pre>", escape_html(text));
            }
            DocBlock::Divider { .. } => body.push_str("<hr />\n"),
            DocBlock::Table { rows, .. } => {
                if rows.is_empty() {
                    continue;
                }
                body.push_str("<table><tbody>\n");
                for (r_idx, row) in rows.iter().enumerate() {
                    body.push_str("<tr>");
                    let cell_tag = if r_idx == 0 { "th" } else { "td" };
                    for cell in row {
                        let _ = write!(body, "<{cell_tag}>{}</{cell_tag}>", runs_to_html(cell));
                    }
                    body.push_str("</tr>\n");
                }
                body.push_str("</tbody></table>\n");
            }
            DocBlock::Image { data_url, alt, width, .. } => {
                let w_style = width
                    .filter(|&w| w > 20)
                    .map(|w| format!(" style=\"width:{w}px\""))
                    .unwrap_or_default();
                let _ = writeln!(
                    body,
                    "<img src=\"{}\" alt=\"{}\"{w_style} />",
                    escape_html(data_url),
                    escape_html(alt.as_deref().unwrap_or("image"))
                );
            }
        }
    }
    wrap_doc_html_shell(&doc.title, &body)
}

/// Tolerant HTML5 -> LiteDoc parser (handles void tags, script/style skipping, entities, tables & inline formatting).
pub fn html_to_doc(html: &str, fallback_title: &str) -> LiteDoc {
    let mut title = fallback_title.to_string();
    let mut blocks: Vec<DocBlock> = Vec::new();
    let mut seq = 0usize;
    let mut next_id = || {
        seq += 1;
        format!("html-{seq}")
    };

    #[derive(Clone, Default)]
    struct InlineState {
        bold: bool,
        italic: bool,
        underline: bool,
        strike: bool,
        code: bool,
        link: Option<String>,
    }

    enum CurBlock {
        Paragraph(Vec<TextRun>),
        Heading(u8, Vec<TextRun>),
        Quote(Vec<TextRun>),
        Code(String),
        List { ordered: bool, items: Vec<Vec<TextRun>>, cur_item: Option<Vec<TextRun>> },
        Table { rows: Vec<Vec<Vec<TextRun>>>, cur_row: Option<Vec<Vec<TextRun>>>, cur_cell: Option<Vec<TextRun>> },
    }

    let mut cur: Option<CurBlock> = None;
    let mut inline = InlineState::default();
    let mut in_title = false;
    let mut title_buf = String::new();
    let mut skip_tag: Option<String> = None;

    let flush = |cur: &mut Option<CurBlock>, blocks: &mut Vec<DocBlock>, next_id: &mut dyn FnMut() -> String| {
        if let Some(b) = cur.take() {
            match b {
                CurBlock::Paragraph(runs) => {
                    if runs.iter().any(|r| !r.text.trim().is_empty()) {
                        blocks.push(DocBlock::Paragraph { id: next_id(), align: None, runs });
                    }
                }
                CurBlock::Heading(level, runs) => {
                    if runs.iter().any(|r| !r.text.trim().is_empty()) {
                        blocks.push(DocBlock::Heading { id: next_id(), level, align: None, runs });
                    }
                }
                CurBlock::Quote(runs) => {
                    if runs.iter().any(|r| !r.text.trim().is_empty()) {
                        blocks.push(DocBlock::Quote { id: next_id(), runs });
                    }
                }
                CurBlock::Code(text) => {
                    let trimmed = text.trim_matches('\n').to_string();
                    if !trimmed.is_empty() {
                        blocks.push(DocBlock::Code { id: next_id(), language: None, text: trimmed });
                    }
                }
                CurBlock::List { ordered, mut items, cur_item } => {
                    if let Some(it) = cur_item {
                        if it.iter().any(|r| !r.text.trim().is_empty()) {
                            items.push(it);
                        }
                    }
                    if !items.is_empty() {
                        blocks.push(DocBlock::List { id: next_id(), ordered, items });
                    }
                }
                CurBlock::Table { mut rows, mut cur_row, cur_cell } => {
                    if let Some(cell) = cur_cell {
                        if let Some(ref mut row) = cur_row {
                            row.push(if cell.is_empty() { vec![TextRun::plain("")] } else { cell });
                        }
                    }
                    if let Some(row) = cur_row {
                        if !row.is_empty() {
                            rows.push(row);
                        }
                    }
                    if !rows.is_empty() {
                        blocks.push(DocBlock::Table { id: next_id(), rows });
                    }
                }
            }
        }
    };

    let push_run = |cur: &mut Option<CurBlock>, text: String, st: &InlineState| {
        if text.is_empty() {
            return;
        }
        let run = TextRun {
            text,
            bold: st.bold.then_some(true),
            italic: st.italic.then_some(true),
            underline: st.underline.then_some(true),
            strike: st.strike.then_some(true),
            code: st.code.then_some(true),
            color: None,
            highlight: None,
            font_size: None,
            link: st.link.clone(),
        };
        if cur.is_none() {
            if run.text.trim().is_empty() {
                return;
            }
            *cur = Some(CurBlock::Paragraph(Vec::new()));
        }
        match cur.as_mut() {
            Some(CurBlock::Paragraph(v))
            | Some(CurBlock::Heading(_, v))
            | Some(CurBlock::Quote(v)) => v.push(run),
            Some(CurBlock::Code(s)) => s.push_str(&run.text),
            Some(CurBlock::List { cur_item, .. }) => {
                if let Some(v) = cur_item {
                    v.push(run);
                }
            }
            Some(CurBlock::Table { cur_cell, .. }) => {
                if let Some(v) = cur_cell {
                    v.push(run);
                }
            }
            None => {}
        }
    };

    let bytes = html.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            // Skip HTML comments
            if html[i..].starts_with("<!--") {
                if let Some(end) = html[i + 4..].find("-->") {
                    i += 4 + end + 3;
                    continue;
                }
                break;
            }
            let Some(rel_end) = html[i + 1..].find('>') else { break };
            let raw_tag = &html[i + 1..i + 1 + rel_end];
            i += rel_end + 2;

            let trimmed = raw_tag.trim();
            if trimmed.is_empty() || trimmed.starts_with('!') || trimmed.starts_with('?') {
                continue;
            }
            let is_closing = trimmed.starts_with('/');
            let body = trimmed.trim_start_matches('/').trim_end_matches('/').trim();
            let name_end = body.find(|c: char| c.is_whitespace() || c == '/').unwrap_or(body.len());
            let tag = body[..name_end].to_ascii_lowercase();
            let attrs = &body[name_end..];

            if let Some(ref skipping) = skip_tag {
                if is_closing && &tag == skipping {
                    skip_tag = None;
                }
                continue;
            }
            if !is_closing && matches!(tag.as_str(), "script" | "style" | "noscript" | "head") {
                if tag != "head" {
                    skip_tag = Some(tag);
                }
                continue;
            }
            if tag == "title" {
                if is_closing {
                    in_title = false;
                    let t = title_buf.trim();
                    if !t.is_empty() {
                        title = t.to_string();
                    }
                    title_buf.clear();
                } else {
                    in_title = true;
                    title_buf.clear();
                }
                continue;
            }

            if !is_closing {
                match tag.as_str() {
                    "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                        flush(&mut cur, &mut blocks, &mut next_id);
                        let lv = tag[1..].parse::<u8>().unwrap_or(1).clamp(1, 4);
                        cur = Some(CurBlock::Heading(lv, Vec::new()));
                    }
                    "p" => {
                        if !matches!(cur, Some(CurBlock::Table { .. }) | Some(CurBlock::List { .. }) | Some(CurBlock::Quote(_))) {
                            flush(&mut cur, &mut blocks, &mut next_id);
                            cur = Some(CurBlock::Paragraph(Vec::new()));
                        }
                    }
                    "blockquote" => {
                        flush(&mut cur, &mut blocks, &mut next_id);
                        cur = Some(CurBlock::Quote(Vec::new()));
                    }
                    "pre" => {
                        flush(&mut cur, &mut blocks, &mut next_id);
                        cur = Some(CurBlock::Code(String::new()));
                    }
                    "ul" | "ol" => {
                        flush(&mut cur, &mut blocks, &mut next_id);
                        cur = Some(CurBlock::List {
                            ordered: tag == "ol",
                            items: Vec::new(),
                            cur_item: None,
                        });
                    }
                    "li" => {
                        if !matches!(cur, Some(CurBlock::List { .. })) {
                            flush(&mut cur, &mut blocks, &mut next_id);
                            cur = Some(CurBlock::List { ordered: false, items: Vec::new(), cur_item: None });
                        }
                        if let Some(CurBlock::List { items, cur_item, .. }) = cur.as_mut() {
                            if let Some(prev) = cur_item.take() {
                                if prev.iter().any(|r| !r.text.trim().is_empty()) {
                                    items.push(prev);
                                }
                            }
                            *cur_item = Some(Vec::new());
                        }
                    }
                    "table" => {
                        flush(&mut cur, &mut blocks, &mut next_id);
                        cur = Some(CurBlock::Table { rows: Vec::new(), cur_row: None, cur_cell: None });
                    }
                    "tr" => {
                        if let Some(CurBlock::Table { rows, cur_row, cur_cell }) = cur.as_mut() {
                            if let Some(cell) = cur_cell.take() {
                                if let Some(ref mut r) = cur_row {
                                    r.push(if cell.is_empty() { vec![TextRun::plain("")] } else { cell });
                                }
                            }
                            if let Some(r) = cur_row.take() {
                                if !r.is_empty() {
                                    rows.push(r);
                                }
                            }
                            *cur_row = Some(Vec::new());
                        }
                    }
                    "th" | "td" => {
                        if let Some(CurBlock::Table { cur_row, cur_cell, .. }) = cur.as_mut() {
                            if let Some(cell) = cur_cell.take() {
                                if let Some(ref mut r) = cur_row {
                                    r.push(if cell.is_empty() { vec![TextRun::plain("")] } else { cell });
                                }
                            }
                            if cur_row.is_none() {
                                *cur_row = Some(Vec::new());
                            }
                            *cur_cell = Some(Vec::new());
                        }
                    }
                    "hr" => {
                        flush(&mut cur, &mut blocks, &mut next_id);
                        blocks.push(DocBlock::Divider { id: next_id() });
                    }
                    "br" => push_run(&mut cur, "\n".into(), &inline),
                    "img" => {
                        if let Some(src) = extract_html_attr(attrs, "src").filter(|s| s.starts_with("data:image/")) {
                            flush(&mut cur, &mut blocks, &mut next_id);
                            blocks.push(DocBlock::Image {
                                id: next_id(),
                                data_url: src,
                                alt: extract_html_attr(attrs, "alt"),
                                width: extract_html_attr(attrs, "width").and_then(|s| s.parse().ok()),
                            });
                        }
                    }
                    "b" | "strong" => inline.bold = true,
                    "i" | "em" => inline.italic = true,
                    "u" => inline.underline = true,
                    "s" | "del" | "strike" => inline.strike = true,
                    "code" => if !matches!(cur, Some(CurBlock::Code(_))) { inline.code = true; },
                    "a" => inline.link = extract_html_attr(attrs, "href"),
                    _ => {}
                }
            } else {
                match tag.as_str() {
                    "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "blockquote" | "pre" | "ul" | "ol" | "table" => {
                        flush(&mut cur, &mut blocks, &mut next_id);
                    }
                    "p" | "div" => {
                        if matches!(cur, Some(CurBlock::Paragraph(_))) {
                            flush(&mut cur, &mut blocks, &mut next_id);
                        }
                    }
                    "li" => {
                        if let Some(CurBlock::List { items, cur_item, .. }) = cur.as_mut() {
                            if let Some(it) = cur_item.take() {
                                if it.iter().any(|r| !r.text.trim().is_empty()) {
                                    items.push(it);
                                }
                            }
                        }
                    }
                    "th" | "td" => {
                        if let Some(CurBlock::Table { cur_row, cur_cell, .. }) = cur.as_mut() {
                            if let Some(cell) = cur_cell.take() {
                                if let Some(ref mut r) = cur_row {
                                    r.push(if cell.is_empty() { vec![TextRun::plain("")] } else { cell });
                                }
                            }
                        }
                    }
                    "tr" => {
                        if let Some(CurBlock::Table { rows, cur_row, .. }) = cur.as_mut() {
                            if let Some(r) = cur_row.take() {
                                if !r.is_empty() {
                                    rows.push(r);
                                }
                            }
                        }
                    }
                    "b" | "strong" => inline.bold = false,
                    "i" | "em" => inline.italic = false,
                    "u" => inline.underline = false,
                    "s" | "del" | "strike" => inline.strike = false,
                    "code" => inline.code = false,
                    "a" => inline.link = None,
                    _ => {}
                }
            }
        } else {
            let next_lt = html[i..].find('<').map(|p| i + p).unwrap_or(bytes.len());
            let chunk = &html[i..next_lt];
            i = next_lt;
            if skip_tag.is_some() {
                continue;
            }
            let decoded = decode_html_entities(chunk);
            if in_title {
                title_buf.push_str(&decoded);
                continue;
            }
            if matches!(cur, Some(CurBlock::Code(_))) {
                push_run(&mut cur, decoded, &inline);
            } else {
                let collapsed = collapse_html_ws(&decoded);
                if !collapsed.is_empty() {
                    push_run(&mut cur, collapsed, &inline);
                }
            }
        }
    }

    flush(&mut cur, &mut blocks, &mut next_id);
    if blocks.is_empty() {
        blocks.push(DocBlock::Paragraph {
            id: "html-1".into(),
            align: None,
            runs: vec![TextRun::plain("")],
        });
    }
    LiteDoc { title, blocks }
}

fn extract_html_attr(attrs: &str, key: &str) -> Option<String> {
    let lower = attrs.to_ascii_lowercase();
    let needle = format!("{key}=");
    let pos = lower.find(&needle)?;
    let rest = attrs[pos + needle.len()..].trim_start();
    if let Some(q) = rest.chars().next().filter(|&c| c == '"' || c == '\'') {
        let after = &rest[1..];
        let end = after.find(q)?;
        Some(decode_html_entities(&after[..end]))
    } else {
        let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
        Some(decode_html_entities(&rest[..end]))
    }
}

fn collapse_html_ws(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev_ws = false;
    for ch in s.chars() {
        if ch.is_whitespace() {
            if !prev_ws {
                out.push(' ');
                prev_ws = true;
            }
        } else {
            out.push(ch);
            prev_ws = false;
        }
    }
    out
}

fn decode_html_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(pos) = rest.find('&') {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + 1..];
        if let Some(semi) = after.find(';').filter(|&p| p <= 12) {
            let ent = &after[..semi];
            let rep = match ent {
                "amp" => Some("&".to_string()),
                "lt" => Some("<".to_string()),
                "gt" => Some(">".to_string()),
                "quot" => Some("\"".to_string()),
                "apos" | "#39" => Some("'".to_string()),
                "nbsp" => Some(" ".to_string()),
                "mdash" => Some("—".to_string()),
                "ndash" => Some("–".to_string()),
                _ if ent.starts_with("#x") || ent.starts_with("#X") => {
                    u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32).map(|c| c.to_string())
                }
                _ if ent.starts_with('#') => {
                    ent[1..].parse::<u32>().ok().and_then(char::from_u32).map(|c| c.to_string())
                }
                _ => None,
            };
            if let Some(r) = rep {
                out.push_str(&r);
                rest = &after[semi + 1..];
                continue;
            }
        }
        out.push('&');
        rest = after;
    }
    out.push_str(rest);
    out
}

// ── Document -> Presentation (DOCX / MD -> PPTX) ──────────────────────────

fn flat_runs(runs: &[TextRun]) -> String {
    runs.iter().map(|r| r.text.as_str()).collect::<String>()
}

pub fn doc_to_deck(doc: &LiteDoc) -> LiteDeck {
    const W: f64 = 960.0;
    const H: f64 = 540.0;
    let mut slides: Vec<LiteSlide> = Vec::new();
    let mut el_seq = 0usize;
    let mut next_el = |prefix: &str| {
        el_seq += 1;
        format!("{prefix}-{el_seq}")
    };

    // Group document blocks into slide sections by H1 / H2 boundaries
    struct Section {
        title: String,
        is_cover: bool,
        blocks: Vec<DocBlock>,
    }
    let mut sections: Vec<Section> = Vec::new();
    let mut cur_section: Option<Section> = None;

    for block in &doc.blocks {
        match block {
            DocBlock::Heading { level, runs, .. } if *level <= 2 => {
                let text = flat_runs(runs).trim().to_string();
                if text.is_empty() {
                    continue;
                }
                if let Some(sec) = cur_section.take() {
                    sections.push(sec);
                }
                let is_cover = sections.is_empty() && *level == 1;
                cur_section = Some(Section {
                    title: text,
                    is_cover,
                    blocks: Vec::new(),
                });
            }
            DocBlock::Divider { .. } => {
                if let Some(sec) = cur_section.take() {
                    sections.push(sec);
                }
            }
            other => {
                if cur_section.is_none() {
                    cur_section = Some(Section {
                        title: doc.title.clone(),
                        is_cover: false,
                        blocks: Vec::new(),
                    });
                }
                if let Some(ref mut sec) = cur_section {
                    sec.blocks.push(other.clone());
                }
            }
        }
    }
    if let Some(sec) = cur_section {
        sections.push(sec);
    }
    if sections.is_empty() {
        sections.push(Section {
            title: doc.title.clone(),
            is_cover: true,
            blocks: Vec::new(),
        });
    }

    for sec in sections {
        // Cover slide if first H1 has at most 1-2 short intro paragraphs
        if sec.is_cover && sec.blocks.len() <= 2 && sec.blocks.iter().all(|b| matches!(b, DocBlock::Paragraph { .. } | DocBlock::Quote { .. })) {
            let subtitle = sec
                .blocks
                .iter()
                .map(|b| match b {
                    DocBlock::Paragraph { runs, .. } | DocBlock::Quote { runs, .. } => flat_runs(runs).trim().to_string(),
                    _ => String::new(),
                })
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join("\n");

            let mut elements = vec![
                SlideElement::Shape {
                    id: next_el("accent"),
                    x: 420.0, y: 148.0, w: 120.0, h: 4.0, rotation: None,
                    shape_kind: "rect".into(), fill: Some("#2563EB".into()), stroke: None, stroke_width: None,
                    text: None, font_size: None, bold: None, italic: None, color: None, align: None,
                },
                SlideElement::Text {
                    id: next_el("title"),
                    x: 80.0, y: 175.0, w: 800.0, h: 110.0, rotation: None,
                    text: sec.title, font_size: Some(40.0), bold: Some(true), italic: None, underline: None,
                    color: Some("#14171A".into()), align: Some("center".into()), valign: Some("middle".into()),
                    bullet: None, fill: None, stroke: None, border_radius: None,
                },
            ];
            if !subtitle.is_empty() {
                elements.push(SlideElement::Text {
                    id: next_el("sub"),
                    x: 130.0, y: 298.0, w: 700.0, h: 100.0, rotation: None,
                    text: subtitle, font_size: Some(19.0), bold: None, italic: None, underline: None,
                    color: Some("#525866".into()), align: Some("center".into()), valign: Some("top".into()),
                    bullet: None, fill: None, stroke: None, border_radius: None,
                });
            }
            slides.push(LiteSlide {
                id: format!("slide-{}", slides.len() + 1),
                background: Some("#FFFFFF".into()),
                elements,
                notes: None,
            });
            continue;
        }

        // Content slide(s) — auto-paginate if vertical cursor exceeds canvas height
        let mut elements: Vec<SlideElement> = Vec::new();
        let mut y = 114.0f64;
        let mut page_part = 0usize;

        let start_slide = |title: &str, part: usize, next_el: &mut dyn FnMut(&str) -> String| -> Vec<SlideElement> {
            let heading = if part == 0 { title.to_string() } else { format!("{title} ({})", part + 1) };
            vec![
                SlideElement::Text {
                    id: next_el("h"),
                    x: 56.0, y: 36.0, w: 848.0, h: 52.0, rotation: None,
                    text: heading, font_size: Some(28.0), bold: Some(true), italic: None, underline: None,
                    color: Some("#14171A".into()), align: Some("left".into()), valign: Some("middle".into()),
                    bullet: None, fill: None, stroke: None, border_radius: None,
                },
                SlideElement::Shape {
                    id: next_el("line"),
                    x: 56.0, y: 94.0, w: 848.0, h: 2.0, rotation: None,
                    shape_kind: "line".into(), fill: None, stroke: Some("#E2E8F0".into()), stroke_width: Some(1.5),
                    text: None, font_size: None, bold: None, italic: None, color: None, align: None,
                },
            ]
        };

        elements.extend(start_slide(&sec.title, page_part, &mut next_el));

        for b in &sec.blocks {
            let needed = match b {
                DocBlock::Table { rows, .. } => (rows.len().min(8) as f64 * 34.0 + 24.0).min(360.0),
                DocBlock::Image { .. } => 240.0,
                DocBlock::List { items, .. } => (items.len().min(8) as f64 * 32.0 + 18.0).min(340.0),
                DocBlock::Code { text, .. } => (text.lines().count().min(10) as f64 * 20.0 + 32.0).min(280.0),
                DocBlock::Heading { .. } => 44.0,
                DocBlock::Quote { .. } => 72.0,
                DocBlock::Paragraph { runs, .. } => {
                    let chars = flat_runs(runs).chars().count();
                    ((chars / 48 + 1).min(6) as f64) * 28.0 + 14.0
                }
                DocBlock::Divider { .. } => 16.0,
            };

            if y + needed > H - 32.0 && elements.len() > 2 {
                slides.push(LiteSlide {
                    id: format!("slide-{}", slides.len() + 1),
                    background: Some("#FFFFFF".into()),
                    elements,
                    notes: None,
                });
                page_part += 1;
                elements = start_slide(&sec.title, page_part, &mut next_el);
                y = 114.0;
            }

            match b {
                DocBlock::Heading { runs, .. } => {
                    let txt = flat_runs(runs).trim().to_string();
                    if !txt.is_empty() {
                        elements.push(SlideElement::Text {
                            id: next_el("sh"),
                            x: 56.0, y, w: 848.0, h: 36.0, rotation: None,
                            text: txt, font_size: Some(20.0), bold: Some(true), italic: None, underline: None,
                            color: Some("#1E293B".into()), align: Some("left".into()), valign: Some("top".into()),
                            bullet: None, fill: None, stroke: None, border_radius: None,
                        });
                        y += 42.0;
                    }
                }
                DocBlock::Paragraph { runs, .. } => {
                    let txt = flat_runs(runs).trim().to_string();
                    if !txt.is_empty() {
                        elements.push(SlideElement::Text {
                            id: next_el("p"),
                            x: 56.0, y, w: 848.0, h: needed - 6.0, rotation: None,
                            text: txt, font_size: Some(17.0), bold: None, italic: None, underline: None,
                            color: Some("#334155".into()), align: Some("left".into()), valign: Some("top".into()),
                            bullet: None, fill: None, stroke: None, border_radius: None,
                        });
                        y += needed;
                    }
                }
                DocBlock::List { items, .. } => {
                    let lines: Vec<String> = items
                        .iter()
                        .map(|it| flat_runs(it).trim().to_string())
                        .filter(|s| !s.is_empty())
                        .collect();
                    if !lines.is_empty() {
                        elements.push(SlideElement::Text {
                            id: next_el("ul"),
                            x: 56.0, y, w: 848.0, h: needed - 6.0, rotation: None,
                            text: lines.join("\n"), font_size: Some(18.0), bold: None, italic: None, underline: None,
                            color: Some("#1E293B".into()), align: Some("left".into()), valign: Some("top".into()),
                            bullet: Some(true), fill: None, stroke: None, border_radius: None,
                        });
                        y += needed;
                    }
                }
                DocBlock::Quote { runs, .. } => {
                    let txt = flat_runs(runs).trim().to_string();
                    if !txt.is_empty() {
                        elements.push(SlideElement::Text {
                            id: next_el("q"),
                            x: 56.0, y, w: 848.0, h: 64.0, rotation: None,
                            text: txt, font_size: Some(16.0), bold: None, italic: Some(true), underline: None,
                            color: Some("#475569".into()), align: Some("left".into()), valign: Some("middle".into()),
                            bullet: None, fill: Some("#F8FAFC".into()), stroke: Some("#CBD5E1".into()), border_radius: Some(8.0),
                        });
                        y += 76.0;
                    }
                }
                DocBlock::Code { text, .. } => {
                    if !text.trim().is_empty() {
                        elements.push(SlideElement::Text {
                            id: next_el("code"),
                            x: 56.0, y, w: 848.0, h: needed - 8.0, rotation: None,
                            text: text.clone(), font_size: Some(13.0), bold: None, italic: None, underline: None,
                            color: Some("#0F172A".into()), align: Some("left".into()), valign: Some("top".into()),
                            bullet: None, fill: Some("#F1F5F9".into()), stroke: Some("#CBD5E1".into()), border_radius: Some(8.0),
                        });
                        y += needed;
                    }
                }
                DocBlock::Table { rows, .. } => {
                    let str_rows: Vec<Vec<String>> = rows
                        .iter()
                        .map(|r| r.iter().map(|c| flat_runs(c).trim().to_string()).collect())
                        .collect();
                    if !str_rows.is_empty() {
                        elements.push(SlideElement::Table {
                            id: next_el("tbl"),
                            x: 56.0, y, w: 848.0, h: needed - 8.0, rotation: None,
                            rows: str_rows, header_row: Some(true), font_size: Some(14.0),
                            header_bg: Some("#F1F5F9".into()), border_color: Some("#CBD5E1".into()), text_color: Some("#1E293B".into()),
                        });
                        y += needed;
                    }
                }
                DocBlock::Image { data_url, alt, .. } => {
                    elements.push(SlideElement::Image {
                        id: next_el("img"),
                        x: 220.0, y, w: 520.0, h: 224.0, rotation: None,
                        data_url: data_url.clone(), alt: alt.clone(), border_radius: Some(8.0),
                    });
                    y += 240.0;
                }
                DocBlock::Divider { .. } => {}
            }
        }

        slides.push(LiteSlide {
            id: format!("slide-{}", slides.len() + 1),
            background: Some("#FFFFFF".into()),
            elements,
            notes: None,
        });
    }

    LiteDeck {
        title: doc.title.clone(),
        width: W,
        height: H,
        slides,
    }
}

// ── Presentation -> Doc / Markdown / Text / HTML ──────────────────────────

fn sorted_slide_elements(slide: &LiteSlide) -> Vec<&SlideElement> {
    let mut els: Vec<&SlideElement> = slide.elements.iter().collect();
    els.sort_by(|a, b| {
        let pos = |e: &SlideElement| match e {
            SlideElement::Text { x, y, .. }
            | SlideElement::Shape { x, y, .. }
            | SlideElement::Image { x, y, .. }
            | SlideElement::Table { x, y, .. } => (*y, *x),
        };
        let (ay, ax) = pos(a);
        let (by, bx) = pos(b);
        ay.partial_cmp(&by)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| ax.partial_cmp(&bx).unwrap_or(std::cmp::Ordering::Equal))
    });
    els
}

pub fn deck_to_doc(deck: &LiteDeck) -> LiteDoc {
    let mut blocks = Vec::new();
    let mut seq = 0usize;
    let mut next_id = || {
        seq += 1;
        format!("ppt-{seq}")
    };

    for (idx, slide) in deck.slides.iter().enumerate() {
        if idx > 0 {
            blocks.push(DocBlock::Divider { id: next_id() });
        }
        let sorted = sorted_slide_elements(slide);
        let mut heading_emitted = false;
        for el in sorted {
            match el {
                SlideElement::Text { text, font_size, bold, bullet, .. } => {
                    let t = text.trim();
                    if t.is_empty() {
                        continue;
                    }
                    if !heading_emitted && (font_size.unwrap_or(18.0) >= 24.0 || bold.unwrap_or(false)) {
                        heading_emitted = true;
                        blocks.push(DocBlock::Heading {
                            id: next_id(),
                            level: if idx == 0 { 1 } else { 2 },
                            align: None,
                            runs: vec![TextRun::plain(t.replace('\n', " "))],
                        });
                    } else if bullet.unwrap_or(false) || t.contains('\n') {
                        let items: Vec<Vec<TextRun>> = t
                            .lines()
                            .map(str::trim)
                            .filter(|l| !l.is_empty())
                            .map(|l| vec![TextRun::plain(l.trim_start_matches(['•', '-', '*']).trim())])
                            .collect();
                        if !items.is_empty() {
                            if bullet.unwrap_or(false) {
                                blocks.push(DocBlock::List { id: next_id(), ordered: false, items });
                            } else {
                                for it in items {
                                    blocks.push(DocBlock::Paragraph { id: next_id(), align: None, runs: it });
                                }
                            }
                        }
                    } else {
                        blocks.push(DocBlock::Paragraph {
                            id: next_id(),
                            align: None,
                            runs: vec![TextRun::plain(t)],
                        });
                    }
                }
                SlideElement::Shape { text: Some(t), .. } if !t.trim().is_empty() => {
                    blocks.push(DocBlock::Paragraph {
                        id: next_id(),
                        align: None,
                        runs: vec![TextRun::plain(t.trim())],
                    });
                }
                SlideElement::Table { rows, .. } if !rows.is_empty() => {
                    blocks.push(DocBlock::Table {
                        id: next_id(),
                        rows: rows
                            .iter()
                            .map(|r| r.iter().map(|c| vec![TextRun::plain(c.as_str())]).collect())
                            .collect(),
                    });
                }
                SlideElement::Image { data_url, alt, .. } if !data_url.is_empty() => {
                    blocks.push(DocBlock::Image {
                        id: next_id(),
                        data_url: data_url.clone(),
                        alt: alt.clone(),
                        width: None,
                    });
                }
                _ => {}
            }
        }
        if !heading_emitted {
            blocks.insert(
                blocks.len().saturating_sub(0),
                DocBlock::Heading {
                    id: next_id(),
                    level: 2,
                    align: None,
                    runs: vec![TextRun::plain(format!("Slide {}", idx + 1))],
                },
            );
        }
        if let Some(notes) = slide.notes.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            blocks.push(DocBlock::Quote {
                id: next_id(),
                runs: vec![TextRun::plain(notes)],
            });
        }
    }

    if blocks.is_empty() {
        blocks.push(DocBlock::Paragraph {
            id: "ppt-1".into(),
            align: None,
            runs: vec![TextRun::plain("")],
        });
    }
    LiteDoc {
        title: deck.title.clone(),
        blocks,
    }
}

pub fn deck_to_markdown(deck: &LiteDeck) -> String {
    docx::doc_to_markdown(&deck_to_doc(deck))
}

pub fn deck_to_plain_text(deck: &LiteDeck) -> String {
    let mut parts = Vec::new();
    for (idx, slide) in deck.slides.iter().enumerate() {
        let mut lines = vec![format!("=== Slide {} ===", idx + 1)];
        for el in sorted_slide_elements(slide) {
            match el {
                SlideElement::Text { text, .. } if !text.trim().is_empty() => lines.push(text.trim().to_string()),
                SlideElement::Shape { text: Some(t), .. } if !t.trim().is_empty() => lines.push(t.trim().to_string()),
                SlideElement::Table { rows, .. } => {
                    for row in rows {
                        lines.push(row.join("\t"));
                    }
                }
                _ => {}
            }
        }
        if let Some(notes) = slide.notes.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            lines.push(format!("[Notes] {notes}"));
        }
        parts.push(lines.join("\n"));
    }
    parts.join("\n\n")
}

pub fn deck_to_html(deck: &LiteDeck) -> String {
    let w = deck.width.max(320.0);
    let h = deck.height.max(180.0);
    let mut slides_html = String::with_capacity(deck.slides.len() * 1024);

    for slide in &deck.slides {
        let bg = slide.background.as_deref().unwrap_or("#FFFFFF");
        let _ = writeln!(
            slides_html,
            "<section class=\"slide\" style=\"background:{};\">",
            escape_html(bg)
        );
        for el in &slide.elements {
            match el {
                SlideElement::Text {
                    x, y, w: ew, h: eh, rotation, text, font_size, bold, italic, underline,
                    color, align, valign, bullet, fill, stroke, border_radius, ..
                } => {
                    let rot = rotation.filter(|r| r.abs() > 0.05).map(|r| format!("transform:rotate({r:.1}deg);")).unwrap_or_default();
                    let jc = match valign.as_deref() {
                        Some("middle") => "center",
                        Some("bottom") => "flex-end",
                        _ => "flex-start",
                    };
                    let ta = align.as_deref().unwrap_or("left");
                    let fs = font_size.unwrap_or(18.0);
                    let fw = if bold.unwrap_or(false) { "700" } else { "400" };
                    let fst = if italic.unwrap_or(false) { "italic" } else { "normal" };
                    let td = if underline.unwrap_or(false) { "underline" } else { "none" };
                    let clr = color.as_deref().unwrap_or("#14171A");
                    let bg_s = fill.as_deref().filter(|v| !v.is_empty() && *v != "transparent")
                        .map(|v| format!("background:{};padding:8px 12px;", escape_html(v))).unwrap_or_default();
                    let bd_s = stroke.as_deref().filter(|v| !v.is_empty() && *v != "transparent")
                        .map(|v| format!("border:1.5px solid {};", escape_html(v))).unwrap_or_default();
                    let rad = border_radius.filter(|&r| r > 0.0).map(|r| format!("border-radius:{r:.1}pt;")).unwrap_or_default();

                    let content = if bullet.unwrap_or(false) {
                        let lis = text.lines().filter(|l| !l.trim().is_empty())
                            .map(|l| format!("<li>{}</li>", escape_html(l.trim())))
                            .collect::<Vec<_>>().join("");
                        format!("<ul class=\"s-bullets\">{lis}</ul>")
                    } else {
                        escape_html(text).replace('\n', "<br/>")
                    };

                    let _ = writeln!(
                        slides_html,
                        "<div class=\"el el-text\" style=\"left:{x:.1}pt;top:{y:.1}pt;width:{ew:.1}pt;height:{eh:.1}pt;{rot}justify-content:{jc};text-align:{ta};font-size:{fs:.1}pt;font-weight:{fw};font-style:{fst};text-decoration:{td};color:{};{bg_s}{bd_s}{rad}\"><div class=\"el-text-inner\">{content}</div></div>",
                        escape_html(clr)
                    );
                }
                SlideElement::Shape {
                    x, y, w: ew, h: eh, rotation, shape_kind, fill, stroke, stroke_width,
                    text, font_size, bold, italic, color, align, ..
                } => {
                    let rot = rotation.filter(|r| r.abs() > 0.05).map(|r| format!("transform:rotate({r:.1}deg);")).unwrap_or_default();
                    let sw = stroke_width.unwrap_or(1.5) as f64;
                    let fill_c = fill.as_deref().filter(|v| !v.is_empty() && *v != "transparent").unwrap_or("none");
                    let stroke_c = stroke.as_deref().filter(|v| !v.is_empty() && *v != "transparent").unwrap_or("none");

                    let svg_shape = match shape_kind.as_str() {
                        "line" => format!(
                            "<line x1=\"0\" y1=\"{:.1}\" x2=\"{ew:.1}\" y2=\"{:.1}\" stroke=\"{}\" stroke-width=\"{sw:.1}\" />",
                            eh / 2.0, eh / 2.0, escape_html(if stroke_c == "none" { "#94A3B8" } else { stroke_c })
                        ),
                        "ellipse" => format!(
                            "<ellipse cx=\"{:.1}\" cy=\"{:.1}\" rx=\"{:.1}\" ry=\"{:.1}\" fill=\"{}\" stroke=\"{}\" stroke-width=\"{sw:.1}\" />",
                            ew / 2.0, eh / 2.0, (ew / 2.0 - sw).max(1.0), (eh / 2.0 - sw).max(1.0), escape_html(fill_c), escape_html(stroke_c)
                        ),
                        "triangle" => format!(
                            "<polygon points=\"{:.1},2 {:.1},{:.1} 2,{:.1}\" fill=\"{}\" stroke=\"{}\" stroke-width=\"{sw:.1}\" />",
                            ew / 2.0, (ew - 2.0).max(2.0), (eh - 2.0).max(2.0), (eh - 2.0).max(2.0), escape_html(fill_c), escape_html(stroke_c)
                        ),
                        "rightArrow" => format!(
                            "<polygon points=\"0,{:.1} {:.1},{:.1} {:.1},0 {ew:.1},{:.1} {:.1},{eh:.1} {:.1},{:.1} 0,{:.1}\" fill=\"{}\" stroke=\"{}\" stroke-width=\"{sw:.1}\" />",
                            eh * 0.28, ew * 0.64, eh * 0.28, ew * 0.64, eh * 0.5, ew * 0.64, ew * 0.64, eh * 0.72, eh * 0.72, escape_html(fill_c), escape_html(stroke_c)
                        ),
                        kind => {
                            let rx = if kind == "roundRect" { 10.0 } else { 0.0 };
                            format!(
                                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"{rx}\" fill=\"{}\" stroke=\"{}\" stroke-width=\"{sw:.1}\" />",
                                sw / 2.0, sw / 2.0, (ew - sw).max(1.0), (eh - sw).max(1.0), escape_html(fill_c), escape_html(stroke_c)
                            )
                        }
                    };

                    let label = text.as_deref().filter(|t| !t.trim().is_empty()).map(|t| {
                        let fs = font_size.unwrap_or(16.0);
                        let fw = if bold.unwrap_or(false) { "700" } else { "500" };
                        let fst = if italic.unwrap_or(false) { "italic" } else { "normal" };
                        let clr = color.as_deref().unwrap_or("#14171A");
                        let ta = align.as_deref().unwrap_or("center");
                        format!(
                            "<div class=\"shape-label\" style=\"font-size:{fs:.1}pt;font-weight:{fw};font-style:{fst};color:{};text-align:{ta};\">{}</div>",
                            escape_html(clr), escape_html(t).replace('\n', "<br/>")
                        )
                    }).unwrap_or_default();

                    let _ = writeln!(
                        slides_html,
                        "<div class=\"el el-shape\" style=\"left:{x:.1}pt;top:{y:.1}pt;width:{ew:.1}pt;height:{eh:.1}pt;{rot}\"><svg viewBox=\"0 0 {ew:.1} {eh:.1}\" width=\"100%\" height=\"100%\">{svg_shape}</svg>{label}</div>"
                    );
                }
                SlideElement::Image { x, y, w: ew, h: eh, rotation, data_url, alt, border_radius, .. } => {
                    let rot = rotation.filter(|r| r.abs() > 0.05).map(|r| format!("transform:rotate({r:.1}deg);")).unwrap_or_default();
                    let rad = border_radius.filter(|&r| r > 0.0).map(|r| format!("border-radius:{r:.1}pt;")).unwrap_or_default();
                    let _ = writeln!(
                        slides_html,
                        "<img class=\"el el-img\" src=\"{}\" alt=\"{}\" style=\"left:{x:.1}pt;top:{y:.1}pt;width:{ew:.1}pt;height:{eh:.1}pt;{rot}{rad}\" />",
                        escape_html(data_url), escape_html(alt.as_deref().unwrap_or(""))
                    );
                }
                SlideElement::Table { x, y, w: ew, h: eh, rotation, rows, header_row, font_size, header_bg, border_color, text_color, .. } => {
                    let rot = rotation.filter(|r| r.abs() > 0.05).map(|r| format!("transform:rotate({r:.1}deg);")).unwrap_or_default();
                    let fs = font_size.unwrap_or(13.5);
                    let hbg = header_bg.as_deref().unwrap_or("#F1F5F9");
                    let bdc = border_color.as_deref().unwrap_or("#CBD5E1");
                    let txc = text_color.as_deref().unwrap_or("#1E293B");
                    let has_hdr = header_row.unwrap_or(true);
                    let mut trs = String::new();
                    for (ri, row) in rows.iter().enumerate() {
                        trs.push_str("<tr>");
                        for cell in row {
                            let is_h = has_hdr && ri == 0;
                            let tag = if is_h { "th" } else { "td" };
                            let st = if is_h {
                                format!("background:{};font-weight:700;border-color:{};color:{};", escape_html(hbg), escape_html(bdc), escape_html(txc))
                            } else {
                                format!("border-color:{};color:{};", escape_html(bdc), escape_html(txc))
                            };
                            let _ = write!(trs, "<{tag} style=\"{st}\">{}</{tag}>", escape_html(cell));
                        }
                        trs.push_str("</tr>");
                    }
                    let _ = writeln!(
                        slides_html,
                        "<div class=\"el el-tbl\" style=\"left:{x:.1}pt;top:{y:.1}pt;width:{ew:.1}pt;height:{eh:.1}pt;{rot}font-size:{fs:.1}pt;\"><table>{trs}</table></div>"
                    );
                }
            }
        }
        slides_html.push_str("</section>\n");
    }

    format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>{}</title>
<style>
@page {{ size: {w:.2}pt {h:.2}pt; margin: 0; }}
* {{ box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
html, body {{ margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; }}
body {{ background: #E5E7EB; display: flex; flex-direction: column; align-items: center; gap: 24px; padding: 28px 0; }}
.slide {{ position: relative; width: {w:.2}pt; height: {h:.2}pt; overflow: hidden; box-shadow: 0 12px 32px rgba(0,0,0,0.16); page-break-after: always; break-after: page; }}
.slide:last-child {{ page-break-after: auto; break-after: auto; }}
@media print {{
  body {{ background: transparent; display: block; padding: 0; gap: 0; }}
  .slide {{ box-shadow: none; margin: 0; }}
}}
.el {{ position: absolute; }}
.el-text {{ display: flex; flex-direction: column; line-height: 1.38; overflow: hidden; word-break: break-word; }}
.el-text-inner {{ width: 100%; }}
.s-bullets {{ margin: 0; padding-left: 1.25em; }}
.s-bullets li {{ margin: 0.25em 0; }}
.el-shape {{ display: flex; align-items: center; justify-content: center; }}
.el-shape svg {{ position: absolute; inset: 0; }}
.shape-label {{ position: relative; z-index: 1; padding: 6px 10px; width: 100%; line-height: 1.3; }}
.el-img {{ object-fit: contain; }}
.el-tbl table {{ width: 100%; height: 100%; border-collapse: collapse; table-layout: fixed; }}
.el-tbl th, .el-tbl td {{ border: 1pt solid #CBD5E1; padding: 5pt 8pt; text-align: left; vertical-align: middle; overflow: hidden; word-break: break-word; }}
</style>
</head>
<body>
{slides_html}
</body>
</html>"#,
        escape_html(&deck.title)
    )
}

// ── Workbook <-> JSON / Markdown / HTML / Doc ─────────────────────────────

fn sheet_bounds(sheet: &SheetTab) -> Option<(usize, usize)> {
    if sheet.cells.is_empty() {
        return None;
    }
    let (mut max_r, mut max_c) = (0usize, 0usize);
    for key in sheet.cells.keys() {
        if let Some((rs, cs)) = key.split_once(',') {
            if let (Ok(r), Ok(c)) = (rs.parse::<usize>(), cs.parse::<usize>()) {
                max_r = max_r.max(r);
                max_c = max_c.max(c);
            }
        }
    }
    Some((max_r, max_c))
}

fn col_label(mut col: usize) -> String {
    let mut chars = Vec::new();
    loop {
        chars.push((b'A' + (col % 26) as u8) as char);
        if col < 26 {
            break;
        }
        col = col / 26 - 1;
    }
    chars.into_iter().rev().collect()
}

fn raw_to_json_value(raw: &str) -> serde_json::Value {
    let t = raw.trim();
    if t.is_empty() {
        return serde_json::Value::Null;
    }
    if t.eq_ignore_ascii_case("true") {
        return serde_json::Value::Bool(true);
    }
    if t.eq_ignore_ascii_case("false") {
        return serde_json::Value::Bool(false);
    }
    if !t.starts_with('0') || t == "0" || t.starts_with("0.") {
        if let Ok(i) = t.parse::<i64>() {
            return serde_json::Value::Number(i.into());
        }
        if let Ok(f) = t.parse::<f64>() {
            if let Some(n) = serde_json::Number::from_f64(f) {
                return serde_json::Value::Number(n);
            }
        }
    }
    serde_json::Value::String(raw.to_string())
}

fn sheet_to_json_rows(sheet: &SheetTab) -> Vec<serde_json::Value> {
    let Some((max_r, max_c)) = sheet_bounds(sheet) else {
        return Vec::new();
    };
    let mut headers: Vec<String> = Vec::with_capacity(max_c + 1);
    let mut seen: HashMap<String, usize> = HashMap::new();
    for c in 0..=max_c {
        let base = sheet
            .cells
            .get(&format!("0,{c}"))
            .map(|cd| cd.raw.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("Column_{}", col_label(c)));
        let count = seen.entry(base.clone()).or_insert(0);
        *count += 1;
        let final_key = if *count == 1 { base } else { format!("{base}_{}", *count) };
        headers.push(final_key);
    }

    let start_r = if max_r == 0 { 0 } else { 1 };
    let mut rows = Vec::new();
    for r in start_r..=max_r {
        let mut obj = serde_json::Map::new();
        let mut non_empty = false;
        for (c, key) in headers.iter().enumerate() {
            let raw = sheet.cells.get(&format!("{r},{c}")).map(|cd| cd.raw.as_str()).unwrap_or("");
            if !raw.is_empty() {
                non_empty = true;
            }
            obj.insert(key.clone(), raw_to_json_value(raw));
        }
        if non_empty {
            rows.push(serde_json::Value::Object(obj));
        }
    }
    rows
}

pub fn workbook_to_json(wb: &LiteWorkbook) -> Result<String, String> {
    let populated: Vec<&SheetTab> = wb.sheets.iter().filter(|s| !s.cells.is_empty()).collect();
    let root = if populated.len() <= 1 {
        let rows = populated
            .first()
            .map(|s| sheet_to_json_rows(s))
            .unwrap_or_default();
        serde_json::Value::Array(rows)
    } else {
        let mut map = serde_json::Map::new();
        for s in populated {
            map.insert(s.name.clone(), serde_json::Value::Array(sheet_to_json_rows(s)));
        }
        serde_json::Value::Object(map)
    };
    serde_json::to_string_pretty(&root).map_err(|e| format!("Failed to serialize JSON: {e}"))
}

fn json_scalar_to_string(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::Null => String::new(),
        serde_json::Value::Bool(b) => if *b { "TRUE".into() } else { "FALSE".into() },
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::String(s) => s.clone(),
        other => serde_json::to_string(other).unwrap_or_default(),
    }
}

fn json_array_to_sheet(arr: &[serde_json::Value], id: String, name: String) -> SheetTab {
    let mut cells = HashMap::new();
    let mut col_widths = HashMap::new();
    let header_style = Some(CellStyle {
        bold: Some(true),
        bg: Some("#F1F5F9".into()),
        ..Default::default()
    });

    if arr.iter().all(|v| v.is_object()) && !arr.is_empty() {
        let mut keys: Vec<String> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        for item in arr {
            if let Some(map) = item.as_object() {
                for k in map.keys() {
                    if seen.insert(k.clone()) {
                        keys.push(k.clone());
                    }
                }
            }
        }
        for (c, k) in keys.iter().enumerate() {
            cells.insert(format!("0,{c}"), CellData { raw: k.clone(), style: header_style.clone() });
            col_widths.insert(c, (k.chars().count() as u32 * 10 + 36).clamp(96, 260));
        }
        for (r_idx, item) in arr.iter().enumerate() {
            if let Some(map) = item.as_object() {
                for (c, k) in keys.iter().enumerate() {
                    if let Some(val) = map.get(k) {
                        let s = json_scalar_to_string(val);
                        if !s.is_empty() {
                            let est = (s.chars().count() as u32 * 9 + 28).clamp(96, 280);
                            col_widths.entry(c).and_modify(|w| *w = (*w).max(est)).or_insert(est);
                            cells.insert(format!("{},{c}", r_idx + 1), CellData { raw: s, style: None });
                        }
                    }
                }
            }
        }
    } else if arr.iter().all(|v| v.is_array()) {
        for (r, row) in arr.iter().enumerate() {
            if let Some(cols) = row.as_array() {
                for (c, val) in cols.iter().enumerate() {
                    let s = json_scalar_to_string(val);
                    if !s.is_empty() {
                        cells.insert(
                            format!("{r},{c}"),
                            CellData { raw: s, style: (r == 0).then(|| header_style.clone()).flatten() },
                        );
                    }
                }
            }
        }
    } else {
        cells.insert("0,0".into(), CellData { raw: "Value".into(), style: header_style });
        for (r, val) in arr.iter().enumerate() {
            let s = json_scalar_to_string(val);
            if !s.is_empty() {
                cells.insert(format!("{},0", r + 1), CellData { raw: s, style: None });
            }
        }
    }

    SheetTab {
        id,
        name,
        cells,
        col_widths,
        row_heights: HashMap::new(),
        frozen_rows: Some(1),
        frozen_cols: None,
        merges: None,
    }
}

pub fn json_to_workbook(content: &str, title: &str) -> Result<LiteWorkbook, String> {
    let cleaned = content.strip_prefix('\u{FEFF}').unwrap_or(content);
    let val: serde_json::Value =
        serde_json::from_str(cleaned).map_err(|e| format!("Invalid JSON: {e}"))?;

    let mut sheets = Vec::new();
    match val {
        serde_json::Value::Array(arr) => {
            sheets.push(json_array_to_sheet(&arr, "sheet-1".into(), "Sheet1".into()));
        }
        serde_json::Value::Object(map) => {
            let array_entries: Vec<(String, Vec<serde_json::Value>)> = map
                .iter()
                .filter_map(|(k, v)| v.as_array().map(|a| (k.clone(), a.clone())))
                .collect();
            if !array_entries.is_empty() && array_entries.len() == map.len() {
                for (i, (name, arr)) in array_entries.into_iter().enumerate() {
                    let safe_name: String = name.chars().take(31).collect();
                    sheets.push(json_array_to_sheet(&arr, format!("sheet-{}", i + 1), safe_name));
                }
            } else {
                let mut cells = HashMap::new();
                let hdr = Some(CellStyle { bold: Some(true), bg: Some("#F1F5F9".into()), ..Default::default() });
                cells.insert("0,0".into(), CellData { raw: "Key".into(), style: hdr.clone() });
                cells.insert("0,1".into(), CellData { raw: "Value".into(), style: hdr });
                for (i, (k, v)) in map.into_iter().enumerate() {
                    cells.insert(format!("{},0", i + 1), CellData { raw: k, style: None });
                    cells.insert(format!("{},1", i + 1), CellData { raw: json_scalar_to_string(&v), style: None });
                }
                sheets.push(SheetTab {
                    id: "sheet-1".into(),
                    name: "Sheet1".into(),
                    cells,
                    col_widths: HashMap::from([(0, 180), (1, 300)]),
                    row_heights: HashMap::new(),
                    frozen_rows: Some(1),
                    frozen_cols: None,
                    merges: None,
                });
            }
        }
        other => {
            let mut cells = HashMap::new();
            cells.insert("0,0".into(), CellData { raw: json_scalar_to_string(&other), style: None });
            sheets.push(SheetTab {
                id: "sheet-1".into(),
                name: "Sheet1".into(),
                cells,
                col_widths: HashMap::new(),
                row_heights: HashMap::new(),
                frozen_rows: None,
                frozen_cols: None,
                merges: None,
            });
        }
    }

    Ok(LiteWorkbook {
        title: title.into(),
        active_sheet_index: 0,
        sheets,
    })
}

pub fn workbook_to_markdown(wb: &LiteWorkbook) -> String {
    let populated: Vec<&SheetTab> = wb.sheets.iter().filter(|s| !s.cells.is_empty()).collect();
    let multi = populated.len() > 1;
    let mut sections = Vec::new();
    for sheet in populated {
        let Some((max_r, max_c)) = sheet_bounds(sheet) else { continue };
        let mut lines = Vec::new();
        if multi {
            lines.push(format!("## {}\n", sheet.name));
        }
        for r in 0..=max_r {
            let cells: Vec<String> = (0..=max_c)
                .map(|c| {
                    sheet
                        .cells
                        .get(&format!("{r},{c}"))
                        .map(|cd| cd.raw.replace('|', "\\|").replace('\n', " "))
                        .unwrap_or_default()
                })
                .collect();
            lines.push(format!("| {} |", cells.join(" | ")));
            if r == 0 {
                lines.push(format!("| {} |", vec!["---"; max_c + 1].join(" | ")));
            }
        }
        sections.push(lines.join("\n"));
    }
    sections.join("\n\n")
}

pub fn workbook_to_doc(wb: &LiteWorkbook) -> LiteDoc {
    let mut blocks = Vec::new();
    let mut seq = 0usize;
    let mut next_id = || {
        seq += 1;
        format!("wb-{seq}")
    };

    for sheet in &wb.sheets {
        let Some((max_r, max_c)) = sheet_bounds(sheet) else { continue };
        blocks.push(DocBlock::Heading {
            id: next_id(),
            level: 2,
            align: None,
            runs: vec![TextRun::plain(sheet.name.clone())],
        });
        let mut rows = Vec::with_capacity(max_r + 1);
        for r in 0..=max_r {
            let mut row = Vec::with_capacity(max_c + 1);
            for c in 0..=max_c {
                let cd = sheet.cells.get(&format!("{r},{c}"));
                let text = cd.map(|x| x.raw.clone()).unwrap_or_default();
                let bold = cd.and_then(|x| x.style.as_ref()).and_then(|s| s.bold).or((r == 0).then_some(true));
                let color = cd.and_then(|x| x.style.as_ref()).and_then(|s| s.color.clone());
                row.push(vec![TextRun { bold, color, ..TextRun::plain(text) }]);
            }
            rows.push(row);
        }
        blocks.push(DocBlock::Table { id: next_id(), rows });
    }
    if blocks.is_empty() {
        blocks.push(DocBlock::Paragraph {
            id: "wb-1".into(),
            align: None,
            runs: vec![TextRun::plain("")],
        });
    }
    LiteDoc {
        title: wb.title.clone(),
        blocks,
    }
}

pub fn workbook_to_html(wb: &LiteWorkbook) -> String {
    let mut body = String::new();
    let populated: Vec<&SheetTab> = wb.sheets.iter().filter(|s| !s.cells.is_empty()).collect();
    let multi = populated.len() > 1;

    for (idx, sheet) in populated.into_iter().enumerate() {
        let Some((max_r, max_c)) = sheet_bounds(sheet) else { continue };
        let merge_list: &[MergeRange] = sheet.merges.as_deref().unwrap_or(&[]);
        let mut merge_origin: HashMap<(usize, usize), (usize, usize)> = HashMap::new();
        let mut merge_covered: HashSet<(usize, usize)> = HashSet::new();
        for m in merge_list {
            merge_origin.insert((m.r1, m.c1), (m.r2 - m.r1 + 1, m.c2 - m.c1 + 1));
            for rr in m.r1..=m.r2 {
                for cc in m.c1..=m.c2 {
                    if (rr, cc) != (m.r1, m.c1) {
                        merge_covered.insert((rr, cc));
                    }
                }
            }
        }

        let brk = if idx > 0 { " class=\"sheet-sec sheet-break\"" } else { " class=\"sheet-sec\"" };
        let _ = writeln!(body, "<section{brk}>");
        if multi || !sheet.name.is_empty() {
            let _ = writeln!(body, "<h2>{}</h2>", escape_html(&sheet.name));
        }
        body.push_str("<table><tbody>\n");
        for r in 0..=max_r {
            body.push_str("<tr>");
            for c in 0..=max_c {
                if merge_covered.contains(&(r, c)) {
                    continue;
                }
                let cd = sheet.cells.get(&format!("{r},{c}"));
                let raw = cd.map(|x| x.raw.as_str()).unwrap_or("");
                let st = cd.and_then(|x| x.style.as_ref());
                let mut css = Vec::new();
                if st.and_then(|s| s.bold).unwrap_or(false) {
                    css.push("font-weight:700".to_string());
                }
                if st.and_then(|s| s.italic).unwrap_or(false) {
                    css.push("font-style:italic".to_string());
                }
                if let Some(color) = st.and_then(|s| s.color.as_deref()).filter(|v| !v.is_empty()) {
                    css.push(format!("color:{}", escape_html(color)));
                }
                if let Some(bg) = st.and_then(|s| s.bg.as_deref()).filter(|v| !v.is_empty()) {
                    css.push(format!("background:{}", escape_html(bg)));
                }
                if let Some(al) = st.and_then(|s| s.align.as_deref()).filter(|v| !v.is_empty()) {
                    css.push(format!("text-align:{}", escape_html(al)));
                }
                let span_attr = merge_origin
                    .get(&(r, c))
                    .map(|&(rs, cs)| {
                        let mut a = String::new();
                        if rs > 1 { let _ = write!(a, " rowspan=\"{rs}\""); }
                        if cs > 1 { let _ = write!(a, " colspan=\"{cs}\""); }
                        a
                    })
                    .unwrap_or_default();
                let style_attr = if css.is_empty() {
                    String::new()
                } else {
                    format!(" style=\"{}\"", css.join(";"))
                };
                let tag = if r == 0 && sheet.frozen_rows.unwrap_or(0) >= 1 { "th" } else { "td" };
                let _ = write!(body, "<{tag}{span_attr}{style_attr}>{}</{tag}>", escape_html(raw));
            }
            body.push_str("</tr>\n");
        }
        body.push_str("</tbody></table></section>\n");
    }

    format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>{}</title>
<style>
@page {{ size: A4 landscape; margin: 12mm; }}
* {{ box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
html, body {{ margin: 0; padding: 0; background: #FFFFFF; color: #18181B; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; font-size: 12.5px; }}
main {{ padding: 24px 28px; }}
@media print {{ main {{ padding: 0; }} }}
.sheet-break {{ page-break-before: always; break-before: page; }}
h2 {{ font-size: 15px; font-weight: 700; color: #0F172A; margin: 0 0 10px; }}
table {{ width: 100%; border-collapse: collapse; margin-bottom: 18px; }}
tr {{ page-break-inside: avoid; }}
th, td {{ border: 1px solid #D4D4D8; padding: 5px 8px; text-align: left; vertical-align: middle; white-space: pre-wrap; word-break: break-word; }}
th {{ background: #F4F4F5; font-weight: 600; }}
</style>
</head>
<body><main>{body}</main></body>
</html>"#,
        escape_html(&wb.title)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unique_tmp(name: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        std::env::temp_dir().join(format!("clearoffice_conv_{nanos}_{name}"))
    }

    #[test]
    fn html_doc_roundtrip_preserves_headings_lists_tables_and_inline() {
        let doc = LiteDoc {
            title: "Spec".into(),
            blocks: vec![
                DocBlock::Heading { id: "1".into(), level: 1, align: None, runs: vec![TextRun::plain("ClearOffice Spec")] },
                DocBlock::Paragraph {
                    id: "2".into(), align: None,
                    runs: vec![
                        TextRun::plain("Fast "),
                        TextRun { bold: Some(true), ..TextRun::plain("native") },
                        TextRun::plain(" converter."),
                    ],
                },
                DocBlock::List { id: "3".into(), ordered: false, items: vec![vec![TextRun::plain("DOCX")], vec![TextRun::plain("XLSX")]] },
                DocBlock::Table { id: "4".into(), rows: vec![vec![vec![TextRun::plain("Format")], vec![TextRun::plain("Speed")]], vec![vec![TextRun::plain("MD")], vec![TextRun::plain("1ms")]]] },
            ],
        };
        let html = doc_to_html(&doc);
        assert!(html.contains("<h1>ClearOffice Spec</h1>"));
        assert!(html.contains("<strong>native</strong>"));

        let parsed = html_to_doc(&html, "Fallback");
        assert_eq!(parsed.title, "Spec");
        assert_eq!(parsed.blocks.len(), 4);
        assert!(matches!(&parsed.blocks[0], DocBlock::Heading { level: 1, .. }));
        assert!(matches!(&parsed.blocks[2], DocBlock::List { items, .. } if items.len() == 2));
        assert!(matches!(&parsed.blocks[3], DocBlock::Table { rows, .. } if rows.len() == 2 && rows[1][1][0].text == "1ms"));
    }

    #[test]
    fn markdown_to_docx_and_pptx_and_back_to_markdown() {
        let md_path = unique_tmp("report.md");
        let docx_path = unique_tmp("report.docx");
        let pptx_path = unique_tmp("report.pptx");
        let back_md = unique_tmp("report_back.md");

        let md = "# Q4 Review\n\nExecutive summary.\n\n## Key Metrics\n\n- Revenue up 32%\n- Retention 94%\n\n| Metric | Value |\n| --- | --- |\n| ARR | $4.2M |\n";
        std::fs::write(&md_path, md).unwrap();

        convert_file_non_pdf(&md_path, "md", &docx_path, "docx").unwrap();
        convert_file_non_pdf(&docx_path, "docx", &pptx_path, "pptx").unwrap();
        convert_file_non_pdf(&pptx_path, "pptx", &back_md, "md").unwrap();

        let final_md = std::fs::read_to_string(&back_md).unwrap();
        assert!(final_md.contains("Q4 Review"));
        assert!(final_md.contains("Key Metrics"));
        assert!(final_md.contains("Revenue up 32%"));
        assert!(final_md.contains("$4.2M"));

        let deck = pptx::read_pptx(&pptx_path, "report").unwrap();
        assert_eq!(deck.slides.len(), 2);
        let deck_html = deck_to_html(&deck);
        assert!(deck_html.contains("Q4 Review"));
        assert!(deck_html.contains("Key Metrics"));

        for p in [md_path, docx_path, pptx_path, back_md] {
            let _ = std::fs::remove_file(p);
        }
    }

    #[test]
    fn json_xlsx_csv_md_docx_spreadsheet_pipeline() {
        let json_path = unique_tmp("sales.json");
        let xlsx_path = unique_tmp("sales.xlsx");
        let csv_path = unique_tmp("sales.csv");
        let out_json = unique_tmp("sales_out.json");
        let md_path = unique_tmp("sales.md");
        let docx_path = unique_tmp("sales.docx");

        let src_json = r#"[{"Region":"APAC","Units":420,"Active":true},{"Region":"EMEA","Units":310,"Active":false}]"#;
        std::fs::write(&json_path, src_json).unwrap();

        convert_file_non_pdf(&json_path, "json", &xlsx_path, "xlsx").unwrap();
        convert_file_non_pdf(&xlsx_path, "xlsx", &csv_path, "csv").unwrap();
        convert_file_non_pdf(&csv_path, "csv", &out_json, "json").unwrap();
        convert_file_non_pdf(&xlsx_path, "xlsx", &md_path, "md").unwrap();
        convert_file_non_pdf(&xlsx_path, "xlsx", &docx_path, "docx").unwrap();

        let parsed: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&out_json).unwrap()).unwrap();
        assert_eq!(parsed.as_array().unwrap().len(), 2);
        assert_eq!(parsed[0]["Region"], "APAC");
        assert_eq!(parsed[0]["Units"], 420);
        assert_eq!(parsed[0]["Active"], true);

        let md = std::fs::read_to_string(&md_path).unwrap();
        assert!(md.contains("| Active | Region | Units |"));
        assert!(md.contains("APAC"));

        let doc = docx::read_docx(&docx_path, "sales").unwrap();
        assert!(doc.blocks.iter().any(|b| matches!(b, DocBlock::Table { rows, .. } if rows.len() == 3)));

        for p in [json_path, xlsx_path, csv_path, out_json, md_path, docx_path] {
            let _ = std::fs::remove_file(p);
        }
    }

    #[test]
    fn resolve_output_path_avoids_overwriting_existing_files() {
        let inp = unique_tmp("sample.md");
        let existing = inp.with_extension("docx");
        std::fs::write(&inp, "# hi").unwrap();
        std::fs::write(&existing, "taken").unwrap();

        let next = resolve_output_path(&inp, "docx", None, false);
        assert_ne!(next, existing);
        assert!(next.to_string_lossy().ends_with(" (1).docx"));

        let _ = std::fs::remove_file(&inp);
        let _ = std::fs::remove_file(&existing);
    }
}
