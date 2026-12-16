use super::{DocBlock, LiteDoc, TextRun};
use std::path::{Path, PathBuf};
use tauri::AppHandle;

#[derive(Debug, Clone, Copy)]
pub struct PdfPageSpec {
    pub width_pt: f64,
    pub height_pt: f64,
    pub margin_top: f64,
    pub margin_right: f64,
    pub margin_bottom: f64,
    pub margin_left: f64,
}

impl PdfPageSpec {
    pub const fn a4_portrait() -> Self {
        Self {
            width_pt: 595.28,
            height_pt: 841.89,
            margin_top: 42.0,
            margin_right: 40.0,
            margin_bottom: 42.0,
            margin_left: 40.0,
        }
    }

    pub const fn a4_landscape() -> Self {
        Self {
            width_pt: 841.89,
            height_pt: 595.28,
            margin_top: 32.0,
            margin_right: 32.0,
            margin_bottom: 32.0,
            margin_left: 32.0,
        }
    }

    pub fn slide(width_pt: f64, height_pt: f64) -> Self {
        Self {
            width_pt: width_pt.clamp(320.0, 2400.0),
            height_pt: height_pt.clamp(180.0, 1800.0),
            margin_top: 0.0,
            margin_right: 0.0,
            margin_bottom: 0.0,
            margin_left: 0.0,
        }
    }
}

pub async fn render_html_to_pdf(
    app: &AppHandle,
    html: String,
    page: PdfPageSpec,
    out_path: PathBuf,
) -> Result<(), String> {
    if let Some(parent) = out_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create output directory: {e}"))?;
        }
    }

    #[cfg(target_os = "macos")]
    {
        macos_webkit::render_html_to_pdf(app, html, page, out_path).await
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, page);
        tokio::task::spawn_blocking(move || render_html_to_pdf_chromium(&html, &out_path))
            .await
            .map_err(|e| format!("PDF task failed: {e}"))?
    }
}

pub fn sanitize_pdf_text(raw: &str) -> String {
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    let mut out = String::with_capacity(normalized.len());
    for ch in normalized.chars() {
        match ch {
            '\n' | '\t' => out.push(ch),
            // Drop XML-illegal controls, object replacement chars (embedded images), BOM & zero-width marks
            c if c < '\u{20}'
                || matches!(
                    c,
                    '\u{007F}' | '\u{FEFF}' | '\u{FFFC}' | '\u{FFFE}' | '\u{FFFF}' | '\u{200B}'
                ) => {}
            c => out.push(c),
        }
    }
    out
}

pub fn pdf_to_doc(path: &Path, title: &str) -> Result<LiteDoc, String> {
    let pages = extract_pdf_text_pages(path)?;
    let mut blocks = Vec::new();
    let mut seq = 0usize;
    let mut next_id = || {
        seq += 1;
        format!("pdf-{seq}")
    };

    let non_empty_pages: Vec<(usize, String)> = pages
        .into_iter()
        .enumerate()
        .map(|(i, s)| (i + 1, sanitize_pdf_text(&s).trim().to_string()))
        .filter(|(_, s)| !s.is_empty())
        .collect();

    if non_empty_pages.is_empty() {
        return Err(
            "No text could be extracted from this PDF (both text layer and OCR returned empty)".into(),
        );
    }

    let multi_page = non_empty_pages.len() > 1;
    for (idx, (page_num, content)) in non_empty_pages.into_iter().enumerate() {
        if multi_page && idx > 0 {
            blocks.push(DocBlock::Divider { id: next_id() });
        }
        if multi_page {
            blocks.push(DocBlock::Heading {
                id: next_id(),
                level: 2,
                align: None,
                runs: vec![TextRun::plain(format!("Page {page_num}"))],
            });
        }
        for line in content.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            blocks.push(DocBlock::Paragraph {
                id: next_id(),
                align: None,
                runs: vec![TextRun::plain(trimmed)],
            });
        }
    }

    if blocks.is_empty() {
        blocks.push(DocBlock::Paragraph {
            id: "pdf-1".into(),
            align: None,
            runs: vec![TextRun::plain("")],
        });
    }

    Ok(LiteDoc {
        title: title.into(),
        blocks,
    })
}

