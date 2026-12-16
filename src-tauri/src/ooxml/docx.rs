use super::{
    attr_val, base64_decode, base64_encode, ext_from_data_url, local_name, mime_from_ext,
    normalize_hex, parse_rels, read_zip_bytes, read_zip_string, resolve_zip_path, strip_hash_hex,
    write_xml_escaped, write_zip_entry, DocBlock, LiteDoc, RelEntry, TextRun,
};
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::HashMap;
use std::fmt::Write as _;
use std::fs::File;
use std::path::Path;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

fn highlight_name_to_hex(name: &str) -> Option<String> {
    let hex = match name.to_ascii_lowercase().as_str() {
        "yellow" => "#FEF08A",
        "green" => "#BBF7D0",
        "cyan" => "#A5F3FC",
        "magenta" => "#F5D0FE",
        "blue" => "#BFDBFE",
        "red" => "#FECACA",
        "lightgray" | "light_gray" => "#E5E7EB",
        _ => return None,
    };
    Some(hex.to_string())
}

fn hex_to_highlight_name(hex: &str) -> &'static str {
    match hex.trim_start_matches('#').to_ascii_uppercase().as_str() {
        "BBF7D0" | "00FF00" | "86EFAC" => "green",
        "A5F3FC" | "00FFFF" => "cyan",
        "F5D0FE" | "FF00FF" => "magenta",
        "BFDBFE" | "93C5FD" => "blue",
        "FECACA" | "FCA5A5" => "red",
        _ => "yellow",
    }
}

fn parse_numbering_ordered(xml: &str) -> HashMap<String, bool> {
    let (mut abs_ord, mut num_to_abs) = (HashMap::new(), HashMap::new());
    let (mut reader, mut buf) = (Reader::from_str(xml), Vec::new());
    let (mut cur_abs, mut cur_num): (Option<String>, Option<String>) = (None, None);
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => match local_name(e.name().as_ref()) {
                b"abstractNum" => cur_abs = attr_val(&e, b"abstractNumId"),
                b"num" => cur_num = attr_val(&e, b"numId"),
                b"numFmt" => {
                    if let (Some(aid), Some(val)) = (&cur_abs, attr_val(&e, b"val")) {
                        abs_ord.entry(aid.clone()).or_insert_with(|| val != "bullet");
                    }
                }
                b"abstractNumId" => {
                    if let (Some(nid), Some(val)) = (&cur_num, attr_val(&e, b"val")) {
                        num_to_abs.insert(nid.clone(), val);
                    }
                }
                _ => {}
            },
            Ok(Event::End(e)) => match local_name(e.name().as_ref()) {
                b"abstractNum" => cur_abs = None,
                b"num" => cur_num = None,
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    num_to_abs.into_iter().map(|(nid, aid)| (nid, abs_ord.get(&aid).copied().unwrap_or(false))).collect()
}

pub fn read_docx(path: &Path, title: &str) -> Result<LiteDoc, String> {
    let file = File::open(path).map_err(|e| format!("Failed to open DOCX file: {e}"))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("Invalid DOCX archive: {e}"))?;
    let rels = read_zip_string(&mut archive, "word/_rels/document.xml.rels").map(|s| parse_rels(&s)).unwrap_or_default();
    let numbering_map = read_zip_string(&mut archive, "word/numbering.xml").map(|s| parse_numbering_ordered(&s)).unwrap_or_default();

    let mut media_data_urls = HashMap::new();
    for (rid, rel) in &rels {
        if rel.target.starts_with("media/") || rel.target.starts_with("../media/") {
            let zip_path = resolve_zip_path("word", &rel.target);
            if let Some(bytes) = read_zip_bytes(&mut archive, &zip_path) {
                if bytes.len() <= 8 * 1024 * 1024 {
                    media_data_urls.insert(rid.clone(), format!("data:{};base64,{}", mime_from_ext(&rel.target), base64_encode(&bytes)));
                }
            }
        }
    }

    let doc_xml = read_zip_string(&mut archive, "word/document.xml").ok_or_else(|| "Missing word/document.xml in DOCX".to_string())?;
    Ok(LiteDoc { title: title.to_string(), blocks: parse_document_xml(&doc_xml, &rels, &numbering_map, &media_data_urls) })
}

