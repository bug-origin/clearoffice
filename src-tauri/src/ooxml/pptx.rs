use super::{
    attr_val, attr_val_ns, base64_decode, base64_encode, ext_from_data_url, local_name,
    mime_from_ext, normalize_hex, parse_rels, read_zip_bytes, read_zip_string, resolve_zip_path,
    strip_hash_hex, write_xml_escaped, write_zip_entry, LiteDeck, LiteSlide, RelEntry, SlideElement,
};
use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::fs::File;
use std::path::Path;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const EMU_PER_PT: f64 = 12700.0;
const DEFAULT_WIDTH_PT: f64 = 960.0;
const DEFAULT_HEIGHT_PT: f64 = 540.0;

#[inline] fn round1(v: f64) -> f64 { (v * 10.0).round() / 10.0 }
#[inline] fn pt_to_emu(v: f64) -> i64 { (v * EMU_PER_PT).round() as i64 }

fn default_theme_colors() -> HashMap<String, String> {
    [
        ("dk1", "#14171A"), ("tx1", "#14171A"), ("lt1", "#FFFFFF"), ("bg1", "#FFFFFF"),
        ("dk2", "#334155"), ("tx2", "#334155"), ("lt2", "#F1F5F9"), ("bg2", "#F1F5F9"),
        ("accent1", "#2563EB"), ("accent2", "#D97706"), ("accent3", "#059669"),
        ("accent4", "#7C3AED"), ("accent5", "#DC2626"), ("accent6", "#0891B2"),
        ("hlink", "#2563EB"), ("folHlink", "#7C3AED"),
    ].into_iter().map(|(k, v)| (k.into(), v.into())).collect()
}

fn parse_theme_colors(xml: &str) -> HashMap<String, String> {
    let mut colors = default_theme_colors();
    let (mut reader, mut buf, mut in_scheme, mut cur_slot) = (Reader::from_str(xml), Vec::new(), false, None::<String>);
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let qn = e.name();
                let name = local_name(qn.as_ref());
                if name == b"clrScheme" { in_scheme = true; }
                else if in_scheme && cur_slot.is_none() { cur_slot = Some(String::from_utf8_lossy(name).into_owned()); }
                else if in_scheme {
                    if let Some(slot) = &cur_slot {
                        if let Some(v) = match name { b"srgbClr" => attr_val(&e, b"val"), b"sysClr" => attr_val(&e, b"lastClr"), _ => None }.and_then(|s| normalize_hex(&s)) {
                            colors.insert(slot.clone(), v);
                        }
                    }
                }
            }
            Ok(Event::Empty(e)) if in_scheme => if let Some(slot) = &cur_slot {
                let qn = e.name();
                if let Some(v) = match local_name(qn.as_ref()) { b"srgbClr" => attr_val(&e, b"val"), b"sysClr" => attr_val(&e, b"lastClr"), _ => None }.and_then(|s| normalize_hex(&s)) {
                    colors.insert(slot.clone(), v);
                }
            },
            Ok(Event::End(e)) => {
                let qn = e.name();
                let name = local_name(qn.as_ref());
                if name == b"clrScheme" { in_scheme = false; cur_slot = None; }
                else if cur_slot.as_deref().map(str::as_bytes) == Some(name) { cur_slot = None; }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    for (src, dst) in [("dk1", "tx1"), ("lt1", "bg1"), ("dk2", "tx2"), ("lt2", "bg2")] {
        if let Some(v) = colors.get(src).cloned() { colors.insert(dst.into(), v); }
    }
    colors
}

#[derive(Debug, Clone, Default)]
struct Xfrm { x: Option<f64>, y: Option<f64>, w: Option<f64>, h: Option<f64>, rot: Option<f64>, ch_x: Option<f64>, ch_y: Option<f64>, ch_w: Option<f64>, ch_h: Option<f64> }

#[derive(Debug, Clone, Copy)]
struct GroupTransform { off_x: f64, off_y: f64, ch_x: f64, ch_y: f64, scale_x: f64, scale_y: f64 }

fn apply_group_stack(stack: &[GroupTransform], x: f64, y: f64, w: f64, h: f64) -> (f64, f64, f64, f64) {
    stack.iter().rev().fold((x, y, w, h), |(x, y, w, h), g| (g.off_x + (x - g.ch_x) * g.scale_x, g.off_y + (y - g.ch_y) * g.scale_y, w * g.scale_x, h * g.scale_y))
}

fn placeholder_default_box(ph: &str, sw: f64, sh: f64) -> (f64, f64, f64, f64, f32, bool, Option<&'static str>) {
    match ph {
        "ctrTitle" => (sw * 0.08, sh * 0.28, sw * 0.84, sh * 0.22, 40.0, true, Some("center")),
        "title" => (sw * 0.06, sh * 0.06, sw * 0.88, sh * 0.14, 30.0, true, Some("left")),
        "subTitle" => (sw * 0.12, sh * 0.54, sw * 0.76, sh * 0.18, 20.0, false, Some("center")),
        "body" | "obj" => (sw * 0.06, sh * 0.22, sw * 0.88, sh * 0.66, 18.0, false, Some("left")),
        "ftr" | "dt" | "sldNum" => (sw * 0.06, sh * 0.90, sw * 0.30, sh * 0.06, 11.0, false, Some("left")),
        _ => (sw * 0.08, sh * 0.20, sw * 0.84, sh * 0.50, 18.0, false, Some("left")),
    }
}