pub fn extract_pdf_text_pages(path: &Path) -> Result<Vec<String>, String> {
    #[cfg(target_os = "macos")]
    {
        macos_pdfkit::extract_pdf_text_pages(path)
    }

    #[cfg(not(target_os = "macos"))]
    {
        extract_pdf_text_pdftotext(path)
    }
}

#[cfg(target_os = "macos")]
mod macos_webkit {
    use super::PdfPageSpec;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Bool};
    use objc2::{define_class, msg_send, sel, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{
        NSBackingStoreType, NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation, NSPrintSaveJob,
        NSPrintingPaginationMode, NSWindow, NSWindowStyleMask,
    };
    use objc2_foundation::{
        NSCopying, NSError, NSNumber, NSObject, NSObjectProtocol, NSPoint, NSRect, NSSize,
        NSString, NSURL,
    };
    use objc2_web_kit::{WKNavigation, WKNavigationDelegate, WKWebView, WKWebViewConfiguration};
    use std::cell::RefCell;
    use std::ffi::c_void;
    use std::path::PathBuf;
    use std::time::Duration;
    use tauri::AppHandle;
    use tokio::sync::oneshot;

    struct ActiveJob {
        window: Retained<NSWindow>,
        web_view: Retained<WKWebView>,
        out_path: PathBuf,
        page: PdfPageSpec,
        tx: Option<oneshot::Sender<Result<(), String>>>,
        self_ref: Option<Retained<ClearOfficePdfDelegate>>,
        print_started: bool,
    }

    struct DelegateIvars {
        job: RefCell<Option<ActiveJob>>,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = DelegateIvars]
        struct ClearOfficePdfDelegate;

        unsafe impl NSObjectProtocol for ClearOfficePdfDelegate {}

        unsafe impl WKNavigationDelegate for ClearOfficePdfDelegate {
            #[unsafe(method(webView:didFinishNavigation:))]
            unsafe fn did_finish(
                &self,
                web_view: &WKWebView,
                _navigation: Option<&WKNavigation>,
            ) {
                self.begin_print(web_view);
            }

            #[unsafe(method(webView:didFailNavigation:withError:))]
            unsafe fn did_fail(
                &self,
                _web_view: &WKWebView,
                _navigation: Option<&WKNavigation>,
                error: &NSError,
            ) {
                let msg = error.localizedDescription().to_string();
                self.finish(Err(format!("PDF render navigation failed: {msg}")));
            }

            #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
            unsafe fn did_fail_provisional(
                &self,
                _web_view: &WKWebView,
                _navigation: Option<&WKNavigation>,
                error: &NSError,
            ) {
                let msg = error.localizedDescription().to_string();
                self.finish(Err(format!("PDF render failed to load HTML: {msg}")));
            }
        }

        impl ClearOfficePdfDelegate {
            #[unsafe(method(printOperationDidRun:success:contextInfo:))]
            unsafe fn print_operation_did_run(
                &self,
                _op: &NSPrintOperation,
                success: Bool,
                _context_info: *mut c_void,
            ) {
                let out_path = self
                    .ivars()
                    .job
                    .borrow()
                    .as_ref()
                    .map(|j| j.out_path.clone());
                let res = if !success.as_bool() {
                    Err("macOS WebKit PDF print operation failed".into())
                } else if let Some(p) = out_path {
                    match std::fs::metadata(&p) {
                        Ok(m) if m.len() > 0 => Ok(()),
                        _ => Err("PDF output file was empty or not written".into()),
                    }
                } else {
                    Err("PDF output path missing".into())
                };
                self.finish(res);
            }
        }
    );

    impl ClearOfficePdfDelegate {
        fn new(mtm: MainThreadMarker) -> Retained<Self> {
            let this = mtm
                .alloc::<Self>()
                .set_ivars(DelegateIvars {
                    job: RefCell::new(None),
                });
            unsafe { msg_send![super(this), init] }
        }

        fn begin_print(&self, web_view: &WKWebView) {
            let (window, out_path, page) = {
                let mut slot = self.ivars().job.borrow_mut();
                let Some(job) = slot.as_mut() else { return };
                if job.print_started {
                    return;
                }
                job.print_started = true;
                (job.window.clone(), job.out_path.clone(), job.page)
            };

            unsafe {
                let shared = NSPrintInfo::sharedPrintInfo();
                let info_obj = shared.copy();
                let info: Retained<NSPrintInfo> = Retained::cast_unchecked(info_obj);
                info.setPaperSize(NSSize::new(page.width_pt, page.height_pt));
                info.setTopMargin(page.margin_top);
                info.setRightMargin(page.margin_right);
                info.setBottomMargin(page.margin_bottom);
                info.setLeftMargin(page.margin_left);
                info.setHorizontalPagination(NSPrintingPaginationMode::Fit);
                info.setVerticalPagination(NSPrintingPaginationMode::Automatic);
                info.setHorizontallyCentered(false);
                info.setVerticallyCentered(false);
                info.setJobDisposition(NSPrintSaveJob);

                let dict = info.dictionary();
                let url = NSURL::fileURLWithPath(&NSString::from_str(&out_path.to_string_lossy()));
                let _: () = msg_send![&*dict, setObject: &*url, forKey: NSPrintJobSavingURL];
                let header_key = NSString::from_str("NSPrintHeaderAndFooter");
                let no_val = NSNumber::new_bool(false);
                let _: () = msg_send![&*dict, setObject: &*no_val, forKey: &*header_key];

                let op = web_view.printOperationWithPrintInfo(&info);
                op.setShowsPrintPanel(false);
                op.setShowsProgressPanel(false);

                let delegate_obj: &AnyObject = &*(self as *const Self as *const AnyObject);
                op.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
                    &window,
                    Some(delegate_obj),
                    Some(sel!(printOperationDidRun:success:contextInfo:)),
                    std::ptr::null_mut(),
                );
            }
        }

        fn finish(&self, result: Result<(), String>) {
            let job = self.ivars().job.borrow_mut().take();
            if let Some(mut j) = job {
                unsafe {
                    j.web_view.setNavigationDelegate(None);
                    j.window.close();
                }
                if let Some(tx) = j.tx.take() {
                    let _ = tx.send(result);
                }
                // Drop self_ref last so delegate stays alive for the duration of finish()
                drop(j.self_ref.take());
            }
        }
    }

    pub async fn render_html_to_pdf(
        app: &AppHandle,
        html: String,
        page: PdfPageSpec,
        out_path: PathBuf,
    ) -> Result<(), String> {
        let (tx, rx) = oneshot::channel::<Result<(), String>>();
        let dispatch_res = app.run_on_main_thread(move || {
            let Some(mtm) = MainThreadMarker::new() else {
                let _ = tx.send(Err("PDF export must execute on the main thread".into()));
                return;
            };

            let frame = NSRect::new(
                NSPoint::new(0.0, 0.0),
                NSSize::new(page.width_pt, page.height_pt),
            );
            unsafe {
                let window = NSWindow::initWithContentRect_styleMask_backing_defer(
                    mtm.alloc::<NSWindow>(),
                    frame,
                    NSWindowStyleMask::Borderless,
                    NSBackingStoreType::Buffered,
                    false,
                );
                window.setReleasedWhenClosed(false);

                let cfg = WKWebViewConfiguration::new(mtm);
                let web_view = WKWebView::initWithFrame_configuration(
                    mtm.alloc::<WKWebView>(),
                    frame,
                    &cfg,
                );
                window.setContentView(Some(&web_view));

                let delegate = ClearOfficePdfDelegate::new(mtm);
                let proto = objc2::runtime::ProtocolObject::from_ref(&*delegate);
                web_view.setNavigationDelegate(Some(proto));

                *delegate.ivars().job.borrow_mut() = Some(ActiveJob {
                    window,
                    web_view: web_view.clone(),
                    out_path,
                    page,
                    tx: Some(tx),
                    self_ref: Some(delegate.clone()),
                    print_started: false,
                });

                let ns_html = NSString::from_str(&html);
                let _ = web_view.loadHTMLString_baseURL(&ns_html, None);
            }
        });

        if let Err(e) = dispatch_res {
            return Err(format!("Failed to schedule PDF rendering: {e}"));
        }

        match tokio::time::timeout(Duration::from_secs(30), rx).await {
            Ok(Ok(res)) => res,
            Ok(Err(_)) => Err("PDF renderer channel closed unexpectedly".into()),
            Err(_) => Err("PDF rendering timed out after 30 seconds".into()),
        }
    }
}

