use super::{
    attr_val, local_name, normalize_hex, parse_rels, read_zip_string, strip_hash_hex,
    write_xml_escaped, write_zip_entry, CellData, CellStyle, LiteWorkbook, MergeRange, SheetTab,
};
use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;
use std::fs::File;
use std::path::Path;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

fn write_col_letters(out: &mut String, mut col: usize) {
    let mut tmp = [0u8; 8];
    let mut len = 0usize;
    loop {
        tmp[len] = b'A' + (col % 26) as u8;
        len += 1;
        if col < 26 { break; }
        col = col / 26 - 1;
    }
    for i in (0..len).rev() {
        out.push(tmp[i] as char);
    }
}

pub fn parse_cell_ref(r: &str) -> Option<(usize, usize)> {
    let b = r.as_bytes();
    let (mut i, mut col) = (0usize, 0usize);
    while i < b.len() && b[i].is_ascii_alphabetic() {
        col = col * 26 + ((b[i].to_ascii_uppercase() - b'A') as usize + 1);
        i += 1;
    }
    if col == 0 || i >= b.len() { return None; }
    let row = r[i..].parse::<usize>().ok()?;
    (row > 0).then_some((row - 1, col - 1))
}

fn parse_range_ref(r: &str) -> Option<MergeRange> {
    let (a, b) = r.split_once(':')?;
    let ((r1, c1), (r2, c2)) = (parse_cell_ref(a)?, parse_cell_ref(b)?);
    Some(MergeRange { r1: r1.min(r2), c1: c1.min(c2), r2: r1.max(r2), c2: c1.max(c2) })
}

