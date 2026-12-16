pub mod convert;
pub mod docx;
pub mod pdf;
pub mod pptx;
pub mod xlsx;

use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TextRun {
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bold: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub underline: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub strike: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub highlight: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_size: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
}

impl TextRun {
    pub fn plain(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            bold: None, italic: None, underline: None, strike: None, code: None,
            color: None, highlight: None, font_size: None, link: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum DocBlock {
    Paragraph { id: String, #[serde(skip_serializing_if = "Option::is_none")] align: Option<String>, runs: Vec<TextRun> },
    Heading { id: String, level: u8, #[serde(skip_serializing_if = "Option::is_none")] align: Option<String>, runs: Vec<TextRun> },
    List { id: String, ordered: bool, items: Vec<Vec<TextRun>> },
    Quote { id: String, runs: Vec<TextRun> },
    Code { id: String, #[serde(skip_serializing_if = "Option::is_none")] language: Option<String>, text: String },
    Divider { id: String },
    Table { id: String, rows: Vec<Vec<Vec<TextRun>>> },
    Image {
        id: String,
        #[serde(rename = "dataUrl")]
        data_url: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        alt: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        width: Option<u32>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LiteDoc {
    pub title: String,
    pub blocks: Vec<DocBlock>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct CellStyle {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bold: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bg: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub align: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decimals: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CellData {
    pub raw: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style: Option<CellStyle>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MergeRange {
    pub r1: usize,
    pub c1: usize,
    pub r2: usize,
    pub c2: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SheetTab {
    pub id: String,
    pub name: String,
    pub cells: HashMap<String, CellData>,
    pub col_widths: HashMap<usize, u32>,
    pub row_heights: HashMap<usize, u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frozen_rows: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frozen_cols: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub merges: Option<Vec<MergeRange>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LiteWorkbook {
    pub title: String,
    pub active_sheet_index: usize,
    pub sheets: Vec<SheetTab>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SlideElement {
    Text {
        id: String, x: f64, y: f64, w: f64, h: f64,
        #[serde(skip_serializing_if = "Option::is_none")] rotation: Option<f64>,
        text: String,
        #[serde(rename = "fontSize", skip_serializing_if = "Option::is_none")] font_size: Option<f32>,
        #[serde(skip_serializing_if = "Option::is_none")] bold: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")] italic: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")] underline: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")] color: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")] align: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")] valign: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")] bullet: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")] fill: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")] stroke: Option<String>,
        #[serde(rename = "borderRadius", skip_serializing_if = "Option::is_none")] border_radius: Option<f32>,
    },
    Shape {
        id: String, x: f64, y: f64, w: f64, h: f64,
        #[serde(skip_serializing_if = "Option::is_none")] rotation: Option<f64>,
        #[serde(rename = "shapeKind")] shape_kind: String,
        #[serde(skip_serializing_if = "Option::is_none")] fill: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")] stroke: Option<String>,
        #[serde(rename = "strokeWidth", skip_serializing_if = "Option::is_none")] stroke_width: Option<f32>,
        #[serde(skip_serializing_if = "Option::is_none")] text: Option<String>,
        #[serde(rename = "fontSize", skip_serializing_if = "Option::is_none")] font_size: Option<f32>,
        #[serde(skip_serializing_if = "Option::is_none")] bold: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")] italic: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")] color: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")] align: Option<String>,
    },
    Image {
        id: String, x: f64, y: f64, w: f64, h: f64,
        #[serde(skip_serializing_if = "Option::is_none")] rotation: Option<f64>,
        #[serde(rename = "dataUrl")] data_url: String,
        #[serde(skip_serializing_if = "Option::is_none")] alt: Option<String>,
        #[serde(rename = "borderRadius", skip_serializing_if = "Option::is_none")] border_radius: Option<f32>,
    },
    Table {
        id: String, x: f64, y: f64, w: f64, h: f64,
        #[serde(skip_serializing_if = "Option::is_none")] rotation: Option<f64>,
        rows: Vec<Vec<String>>,
        #[serde(rename = "headerRow", skip_serializing_if = "Option::is_none")] header_row: Option<bool>,
        #[serde(rename = "fontSize", skip_serializing_if = "Option::is_none")] font_size: Option<f32>,
        #[serde(rename = "headerBg", skip_serializing_if = "Option::is_none")] header_bg: Option<String>,
        #[serde(rename = "borderColor", skip_serializing_if = "Option::is_none")] border_color: Option<String>,
        #[serde(rename = "textColor", skip_serializing_if = "Option::is_none")] text_color: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LiteSlide {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub background: Option<String>,
    pub elements: Vec<SlideElement>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LiteDeck {
    pub title: String,
    pub width: f64,
    pub height: f64,
    pub slides: Vec<LiteSlide>,
}

// ── Shared Zero-Alloc XML, ZIP, Color & Base64 Helpers ─────────────────────

#[inline]
pub fn local_name(raw: &[u8]) -> &[u8] {
    match raw.iter().rposition(|&b| b == b':') {
        Some(pos) => &raw[pos + 1..],
        None => raw,
    }
}

pub fn attr_val(e: &BytesStart<'_>, target: &[u8]) -> Option<String> {
    for attr in e.attributes().flatten() {
        if local_name(attr.key.as_ref()) == target {
            if let Ok(v) = attr.unescape_value() {
                return Some(v.into_owned());
            }
        }
    }
    None
}

pub fn attr_val_ns(e: &BytesStart<'_>, target: &[u8]) -> Option<String> {
    for attr in e.attributes().flatten() {
        if attr.key.as_ref() == target {
            if let Ok(v) = attr.unescape_value() {
                return Some(v.into_owned());
            }
        }
    }
    None
}

/// Fast XML 1.0 escaping directly into an existing output buffer, stripping XML-illegal control characters.
pub fn write_xml_escaped(out: &mut String, input: &str) {
    let mut last = 0usize;
    for (i, ch) in input.char_indices() {
        let esc = match ch {
            '&' => Some("&amp;"),
            '<' => Some("&lt;"),
            '>' => Some("&gt;"),
            '"' => Some("&quot;"),
            '\'' => Some("&apos;"),
            // Strip XML 1.0 illegal control characters & non-characters (keeps \t, \n, \r)
            c if (c < '\u{20}' && c != '\t' && c != '\n' && c != '\r')
                || c == '\u{FFFE}'
                || c == '\u{FFFF}' =>
            {
                Some("")
            }
            _ => None,
        };
        if let Some(replacement) = esc {
            if last < i {
                out.push_str(&input[last..i]);
            }
            out.push_str(replacement);
            last = i + ch.len_utf8();
        }
    }
    if last < input.len() {
        out.push_str(&input[last..]);
    }
}

pub fn read_zip_string(archive: &mut ZipArchive<File>, entry: &str) -> Option<String> {
    let mut f = archive.by_name(entry).ok()?;
    let mut out = String::with_capacity(f.size().min(16 * 1024 * 1024) as usize);
    f.read_to_string(&mut out).ok()?;
    Some(out)
}

pub fn read_zip_bytes(archive: &mut ZipArchive<File>, entry: &str) -> Option<Vec<u8>> {
    let mut f = archive.by_name(entry).ok()?;
    let mut out = Vec::with_capacity(f.size().min(16 * 1024 * 1024) as usize);
    f.read_to_end(&mut out).ok()?;
    Some(out)
}

pub fn write_zip_entry(zip: &mut ZipWriter<File>, name: &str, data: &[u8], opts: SimpleFileOptions) -> Result<(), String> {
    zip.start_file(name, opts).map_err(|e| format!("Failed to create zip entry {name}: {e}"))?;
    zip.write_all(data).map_err(|e| format!("Failed to write zip entry {name}: {e}"))
}

#[derive(Debug, Clone)]
pub struct RelEntry {
    pub target: String,
    pub rel_type: String,
}

pub fn parse_rels(xml: &str) -> HashMap<String, RelEntry> {
    let mut map = HashMap::new();
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                if local_name(e.name().as_ref()) == b"Relationship" {
                    if let (Some(id), Some(target)) = (attr_val(&e, b"Id"), attr_val(&e, b"Target")) {
                        map.insert(id, RelEntry { target, rel_type: attr_val(&e, b"Type").unwrap_or_default() });
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    map
}

pub fn resolve_zip_path(base_dir: &str, target: &str) -> String {
    let clean = target.trim();
    if let Some(stripped) = clean.strip_prefix('/') {
        return stripped.to_string();
    }
    let mut parts: Vec<&str> = base_dir.split('/').filter(|s| !s.is_empty()).collect();
    for seg in clean.split('/') {
        match seg {
            "" | "." => {}
            ".." => { parts.pop(); }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

pub fn normalize_hex(raw: &str) -> Option<String> {
    let c = raw.trim().trim_start_matches('#');
    if !c.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    match c.len() {
        6 => Some(format!("#{}", c.to_ascii_uppercase())),
        8 => Some(format!("#{}", c[2..].to_ascii_uppercase())),
        _ => None,
    }
}

pub fn strip_hash_hex(hex: &str) -> Option<String> {
    let c = hex.trim().trim_start_matches('#');
    if !c.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    match c.len() {
        6 => Some(c.to_ascii_uppercase()),
        3 => {
            let mut out = String::with_capacity(6);
            for ch in c.chars() {
                let u = ch.to_ascii_uppercase();
                out.push(u);
                out.push(u);
            }
            Some(out)
        }
        _ => None,
    }
}

pub fn mime_from_ext(path: &str) -> &'static str {
    match Path::new(path).extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        _ => "image/png",
    }
}

pub fn ext_from_data_url(data_url: &str) -> (&'static str, Option<&str>) {
    if let Some((meta, b64)) = data_url.strip_prefix("data:").and_then(|r| r.split_once(";base64,")) {
        let ext = match meta.to_ascii_lowercase().as_str() {
            "image/jpeg" | "image/jpg" => "jpeg",
            "image/gif" => "gif",
            "image/webp" => "webp",
            "image/svg+xml" => "svg",
            _ => "png",
        };
        return (ext, Some(b64));
    }
    ("png", None)
}

pub fn base64_encode(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = Vec::with_capacity((bytes.len() + 2) / 3 * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(T[((n >> 18) & 63) as usize]);
        out.push(T[((n >> 12) & 63) as usize]);
        out.push(if chunk.len() > 1 { T[((n >> 6) & 63) as usize] } else { b'=' });
        out.push(if chunk.len() > 2 { T[(n & 63) as usize] } else { b'=' });
    }
    // SAFETY: T and '=' are pure ASCII
    unsafe { String::from_utf8_unchecked(out) }
}

pub fn base64_decode(input: &str) -> Option<Vec<u8>> {
    const fn make_table() -> [u8; 256] {
        let mut t = [255u8; 256];
        let mut i = 0u8;
        while i < 26 { t[(b'A' + i) as usize] = i; t[(b'a' + i) as usize] = i + 26; i += 1; }
        let mut d = 0u8;
        while d < 10 { t[(b'0' + d) as usize] = d + 52; d += 1; }
        t[b'+' as usize] = 62; t[b'/' as usize] = 63;
        t[b' ' as usize] = 253; t[b'\n' as usize] = 253; t[b'\r' as usize] = 253; t[b'\t' as usize] = 253;
        t[b'=' as usize] = 254;
        t
    }
    static DEC: [u8; 256] = make_table();
    let mut buf = Vec::with_capacity(input.len() * 3 / 4);
    let (mut val, mut bits) = (0u32, 0u8);
    for b in input.bytes() {
        let v = DEC[b as usize];
        if v == 253 { continue; }
        if v == 254 { break; }
        if v == 255 { return None; }
        val = (val << 6) | (v as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            buf.push(((val >> bits) & 0xFF) as u8);
        }
    }
    Some(buf)
}

fn path_ext_and_title(path: &Path, default_ext: &str, default_title: &str) -> (String, String) {
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or(default_ext).to_ascii_lowercase();
    let title = path.file_stem().and_then(|s| s.to_str()).unwrap_or(default_title).to_string();
    (ext, title)
}

pub fn read_document_file(path: &Path) -> Result<LiteDoc, String> {
    let (ext, title) = path_ext_and_title(path, "", "Untitled Document");
    match ext.as_str() {
        "docx" => docx::read_docx(path, &title),
        "md" | "markdown" => Ok(docx::markdown_to_doc(&std::fs::read_to_string(path).map_err(|e| format!("Failed to read file: {e}"))?, &title)),
        "txt" => {
            let content = std::fs::read_to_string(path).map_err(|e| format!("Failed to read file: {e}"))?;
            let blocks = content.lines().enumerate().map(|(i, line)| DocBlock::Paragraph {
                id: format!("p-{i}"), align: None, runs: vec![TextRun::plain(line)],
            }).collect();
            Ok(LiteDoc { title, blocks })
        }
        _ => Err(format!("Unsupported document format: .{ext}")),
    }
}

pub fn write_document_file(path: &Path, doc: &LiteDoc) -> Result<(), String> {
    let (ext, _) = path_ext_and_title(path, "docx", "");
    match ext.as_str() {
        "md" | "markdown" => std::fs::write(path, docx::doc_to_markdown(doc)).map_err(|e| format!("Failed to write Markdown: {e}")),
        "txt" => std::fs::write(path, docx::doc_to_plain_text(doc)).map_err(|e| format!("Failed to write text file: {e}")),
        _ => docx::write_docx(path, doc),
    }
}

pub fn read_workbook_file(path: &Path) -> Result<LiteWorkbook, String> {
    let (ext, title) = path_ext_and_title(path, "", "Untitled Spreadsheet");
    match ext.as_str() {
        "xlsx" => xlsx::read_xlsx(path, &title),
        "csv" => Ok(xlsx::delimited_to_workbook(&std::fs::read_to_string(path).map_err(|e| format!("Failed to read CSV: {e}"))?, ',', &title)),
        "tsv" => Ok(xlsx::delimited_to_workbook(&std::fs::read_to_string(path).map_err(|e| format!("Failed to read TSV: {e}"))?, '\t', &title)),
        _ => Err(format!("Unsupported spreadsheet format: .{ext}")),
    }
}

pub fn write_workbook_file(path: &Path, wb: &LiteWorkbook) -> Result<(), String> {
    let (ext, _) = path_ext_and_title(path, "xlsx", "");
    match ext.as_str() {
        "csv" => {
            let csv = xlsx::workbook_to_delimited(wb, ',');
            let mut bytes = Vec::with_capacity(3 + csv.len());
            bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            bytes.extend_from_slice(csv.as_bytes());
            std::fs::write(path, bytes).map_err(|e| format!("Failed to write CSV: {e}"))
        }
        "tsv" => std::fs::write(path, xlsx::workbook_to_delimited(wb, '\t')).map_err(|e| format!("Failed to write TSV: {e}")),
        _ => xlsx::write_xlsx(path, wb),
    }
}

pub fn read_deck_file(path: &Path) -> Result<LiteDeck, String> {
    let (ext, title) = path_ext_and_title(path, "", "Untitled Presentation");
    match ext.as_str() {
        "pptx" => pptx::read_pptx(path, &title),
        _ => Err(format!("Unsupported presentation format: .{ext}")),
    }
}

pub fn write_deck_file(path: &Path, deck: &LiteDeck) -> Result<(), String> {
    pptx::write_pptx(path, deck)
}