fn parse_background_only(xml: &str, theme: &HashMap<String, String>) -> Option<String> {
    let (mut reader, mut buf, mut in_bg, mut in_fill) = (Reader::from_str(xml), Vec::new(), false, false);
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => match local_name(e.name().as_ref()) {
                b"bg" => in_bg = true,
                b"solidFill" | b"bgRef" if in_bg => in_fill = true,
                b"srgbClr" if in_bg && in_fill => if let Some(h) = attr_val(&e, b"val").and_then(|v| normalize_hex(&v)) { return Some(h); },
                b"schemeClr" if in_bg && in_fill => if let Some(h) = attr_val(&e, b"val").and_then(|v| theme.get(&v).cloned()) { return Some(h); },
                _ => {}
            },
            Ok(Event::Empty(e)) if in_bg && in_fill => match local_name(e.name().as_ref()) {
                b"srgbClr" => if let Some(h) = attr_val(&e, b"val").and_then(|v| normalize_hex(&v)) { return Some(h); },
                b"schemeClr" => if let Some(h) = attr_val(&e, b"val").and_then(|v| theme.get(&v).cloned()) { return Some(h); },
                _ => {}
            },
            Ok(Event::End(e)) => match local_name(e.name().as_ref()) {
                b"bg" => break,
                b"solidFill" | b"bgRef" => in_fill = false,
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    None
}

fn parse_notes_xml(xml: &str) -> Option<String> {
    let (mut reader, mut buf) = (Reader::from_str(xml), Vec::new());
    let (mut in_sp, mut is_num, mut in_tx, mut in_fld, mut in_t) = (false, false, false, false, false);
    let (mut cur, mut paras) = (String::new(), Vec::new());
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => match local_name(e.name().as_ref()) {
                b"sp" => { in_sp = true; is_num = false; }
                b"ph" if in_sp && attr_val(&e, b"type").as_deref() == Some("sldNum") => is_num = true,
                b"txBody" if in_sp && !is_num => in_tx = true,
                b"p" if in_tx => cur.clear(),
                b"fld" if in_tx => in_fld = true,
                b"t" if in_tx && !in_fld => in_t = true,
                _ => {}
            },
            Ok(Event::Empty(e)) => match local_name(e.name().as_ref()) {
                b"ph" if in_sp && attr_val(&e, b"type").as_deref() == Some("sldNum") => is_num = true,
                b"br" if in_tx => cur.push('\n'),
                _ => {}
            },
            Ok(Event::Text(e)) if in_t => if let Ok(t) = e.unescape() { cur.push_str(&t); },
            Ok(Event::End(e)) => match local_name(e.name().as_ref()) {
                b"sp" => { in_sp = false; in_tx = false; is_num = false; }
                b"txBody" => in_tx = false,
                b"p" if in_tx => {
                    let t = cur.trim_end();
                    if !t.is_empty() { paras.push(t.to_string()); }
                    cur.clear();
                }
                b"fld" => in_fld = false,
                b"t" => in_t = false,
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    let joined = paras.join("\n").trim().to_string();
    (!joined.is_empty()).then_some(joined)
}

#[derive(Default)]
struct ShapeBuilder {
    is_connector: bool, is_tx_box: bool, ph_type: Option<String>, xfrm: Xfrm, prst_geom: Option<String>,
    fill: Option<String>, no_fill: bool, stroke: Option<String>, no_stroke: bool, stroke_width: Option<f32>,
    valign: Option<String>, paragraphs: Vec<String>, has_bullet: bool, align: Option<String>,
    font_size: Option<f32>, bold: Option<bool>, italic: Option<bool>, underline: Option<bool>, text_color: Option<String>,
}
#[derive(Default)]
struct PicBuilder { xfrm: Xfrm, embed_rid: Option<String>, alt: Option<String>, prst_geom: Option<String> }
#[derive(Default)]
struct TableBuilder { xfrm: Xfrm, rows: Vec<Vec<String>>, header_bg: Option<String>, border_color: Option<String>, text_color: Option<String>, font_size: Option<f32> }

#[derive(Clone, Copy, PartialEq)]
enum ColorTarget { None, Bg, ShapeFill, ShapeStroke, RunText, TableCellFill, TableCellBorder, TableRunText }

#[derive(Default)]
struct SlideParserState {
    background: Option<String>,
    group_stack: Vec<GroupTransform>,
    in_grp_sp_pr: bool, pending_grp_xfrm: Xfrm,
    in_bg: bool,
    cur_shape: Option<ShapeBuilder>, cur_pic: Option<PicBuilder>, cur_table: Option<TableBuilder>,
    in_sp_pr: bool, in_ln: bool, in_tx_body: bool, in_p: bool, in_r: bool, in_r_pr: bool, in_t: bool,
    cur_para_text: String,
    in_tbl: bool, cur_tbl_row: Vec<String>, in_tc: bool, in_tc_pr: bool, in_tc_ln: bool,
    cur_cell_paras: Vec<String>, cur_cell_para: String, in_tbl_t: bool, in_tbl_r_pr: bool,
    color_target: ColorTarget,
}
impl Default for ColorTarget { fn default() -> Self { Self::None } }

impl SlideParserState {
    fn active_xfrm_mut(&mut self) -> Option<&mut Xfrm> {
        if self.in_grp_sp_pr { Some(&mut self.pending_grp_xfrm) }
        else if let Some(sh) = self.cur_shape.as_mut() { Some(&mut sh.xfrm) }
        else if let Some(pic) = self.cur_pic.as_mut() { Some(&mut pic.xfrm) }
        else if let Some(tbl) = self.cur_table.as_mut() { Some(&mut tbl.xfrm) }
        else { None }
    }
    fn assign_color(&mut self, hex: String) {
        match self.color_target {
            ColorTarget::Bg => if self.background.is_none() { self.background = Some(hex); },
            ColorTarget::ShapeFill => if let Some(sh) = self.cur_shape.as_mut() { sh.fill = Some(hex); },
            ColorTarget::ShapeStroke => if let Some(sh) = self.cur_shape.as_mut() { sh.stroke = Some(hex); },
            ColorTarget::RunText => if let Some(sh) = self.cur_shape.as_mut() { if sh.text_color.is_none() { sh.text_color = Some(hex); } },
            ColorTarget::TableCellFill => if let Some(t) = self.cur_table.as_mut() { if t.rows.is_empty() && t.header_bg.is_none() { t.header_bg = Some(hex); } },
            ColorTarget::TableCellBorder => if let Some(t) = self.cur_table.as_mut() { if t.border_color.is_none() { t.border_color = Some(hex); } },
            ColorTarget::TableRunText => if let Some(t) = self.cur_table.as_mut() { if t.text_color.is_none() { t.text_color = Some(hex); } },
            ColorTarget::None => {}
        }
    }
    fn handle_open(&mut self, e: &BytesStart<'_>, is_empty: bool, theme: &HashMap<String, String>) {
        let qn = e.name();
        let none_active = self.cur_shape.is_none() && self.cur_pic.is_none() && self.cur_table.is_none();
        match local_name(qn.as_ref()) {
            b"bg" if !is_empty => self.in_bg = true,
            b"grpSpPr" if !is_empty && none_active => { self.in_grp_sp_pr = true; self.pending_grp_xfrm = Xfrm::default(); }
            b"sp" if !is_empty && none_active => self.cur_shape = Some(ShapeBuilder::default()),
            b"cxnSp" if !is_empty && none_active => self.cur_shape = Some(ShapeBuilder { is_connector: true, prst_geom: Some("line".into()), ..Default::default() }),
            b"pic" if !is_empty && none_active => self.cur_pic = Some(PicBuilder::default()),
            b"graphicFrame" if !is_empty && none_active => self.cur_table = Some(TableBuilder::default()),
            b"cNvSpPr" => if let Some(sh) = self.cur_shape.as_mut() {
                if matches!(attr_val(e, b"txBox").as_deref(), Some("1" | "true")) { sh.is_tx_box = true; }
            },
            b"cNvPr" => if let Some(pic) = self.cur_pic.as_mut() {
                if let Some(d) = attr_val(e, b"descr").or_else(|| attr_val(e, b"name")).filter(|s| !s.is_empty()) { pic.alt = Some(d); }
            },
            b"ph" => if let Some(sh) = self.cur_shape.as_mut() { sh.ph_type = Some(attr_val(e, b"type").unwrap_or_else(|| "body".into())); },
            b"spPr" if !is_empty && (self.cur_shape.is_some() || self.cur_pic.is_some()) => self.in_sp_pr = true,
            b"xfrm" => if let Some(deg) = attr_val(e, b"rot").and_then(|v| v.parse::<f64>().ok()).map(|r| r / 60000.0) {
                if let Some(x) = self.active_xfrm_mut() { x.rot = Some(deg); }
            },
            b"off" => {
                let x = attr_val(e, b"x").and_then(|v| v.parse::<f64>().ok()).map(|v| v / EMU_PER_PT);
                let y = attr_val(e, b"y").and_then(|v| v.parse::<f64>().ok()).map(|v| v / EMU_PER_PT);
                if let Some(xf) = self.active_xfrm_mut() { xf.x = x; xf.y = y; }
            }
            b"ext" => {
                let w = attr_val(e, b"cx").and_then(|v| v.parse::<f64>().ok()).map(|v| v / EMU_PER_PT);
                let h = attr_val(e, b"cy").and_then(|v| v.parse::<f64>().ok()).map(|v| v / EMU_PER_PT);
                if let Some(xf) = self.active_xfrm_mut() { xf.w = w; xf.h = h; }
            }
            b"chOff" if self.in_grp_sp_pr => {
                self.pending_grp_xfrm.ch_x = attr_val(e, b"x").and_then(|v| v.parse::<f64>().ok()).map(|v| v / EMU_PER_PT);
                self.pending_grp_xfrm.ch_y = attr_val(e, b"y").and_then(|v| v.parse::<f64>().ok()).map(|v| v / EMU_PER_PT);
            }
            b"chExt" if self.in_grp_sp_pr => {
                self.pending_grp_xfrm.ch_w = attr_val(e, b"cx").and_then(|v| v.parse::<f64>().ok()).map(|v| v / EMU_PER_PT);
                self.pending_grp_xfrm.ch_h = attr_val(e, b"cy").and_then(|v| v.parse::<f64>().ok()).map(|v| v / EMU_PER_PT);
            }
            b"prstGeom" => if let Some(p) = attr_val(e, b"prst") {
                if let Some(sh) = self.cur_shape.as_mut() { sh.prst_geom = Some(p); }
                else if let Some(pic) = self.cur_pic.as_mut() { pic.prst_geom = Some(p); }
            },
            b"blip" => if let Some(pic) = self.cur_pic.as_mut() {
                if let Some(rid) = attr_val(e, b"embed") { pic.embed_rid = Some(rid); }
            },
            b"noFill" => if let Some(sh) = self.cur_shape.as_mut() {
                if self.in_ln { sh.no_stroke = true; } else if self.in_sp_pr { sh.no_fill = true; }
            },
            b"ln" if !is_empty && self.in_sp_pr && self.cur_shape.is_some() => {
                self.in_ln = true;
                if let Some(sh) = self.cur_shape.as_mut() {
                    if let Some(w) = attr_val(e, b"w").and_then(|v| v.parse::<f64>().ok()) { sh.stroke_width = Some(((w / EMU_PER_PT) as f32).max(0.5)); }
                }
            }
            b"solidFill" if !is_empty => {
                self.color_target = if self.in_bg { ColorTarget::Bg }
                    else if self.in_r_pr && self.cur_shape.is_some() { ColorTarget::RunText }
                    else if self.in_ln && self.cur_shape.is_some() { ColorTarget::ShapeStroke }
                    else if self.in_sp_pr && self.cur_shape.is_some() { ColorTarget::ShapeFill }
                    else if self.in_tbl_r_pr && self.cur_table.is_some() { ColorTarget::TableRunText }
                    else if self.in_tc_ln && self.cur_table.is_some() { ColorTarget::TableCellBorder }
                    else if self.in_tc_pr && self.cur_table.is_some() { ColorTarget::TableCellFill }
                    else { self.color_target };
            }
            b"bgRef" if !is_empty && self.in_bg => self.color_target = ColorTarget::Bg,
            b"srgbClr" => if let Some(h) = attr_val(e, b"val").and_then(|v| normalize_hex(&v)) { self.assign_color(h); },
            b"schemeClr" => if let Some(h) = attr_val(e, b"val").and_then(|v| theme.get(&v).cloned()) { self.assign_color(h); },
            b"txBody" if !is_empty && self.cur_shape.is_some() => self.in_tx_body = true,
            b"bodyPr" if self.in_tx_body => if let Some(sh) = self.cur_shape.as_mut() {
                if let Some(a) = attr_val(e, b"anchor") {
                    sh.valign = Some(match a.as_str() { "ctr" => "middle", "b" => "bottom", _ => "top" }.into());
                }
            },
            b"p" if !is_empty && self.in_tx_body => { self.in_p = true; self.cur_para_text.clear(); }
            b"pPr" if self.in_p => if let Some(sh) = self.cur_shape.as_mut() {
                if sh.align.is_none() {
                    if let Some(a) = attr_val(e, b"algn") {
                        sh.align = match a.as_str() { "ctr" => Some("center".into()), "r" => Some("right".into()), "l" => Some("left".into()), _ => None };
                    }
                }
            },
            b"buChar" | b"buAutoNum" if self.in_p => if let Some(sh) = self.cur_shape.as_mut() { sh.has_bullet = true; },
            b"r" if !is_empty && self.in_p => self.in_r = true,
            b"rPr" if self.in_r => {
                if !is_empty { self.in_r_pr = true; }
                if let Some(sh) = self.cur_shape.as_mut() { apply_rpr_attrs(e, sh); }
            }
            b"t" if !is_empty && self.in_r => self.in_t = true,
            b"br" => if self.in_p { self.cur_para_text.push('\n'); } else if self.in_tc { self.cur_cell_para.push('\n'); },
            b"tbl" if !is_empty && self.cur_table.is_some() => self.in_tbl = true,
            b"tr" if !is_empty && self.in_tbl => self.cur_tbl_row.clear(),
            b"tc" if !is_empty && self.in_tbl => { self.in_tc = true; self.cur_cell_paras.clear(); }
            b"tcPr" if !is_empty && self.in_tc => { self.in_tc_pr = true; self.in_tc_ln = false; }
            b"lnL" | b"lnR" | b"lnT" | b"lnB" if !is_empty && self.in_tc_pr => self.in_tc_ln = true,
            b"p" if !is_empty && self.in_tc => self.cur_cell_para.clear(),
            b"rPr" if self.in_tc => {
                if !is_empty { self.in_tbl_r_pr = true; }
                if let Some(t) = self.cur_table.as_mut() {
                    if t.font_size.is_none() {
                        if let Some(sz) = attr_val(e, b"sz").and_then(|v| v.parse::<f32>().ok()) { t.font_size = Some((sz / 100.0).clamp(8.0, 48.0)); }
                    }
                }
            }
            b"t" if !is_empty && self.in_tc => self.in_tbl_t = true,
            _ => {}
        }
    }
}

fn apply_rpr_attrs(e: &BytesStart<'_>, sh: &mut ShapeBuilder) {
    if sh.font_size.is_none() { if let Some(sz) = attr_val(e, b"sz").and_then(|v| v.parse::<f32>().ok()) { sh.font_size = Some((sz / 100.0).clamp(8.0, 120.0)); } }
    if sh.bold.is_none() { if let Some(b) = attr_val(e, b"b") { sh.bold = Some(b == "1" || b == "true"); } }
    if sh.italic.is_none() { if let Some(i) = attr_val(e, b"i") { sh.italic = Some(i == "1" || i == "true"); } }
    if sh.underline.is_none() { if let Some(u) = attr_val(e, b"u").filter(|u| u != "none") { let _ = u; sh.underline = Some(true); } }
}

fn finalize_shape(sh: ShapeBuilder, stack: &[GroupTransform], sw: f64, sh_h: f64, next_id: &mut impl FnMut(&str) -> String) -> Option<SlideElement> {
    let text = sh.paragraphs.join("\n");
    let has_text = !text.trim().is_empty();
    let eff_fill = (!sh.no_fill).then_some(sh.fill).flatten();
    let eff_stroke = (!sh.no_stroke).then_some(sh.stroke).flatten();
    if !has_text && eff_fill.is_none() && eff_stroke.is_none() && !sh.is_connector { return None; }

    let (dx, dy, dw, dh, dfs, dbold, dalign) = sh.ph_type.as_deref().map(|p| placeholder_default_box(p, sw, sh_h))
        .unwrap_or((60.0, 80.0, 320.0, 80.0, 18.0, false, None));
    let (x, y, w, h) = apply_group_stack(
        stack, sh.xfrm.x.unwrap_or(dx), sh.xfrm.y.unwrap_or(dy),
        sh.xfrm.w.unwrap_or(dw).max(if sh.is_connector { 4.0 } else { 16.0 }),
        sh.xfrm.h.unwrap_or(dh).max(if sh.is_connector { 2.0 } else { 16.0 }),
    );
    let prst = sh.prst_geom.as_deref().unwrap_or("");
    if sh.is_connector || prst == "line" || prst.starts_with("straightConnector") || prst.starts_with("bentConnector") {
        return Some(SlideElement::Shape {
            id: next_id("line"), x: round1(x), y: round1(y), w: round1(w), h: round1(h.max(4.0)), rotation: sh.xfrm.rot,
            shape_kind: "line".into(), fill: None, stroke: eff_stroke.or(Some("#64748B".into())), stroke_width: sh.stroke_width.or(Some(2.0)),
            text: None, font_size: None, bold: None, italic: None, color: None, align: None,
        });
    }
    let treat_as_shape = matches!(prst, "ellipse" | "oval" | "roundRect" | "rightArrow" | "triangle")
        || (!sh.is_tx_box && sh.ph_type.is_none() && (eff_fill.is_some() || eff_stroke.is_some()) && !has_text);
    if treat_as_shape {
        let shape_kind = match prst { "ellipse" | "oval" => "ellipse", "roundRect" => "roundRect", "rightArrow" => "rightArrow", "triangle" => "triangle", _ => "rect" }.into();
        return Some(SlideElement::Shape {
            id: next_id("shp"), x: round1(x), y: round1(y), w: round1(w), h: round1(h), rotation: sh.xfrm.rot, shape_kind,
            fill: eff_fill, stroke: eff_stroke, stroke_width: sh.stroke_width,
            text: has_text.then_some(text), font_size: sh.font_size.or(has_text.then_some(16.0)),
            bold: sh.bold, italic: sh.italic, color: sh.text_color, align: sh.align.or(Some("center".into())),
        });
    }
    Some(SlideElement::Text {
        id: next_id("txt"), x: round1(x), y: round1(y), w: round1(w), h: round1(h), rotation: sh.xfrm.rot, text,
        font_size: sh.font_size.or(Some(dfs)), bold: sh.bold.or(dbold.then_some(true)), italic: sh.italic, underline: sh.underline,
        color: sh.text_color, align: sh.align.or_else(|| dalign.map(str::to_string)), valign: sh.valign,
        bullet: sh.has_bullet.then_some(true), fill: eff_fill, stroke: eff_stroke, border_radius: (prst == "roundRect").then_some(10.0),
    })
}

fn parse_slide_xml(
    xml: &str, slide_idx: usize, slide_w: f64, slide_h: f64, rels: &HashMap<String, RelEntry>,
    theme: &HashMap<String, String>, archive: &mut ZipArchive<File>, fallback_bg: Option<String>,
) -> LiteSlide {
    let (mut reader, mut buf, mut st, mut elements, mut counter) = (Reader::from_str(xml), Vec::new(), SlideParserState::default(), Vec::new(), 0usize);
    let mut next_id = |p: &str| { counter += 1; format!("s{}-{p}-{counter}", slide_idx + 1) };

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => st.handle_open(&e, false, theme),
            Ok(Event::Empty(e)) => st.handle_open(&e, true, theme),
            Ok(Event::Text(e)) => if let Ok(txt) = e.unescape() {
                if st.in_t { st.cur_para_text.push_str(&txt); } else if st.in_tbl_t { st.cur_cell_para.push_str(&txt); }
            },
            Ok(Event::End(e)) => match local_name(e.name().as_ref()) {
                b"bg" => { st.in_bg = false; st.color_target = ColorTarget::None; }
                b"solidFill" | b"bgRef" => st.color_target = ColorTarget::None,
                b"grpSpPr" if st.in_grp_sp_pr => {
                    st.in_grp_sp_pr = false;
                    let g = &st.pending_grp_xfrm;
                    let (ox, oy) = (g.x.unwrap_or(0.0), g.y.unwrap_or(0.0));
                    let (cx, cy) = (g.ch_x.unwrap_or(ox), g.ch_y.unwrap_or(oy));
                    let sx = match (g.w, g.ch_w) { (Some(w), Some(cw)) if cw.abs() > 0.01 => w / cw, _ => 1.0 };
                    let sy = match (g.h, g.ch_h) { (Some(h), Some(ch)) if ch.abs() > 0.01 => h / ch, _ => 1.0 };
                    st.group_stack.push(GroupTransform { off_x: ox, off_y: oy, ch_x: cx, ch_y: cy, scale_x: sx, scale_y: sy });
                }
                b"grpSp" => { st.group_stack.pop(); }
                b"ln" => { st.in_ln = false; if st.color_target == ColorTarget::ShapeStroke { st.color_target = ColorTarget::None; } }
                b"spPr" => { st.in_sp_pr = false; st.in_ln = false; st.color_target = ColorTarget::None; }
                b"t" => { st.in_t = false; st.in_tbl_t = false; }
                b"rPr" => {
                    st.in_r_pr = false; st.in_tbl_r_pr = false;
                    if matches!(st.color_target, ColorTarget::RunText | ColorTarget::TableRunText) { st.color_target = ColorTarget::None; }
                }
                b"r" if st.in_r => st.in_r = false,
                b"p" if st.in_p => {
                    st.in_p = false;
                    if let Some(sh) = st.cur_shape.as_mut() { sh.paragraphs.push(std::mem::take(&mut st.cur_para_text)); }
                    st.cur_para_text.clear();
                }
                b"txBody" if st.in_tx_body => st.in_tx_body = false,
                b"sp" | b"cxnSp" if st.cur_shape.is_some() => {
                    if let Some(el) = st.cur_shape.take().and_then(|sh| finalize_shape(sh, &st.group_stack, slide_w, slide_h, &mut next_id)) {
                        elements.push(el);
                    }
                    st.in_sp_pr = false; st.in_ln = false; st.in_tx_body = false; st.in_p = false; st.in_r = false; st.in_r_pr = false; st.in_t = false; st.color_target = ColorTarget::None;
                }
                b"pic" if st.cur_pic.is_some() => {
                    if let Some(pic) = st.cur_pic.take() {
                        if let Some(rel) = pic.embed_rid.as_deref().and_then(|rid| rels.get(rid)) {
                            let mp = resolve_zip_path("ppt/slides", &rel.target);
                            if let Some(bytes) = read_zip_bytes(archive, &mp) {
                                let (x, y, w, h) = apply_group_stack(&st.group_stack, pic.xfrm.x.unwrap_or(60.0), pic.xfrm.y.unwrap_or(60.0), pic.xfrm.w.unwrap_or(320.0).max(20.0), pic.xfrm.h.unwrap_or(200.0).max(20.0));
                                let border_radius = match pic.prst_geom.as_deref() { Some("roundRect") => Some(12.0), Some("ellipse" | "oval") => Some(999.0), _ => None };
                                elements.push(SlideElement::Image {
                                    id: next_id("img"), x: round1(x), y: round1(y), w: round1(w), h: round1(h), rotation: pic.xfrm.rot,
                                    data_url: format!("data:{};base64,{}", mime_from_ext(&mp), base64_encode(&bytes)), alt: pic.alt, border_radius,
                                });
                            }
                        }
                    }
                    st.in_sp_pr = false; st.color_target = ColorTarget::None;
                }
                b"p" if st.in_tc => st.cur_cell_paras.push(std::mem::take(&mut st.cur_cell_para)),
                b"lnL" | b"lnR" | b"lnT" | b"lnB" if st.in_tc_ln => {
                    st.in_tc_ln = false;
                    if st.color_target == ColorTarget::TableCellBorder { st.color_target = ColorTarget::None; }
                }
                b"tcPr" if st.in_tc_pr => {
                    st.in_tc_pr = false; st.in_tc_ln = false;
                    if matches!(st.color_target, ColorTarget::TableCellFill | ColorTarget::TableCellBorder) { st.color_target = ColorTarget::None; }
                }
                b"tc" if st.in_tc => { st.in_tc = false; st.cur_tbl_row.push(st.cur_cell_paras.join("\n").trim().to_string()); st.cur_cell_paras.clear(); }
                b"tr" if st.in_tbl => {
                    if let Some(t) = st.cur_table.as_mut() { if !st.cur_tbl_row.is_empty() { t.rows.push(std::mem::take(&mut st.cur_tbl_row)); } }
                    st.cur_tbl_row.clear();
                }
                b"tbl" if st.in_tbl => st.in_tbl = false,
                b"graphicFrame" if st.cur_table.is_some() => {
                    if let Some(tbl) = st.cur_table.take().filter(|t| !t.rows.is_empty()) {
                        let (x, y, w, h) = apply_group_stack(&st.group_stack, tbl.xfrm.x.unwrap_or(60.0), tbl.xfrm.y.unwrap_or(120.0), tbl.xfrm.w.unwrap_or(slide_w - 120.0).max(120.0), tbl.xfrm.h.unwrap_or(240.0).max(60.0));
                        elements.push(SlideElement::Table {
                            id: next_id("tbl"), x: round1(x), y: round1(y), w: round1(w), h: round1(h), rotation: tbl.xfrm.rot,
                            rows: tbl.rows, header_row: Some(true), font_size: tbl.font_size.or(Some(13.0)),
                            header_bg: tbl.header_bg, border_color: tbl.border_color, text_color: tbl.text_color,
                        });
                    }
                    st.in_tbl = false; st.in_tc = false; st.in_tc_pr = false; st.in_tc_ln = false; st.in_tbl_t = false; st.in_tbl_r_pr = false; st.color_target = ColorTarget::None;
                }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    let notes = rels.values().find(|r| r.rel_type.ends_with("/notesSlide")).and_then(|r| {
        read_zip_string(archive, &resolve_zip_path("ppt/slides", &r.target)).and_then(|xml| parse_notes_xml(&xml))
    });
    LiteSlide { id: format!("slide-{}", slide_idx + 1), background: st.background.or(fallback_bg), elements, notes }
}

pub fn read_pptx(path: &Path, title: &str) -> Result<LiteDeck, String> {
    let file = File::open(path).map_err(|e| format!("Failed to open PPTX file: {e}"))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("Invalid PPTX archive: {e}"))?;
    let theme = read_zip_string(&mut archive, "ppt/theme/theme1.xml").map(|s| parse_theme_colors(&s)).unwrap_or_else(default_theme_colors);
    let master_bg = read_zip_string(&mut archive, "ppt/slideMasters/slideMaster1.xml").and_then(|s| parse_background_only(&s, &theme));
    let pres_rels = read_zip_string(&mut archive, "ppt/_rels/presentation.xml.rels").map(|s| parse_rels(&s)).unwrap_or_default();

    let (mut slide_w, mut slide_h, mut slide_paths) = (DEFAULT_WIDTH_PT, DEFAULT_HEIGHT_PT, Vec::new());
    if let Some(pres_xml) = read_zip_string(&mut archive, "ppt/presentation.xml") {
        let (mut reader, mut buf) = (Reader::from_str(&pres_xml), Vec::new());
        loop {
            match reader.read_event_into(&mut buf) {
                Ok(Event::Start(e)) | Ok(Event::Empty(e)) => match local_name(e.name().as_ref()) {
                    b"sldSz" => if let (Some(cx), Some(cy)) = (attr_val(&e, b"cx").and_then(|v| v.parse::<f64>().ok()), attr_val(&e, b"cy").and_then(|v| v.parse::<f64>().ok())) {
                        let (w, h) = (cx / EMU_PER_PT, cy / EMU_PER_PT);
                        if w >= 200.0 && h >= 150.0 { slide_w = round1(w); slide_h = round1(h); }
                    },
                    b"sldId" => if let Some(rel) = attr_val_ns(&e, b"r:id").and_then(|rid| pres_rels.get(&rid)) {
                        slide_paths.push(resolve_zip_path("ppt", &rel.target));
                    },
                    _ => {}
                },
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
            buf.clear();
        }
    }
    if slide_paths.is_empty() {
        let mut discovered: Vec<(usize, String)> = (0..archive.len()).filter_map(|i| {
            let name = archive.by_index(i).ok()?.name().to_string();
            let num = name.strip_prefix("ppt/slides/slide")?.strip_suffix(".xml")?.parse().ok()?;
            Some((num, name))
        }).collect();
        discovered.sort_by_key(|(n, _)| *n);
        slide_paths = discovered.into_iter().map(|(_, p)| p).collect();
    }

    let mut slides = Vec::with_capacity(slide_paths.len());
    for (idx, sp) in slide_paths.iter().enumerate() {
        let Some(sxml) = read_zip_string(&mut archive, sp) else { continue; };
        let fname = Path::new(sp).file_name().and_then(|s| s.to_str()).unwrap_or("slide1.xml");
        let rels = read_zip_string(&mut archive, &format!("ppt/slides/_rels/{fname}.rels")).map(|s| parse_rels(&s)).unwrap_or_default();
        let layout_bg = rels.values().find(|r| r.rel_type.ends_with("/slideLayout"))
            .and_then(|r| read_zip_string(&mut archive, &resolve_zip_path("ppt/slides", &r.target)))
            .and_then(|xml| parse_background_only(&xml, &theme));
        slides.push(parse_slide_xml(&sxml, idx, slide_w, slide_h, &rels, &theme, &mut archive, layout_bg.or_else(|| master_bg.clone())));
    }
    if slides.is_empty() { slides.push(LiteSlide { id: "slide-1".into(), background: Some("#FFFFFF".into()), elements: Vec::new(), notes: None }); }
    Ok(LiteDeck { title: title.into(), width: slide_w, height: slide_h, slides })
}

#[allow(clippy::too_many_arguments)]
fn write_tx_body(out: &mut String, text: &str, font_size: f32, bold: bool, italic: bool, underline: bool, color: Option<&str>, align: Option<&str>, valign: Option<&str>, bullet: bool) {
    let anchor = match valign { Some("middle") => "ctr", Some("bottom") => "b", _ => "t" };
    let algn = match align { Some("center") => "ctr", Some("right") => "r", _ => "l" };
    let sz = (font_size.clamp(6.0, 200.0) * 100.0).round() as u32;
    let fill_hex = color.and_then(strip_hash_hex);
    let _ = write!(out, r#"<p:txBody><a:bodyPr wrap="square" lIns="76200" tIns="50800" rIns="76200" bIns="50800" anchor="{anchor}"/><a:lstStyle/>"#);
    for line in if text.is_empty() { vec![""] } else { text.split('\n').collect() } {
        out.push_str("<a:p>");
        if bullet && !line.trim().is_empty() {
            let _ = write!(out, r#"<a:pPr algn="{algn}" marL="228600" indent="-171450"><a:buChar char="•"/></a:pPr>"#);
        } else {
            let _ = write!(out, r#"<a:pPr algn="{algn}"><a:buNone/></a:pPr>"#);
        }
        let _ = write!(out, r#"<a:r><a:rPr lang="zh-CN" sz="{sz}" b="{}"{}{} dirty="0">"#, if bold { "1" } else { "0" }, if italic { r#" i="1""# } else { "" }, if underline { r#" u="sng""# } else { "" });
        if let Some(h) = &fill_hex { let _ = write!(out, r#"<a:solidFill><a:srgbClr val="{h}"/></a:solidFill>"#); }
        out.push_str(r#"<a:latin typeface="PingFang SC"/><a:ea typeface="PingFang SC"/></a:rPr><a:t>"#);
        write_xml_escaped(out, line);
        out.push_str("</a:t></a:r></a:p>");
    }
    out.push_str("</p:txBody>");
}

fn write_xfrm(out: &mut String, x: f64, y: f64, w: f64, h: f64, rotation: Option<f64>) {
    out.push_str("<a:xfrm");
    if let Some(r) = rotation.filter(|r| r.abs() > 0.01) { let _ = write!(out, r#" rot="{}""#, (r * 60000.0).round() as i64); }
    let _ = write!(out, r#"><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></a:xfrm>"#, pt_to_emu(x), pt_to_emu(y), pt_to_emu(w), pt_to_emu(h));
}

pub fn write_pptx(path: &Path, deck: &LiteDeck) -> Result<(), String> {
    let file = File::create(path).map_err(|e| format!("Failed to create PPTX file: {e}"))?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let slide_w = if deck.width >= 200.0 { deck.width } else { DEFAULT_WIDTH_PT };
    let slide_h = if deck.height >= 150.0 { deck.height } else { DEFAULT_HEIGHT_PT };
    let fallback_slide;
    let slides: &[LiteSlide] = if deck.slides.is_empty() {
        fallback_slide = [LiteSlide { id: "slide-1".into(), background: Some("#FFFFFF".into()), elements: Vec::new(), notes: None }];
        &fallback_slide
    } else { &deck.slides };

    let (mut media_items, mut media_exts, mut notes_indices): (Vec<(String, Vec<u8>)>, HashSet<&'static str>, Vec<usize>) = (Vec::new(), HashSet::new(), Vec::new());
    let mut slide_xmls = Vec::with_capacity(slides.len());

    for (s_idx, slide) in slides.iter().enumerate() {
        let slide_num = s_idx + 1;
        let mut rels: Vec<(String, &'static str, String)> = vec![("rId1".into(), "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout", "../slideLayouts/slideLayout1.xml".into())];
        let (mut next_rid, mut next_sid) = (2usize, 2usize);
        let mut sp_tree = String::with_capacity(slide.elements.len() * 384 + 256);

        for el in &slide.elements {
            match el {
                SlideElement::Text { x, y, w, h, rotation, text, font_size, bold, italic, underline, color, align, valign, bullet, fill, stroke, border_radius, .. } => {
                    let sid = next_sid; next_sid += 1;
                    let prst = if border_radius.unwrap_or(0.0) > 2.0 { "roundRect" } else { "rect" };
                    let _ = write!(sp_tree, r#"<p:sp><p:nvSpPr><p:cNvPr id="{sid}" name="TextBox {sid}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>"#);
                    write_xfrm(&mut sp_tree, *x, *y, w.max(10.0), h.max(10.0), *rotation);
                    let _ = write!(sp_tree, r#"<a:prstGeom prst="{prst}"><a:avLst/></a:prstGeom>"#);
                    if let Some(hex) = fill.as_deref().and_then(strip_hash_hex) { let _ = write!(sp_tree, r#"<a:solidFill><a:srgbClr val="{hex}"/></a:solidFill>"#); } else { sp_tree.push_str("<a:noFill/>"); }
                    if let Some(hex) = stroke.as_deref().and_then(strip_hash_hex) { let _ = write!(sp_tree, r#"<a:ln w="12700"><a:solidFill><a:srgbClr val="{hex}"/></a:solidFill></a:ln>"#); } else { sp_tree.push_str("<a:ln><a:noFill/></a:ln>"); }
                    sp_tree.push_str("</p:spPr>");
                    write_tx_body(&mut sp_tree, text, font_size.unwrap_or(18.0), bold.unwrap_or(false), italic.unwrap_or(false), underline.unwrap_or(false), color.as_deref(), align.as_deref(), valign.as_deref(), bullet.unwrap_or(false));
                    sp_tree.push_str("</p:sp>");
                }
                SlideElement::Shape { x, y, w, h, rotation, shape_kind, fill, stroke, stroke_width, text, font_size, bold, italic, color, align, .. } => {
                    let sid = next_sid; next_sid += 1;
                    let prst = match shape_kind.as_str() { "roundRect" | "ellipse" | "rightArrow" | "triangle" | "line" => shape_kind.as_str(), _ => "rect" };
                    let ln_w = ((stroke_width.unwrap_or(2.0).max(0.5) as f64) * EMU_PER_PT).round() as i64;
                    if prst == "line" {
                        let _ = write!(sp_tree, r#"<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="{sid}" name="Line {sid}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>"#);
                        write_xfrm(&mut sp_tree, *x, *y, w.max(4.0), if *h <= 4.0 { 0.0 } else { *h }, *rotation);
                        sp_tree.push_str(r#"<a:prstGeom prst="line"><a:avLst/></a:prstGeom>"#);
                        if let Some(hex) = stroke.as_deref().and_then(strip_hash_hex) { let _ = write!(sp_tree, r#"<a:ln w="{ln_w}"><a:solidFill><a:srgbClr val="{hex}"/></a:solidFill></a:ln>"#); } else { sp_tree.push_str("<a:ln><a:noFill/></a:ln>"); }
                        sp_tree.push_str("</p:spPr></p:cxnSp>");
                    } else {
                        let _ = write!(sp_tree, r#"<p:sp><p:nvSpPr><p:cNvPr id="{sid}" name="Shape {sid}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>"#);
                        write_xfrm(&mut sp_tree, *x, *y, w.max(10.0), h.max(10.0), *rotation);
                        let _ = write!(sp_tree, r#"<a:prstGeom prst="{prst}"><a:avLst/></a:prstGeom>"#);
                        if let Some(hex) = fill.as_deref().and_then(strip_hash_hex) { let _ = write!(sp_tree, r#"<a:solidFill><a:srgbClr val="{hex}"/></a:solidFill>"#); } else { sp_tree.push_str("<a:noFill/>"); }
                        if let Some(hex) = stroke.as_deref().and_then(strip_hash_hex) { let _ = write!(sp_tree, r#"<a:ln w="{ln_w}"><a:solidFill><a:srgbClr val="{hex}"/></a:solidFill></a:ln>"#); } else { sp_tree.push_str("<a:ln><a:noFill/></a:ln>"); }
                        sp_tree.push_str("</p:spPr>");
                        if let Some(t) = text.as_deref().filter(|t| !t.is_empty()) {
                            write_tx_body(&mut sp_tree, t, font_size.unwrap_or(16.0), bold.unwrap_or(false), italic.unwrap_or(false), false, color.as_deref(), align.as_deref().or(Some("center")), Some("middle"), false);
                        }
                        sp_tree.push_str("</p:sp>");
                    }
                }
                SlideElement::Image { x, y, w, h, rotation, data_url, alt, border_radius, .. } => {
                    let (ext, b64) = ext_from_data_url(data_url);
                    let Some(bytes) = b64.and_then(base64_decode) else { continue; };
                    let fname = format!("image{}.{ext}", media_items.len() + 1);
                    media_exts.insert(ext);
                    media_items.push((fname.clone(), bytes));
                    let rid = format!("rId{next_rid}"); next_rid += 1;
                    rels.push((rid.clone(), "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image", format!("../media/{fname}")));
                    let sid = next_sid; next_sid += 1;
                    let prst = if border_radius.unwrap_or(0.0) >= 200.0 { "ellipse" } else if border_radius.unwrap_or(0.0) > 2.0 { "roundRect" } else { "rect" };
                    let _ = write!(sp_tree, r#"<p:pic><p:nvPicPr><p:cNvPr id="{sid}" name="Picture {sid}" descr=""#);
                    write_xml_escaped(&mut sp_tree, alt.as_deref().unwrap_or("Image"));
                    let _ = write!(sp_tree, r#""/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>"#);
                    write_xfrm(&mut sp_tree, *x, *y, w.max(16.0), h.max(16.0), *rotation);
                    let _ = write!(sp_tree, r#"<a:prstGeom prst="{prst}"><a:avLst/></a:prstGeom></p:spPr></p:pic>"#);
                }
                SlideElement::Table { x, y, w, h, rows, header_row, font_size, header_bg, border_color, text_color, .. } => {
                    if rows.is_empty() { continue; }
                    let sid = next_sid; next_sid += 1;
                    let col_count = rows.iter().map(Vec::len).max().unwrap_or(1).max(1);
                    let (col_w_emu, row_h_emu) = (pt_to_emu(w.max(60.0) / col_count as f64), pt_to_emu(h.max(40.0) / rows.len().max(1) as f64));
                    let sz = (font_size.unwrap_or(13.0).clamp(8.0, 48.0) * 100.0).round() as u32;
                    let hdr_hex = header_bg.as_deref().and_then(strip_hash_hex).unwrap_or_else(|| "F1F5F9".into());
                    let bdr_hex = border_color.as_deref().and_then(strip_hash_hex).unwrap_or_else(|| "CBD5E1".into());
                    let txt_hex = text_color.as_deref().and_then(strip_hash_hex).unwrap_or_else(|| "1E293B".into());
                    let use_hdr = header_row.unwrap_or(true);
                    let _ = write!(sp_tree, r#"<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="{sid}" name="Table {sid}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="{}" bandRow="1"/><a:tblGrid>"#, pt_to_emu(*x), pt_to_emu(*y), pt_to_emu(w.max(60.0)), pt_to_emu(h.max(40.0)), if use_hdr { "1" } else { "0" });
                    for _ in 0..col_count { let _ = write!(sp_tree, r#"<a:gridCol w="{col_w_emu}"/>"#); }
                    sp_tree.push_str("</a:tblGrid>");
                    for (r_idx, row) in rows.iter().enumerate() {
                        let is_hdr = use_hdr && r_idx == 0;
                        let _ = write!(sp_tree, r#"<a:tr h="{row_h_emu}">"#);
                        for c_idx in 0..col_count {
                            let val = row.get(c_idx).map(String::as_str).unwrap_or("");
                            let _ = write!(sp_tree, r#"<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="{sz}" b="{}" dirty="0"><a:solidFill><a:srgbClr val="{txt_hex}"/></a:solidFill><a:latin typeface="PingFang SC"/><a:ea typeface="PingFang SC"/></a:rPr><a:t>"#, if is_hdr { "1" } else { "0" });
                            write_xml_escaped(&mut sp_tree, val);
                            sp_tree.push_str(r#"</a:t></a:r></a:p></a:txBody><a:tcPr marL="91440" marR="91440" marT="45720" marB="45720" anchor="ctr">"#);
                            for side in ["lnL", "lnR", "lnT", "lnB"] { let _ = write!(sp_tree, r#"<a:{side} w="12700"><a:solidFill><a:srgbClr val="{bdr_hex}"/></a:solidFill></a:{side}>"#); }
                            if is_hdr { let _ = write!(sp_tree, r#"<a:solidFill><a:srgbClr val="{hdr_hex}"/></a:solidFill>"#); } else { sp_tree.push_str("<a:noFill/>"); }
                            sp_tree.push_str("</a:tcPr></a:tc>");
                        }
                        sp_tree.push_str("</a:tr>");
                    }
                    sp_tree.push_str("</a:tbl></a:graphicData></a:graphic></p:graphicFrame>");
                }
            }
        }

        let notes_opt = slide.notes.as_deref().map(str::trim).filter(|n| !n.is_empty()).map(|notes_text| {
            rels.push((format!("rId{next_rid}"), "http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide", format!("../notesSlides/notesSlide{slide_num}.xml")));
            notes_indices.push(slide_num);
            let mut n = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes Placeholder"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>"#);
            write_tx_body(&mut n, notes_text, 12.0, false, false, false, Some("#1E293B"), Some("left"), Some("top"), false);
            n.push_str("</p:sp></p:spTree></p:cSld></p:notes>");
            n
        });

        let bg_xml = slide.background.as_deref().and_then(strip_hash_hex)
            .map(|h| format!(r#"<p:bg><p:bgPr><a:solidFill><a:srgbClr val="{h}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>"#)).unwrap_or_default();
        let slide_xml = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld>{bg_xml}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>{sp_tree}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"#);
        let mut rels_xml = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#);
        for (id, ty, target) in rels { let _ = write!(rels_xml, r#"<Relationship Id="{id}" Type="{ty}" Target="{target}"/>"#); }
        rels_xml.push_str("</Relationships>");
        slide_xmls.push((slide_xml, rels_xml, notes_opt));
    }

    let mut ct = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>"#);
    for ext in &media_exts {
        let _ = write!(ct, r#"<Default Extension="{ext}" ContentType="{}"/>"#, mime_from_ext(&format!("a.{ext}")));
    }
    ct.push_str(r#"<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>"#);
    for i in 1..=slides.len() { let _ = write!(ct, r#"<Override PartName="/ppt/slides/slide{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>"#); }
    for n in &notes_indices { let _ = write!(ct, r#"<Override PartName="/ppt/notesSlides/notesSlide{n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>"#); }
    ct.push_str("</Types>");
    write_zip_entry(&mut zip, "[Content_Types].xml", ct.as_bytes(), opts)?;
    write_zip_entry(&mut zip, "_rels/.rels", ROOT_RELS_XML.as_bytes(), opts)?;

    let mut sld_ids = String::new();
    let mut pres_rels = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>"#);
    for i in 1..=slides.len() {
        let _ = write!(sld_ids, r#"<p:sldId id="{}" r:id="rId{}"/>"#, 255 + i, i + 2);
        let _ = write!(pres_rels, r#"<Relationship Id="rId{}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide{i}.xml"/>"#, i + 2);
    }
    pres_rels.push_str("</Relationships>");
    let pres_xml = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>{sld_ids}</p:sldIdLst><p:sldSz cx="{}" cy="{}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>"#, pt_to_emu(slide_w), pt_to_emu(slide_h));

    for (name, data) in [
        ("ppt/presentation.xml", pres_xml.as_bytes()), ("ppt/_rels/presentation.xml.rels", pres_rels.as_bytes()),
        ("ppt/theme/theme1.xml", THEME_XML.as_bytes()), ("ppt/slideMasters/slideMaster1.xml", SLIDE_MASTER_XML.as_bytes()),
        ("ppt/slideMasters/_rels/slideMaster1.xml.rels", SLIDE_MASTER_RELS_XML.as_bytes()),
        ("ppt/slideLayouts/slideLayout1.xml", SLIDE_LAYOUT_XML.as_bytes()), ("ppt/slideLayouts/_rels/slideLayout1.xml.rels", SLIDE_LAYOUT_RELS_XML.as_bytes()),
    ] {
        write_zip_entry(&mut zip, name, data, opts)?;
    }
    for (fname, bytes) in &media_items { write_zip_entry(&mut zip, &format!("ppt/media/{fname}"), bytes, opts)?; }
    for (idx, (s_xml, r_xml, notes_opt)) in slide_xmls.into_iter().enumerate() {
        let n = idx + 1;
        write_zip_entry(&mut zip, &format!("ppt/slides/slide{n}.xml"), s_xml.as_bytes(), opts)?;
        write_zip_entry(&mut zip, &format!("ppt/slides/_rels/slide{n}.xml.rels"), r_xml.as_bytes(), opts)?;
        if let Some(nxml) = notes_opt {
            write_zip_entry(&mut zip, &format!("ppt/notesSlides/notesSlide{n}.xml"), nxml.as_bytes(), opts)?;
            let nrels = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide{n}.xml"/></Relationships>"#);
            write_zip_entry(&mut zip, &format!("ppt/notesSlides/_rels/notesSlide{n}.xml.rels"), nrels.as_bytes(), opts)?;
        }
    }
    zip.finish().map_err(|e| format!("Failed to finalize PPTX archive: {e}"))?;
    Ok(())
}

const ROOT_RELS_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>"#;
const THEME_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="ClearOffice"><a:themeElements><a:clrScheme name="ClearOffice"><a:dk1><a:srgbClr val="14171A"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="334155"/></a:dk2><a:lt2><a:srgbClr val="F1F5F9"/></a:lt2><a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="D97706"/></a:accent2><a:accent3><a:srgbClr val="059669"/></a:accent3><a:accent4><a:srgbClr val="7C3AED"/></a:accent4><a:accent5><a:srgbClr val="DC2626"/></a:accent5><a:accent6><a:srgbClr val="0891B2"/></a:accent6><a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink></a:clrScheme><a:fontScheme name="ClearOffice"><a:majorFont><a:latin typeface="PingFang SC"/><a:ea typeface="PingFang SC"/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="PingFang SC"/><a:ea typeface="PingFang SC"/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="ClearOffice"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="25400"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>"#;
const SLIDE_MASTER_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>"#;
const SLIDE_MASTER_RELS_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>"#;
const SLIDE_LAYOUT_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"#;
const SLIDE_LAYOUT_RELS_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pptx_roundtrip_text_shapes_table_image_and_notes() {
        let data_url = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==".to_string();
        let deck = LiteDeck {
            title: "Quarterly Launch".into(), width: 960.0, height: 540.0,
            slides: vec![
                LiteSlide {
                    id: "slide-1".into(), background: Some("#14171A".into()), notes: Some("Highlight lightweight experience and independent windows.".into()),
                    elements: vec![
                        SlideElement::Text { id: "t1".into(), x: 80.0, y: 120.0, w: 800.0, h: 90.0, rotation: None, text: "ClearOffice Lightweight Deck Engine".into(), font_size: Some(40.0), bold: Some(true), italic: None, underline: None, color: Some("#FFFFFF".into()), align: Some("center".into()), valign: Some("middle".into()), bullet: None, fill: None, stroke: None, border_radius: None },
                        SlideElement::Text { id: "t2".into(), x: 100.0, y: 240.0, w: 420.0, h: 180.0, rotation: None, text: "Instant startup\nNative PPTX roundtrip\nBuilt-in AI drafting".into(), font_size: Some(20.0), bold: None, italic: None, underline: None, color: Some("#E2E8F0".into()), align: Some("left".into()), valign: Some("top".into()), bullet: Some(true), fill: None, stroke: None, border_radius: None },
                        SlideElement::Shape { id: "s1".into(), x: 560.0, y: 250.0, w: 280.0, h: 120.0, rotation: None, shape_kind: "roundRect".into(), fill: Some("#D97706".into()), stroke: Some("#F59E0B".into()), stroke_width: Some(2.0), text: Some("5MB Footprint".into()), font_size: Some(18.0), bold: Some(true), italic: None, color: Some("#FFFFFF".into()), align: Some("center".into()) },
                        SlideElement::Shape { id: "l1".into(), x: 80.0, y: 220.0, w: 800.0, h: 4.0, rotation: None, shape_kind: "line".into(), fill: None, stroke: Some("#334155".into()), stroke_width: Some(2.0), text: None, font_size: None, bold: None, italic: None, color: None, align: None },
                    ],
                },
                LiteSlide {
                    id: "slide-2".into(), background: Some("#FFFFFF".into()), notes: None,
                    elements: vec![
                        SlideElement::Image { id: "i1".into(), x: 60.0, y: 80.0, w: 220.0, h: 180.0, rotation: None, data_url: data_url.clone(), alt: Some("Demo Visual".into()), border_radius: Some(12.0) },
                        SlideElement::Table { id: "tbl1".into(), x: 320.0, y: 80.0, w: 580.0, h: 220.0, rotation: None, rows: vec![vec!["Metric".into(), "Legacy Suite".into(), "ClearOffice".into()], vec!["Bundle Size".into(), "2.5 GB".into(), "5 MB".into()], vec!["Startup Time".into(), "3-5 s".into(), "< 0.3 s".into()]], header_row: Some(true), font_size: Some(14.0), header_bg: Some("#FEF3C7".into()), border_color: Some("#CBD5E1".into()), text_color: Some("#1E293B".into()) },
                    ],
                },
            ],
        };
        let tmp = std::env::temp_dir().join("clearoffice_test_roundtrip.pptx");
        write_pptx(&tmp, &deck).expect("write_pptx");
        let parsed = read_pptx(&tmp, "Quarterly Launch").expect("read_pptx");
        let _ = std::fs::remove_file(&tmp);

        assert_eq!((parsed.width, parsed.height, parsed.slides.len()), (960.0, 540.0, 2));
        let (s1, s2) = (&parsed.slides[0], &parsed.slides[1]);
        assert_eq!(s1.background.as_deref(), Some("#14171A"));
        assert_eq!(s1.notes.as_deref(), Some("Highlight lightweight experience and independent windows."));
        assert_eq!(s1.elements.len(), 4);
        match &s1.elements[0] { SlideElement::Text { text, font_size, bold, color, align, .. } => { assert_eq!(text, "ClearOffice Lightweight Deck Engine"); assert_eq!(*font_size, Some(40.0)); assert_eq!(*bold, Some(true)); assert_eq!(color.as_deref(), Some("#FFFFFF")); assert_eq!(align.as_deref(), Some("center")); } other => panic!("{other:?}") }
        match &s1.elements[1] { SlideElement::Text { text, bullet, .. } => { assert!(text.contains("Native PPTX roundtrip")); assert_eq!(*bullet, Some(true)); } other => panic!("{other:?}") }
        match &s1.elements[2] { SlideElement::Shape { shape_kind, fill, text, .. } => { assert_eq!(shape_kind, "roundRect"); assert_eq!(fill.as_deref(), Some("#D97706")); assert_eq!(text.as_deref(), Some("5MB Footprint")); } other => panic!("{other:?}") }
        match &s1.elements[3] { SlideElement::Shape { shape_kind, stroke, .. } => { assert_eq!(shape_kind, "line"); assert_eq!(stroke.as_deref(), Some("#334155")); } other => panic!("{other:?}") }
        assert_eq!((s2.background.as_deref(), s2.elements.len()), (Some("#FFFFFF"), 2));
        match &s2.elements[0] { SlideElement::Image { data_url: u, alt, border_radius, .. } => { assert_eq!(u, &data_url); assert_eq!(alt.as_deref(), Some("Demo Visual")); assert_eq!(*border_radius, Some(12.0)); } other => panic!("{other:?}") }
        match &s2.elements[1] { SlideElement::Table { rows, header_bg, .. } => { assert_eq!(rows.len(), 3); assert_eq!(rows[0], vec!["Metric", "Legacy Suite", "ClearOffice"]); assert_eq!(rows[1][2], "5 MB"); assert_eq!(header_bg.as_deref(), Some("#FEF3C7")); } other => panic!("{other:?}") }
    }
}