fn parse_document_xml(
    xml: &str,
    rels: &HashMap<String, RelEntry>,
    numbering_map: &HashMap<String, bool>,
    media: &HashMap<String, String>,
) -> Vec<DocBlock> {
    let mut blocks = Vec::new();
    let (mut reader, mut buf) = (Reader::from_str(xml), Vec::new());

    let (mut in_body, mut in_tbl, mut in_tc, mut in_p, mut in_r, mut in_t) = (false, false, false, false, false, false);
    let (mut tbl_rows, mut cur_row, mut cur_cell_runs) = (Vec::new(), Vec::new(), Vec::new());
    let mut cell_para_count = 0usize;

    let (mut p_style, mut p_align, mut p_num_id): (Option<String>, Option<String>, Option<String>) = (None, None, None);
    let mut p_is_divider = false;
    let (mut p_runs, mut p_images): (Vec<TextRun>, Vec<String>) = (Vec::new(), Vec::new());

    let mut cur_link: Option<String> = None;
    let (mut r_bold, mut r_italic, mut r_underline, mut r_strike) = (false, false, false, false);
    let (mut r_color, mut r_highlight, mut r_font_size): (Option<String>, Option<String>, Option<f32>) = (None, None, None);
    let mut r_text = String::new();

    let mut next_id = 0usize;
    let mut make_id = || { next_id += 1; format!("b-{next_id}") };

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                let qn = e.name();
                match local_name(qn.as_ref()) {
                    b"body" => in_body = true,
                    b"tbl" if in_body => { in_tbl = true; tbl_rows.clear(); }
                    b"tr" if in_tbl => cur_row.clear(),
                    b"tc" if in_tbl => { in_tc = true; cur_cell_runs.clear(); cell_para_count = 0; }
                    b"p" if in_body => {
                        in_p = true; p_style = None; p_align = None; p_num_id = None;
                        p_is_divider = false; p_runs.clear(); p_images.clear();
                    }
                    b"pStyle" if in_p => p_style = attr_val(&e, b"val"),
                    b"jc" if in_p => if let Some(v) = attr_val(&e, b"val") {
                        p_align = Some(if v == "both" { "justify".into() } else { v });
                    },
                    b"numId" if in_p => p_num_id = attr_val(&e, b"val"),
                    b"bottom" if in_p && !in_tbl => if let Some(v) = attr_val(&e, b"val") {
                        if v != "none" && v != "nil" { p_is_divider = true; }
                    },
                    b"hyperlink" if in_p => if let Some(rid) = attr_val(&e, b"id") {
                        cur_link = rels.get(&rid).map(|r| r.target.clone());
                    },
                    b"r" if in_p => {
                        in_r = true; r_bold = false; r_italic = false; r_underline = false; r_strike = false;
                        r_color = None; r_highlight = None; r_font_size = None; r_text.clear();
                    }
                    b"t" if in_r => in_t = true,
                    b"tab" if in_r => r_text.push('\t'),
                    b"br" if in_r => r_text.push('\n'),
                    b"blip" if in_r => if let Some(url) = attr_val(&e, b"embed").and_then(|rid| media.get(&rid)) {
                        p_images.push(url.clone());
                    },
                    b"b" if in_r => r_bold = attr_val(&e, b"val").map(|v| v != "0" && v != "false").unwrap_or(true),
                    b"i" if in_r => r_italic = attr_val(&e, b"val").map(|v| v != "0" && v != "false").unwrap_or(true),
                    b"u" if in_r => r_underline = attr_val(&e, b"val").map(|v| v != "none").unwrap_or(true),
                    b"strike" if in_r => r_strike = attr_val(&e, b"val").map(|v| v != "0" && v != "false").unwrap_or(true),
                    b"color" if in_r => if let Some(hex) = attr_val(&e, b"val").filter(|v| v != "auto").and_then(|v| normalize_hex(&v)) {
                        r_color = Some(hex);
                    },
                    b"highlight" if in_r => if let Some(v) = attr_val(&e, b"val") { r_highlight = highlight_name_to_hex(&v); },
                    b"sz" if in_r => if let Some(v) = attr_val(&e, b"val").and_then(|s| s.parse::<f32>().ok()) {
                        r_font_size = Some((v / 2.0).round());
                    },
                    _ => {}
                }
            }
            Ok(Event::Text(e)) if in_t => if let Ok(t) = e.unescape() { r_text.push_str(&t); },
            Ok(Event::End(e)) => match local_name(e.name().as_ref()) {
                b"t" => in_t = false,
                b"r" if in_r => {
                    in_r = false;
                    if !r_text.is_empty() {
                        p_runs.push(TextRun {
                            text: std::mem::take(&mut r_text),
                            bold: r_bold.then_some(true), italic: r_italic.then_some(true),
                            underline: r_underline.then_some(true), strike: r_strike.then_some(true),
                            code: None, color: r_color.take(), highlight: r_highlight.take(),
                            font_size: r_font_size.take(), link: cur_link.clone(),
                        });
                    }
                }
                b"hyperlink" => cur_link = None,
                b"p" if in_p => {
                    in_p = false;
                    if in_tc {
                        if cell_para_count > 0 && !p_runs.is_empty() { cur_cell_runs.push(TextRun::plain("\n")); }
                        cur_cell_runs.append(&mut p_runs);
                        cell_para_count += 1;
                        continue;
                    }
                    for img_url in p_images.drain(..) {
                        blocks.push(DocBlock::Image { id: make_id(), data_url: img_url, alt: None, width: None });
                    }
                    if p_is_divider && p_runs.iter().all(|r| r.text.trim().is_empty()) {
                        blocks.push(DocBlock::Divider { id: make_id() });
                        continue;
                    }
                    let runs = if p_runs.is_empty() { vec![TextRun::plain("")] } else { std::mem::take(&mut p_runs) };
                    if let Some(nid) = p_num_id.take() {
                        let ordered = numbering_map.get(&nid).copied().unwrap_or(false);
                        if let Some(DocBlock::List { ordered: prev_ord, items, .. }) = blocks.last_mut() {
                            if *prev_ord == ordered { items.push(runs); continue; }
                        }
                        blocks.push(DocBlock::List { id: make_id(), ordered, items: vec![runs] });
                        continue;
                    }
                    let sl = p_style.as_deref().unwrap_or("").to_ascii_lowercase();
                    let blk = match sl.as_str() {
                        "heading1" | "title" | "1" => DocBlock::Heading { id: make_id(), level: 1, align: p_align.take(), runs },
                        "heading2" | "subtitle" | "2" => DocBlock::Heading { id: make_id(), level: 2, align: p_align.take(), runs },
                        "heading3" | "3" => DocBlock::Heading { id: make_id(), level: 3, align: p_align.take(), runs },
                        "heading4" | "4" => DocBlock::Heading { id: make_id(), level: 4, align: p_align.take(), runs },
                        s if s.contains("quote") => DocBlock::Quote { id: make_id(), runs },
                        _ => DocBlock::Paragraph { id: make_id(), align: p_align.take(), runs },
                    };
                    blocks.push(blk);
                }
                b"tc" if in_tc => {
                    in_tc = false;
                    cur_row.push(if cur_cell_runs.is_empty() { vec![TextRun::plain("")] } else { std::mem::take(&mut cur_cell_runs) });
                }
                b"tr" if in_tbl => if !cur_row.is_empty() { tbl_rows.push(std::mem::take(&mut cur_row)); },
                b"tbl" if in_tbl => {
                    in_tbl = false;
                    if !tbl_rows.is_empty() { blocks.push(DocBlock::Table { id: make_id(), rows: std::mem::take(&mut tbl_rows) }); }
                }
                b"body" => in_body = false,
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    if blocks.is_empty() {
        blocks.push(DocBlock::Paragraph { id: "b-1".into(), align: None, runs: vec![TextRun::plain("")] });
    }
    blocks
}