#[cfg(target_os = "macos")]
mod macos_pdfkit {
    use super::sanitize_pdf_text;
    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2_foundation::{NSArray, NSDictionary, NSError, NSRect, NSSize, NSString, NSURL};
    use std::ffi::c_void;
    use std::path::Path;

    #[link(name = "PDFKit", kind = "framework")]
    extern "C" {}

    #[link(name = "Vision", kind = "framework")]
    extern "C" {}

    /// Fallback Apple Vision OCR for scanned / image-only / outlined PDF pages.
    pub(super) unsafe fn ocr_pdf_page(page: &AnyObject) -> Option<String> {
        let req_cls = AnyClass::get(c"VNRecognizeTextRequest")?;
        let handler_cls = AnyClass::get(c"VNImageRequestHandler")?;

        // Render page at 2x DPI (capped at 1800px) for crisp CJK + Latin OCR
        let bounds: NSRect = msg_send![page, boundsForBox: 0isize];
        let bw = bounds.size.width.max(100.0);
        let bh = bounds.size.height.max(100.0);
        let scale = (1800.0 / bw.max(bh)).clamp(1.2, 2.5);
        let thumb_size = NSSize::new((bw * scale).round(), (bh * scale).round());

        let ns_image: Option<Retained<AnyObject>> =
            msg_send![page, thumbnailOfSize: thumb_size, forBox: 0isize];
        let ns_image = ns_image?;

        let cg_image: *const c_void = msg_send![
            &*ns_image,
            CGImageForProposedRect: std::ptr::null_mut::<NSRect>(),
            context: std::ptr::null::<AnyObject>(),
            hints: std::ptr::null::<AnyObject>()
        ];
        if cg_image.is_null() {
            return None;
        }

        let req_alloc: *mut AnyObject = msg_send![req_cls, alloc];
        let req_ptr: *mut AnyObject = msg_send![req_alloc, init];
        let req = Retained::from_raw(req_ptr)?;

        // VNRequestTextRecognitionLevelAccurate = 0
        let _: () = msg_send![&*req, setRecognitionLevel: 0isize];
        let _: () = msg_send![&*req, setUsesLanguageCorrection: Bool::YES];
        let langs = NSArray::from_retained_slice(&[
            NSString::from_str("zh-Hans"),
            NSString::from_str("zh-Hant"),
            NSString::from_str("en-US"),
        ]);
        let _: () = msg_send![&*req, setRecognitionLanguages: &*langs];

        let opts = NSDictionary::<NSString, AnyObject>::new();
        let h_alloc: *mut AnyObject = msg_send![handler_cls, alloc];
        let h_ptr: *mut AnyObject = msg_send![h_alloc, initWithCGImage: cg_image, options: &*opts];
        let handler = Retained::from_raw(h_ptr)?;

        let req_arr = NSArray::from_retained_slice(&[req.clone()]);
        let mut err_ptr: *mut NSError = std::ptr::null_mut();
        let ok: Bool = msg_send![&*handler, performRequests: &*req_arr, error: &mut err_ptr];
        if !ok.as_bool() {
            return None;
        }

        let results: Option<Retained<NSArray<AnyObject>>> = msg_send![&*req, results];
        let results = results?;
        let mut lines = Vec::new();
        let count: usize = msg_send![&*results, count];
        for i in 0..count {
            let obs: Option<Retained<AnyObject>> = msg_send![&*results, objectAtIndex: i];
            let Some(obs) = obs else { continue };
            let cands: Option<Retained<NSArray<AnyObject>>> = msg_send![&*obs, topCandidates: 1usize];
            let Some(cands) = cands else { continue };
            let c_len: usize = msg_send![&*cands, count];
            if c_len == 0 {
                continue;
            }
            let first: Option<Retained<AnyObject>> = msg_send![&*cands, objectAtIndex: 0usize];
            if let Some(cand) = first {
                let text: Option<Retained<NSString>> = msg_send![&*cand, string];
                if let Some(ns) = text {
                    let s = ns.to_string();
                    let trimmed = s.trim();
                    if !trimmed.is_empty() {
                        lines.push(trimmed.to_string());
                    }
                }
            }
        }
        (!lines.is_empty()).then(|| lines.join("\n"))
    }