fn parse_shared_strings(xml: &str) -> Vec<String> {
    let (mut out, mut reader, mut buf) = (Vec::new(), Reader::from_str(xml), Vec::new());
    let (mut in_si, mut in_t, mut cur) = (false, false, String::new());
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => match local_name(e.name().as_ref()) {
                b"si" => { in_si = true; cur.clear(); }
                b"t" if in_si => in_t = true,
                _ => {}
            },
            Ok(Event::Text(e)) if in_t => if let Ok(t) = e.unescape() { cur.push_str(&t); },
            Ok(Event::End(e)) => match local_name(e.name().as_ref()) {
                b"t" => in_t = false,
                b"si" if in_si => { in_si = false; out.push(std::mem::take(&mut cur)); }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    out
}

#[derive(Default, Clone)]
struct ParsedFont { bold: bool, italic: bool, color: Option<String> }

fn build_xf_style(e: &BytesStart<'_>, fonts: &[ParsedFont], fills: &[Option<String>], custom: &HashMap<u32, String>) -> CellStyle {
    let mut style = CellStyle::default();
    if let Some(f) = attr_val(e, b"fontId").and_then(|s| s.parse::<usize>().ok()).and_then(|i| fonts.get(i)) {
        if f.bold { style.bold = Some(true); }
        if f.italic { style.italic = Some(true); }
        if let Some(c) = f.color.as_ref().filter(|c| c.as_str() != "#000000") { style.color = Some(c.clone()); }
    }
    if let Some(fid) = attr_val(e, b"fillId").and_then(|s| s.parse::<usize>().ok()).filter(|&i| i >= 2) {
        if let Some(Some(bg)) = fills.get(fid) { style.bg = Some(bg.clone()); }
    }
    if let Some(nfid) = attr_val(e, b"numFmtId").and_then(|s| s.parse::<u32>().ok()) {
        style.format = match nfid {
            9 | 10 => Some("percent".into()),
            3 | 4 => Some("number".into()),
            5..=8 | 41..=44 => Some("currency".into()),
            _ => custom.get(&nfid).and_then(|code| {
                if code.contains('%') { Some("percent".into()) }
                else if code.contains('¥') || code.contains('$') || code.contains('€') { Some("currency".into()) }
                else if code.contains("#,##0") { Some("number".into()) }
                else { None }
            }),
        };
    }
    style
}

fn parse_styles(xml: &str) -> Vec<CellStyle> {
    let (mut fonts, mut fills, mut custom, mut xfs) = (Vec::new(), Vec::new(), HashMap::new(), Vec::new());
    let (mut reader, mut buf) = (Reader::from_str(xml), Vec::new());
    let (mut section, mut cur_font, mut cur_fill) = ("", ParsedFont::default(), None);
    let (mut in_xf, mut cur_xf) = (false, CellStyle::default());

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => handle_style_tag(&e, false, &mut section, &mut cur_font, &mut cur_fill, &mut in_xf, &mut cur_xf, &fonts, &fills, &mut custom, &mut xfs),
            Ok(Event::Empty(e)) => handle_style_tag(&e, true, &mut section, &mut cur_font, &mut cur_fill, &mut in_xf, &mut cur_xf, &fonts, &fills, &mut custom, &mut xfs),
            Ok(Event::End(e)) => match local_name(e.name().as_ref()) {
                b"fonts" | b"fills" | b"cellXfs" | b"numFmts" => section = "",
                b"font" if section == "fonts" => fonts.push(cur_font.clone()),
                b"fill" if section == "fills" => fills.push(cur_fill.take()),
                b"xf" if in_xf => { in_xf = false; xfs.push(std::mem::take(&mut cur_xf)); }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    xfs
}

#[allow(clippy::too_many_arguments)]
fn handle_style_tag(
    e: &BytesStart<'_>, is_empty: bool, section: &mut &str, cur_font: &mut ParsedFont,
    cur_fill: &mut Option<String>, in_xf: &mut bool, cur_xf: &mut CellStyle,
    fonts: &[ParsedFont], fills: &[Option<String>], custom: &mut HashMap<u32, String>, xfs: &mut Vec<CellStyle>,
) {
    match local_name(e.name().as_ref()) {
        b"fonts" if !is_empty => *section = "fonts",
        b"fills" if !is_empty => *section = "fills",
        b"cellXfs" if !is_empty => *section = "cellXfs",
        b"numFmts" if !is_empty => *section = "numFmts",
        b"numFmt" if *section == "numFmts" => if let (Some(id), Some(code)) = (attr_val(e, b"numFmtId").and_then(|s| s.parse().ok()), attr_val(e, b"formatCode")) {
            custom.insert(id, code);
        },
        b"font" if *section == "fonts" && !is_empty => *cur_font = ParsedFont::default(),
        b"b" if *section == "fonts" => cur_font.bold = true,
        b"i" if *section == "fonts" => cur_font.italic = true,
        b"color" if *section == "fonts" => if let Some(rgb) = attr_val(e, b"rgb") { cur_font.color = normalize_hex(&rgb); },
        b"fill" if *section == "fills" && !is_empty => *cur_fill = None,
        b"fgColor" if *section == "fills" => if let Some(rgb) = attr_val(e, b"rgb").filter(|r| !r.eq_ignore_ascii_case("00000000")) {
            *cur_fill = normalize_hex(&rgb);
        },
        b"xf" if *section == "cellXfs" => {
            let st = build_xf_style(e, fonts, fills, custom);
            if is_empty { xfs.push(st); } else { *in_xf = true; *cur_xf = st; }
        }
        b"alignment" if *in_xf => if let Some(h) = attr_val(e, b"horizontal").filter(|h| matches!(h.as_str(), "left" | "center" | "right")) {
            cur_xf.align = Some(h);
        },
        _ => {}
    }
}

fn is_style_empty(s: &CellStyle) -> bool {
    s.bold.is_none() && s.italic.is_none() && s.color.is_none() && s.bg.is_none() && s.align.is_none() && s.format.is_none()
}

fn parse_workbook_sheets(xml: &str) -> Vec<(String, String)> {
    let (mut sheets, mut reader, mut buf) = (Vec::new(), Reader::from_str(xml), Vec::new());
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) if local_name(e.name().as_ref()) == b"sheet" => {
                if let (Some(name), Some(rid)) = (attr_val(&e, b"name"), attr_val(&e, b"id")) {
                    sheets.push((name, rid));
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    sheets
}

fn apply_col_width(e: &BytesStart<'_>, col_widths: &mut HashMap<usize, u32>) {
    if let (Some(min), Some(max), Some(w)) = (
        attr_val(e, b"min").and_then(|s| s.parse::<usize>().ok()),
        attr_val(e, b"max").and_then(|s| s.parse::<usize>().ok()),
        attr_val(e, b"width").and_then(|s| s.parse::<f32>().ok()),
    ) {
        let px = (w * 7.5 + 8.0).round().clamp(40.0, 600.0) as u32;
        for c in min..=max.min(min + 200) { if c > 0 { col_widths.insert(c - 1, px); } }
    }
}

fn apply_pane(e: &BytesStart<'_>, frozen_rows: &mut Option<usize>, frozen_cols: &mut Option<usize>) {
    if let Some(y) = attr_val(e, b"ySplit").and_then(|s| s.parse::<usize>().ok()).filter(|&y| y > 0) { *frozen_rows = Some(y); }
    if let Some(x) = attr_val(e, b"xSplit").and_then(|s| s.parse::<usize>().ok()).filter(|&x| x > 0) { *frozen_cols = Some(x); }
}

fn parse_worksheet(xml: &str, name: String, idx: usize, shared_strings: &[String], styles: &[CellStyle], prefer_cached: bool) -> SheetTab {
    let (mut cells, mut col_widths, mut row_heights) = (HashMap::new(), HashMap::new(), HashMap::new());
    let (mut frozen_rows, mut frozen_cols, mut merges) = (None, None, Vec::new());
    let (mut reader, mut buf) = (Reader::from_str(xml), Vec::new());

    let (mut cur_pos, mut cur_type, mut cur_sidx): (Option<(usize, usize)>, Option<String>, Option<usize>) = (None, None, None);
    let (mut cur_formula, mut cur_val, mut cur_inline): (Option<String>, Option<String>, String) = (None, None, String::new());
    let (mut in_f, mut in_v, mut in_is_t) = (false, false, false);

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => match local_name(e.name().as_ref()) {
                b"col" => apply_col_width(&e, &mut col_widths),
                b"pane" => apply_pane(&e, &mut frozen_rows, &mut frozen_cols),
                b"mergeCell" => if let Some(m) = attr_val(&e, b"ref").and_then(|s| parse_range_ref(&s)) { merges.push(m); },
                b"row" => if let (Some(r), Some(ht)) = (attr_val(&e, b"r").and_then(|s| s.parse::<usize>().ok()), attr_val(&e, b"ht").and_then(|s| s.parse::<f32>().ok())) {
                    if r > 0 { row_heights.insert(r - 1, (ht * 1.33).round().max(20.0) as u32); }
                },
                b"c" => {
                    cur_pos = attr_val(&e, b"r").and_then(|s| parse_cell_ref(&s));
                    cur_type = attr_val(&e, b"t");
                    cur_sidx = attr_val(&e, b"s").and_then(|s| s.parse().ok());
                    cur_formula = None; cur_val = None; cur_inline.clear();
                }
                b"f" if cur_pos.is_some() => { in_f = true; cur_formula = Some(String::new()); }
                b"v" if cur_pos.is_some() => { in_v = true; cur_val = Some(String::new()); }
                b"t" if cur_pos.is_some() => in_is_t = true,
                _ => {}
            },
            Ok(Event::Empty(e)) => match local_name(e.name().as_ref()) {
                b"col" => apply_col_width(&e, &mut col_widths),
                b"pane" => apply_pane(&e, &mut frozen_rows, &mut frozen_cols),
                b"mergeCell" => if let Some(m) = attr_val(&e, b"ref").and_then(|s| parse_range_ref(&s)) { merges.push(m); },
                b"c" => if let Some((r, c)) = attr_val(&e, b"r").and_then(|s| parse_cell_ref(&s)) {
                    if let Some(st) = attr_val(&e, b"s").and_then(|s| s.parse::<usize>().ok()).and_then(|i| styles.get(i)).filter(|st| !is_style_empty(st)) {
                        cells.insert(format!("{r},{c}"), CellData { raw: String::new(), style: Some(st.clone()) });
                    }
                },
                _ => {}
            },
            Ok(Event::Text(e)) => if let Ok(t) = e.unescape() {
                if in_f { if let Some(f) = &mut cur_formula { f.push_str(&t); } }
                else if in_v { if let Some(v) = &mut cur_val { v.push_str(&t); } }
                else if in_is_t { cur_inline.push_str(&t); }
            },
            Ok(Event::End(e)) => match local_name(e.name().as_ref()) {
                b"f" => in_f = false,
                b"v" => in_v = false,
                b"t" => in_is_t = false,
                b"c" => if let Some((r, c)) = cur_pos.take() {
                    let cached_val = match cur_type.as_deref() {
                        Some("s") => cur_val.take().and_then(|s| s.parse::<usize>().ok()).and_then(|i| shared_strings.get(i).cloned()).unwrap_or_default(),
                        Some("b") => if cur_val.as_deref() == Some("1") { "TRUE".into() } else { "FALSE".into() },
                        Some("inlineStr") => std::mem::take(&mut cur_inline),
                        _ => cur_val.take().unwrap_or_default(),
                    };
                    let formula_val = cur_formula.take().filter(|s| !s.is_empty()).map(|f| if f.starts_with('=') { f } else { format!("={f}") });
                    let raw = if prefer_cached && !cached_val.is_empty() {
                        cached_val
                    } else if let Some(f) = formula_val {
                        f
                    } else {
                        cached_val
                    };
                    let style = cur_sidx.take().and_then(|i| styles.get(i)).filter(|st| !is_style_empty(st)).cloned();
                    if !raw.is_empty() || style.is_some() { cells.insert(format!("{r},{c}"), CellData { raw, style }); }
                },
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    SheetTab {
        id: format!("sheet-{}", idx + 1), name, cells, col_widths, row_heights, frozen_rows, frozen_cols,
        merges: (!merges.is_empty()).then_some(merges),
    }
}

pub fn read_xlsx(path: &Path, title: &str) -> Result<LiteWorkbook, String> {
    read_xlsx_inner(path, title, false)
}

pub fn read_xlsx_with_cached_values(path: &Path, title: &str) -> Result<LiteWorkbook, String> {
    read_xlsx_inner(path, title, true)
}

fn read_xlsx_inner(path: &Path, title: &str, prefer_cached: bool) -> Result<LiteWorkbook, String> {
    let file = File::open(path).map_err(|e| format!("Failed to open XLSX file: {e}"))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("Invalid XLSX archive: {e}"))?;
    let shared_strings = read_zip_string(&mut archive, "xl/sharedStrings.xml").map(|s| parse_shared_strings(&s)).unwrap_or_default();
    let styles = read_zip_string(&mut archive, "xl/styles.xml").map(|s| parse_styles(&s)).unwrap_or_default();
    let wb_xml = read_zip_string(&mut archive, "xl/workbook.xml").ok_or_else(|| "Missing xl/workbook.xml in XLSX".to_string())?;
    let rels = read_zip_string(&mut archive, "xl/_rels/workbook.xml.rels").map(|s| parse_rels(&s)).unwrap_or_default();

    let mut sheets = Vec::new();
    for (idx, (name, rid)) in parse_workbook_sheets(&wb_xml).into_iter().enumerate() {
        let target = rels.get(&rid).map(|r| r.target.clone()).unwrap_or_else(|| format!("worksheets/sheet{}.xml", idx + 1));
        let full_path = if target.starts_with('/') { target.trim_start_matches('/').to_string() }
            else if target.starts_with("xl/") { target } else { format!("xl/{target}") };
        if let Some(sxml) = read_zip_string(&mut archive, &full_path) {
            sheets.push(parse_worksheet(&sxml, name, idx, &shared_strings, &styles, prefer_cached));
        }
    }
    if sheets.is_empty() {
        sheets.push(SheetTab { id: "sheet-1".into(), name: "Sheet1".into(), cells: HashMap::new(), col_widths: HashMap::new(), row_heights: HashMap::new(), frozen_rows: None, frozen_cols: None, merges: None });
    }
    Ok(LiteWorkbook { title: title.into(), active_sheet_index: 0, sheets })
}

pub fn write_xlsx(path: &Path, wb: &LiteWorkbook) -> Result<(), String> {
    let file = File::create(path).map_err(|e| format!("Failed to create XLSX file: {e}"))?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let (mut ss_list, mut ss_index): (Vec<String>, HashMap<String, usize>) = (Vec::new(), HashMap::new());
    let mut intern_str = |s: &str| -> usize {
        if let Some(&idx) = ss_index.get(s) { idx } else {
            let idx = ss_list.len();
            ss_list.push(s.to_string());
            ss_index.insert(s.to_string(), idx);
            idx
        }
    };

    let mut fonts_xml = vec![r#"<font><sz val="11"/><name val="Calibri"/></font>"#.to_string()];
    let mut font_map: HashMap<(bool, bool, Option<String>), usize> = HashMap::from([((false, false, None), 0)]);
    let mut fills_xml = vec![r#"<fill><patternFill patternType="none"/></fill>"#.into(), r#"<fill><patternFill patternType="gray125"/></fill>"#.into()];
    let mut fill_map: HashMap<String, usize> = HashMap::new();
    let mut xfs_xml = vec![r#"<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>"#.to_string()];
    let mut xf_map: HashMap<String, usize> = HashMap::new();

    let mut intern_style = |st: &CellStyle| -> usize {
        if is_style_empty(st) { return 0; }
        let key = format!("{:?}|{:?}|{:?}|{:?}|{:?}|{:?}", st.bold, st.italic, st.color, st.bg, st.align, st.format);
        if let Some(&idx) = xf_map.get(&key) { return idx; }

        let fk = (st.bold.unwrap_or(false), st.italic.unwrap_or(false), st.color.clone());
        let font_id = *font_map.entry(fk.clone()).or_insert_with(|| {
            let fi = fonts_xml.len();
            let mut inner = String::from(r#"<font><sz val="11"/><name val="Calibri"/>"#);
            if fk.0 { inner.push_str("<b/>"); }
            if fk.1 { inner.push_str("<i/>"); }
            if let Some(hex) = fk.2.as_deref().and_then(strip_hash_hex) { let _ = write!(inner, r#"<color rgb="FF{hex}"/>"#); }
            inner.push_str("</font>");
            fonts_xml.push(inner);
            fi
        });
        let fill_id = st.bg.as_deref().and_then(strip_hash_hex).map(|hex| {
            *fill_map.entry(hex.clone()).or_insert_with(|| {
                let fi = fills_xml.len();
                fills_xml.push(format!(r#"<fill><patternFill patternType="solid"><fgColor rgb="FF{hex}"/><bgColor indexed="64"/></patternFill></fill>"#));
                fi
            })
        }).unwrap_or(0);
        let num_fmt_id = match st.format.as_deref() { Some("percent") => 10, Some("number") => 4, Some("currency") => 164, _ => 0 };
        let xf_idx = xfs_xml.len();
        let mut xf = format!(
            r#"<xf numFmtId="{num_fmt_id}" fontId="{font_id}" fillId="{fill_id}" borderId="0" xfId="0"{}{}{}"#,
            if num_fmt_id > 0 { r#" applyNumberFormat="1""# } else { "" },
            if font_id > 0 { r#" applyFont="1""# } else { "" },
            if fill_id > 0 { r#" applyFill="1""# } else { "" },
        );
        if let Some(a) = st.align.as_deref() {
            let _ = write!(xf, r#" applyAlignment="1"><alignment horizontal="{a}" vertical="center"/></xf>"#);
        } else {
            xf.push_str("/>");
        }
        xfs_xml.push(xf);
        xf_map.insert(key, xf_idx);
        xf_idx
    };

    let fallback_sheet;
    let sheets: &[SheetTab] = if wb.sheets.is_empty() {
        fallback_sheet = [SheetTab { id: "sheet-1".into(), name: "Sheet1".into(), cells: HashMap::new(), col_widths: HashMap::new(), row_heights: HashMap::new(), frozen_rows: None, frozen_cols: None, merges: None }];
        &fallback_sheet
    } else { &wb.sheets };

    let mut sheet_xmls = Vec::with_capacity(sheets.len());
    for sheet in sheets {
        let mut by_row: BTreeMap<usize, Vec<(usize, &CellData)>> = BTreeMap::new();
        for (key, cell) in &sheet.cells {
            if let Some((rs, cs)) = key.split_once(',') {
                if let (Ok(r), Ok(c)) = (rs.parse::<usize>(), cs.parse::<usize>()) {
                    by_row.entry(r).or_default().push((c, cell));
                }
            }
        }
        let mut out = String::with_capacity(sheet.cells.len() * 48 + 512);
        out.push_str(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">"#);
        let (fy, fx) = (sheet.frozen_rows.unwrap_or(0), sheet.frozen_cols.unwrap_or(0));
        if fy > 0 || fx > 0 {
            let _ = write!(out, r#"<pane xSplit="{fx}" ySplit="{fy}" topLeftCell=""#);
            write_col_letters(&mut out, fx);
            let _ = write!(out, r#"{}" state="frozen"/>"#, fy + 1);
        }
        out.push_str("</sheetView></sheetViews>");

        if !sheet.col_widths.is_empty() {
            let mut cols: Vec<(&usize, &u32)> = sheet.col_widths.iter().collect();
            cols.sort_by_key(|(&c, _)| c);
            out.push_str("<cols>");
            for (&c, &px) in cols {
                let _ = write!(out, r#"<col min="{}" max="{}" width="{:.2}" customWidth="1"/>"#, c + 1, c + 1, ((px as f32 - 8.0) / 7.5).max(4.0));
            }
            out.push_str("</cols>");
        }

        out.push_str("<sheetData>");
        for (r, mut row_cells) in by_row {
            row_cells.sort_by_key(|(c, _)| *c);
            let _ = write!(out, r#"<row r="{}""#, r + 1);
            if let Some(&h) = sheet.row_heights.get(&r) {
                let _ = write!(out, r#" ht="{:.1}" customHeight="1""#, (h as f32) / 1.33);
            }
            out.push('>');
            for (c, cell) in row_cells {
                let s_idx = cell.style.as_ref().map(&mut intern_style).unwrap_or(0);
                let raw = cell.raw.trim();
                if raw.is_empty() && s_idx == 0 { continue; }
                out.push_str(r#"<c r=""#);
                write_col_letters(&mut out, c);
                let _ = write!(out, r#"{}""#, r + 1);
                if let Some(formula) = raw.strip_prefix('=') {
                    if s_idx > 0 { let _ = write!(out, r#" s="{s_idx}""#); }
                    out.push_str("><f>");
                    write_xml_escaped(&mut out, formula);
                    out.push_str("</f></c>");
                } else if raw.is_empty() {
                    let _ = write!(out, r#" s="{s_idx}"/>"#);
                } else if raw.eq_ignore_ascii_case("TRUE") || raw.eq_ignore_ascii_case("FALSE") {
                    out.push_str(r#" t="b""#);
                    if s_idx > 0 { let _ = write!(out, r#" s="{s_idx}""#); }
                    let _ = write!(out, "><v>{}</v></c>", if raw.eq_ignore_ascii_case("TRUE") { "1" } else { "0" });
                } else if (!raw.starts_with('0') || raw == "0" || raw.starts_with("0.") || raw.starts_with("-0."))
                    && raw.parse::<f64>().map(|n| n.is_finite()).unwrap_or(false)
                {
                    if s_idx > 0 { let _ = write!(out, r#" s="{s_idx}""#); }
                    let _ = write!(out, "><v>{raw}</v></c>");
                } else {
                    let idx = intern_str(&cell.raw);
                    out.push_str(r#" t="s""#);
                    if s_idx > 0 { let _ = write!(out, r#" s="{s_idx}""#); }
                    let _ = write!(out, "><v>{idx}</v></c>");
                }
            }
            out.push_str("</row>");
        }
        out.push_str("</sheetData>");

        if let Some(merges) = sheet.merges.as_ref().filter(|m| !m.is_empty()) {
            let _ = write!(out, r#"<mergeCells count="{}">"#, merges.len());
            for m in merges {
                out.push_str(r#"<mergeCell ref=""#);
                write_col_letters(&mut out, m.c1);
                let _ = write!(out, "{}:", m.r1 + 1);
                write_col_letters(&mut out, m.c2);
                let _ = write!(out, r#"{}"/>"#, m.r2 + 1);
            }
            out.push_str("</mergeCells>");
        }
        out.push_str("</worksheet>");
        sheet_xmls.push(out);
    }

    let mut ss_xml = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="{0}" uniqueCount="{0}">"#, ss_list.len());
    for s in &ss_list {
        ss_xml.push_str(r#"<si><t xml:space="preserve">"#);
        write_xml_escaped(&mut ss_xml, s);
        ss_xml.push_str("</t></si>");
    }
    ss_xml.push_str("</sst>");

    let styles_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;¥&quot;#,##0.00"/></numFmts><fonts count="{}">{}</fonts><fills count="{}">{}</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="{}">{}</cellXfs></styleSheet>"#,
        fonts_xml.len(), fonts_xml.concat(), fills_xml.len(), fills_xml.concat(), xfs_xml.len(), xfs_xml.concat()
    );

    let (mut wb_sheets, mut ct_overrides) = (String::new(), String::new());
    let mut wb_rels = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#);
    for (i, sheet) in sheets.iter().enumerate() {
        let sid = i + 1;
        wb_sheets.push_str(r#"<sheet name=""#);
        write_xml_escaped(&mut wb_sheets, &sheet.name);
        let _ = write!(wb_sheets, r#"" sheetId="{sid}" r:id="rId{sid}"/>"#);
        let _ = write!(wb_rels, r#"<Relationship Id="rId{sid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{sid}.xml"/>"#);
        let _ = write!(ct_overrides, r#"<Override PartName="/xl/worksheets/sheet{sid}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>"#);
    }
    let _ = write!(wb_rels, r#"<Relationship Id="rId{}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId{}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>"#, sheets.len() + 1, sheets.len() + 2);

    let workbook_xml = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>{wb_sheets}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>"#);
    let content_types = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>{ct_overrides}</Types>"#);
    const ROOT_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#;

    for (name, bytes) in [
        ("[Content_Types].xml", content_types.as_bytes()),
        ("_rels/.rels", ROOT_RELS.as_bytes()),
        ("xl/workbook.xml", workbook_xml.as_bytes()),
        ("xl/_rels/workbook.xml.rels", wb_rels.as_bytes()),
        ("xl/styles.xml", styles_xml.as_bytes()),
        ("xl/sharedStrings.xml", ss_xml.as_bytes()),
    ] {
        write_zip_entry(&mut zip, name, bytes, opts)?;
    }
    for (i, sxml) in sheet_xmls.iter().enumerate() {
        write_zip_entry(&mut zip, &format!("xl/worksheets/sheet{}.xml", i + 1), sxml.as_bytes(), opts)?;
    }
    zip.finish().map_err(|e| format!("Failed to finalize XLSX archive: {e}"))?;
    Ok(())
}

pub fn delimited_to_workbook(content: &str, delim: char, title: &str) -> LiteWorkbook {
    let cleaned = content.strip_prefix('\u{FEFF}').unwrap_or(content);
    let (mut cells, mut row, mut col, mut field, mut in_quotes) = (HashMap::new(), 0usize, 0usize, String::new(), false);
    let mut chars = cleaned.chars().peekable();
    let mut commit = |r: usize, c: usize, val: &mut String| {
        if !val.is_empty() {
            cells.insert(format!("{r},{c}"), CellData {
                raw: std::mem::take(val),
                style: (r == 0).then(|| CellStyle { bold: Some(true), ..Default::default() }),
            });
        }
    };
    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' { if chars.peek() == Some(&'"') { chars.next(); field.push('"'); } else { in_quotes = false; } }
            else { field.push(ch); }
        } else if ch == '"' && field.is_empty() { in_quotes = true; }
        else if ch == delim { commit(row, col, &mut field); col += 1; }
        else if ch == '\r' || ch == '\n' {
            if ch == '\r' && chars.peek() == Some(&'\n') { chars.next(); }
            commit(row, col, &mut field); row += 1; col = 0;
        } else { field.push(ch); }
    }
    commit(row, col, &mut field);
    LiteWorkbook {
        title: title.into(), active_sheet_index: 0,
        sheets: vec![SheetTab { id: "sheet-1".into(), name: "Sheet1".into(), cells, col_widths: HashMap::new(), row_heights: HashMap::new(), frozen_rows: Some(1), frozen_cols: None, merges: None }],
    }
}

pub fn workbook_to_delimited(wb: &LiteWorkbook, delim: char) -> String {
    let Some(sheet) = wb.sheets.get(wb.active_sheet_index).or_else(|| wb.sheets.first()) else { return String::new(); };
    if sheet.cells.is_empty() { return String::new(); }
    let (mut max_r, mut max_c) = (0usize, 0usize);
    let mut by_row: HashMap<usize, HashMap<usize, &str>> = HashMap::new();
    for (key, cell) in &sheet.cells {
        if let Some((rs, cs)) = key.split_once(',') {
            if let (Ok(r), Ok(c)) = (rs.parse::<usize>(), cs.parse::<usize>()) {
                max_r = max_r.max(r); max_c = max_c.max(c);
                by_row.entry(r).or_default().insert(c, cell.raw.as_str());
            }
        }
    }
    let mut out = String::with_capacity(sheet.cells.len() * 16);
    for r in 0..=max_r {
        if r > 0 { out.push('\n'); }
        let row_map = by_row.get(&r);
        for c in 0..=max_c {
            if c > 0 { out.push(delim); }
            let v = row_map.and_then(|m| m.get(&c).copied()).unwrap_or("");
            if v.contains(delim) || v.contains('"') || v.contains('\n') {
                out.push('"');
                for ch in v.chars() { if ch == '"' { out.push('"'); } out.push(ch); }
                out.push('"');
            } else { out.push_str(v); }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn xlsx_roundtrip_preserves_values_formulas_styles_and_sheets() {
        let mut cells = HashMap::new();
        cells.insert("0,0".into(), CellData { raw: "Item".into(), style: Some(CellStyle { bold: Some(true), bg: Some("#E6F4EE".into()), align: Some("center".into()), ..Default::default() }) });
        cells.insert("0,1".into(), CellData { raw: "Amount".into(), style: None });
        cells.insert("1,0".into(), CellData { raw: "Server".into(), style: None });
        cells.insert("1,1".into(), CellData { raw: "1200".into(), style: Some(CellStyle { format: Some("currency".into()), ..Default::default() }) });
        cells.insert("2,0".into(), CellData { raw: "Total".into(), style: None });
        cells.insert("2,1".into(), CellData { raw: "=SUM(B2:B2)".into(), style: Some(CellStyle { bold: Some(true), color: Some("#0F8A5F".into()), ..Default::default() }) });
        let wb = LiteWorkbook {
            title: "Budget".into(), active_sheet_index: 0,
            sheets: vec![
                SheetTab { id: "sheet-1".into(), name: "Q1 Budget".into(), cells, col_widths: HashMap::from([(0, 160)]), row_heights: HashMap::new(), frozen_rows: Some(1), frozen_cols: None, merges: Some(vec![MergeRange { r1: 4, c1: 0, r2: 4, c2: 2 }]) },
                SheetTab { id: "sheet-2".into(), name: "Notes".into(), cells: HashMap::new(), col_widths: HashMap::new(), row_heights: HashMap::new(), frozen_rows: None, frozen_cols: None, merges: None },
            ],
        };
        let tmp = std::env::temp_dir().join("clearoffice_test_roundtrip.xlsx");
        write_xlsx(&tmp, &wb).expect("write_xlsx");
        let loaded = read_xlsx(&tmp, "Budget").expect("read_xlsx");
        let _ = std::fs::remove_file(&tmp);

        assert_eq!(loaded.sheets.len(), 2);
        assert_eq!(loaded.sheets[0].name, "Q1 Budget");
        assert_eq!(loaded.sheets[0].frozen_rows, Some(1));
        assert_eq!(loaded.sheets[0].cells["0,0"].raw, "Item");
        assert_eq!(loaded.sheets[0].cells["0,0"].style.as_ref().unwrap().bold, Some(true));
        assert_eq!(loaded.sheets[0].cells["0,0"].style.as_ref().unwrap().bg.as_deref(), Some("#E6F4EE"));
        assert_eq!(loaded.sheets[0].cells["1,1"].raw, "1200");
        assert_eq!(loaded.sheets[0].cells["2,1"].raw, "=SUM(B2:B2)");
        assert_eq!(loaded.sheets[0].cells["2,1"].style.as_ref().unwrap().color.as_deref(), Some("#0F8A5F"));
        assert_eq!(loaded.sheets[0].merges.as_ref().unwrap().len(), 1);
    }
}