fn write_runs_xml(out: &mut String, runs: &[TextRun], rels: &mut Vec<(String, String, String, bool)>, rel_counter: &mut usize) {
    for run in runs {
        let has_link = run.link.as_deref().map(|u| !u.is_empty()).unwrap_or(false);
        if has_link {
            *rel_counter += 1;
            let rid = format!("rId{}", *rel_counter);
            rels.push((rid.clone(), "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink".into(), run.link.clone().unwrap(), true));
            let _ = write!(out, r#"<w:hyperlink r:id="{rid}">"#);
        }
        out.push_str("<w:r>");
        let has_rpr = run.bold.unwrap_or(false) || run.italic.unwrap_or(false) || run.underline.unwrap_or(false)
            || run.strike.unwrap_or(false) || run.code.unwrap_or(false) || run.color.is_some()
            || run.highlight.is_some() || run.font_size.is_some();
        if has_rpr {
            out.push_str("<w:rPr>");
            if run.bold.unwrap_or(false) { out.push_str("<w:b/>"); }
            if run.italic.unwrap_or(false) { out.push_str("<w:i/>"); }
            if run.underline.unwrap_or(false) { out.push_str(r#"<w:u w:val="single"/>"#); }
            if run.strike.unwrap_or(false) { out.push_str("<w:strike/>"); }
            if let Some(hex) = run.color.as_deref().and_then(strip_hash_hex) { let _ = write!(out, r#"<w:color w:val="{hex}"/>"#); }
            if let Some(hl) = &run.highlight { let _ = write!(out, r#"<w:highlight w:val="{}"/>"#, hex_to_highlight_name(hl)); }
            if let Some(sz) = run.font_size {
                let hp = (sz * 2.0).round() as u32;
                let _ = write!(out, r#"<w:sz w:val="{hp}"/><w:szCs w:val="{hp}"/>"#);
            }
            if run.code.unwrap_or(false) { out.push_str(r#"<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>"#); }
            out.push_str("</w:rPr>");
        }
        for (idx, line) in run.text.split('\n').enumerate() {
            if idx > 0 { out.push_str("<w:br/>"); }
            out.push_str(r#"<w:t xml:space="preserve">"#);
            write_xml_escaped(out, line);
            out.push_str("</w:t>");
        }
        out.push_str("</w:r>");
        if has_link { out.push_str("</w:hyperlink>"); }
    }
}

pub fn write_docx(path: &Path, doc: &LiteDoc) -> Result<(), String> {
    let file = File::create(path).map_err(|e| format!("Failed to create DOCX file: {e}"))?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let mut rels = vec![
        ("rId1".into(), "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles".into(), "styles.xml".into(), false),
        ("rId2".into(), "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering".into(), "numbering.xml".into(), false),
    ];
    let mut rel_counter = 2usize;
    let mut media_files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut doc_xml = String::with_capacity(doc.blocks.len() * 192 + 512);
    doc_xml.push_str(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>"#);

    for block in &doc.blocks {
        match block {
            DocBlock::Paragraph { align, runs, .. } => {
                doc_xml.push_str("<w:p>");
                if let Some(a) = align {
                    let val = if a == "justify" { "both" } else { a.as_str() };
                    let _ = write!(doc_xml, r#"<w:pPr><w:jc w:val="{val}"/></w:pPr>"#);
                }
                write_runs_xml(&mut doc_xml, runs, &mut rels, &mut rel_counter);
                doc_xml.push_str("</w:p>");
            }
            DocBlock::Heading { level, align, runs, .. } => {
                let _ = write!(doc_xml, r#"<w:p><w:pPr><w:pStyle w:val="Heading{}"/>"#, (*level).clamp(1, 4));
                if let Some(a) = align {
                    let val = if a == "justify" { "both" } else { a.as_str() };
                    let _ = write!(doc_xml, r#"<w:jc w:val="{val}"/>"#);
                }
                doc_xml.push_str("</w:pPr>");
                write_runs_xml(&mut doc_xml, runs, &mut rels, &mut rel_counter);
                doc_xml.push_str("</w:p>");
            }
            DocBlock::List { ordered, items, .. } => {
                let nid = if *ordered { "2" } else { "1" };
                for item in items {
                    let _ = write!(doc_xml, r#"<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="{nid}"/></w:numPr></w:pPr>"#);
                    write_runs_xml(&mut doc_xml, item, &mut rels, &mut rel_counter);
                    doc_xml.push_str("</w:p>");
                }
            }
            DocBlock::Quote { runs, .. } => {
                doc_xml.push_str(r#"<w:p><w:pPr><w:pStyle w:val="Quote"/><w:ind w:left="480"/><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="CBD5E1"/></w:pBdr></w:pPr>"#);
                write_runs_xml(&mut doc_xml, runs, &mut rels, &mut rel_counter);
                doc_xml.push_str("</w:p>");
            }
            DocBlock::Code { text, .. } => {
                doc_xml.push_str(r#"<w:p><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:pPr>"#);
                write_runs_xml(&mut doc_xml, &[TextRun { code: Some(true), ..TextRun::plain(text) }], &mut rels, &mut rel_counter);
                doc_xml.push_str("</w:p>");
            }
            DocBlock::Divider { .. } => doc_xml.push_str(r#"<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CBD5E1"/></w:pBdr></w:pPr></w:p>"#),
            DocBlock::Table { rows, .. } => {
                doc_xml.push_str(r#"<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:color="E2E8F0"/><w:insideV w:val="single" w:sz="4" w:color="E2E8F0"/></w:tblBorders></w:tblPr>"#);
                for (r_idx, row) in rows.iter().enumerate() {
                    doc_xml.push_str("<w:tr>");
                    for cell in row {
                        let shd = if r_idx == 0 { r#"<w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/>"# } else { "" };
                        let _ = write!(doc_xml, "<w:tc><w:tcPr>{shd}</w:tcPr><w:p>");
                        write_runs_xml(&mut doc_xml, cell, &mut rels, &mut rel_counter);
                        doc_xml.push_str("</w:p></w:tc>");
                    }
                    doc_xml.push_str("</w:tr>");
                }
                doc_xml.push_str("</w:tbl>");
            }
            DocBlock::Image { data_url, width, .. } => {
                let (ext_raw, b64) = ext_from_data_url(data_url);
                let ext = if ext_raw == "jpeg" { "jpg" } else { ext_raw };
                if let Some(bytes) = b64.and_then(base64_decode) {
                    rel_counter += 1;
                    let rid = format!("rId{rel_counter}");
                    let media_name = format!("media/image{rel_counter}.{ext}");
                    rels.push((rid.clone(), "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image".into(), media_name.clone(), false));
                    media_files.push((format!("word/{media_name}"), bytes));
                    let cx: i64 = width.map(|w| (w as i64).clamp(60, 680) * 9525).unwrap_or(4572000);
                    let cy: i64 = (cx * 3) / 5;
                    let _ = write!(doc_xml, r#"<w:p><w:r><w:drawing><wp:inline><wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="{rel_counter}" name="Image{rel_counter}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="{rel_counter}" name="Image{rel_counter}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"#);
                }
            }
        }
    }
    doc_xml.push_str(r#"<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>"#);

    let mut rels_xml = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#);
    for (id, rtype, target, external) in &rels {
        let _ = write!(rels_xml, r#"<Relationship Id="{id}" Type="{rtype}" Target=""#);
        write_xml_escaped(&mut rels_xml, target);
        rels_xml.push_str(if *external { r#"" TargetMode="External"/>"# } else { r#""/>"# });
    }
    rels_xml.push_str("</Relationships>");

    for (name, data) in [
        ("[Content_Types].xml", CONTENT_TYPES_XML.as_bytes()),
        ("_rels/.rels", ROOT_RELS_XML.as_bytes()),
        ("word/_rels/document.xml.rels", rels_xml.as_bytes()),
        ("word/styles.xml", STYLES_XML.as_bytes()),
        ("word/numbering.xml", NUMBERING_XML.as_bytes()),
        ("word/document.xml", doc_xml.as_bytes()),
    ] {
        write_zip_entry(&mut zip, name, data, opts)?;
    }
    for (name, bytes) in media_files {
        write_zip_entry(&mut zip, &name, &bytes, opts)?;
    }
    zip.finish().map_err(|e| format!("Failed to finalize DOCX archive: {e}"))?;
    Ok(())
}

const CONTENT_TYPES_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>"#;
const ROOT_RELS_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#;
const STYLES_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="PingFang SC" w:hAnsi="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:pPr><w:spacing w:after="160" w:line="320" w:lineRule="auto"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="320" w:after="160"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/><w:szCs w:val="44"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="280" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="34"/><w:szCs w:val="34"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="220" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="180" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:rPr><w:i/><w:color w:val="475569"/></w:rPr></w:style></w:styles>"#;
const NUMBERING_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>"#;

pub fn markdown_to_doc(md: &str, title: &str) -> LiteDoc {
    let lines: Vec<&str> = md.lines().collect();
    let (mut blocks, mut i, mut seq) = (Vec::new(), 0usize, 0usize);
    let mut next_id = || { seq += 1; format!("md-{seq}") };

    while i < lines.len() {
        let trimmed = lines[i].trim();
        if trimmed.is_empty() { i += 1; continue; }
        if let Some(lang_raw) = trimmed.strip_prefix("```") {
            let lang = lang_raw.trim();
            let mut code = Vec::new();
            i += 1;
            while i < lines.len() && !lines[i].trim().starts_with("```") { code.push(lines[i]); i += 1; }
            if i < lines.len() { i += 1; }
            blocks.push(DocBlock::Code { id: next_id(), language: (!lang.is_empty()).then(|| lang.into()), text: code.join("\n") });
        } else if trimmed == "---" || trimmed == "***" {
            blocks.push(DocBlock::Divider { id: next_id() }); i += 1;
        } else if let Some((lvl, rest)) = [("#### ", 4), ("### ", 3), ("## ", 2), ("# ", 1)].iter().find_map(|&(p, l)| trimmed.strip_prefix(p).map(|r| (l, r))) {
            blocks.push(DocBlock::Heading { id: next_id(), level: lvl, align: None, runs: parse_inline_md(rest) }); i += 1;
        } else if let Some(rest) = trimmed.strip_prefix("> ") {
            blocks.push(DocBlock::Quote { id: next_id(), runs: parse_inline_md(rest) }); i += 1;
        } else if trimmed.starts_with("- ") || trimmed.starts_with("* ") {
            let mut items = Vec::new();
            while i < lines.len() {
                let t = lines[i].trim();
                if let Some(r) = t.strip_prefix("- ").or_else(|| t.strip_prefix("* ")) { items.push(parse_inline_md(r)); i += 1; } else { break; }
            }
            blocks.push(DocBlock::List { id: next_id(), ordered: false, items });
        } else if is_ordered_item(trimmed).is_some() {
            let mut items = Vec::new();
            while i < lines.len() {
                if let Some(r) = is_ordered_item(lines[i].trim()) { items.push(parse_inline_md(r)); i += 1; } else { break; }
            }
            blocks.push(DocBlock::List { id: next_id(), ordered: true, items });
        } else if trimmed.starts_with('|') && trimmed.ends_with('|') {
            let mut rows = Vec::new();
            while i < lines.len() {
                let t = lines[i].trim();
                if t.starts_with('|') && t.ends_with('|') {
                    let cells: Vec<&str> = t[1..t.len() - 1].split('|').map(str::trim).collect();
                    if !cells.iter().all(|c| !c.is_empty() && c.bytes().all(|b| matches!(b, b'-' | b':' | b' '))) {
                        rows.push(cells.into_iter().map(parse_inline_md).collect());
                    }
                    i += 1;
                } else { break; }
            }
            if !rows.is_empty() { blocks.push(DocBlock::Table { id: next_id(), rows }); }
        } else {
            blocks.push(DocBlock::Paragraph { id: next_id(), align: None, runs: parse_inline_md(lines[i]) }); i += 1;
        }
    }
    if blocks.is_empty() { blocks.push(DocBlock::Paragraph { id: "md-1".into(), align: None, runs: vec![TextRun::plain("")] }); }
    LiteDoc { title: title.into(), blocks }
}

fn is_ordered_item(s: &str) -> Option<&str> {
    let b = s.as_bytes();
    let idx = b.iter().take_while(|c| c.is_ascii_digit()).count();
    (idx > 0 && idx + 1 < b.len() && b[idx] == b'.' && b[idx + 1] == b' ').then(|| &s[idx + 2..])
}

fn parse_inline_md(mut rest: &str) -> Vec<TextRun> {
    let mut runs = Vec::new();
    while !rest.is_empty() {
        if let Some(after) = rest.strip_prefix("**") {
            if let Some(end) = after.find("**") {
                runs.push(TextRun { bold: Some(true), ..TextRun::plain(&after[..end]) });
                rest = &after[end + 2..]; continue;
            }
        }
        if let Some(after) = rest.strip_prefix('`') {
            if let Some(end) = after.find('`') {
                runs.push(TextRun { code: Some(true), ..TextRun::plain(&after[..end]) });
                rest = &after[end + 1..]; continue;
            }
        }
        let next = rest[1..].find(|c| c == '*' || c == '`').map(|p| p + 1).unwrap_or(rest.len());
        runs.push(TextRun::plain(&rest[..next]));
        rest = &rest[next..];
    }
    if runs.is_empty() { runs.push(TextRun::plain("")); }
    runs
}

fn runs_to_md(runs: &[TextRun]) -> String {
    let mut out = String::new();
    for r in runs {
        let mut s = r.text.clone();
        if r.code.unwrap_or(false) { s = format!("`{s}`"); }
        if r.bold.unwrap_or(false) { s = format!("**{s}**"); }
        if r.italic.unwrap_or(false) { s = format!("*{s}*"); }
        if r.strike.unwrap_or(false) { s = format!("~~{s}~~"); }
        if let Some(url) = r.link.as_deref().filter(|u| !u.is_empty()) { s = format!("[{s}]({url})"); }
        out.push_str(&s);
    }
    out
}

pub fn doc_to_markdown(doc: &LiteDoc) -> String {
    doc.blocks.iter().filter_map(|b| Some(match b {
        DocBlock::Heading { level, runs, .. } => format!("{} {}", "#".repeat((*level).clamp(1, 4) as usize), runs_to_md(runs)),
        DocBlock::Paragraph { runs, .. } => runs_to_md(runs),
        DocBlock::List { ordered, items, .. } => items.iter().enumerate()
            .map(|(i, it)| if *ordered { format!("{}. {}", i + 1, runs_to_md(it)) } else { format!("- {}", runs_to_md(it)) })
            .collect::<Vec<_>>().join("\n"),
        DocBlock::Quote { runs, .. } => format!("> {}", runs_to_md(runs)),
        DocBlock::Code { language, text, .. } => format!("```{}\n{text}\n```", language.as_deref().unwrap_or("")),
        DocBlock::Divider { .. } => "---".into(),
        DocBlock::Table { rows, .. } => {
            if rows.is_empty() { return None; }
            let mut lines = Vec::new();
            for (idx, row) in rows.iter().enumerate() {
                let cells: Vec<String> = row.iter().map(|c| runs_to_md(c)).collect();
                lines.push(format!("| {} |", cells.join(" | ")));
                if idx == 0 { lines.push(format!("| {} |", vec!["---"; cells.len()].join(" | "))); }
            }
            lines.join("\n")
        }
        DocBlock::Image { alt, data_url, .. } => format!("![{}]({data_url})", alt.as_deref().unwrap_or("image")),
    })).collect::<Vec<_>>().join("\n\n")
}

pub fn doc_to_plain_text(doc: &LiteDoc) -> String {
    let mut lines = Vec::new();
    let flat = |runs: &[TextRun]| runs.iter().map(|r| r.text.as_str()).collect::<String>();
    for b in &doc.blocks {
        match b {
            DocBlock::Paragraph { runs, .. } | DocBlock::Heading { runs, .. } | DocBlock::Quote { runs, .. } => lines.push(flat(runs)),
            DocBlock::List { items, .. } => for it in items { lines.push(format!("- {}", flat(it))); },
            DocBlock::Code { text, .. } => lines.push(text.clone()),
            DocBlock::Divider { .. } => lines.push("────────".into()),
            DocBlock::Table { rows, .. } => for row in rows { lines.push(row.iter().map(|c| flat(c)).collect::<Vec<_>>().join("\t")); },
            DocBlock::Image { .. } => {}
        }
    }
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn docx_roundtrip_preserves_structure_and_formatting() {
        let original = LiteDoc {
            title: "Test Document".into(),
            blocks: vec![
                DocBlock::Heading { id: "1".into(), level: 1, align: Some("center".into()), runs: vec![TextRun::plain("ClearOffice Lightweight Suite")] },
                DocBlock::Paragraph {
                    id: "2".into(), align: None,
                    runs: vec![
                        TextRun::plain("Supports "),
                        TextRun { bold: Some(true), color: Some("#1D5CE5".into()), ..TextRun::plain("bold blue text") },
                        TextRun::plain(" and "),
                        TextRun { italic: Some(true), underline: Some(true), ..TextRun::plain("italic underline") },
                    ],
                },
                DocBlock::List { id: "3".into(), ordered: true, items: vec![vec![TextRun::plain("First item")], vec![TextRun::plain("Second item")]] },
                DocBlock::Table { id: "4".into(), rows: vec![vec![vec![TextRun::plain("Item")], vec![TextRun::plain("Status")]], vec![vec![TextRun::plain("Word")], vec![TextRun::plain("Ready")]]] },
            ],
        };
        let tmp = std::env::temp_dir().join("clearoffice_test_roundtrip.docx");
        write_docx(&tmp, &original).expect("write_docx");
        let loaded = read_docx(&tmp, "Test Document").expect("read_docx");
        let _ = std::fs::remove_file(&tmp);

        assert_eq!(loaded.blocks.len(), 4);
        match &loaded.blocks[0] {
            DocBlock::Heading { level, align, runs, .. } => {
                assert_eq!(*level, 1);
                assert_eq!(align.as_deref(), Some("center"));
                assert_eq!(runs[0].text, "ClearOffice Lightweight Suite");
            }
            other => panic!("expected heading, got {other:?}"),
        }
        match &loaded.blocks[1] {
            DocBlock::Paragraph { runs, .. } => {
                assert_eq!(runs[1].bold, Some(true));
                assert_eq!(runs[1].color.as_deref(), Some("#1D5CE5"));
                assert_eq!(runs[3].italic, Some(true));
                assert_eq!(runs[3].underline, Some(true));
            }
            other => panic!("expected paragraph, got {other:?}"),
        }
        match &loaded.blocks[2] {
            DocBlock::List { ordered, items, .. } => { assert!(*ordered); assert_eq!(items.len(), 2); assert_eq!(items[0][0].text, "First item"); }
            other => panic!("expected list, got {other:?}"),
        }
        match &loaded.blocks[3] {
            DocBlock::Table { rows, .. } => { assert_eq!(rows.len(), 2); assert_eq!(rows[1][1][0].text, "Ready"); }
            other => panic!("expected table, got {other:?}"),
        }
    }
}