    pub fn extract_pdf_text_pages(path: &Path) -> Result<Vec<String>, String> {
        if !path.is_file() {
            return Err(format!("PDF file not found: {}", path.display()));
        }
        unsafe {
            let cls = AnyClass::get(c"PDFDocument")
                .ok_or_else(|| "macOS PDFKit framework is unavailable".to_string())?;
            let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
            let alloc: *mut AnyObject = msg_send![cls, alloc];
            let doc_ptr: *mut AnyObject = msg_send![alloc, initWithURL: &*url];
            let doc: Option<Retained<AnyObject>> = Retained::from_raw(doc_ptr);
            let doc = doc.ok_or_else(|| "Failed to open PDF document (file may be corrupted or encrypted)".to_string())?;

            let is_locked: bool = msg_send![&*doc, isLocked];
            if is_locked {
                return Err("This PDF is password-protected and cannot be converted".into());
            }

            let count: usize = msg_send![&*doc, pageCount];
            let mut pages = Vec::with_capacity(count);
            for i in 0..count {
                let page: Option<Retained<AnyObject>> = msg_send![&*doc, pageAtIndex: i];
                let text = if let Some(p) = page {
                    let raw: Option<Retained<NSString>> = msg_send![&*p, string];
                    let direct = if let Some(ns) = raw {
                        let norm: Retained<NSString> =
                            msg_send![&*ns, precomposedStringWithCompatibilityMapping];
                        sanitize_pdf_text(&norm.to_string())
                    } else {
                        String::new()
                    };
                    if direct.trim().is_empty() {
                        ocr_pdf_page(&p).unwrap_or_default()
                    } else {
                        direct
                    }
                } else {
                    String::new()
                };
                pages.push(text);
            }
            Ok(pages)
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn find_headless_browser() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let candidates: &[&str] = &[
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ];
    #[cfg(not(target_os = "windows"))]
    let candidates: &[&str] = &[
        "/usr/bin/google-chrome",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/usr/bin/microsoft-edge",
        "/usr/bin/brave-browser",
    ];

    for c in candidates {
        let p = Path::new(c);
        if p.is_file() {
            return Some(p.to_path_buf());
        }
    }
    for bin in ["msedge", "google-chrome", "chromium", "chromium-browser"] {
        if std::process::Command::new(bin)
            .arg("--version")
            .output()
            .is_ok()
        {
            return Some(PathBuf::from(bin));
        }
    }
    None
}

#[cfg(not(target_os = "macos"))]
fn render_html_to_pdf_chromium(html: &str, out_path: &Path) -> Result<(), String> {
    let browser = find_headless_browser().ok_or_else(|| {
        "PDF export requires Microsoft Edge, Google Chrome, or Chromium on this OS".to_string()
    })?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_html = std::env::temp_dir().join(format!("clearoffice_pdf_{stamp}.html"));
    std::fs::write(&tmp_html, html).map_err(|e| format!("Failed to write temp HTML: {e}"))?;

    let file_url = format!(
        "file:///{}",
        tmp_html.to_string_lossy().replace('\\', "/").trim_start_matches('/')
    );
    let status = std::process::Command::new(&browser)
        .args([
            "--headless=new",
            "--disable-gpu",
            "--no-pdf-header-footer",
            &format!("--print-to-pdf={}", out_path.to_string_lossy()),
            &file_url,
        ])
        .status();
    let _ = std::fs::remove_file(&tmp_html);

    match status {
        Ok(s) if s.success() && out_path.is_file() => Ok(()),
        Ok(s) => Err(format!("Headless browser PDF export exited with {s}")),
        Err(e) => Err(format!("Failed to launch headless browser for PDF export: {e}")),
    }
}

#[cfg(not(target_os = "macos"))]
fn extract_pdf_text_pdftotext(path: &Path) -> Result<Vec<String>, String> {
    let out = std::process::Command::new("pdftotext")
        .arg(path)
        .arg("-")
        .output()
        .map_err(|_| "Converting from PDF on this platform requires poppler's `pdftotext` in PATH".to_string())?;
    if !out.status.success() {
        return Err(format!(
            "pdftotext failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    let text = String::from_utf8_lossy(&out.stdout);
    Ok(text.split('\u{000C}').map(|s| s.to_string()).collect())
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn macos_pdfkit_extracts_text_to_doc() {
        // Minimal self-contained valid 1-page PDF containing "Hello ClearOffice PDF"
        let stream = "BT /F1 18 Tf 72 720 Td (Hello ClearOffice PDF) Tj ET\n";
        let mut pdf = String::from("%PDF-1.4\n");
        let mut offsets = vec![0usize];
        let mut push_obj = |body: &str| {
            offsets.push(pdf.len());
            pdf.push_str(body);
        };
        push_obj("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
        push_obj("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");
        push_obj("3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n");
        push_obj("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");
        push_obj(&format!(
            "5 0 obj\n<< /Length {} >>\nstream\n{}endstream\nendobj\n",
            stream.len(),
            stream
        ));
        let xref_offset = pdf.len();
        pdf.push_str(&format!("xref\n0 {}\n0000000000 65535 f \n", offsets.len()));
        for off in offsets.iter().skip(1) {
            pdf.push_str(&format!("{off:010} 00000 n \n"));
        }
        pdf.push_str(&format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{}\n%%EOF\n",
            offsets.len(),
            xref_offset
        ));

        let tmp = std::env::temp_dir().join("clearoffice_test_pdfkit.pdf");
        let tmp_docx = std::env::temp_dir().join("clearoffice_test_pdfkit.docx");
        std::fs::write(&tmp, pdf.as_bytes()).unwrap();
        let doc = pdf_to_doc(&tmp, "Sample").expect("pdf_to_doc");
        crate::ooxml::docx::write_docx(&tmp_docx, &doc).expect("write_docx");
        let reloaded = crate::ooxml::docx::read_docx(&tmp_docx, "Sample").expect("read_docx");
        let _ = std::fs::remove_file(&tmp_docx);

        // Also exercise Vision OCR fallback directly on the rendered PDF page
        unsafe {
            let cls = objc2::runtime::AnyClass::get(c"PDFDocument").unwrap();
            let url = objc2_foundation::NSURL::fileURLWithPath(
                &objc2_foundation::NSString::from_str(&tmp.to_string_lossy()),
            );
            let alloc: *mut objc2::runtime::AnyObject = objc2::msg_send![cls, alloc];
            let doc_ptr: *mut objc2::runtime::AnyObject = objc2::msg_send![alloc, initWithURL: &*url];
            let pdf_doc = objc2::rc::Retained::from_raw(doc_ptr).unwrap();
            let page: Option<objc2::rc::Retained<objc2::runtime::AnyObject>> =
                objc2::msg_send![&*pdf_doc, pageAtIndex: 0usize];
            let ocr_text = macos_pdfkit::ocr_pdf_page(page.as_deref().unwrap()).unwrap_or_default();
            assert!(
                ocr_text.contains("ClearOffice"),
                "Vision OCR should recognize rendered text, got: {ocr_text:?}"
            );
        }
        let _ = std::fs::remove_file(&tmp);

        let all_text: String = reloaded
            .blocks
            .iter()
            .filter_map(|b| match b {
                DocBlock::Paragraph { runs, .. } | DocBlock::Heading { runs, .. } => {
                    Some(runs.iter().map(|r| r.text.as_str()).collect::<String>())
                }
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n");
        assert!(all_text.contains("Hello ClearOffice PDF"), "extracted: {all_text:?}");
        assert_eq!(sanitize_pdf_text("A\x00\x0C\u{FFFC}B\r\nC"), "AB\nC");
    }
}
