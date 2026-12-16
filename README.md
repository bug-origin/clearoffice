<p align="center">
  <img src="./public/icon.svg" width="88" height="88" alt="ClearOffice Logo" />
</p>

<h1 align="center">ClearOffice</h1>

<p align="center">
  <strong>English</strong> &nbsp;|&nbsp; <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <strong>An open-source ~5 MB lightweight Word, Excel, and PowerPoint suite for everyday users</strong><br/>
  No recurring subscriptions or multi-gigabyte installers · Instant native multi-window editing · Built-in AI Copilot that actually modifies your files
</p>

<p align="center">
  <a href="https://github.com/bug-origin/clearoffice/releases/latest">
    <img src="https://img.shields.io/github/v/release/bug-origin/clearoffice?color=10b981&label=Download" alt="Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/macOS-Apple%20Notarized-111827.svg" alt="macOS Apple Notarized" />
  <img src="https://img.shields.io/badge/DMG-~3.9%20MB-0ea5e9.svg" alt="DMG Size: ~3.9 MB" />
  <img src="https://img.shields.io/badge/Coverage-~90%25%20Daily%20Use-2563eb.svg" alt="Daily Use Coverage: ~90%" />
  <img src="https://img.shields.io/badge/License-MIT-6366f1.svg" alt="License: MIT" />
</p>

<p align="center">
  <a href="https://github.com/bug-origin/clearoffice/releases/latest"><strong>Download Latest Release (macOS Apple Silicon · Signed &amp; Notarized)</strong></a>
  &nbsp;·&nbsp;
  <a href="#screenshots">Screenshots</a>
  &nbsp;·&nbsp;
  <a href="#everyday-office-coverage">Feature Coverage</a>
  &nbsp;·&nbsp;
  <a href="#built-in-ai-copilot">AI Copilot</a>
</p>

---

## Screenshots

| Word · A4 Paper View &amp; AI Proofreading | Excel · Virtual Grid &amp; Live Formulas |
| :---: | :---: |
| ![ClearOffice Word](./docs/screenshots/word.png) | ![ClearOffice Excel](./docs/screenshots/excel.png) |
| **PowerPoint · 16:9 Stage &amp; AI Layouts** | **Settings · Language, Theme &amp; In-App Updates** |
| ![ClearOffice PowerPoint](./docs/screenshots/slides.png) | ![ClearOffice Settings](./docs/screenshots/settings.png) |

---

## Download &amp; Install

- **macOS (Apple Silicon)**: Grab `ClearOffice_*_aarch64.dmg` from [GitHub Releases](https://github.com/bug-origin/clearoffice/releases/latest) (only **~3.9 MB**, signed with Apple Developer ID and notarized by Apple), drag it into `Applications`, and open it right away. Future releases check, verify signatures, and upgrade in-app under **Settings → General → Software Update**. English is the default UI language, and you can switch between **English** and **简体中文** anytime in **Settings → General → Language**.
- **macOS Intel / Windows / Linux**: Clone the repository and run `pnpm install && pnpm tauri:build` to build a native installer for your platform.

---

## Why ClearOffice?

Most people are not full-time financial modelers, typesetters, or slide designers — yet everyday work still asks you to tweak a `.docx` contract or spec, inspect an `.xlsx` quote with a few totals, or polish a `.pptx` update before a meeting.

For that 80%–90% of everyday work, traditional office suites come with three frustrating trade-offs:

1. **Costly subscriptions and nagware**: Paying annually just to open and edit documents occasionally, bundled with upsells and forced cloud accounts.
2. **Massive footprint and slow startup**: 2–4 GB installs plus persistent background daemons that take seconds just to open a small spreadsheet.
3. **Closed, copy-paste AI add-ons**: Locked behind another paid tier and usually stuck as a passive sidebar chat that still forces you to copy and paste every change manually.

**ClearOffice takes a focused path**: instead of chasing every enterprise edge case, it nails **80%–90% of everyday office workflows** in an ultra-light, instant, MIT-licensed native app — paired with an **executable AI Copilot** that can inspect and edit documents directly.

| Dimension | Traditional Office Suites | ClearOffice |
| :--- | :--- | :--- |
| Installer size | 2 GB – 4 GB+ | **~5 MB** |
| Licensing | Annual subscription / ad-supported | **100% open source (MIT)** |
| Startup &amp; windows | Heavy RAM usage, slow launch | **Instant Rust native startup, one app with standalone document windows** |
| OS integration | Heavy suite-wide updaters | **One-click default app setup for `.docx` / `.xlsx` / `.pptx` / `.csv` / `.md` + signed in-app updates via GitHub Releases** |
| UI language | Often separate language packs | **Built-in English (default) &amp; Simplified Chinese with instant switching** |
| AI integration | Extra subscription, locked models | **Bring your own local models, local CLI agents, or cloud API keys — direct one-click actions with full `⌘Z` undo** |

---

## Everyday Office Coverage

ClearOffice intentionally focuses on **high-frequency daily tasks** and skips heavy enterprise bloat to stay tiny and fast:

| App | Formats | Daily Use Coverage | Covered Core Capabilities | Intentionally Out of Scope |
| :--- | :--- | :---: | :--- | :--- |
| **Word** | `.docx`<br/>`.md` `.txt` | **~90%** | A4 paper &amp; wide flow views, live document outline, headings/font sizes (12–36px)/line height/print headers &amp; footers, bold/italic/underline/strike/colors/highlights/alignment, ordered/unordered/checkable task lists (`☐`/`☑`), table row/column editing, local/clipboard/drag-drop images with resizing, hyperlinks, `/` slash commands, find &amp; replace, print/export PDF | VBA macros, mail merge, complex multi-column sections, multi-user track changes |
| **Excel** | `.xlsx`<br/>`.csv` `.tsv` | **~90%** | 100k-row Canvas 2D virtual grid ($O(\log K)$ sparse prefix-sum indexing), **59 built-in formulas** (`SUM`/`AVERAGE`/`SUMIFS`/`COUNTIFS`/`AVERAGEIF`/`XLOOKUP`/`VLOOKUP`/`INDEX+MATCH`/`IF`/`IFERROR`/`IFNA`/`TEXTJOIN`/`DATEDIF` + cross-sheet refs), drag autofill, row/column insert &amp; delete, merged cells, freeze top row, column sort &amp; filter, number/currency/percent formats, `⌘F` find &amp; replace, multi-sheet tabs, pure SVG bar/line/pie charts with PNG export | VBA macros, Power Query / Power Pivot, complex dynamic pivot tables, external DB connections |
| **PowerPoint** | `.pptx` | **~88%** | Left slide filmstrip (add/duplicate/reorder/delete), 16:9 stage, text boxes/6 shapes/tables/images (paste &amp; drag-drop), GPU `translate3d` zero-rerender drag/resize/rotate, `Shift` multi-select &amp; marquee selection, 6-way alignment, layer order, cross-slide copy/paste, theme backgrounds, speaker notes, fullscreen presentation mode (keyboard nav + notes overlay), multi-slide print/export PDF | Complex timeline path animations, 3D transitions, audio/video editing, proprietary SmartArt editing, master-slide scripting |
| **Format Converter** | `.docx` `.xlsx` `.pptx` `.md` `.csv` `.tsv` `.json` `.html` `.txt` `.pdf` | **~95%** | Offline batch drag-and-drop converter in Launcher + one-click **Export** menu in Word/Excel/PPT; zero-bloat native paginated PDF export (A4 &amp; 16:9 slides), Markdown/Word → PPTX auto-pagination, JSON ↔ Excel/CSV, PPTX → Word/Markdown handouts, and PDF → DOCX/MD/TXT with automatic macOS Apple Vision OCR fallback for scanned PDFs | Password-cracking encrypted PDFs, complex vector CAD/EPS conversions |

---

## Built-in AI Copilot

Press `⌘⇧A` anywhere to open the Copilot sidebar. Rather than giving generic chat advice, ClearOffice reads your full document, spreadsheet statistics, or slide deck and outputs **inspectable, one-click action plans with full `⌘Z` undo**:

- **Word Writing &amp; Proofreading**
  - Automatically reads headings, tables, and your active text selection.
  - **Full-document proofreading**: Surfaces typos, awkward phrasing, and inconsistent terminology as exact `Original → Replacement` pairs with one-click batch apply.
  - **Visual diff rewrites**: Polishing, shortening, or translating selected paragraphs shows an inline word-by-word red/green diff before applying.
  - **Executive summary &amp; action items**: Extracts key takeaways plus checkable `☐` tasks at the top of the document, or restructures messy notes into clean sections.
- **Excel Analysis &amp; Automated Modeling**
  - Scans up to 2,000 rows to build **per-column statistical profiles** and automatically flags formula errors (`#DIV/0!`, `#REF!`, `#NAME?`) with exact cell coordinates.
  - **Executable actions**: Writes live formulas to exact cells (never hardcoded numbers), applies currency/percentage formatting and anomaly highlights by range, creates a new cross-sheet summary tab, generates SVG bar/line/pie charts, and sorts columns.
- **PowerPoint Deck Generation &amp; Visual Upgrade**
  - Supports 6 high-density layouts (`cover`, `bullets`, `two_col`, `metrics` KPI cards, `table`, `closing`).
  - **Executable actions**: Generates a 6-slide presentation from a topic, **tightens and upgrades the current slide layout in place**, applies a unified color palette across the whole deck, and batch-writes natural speaker notes for every slide.

### 4 Open Model Backends (Zero Lock-In, Keys Stay Local)

| Backend Mode | Supported Providers | Best For |
| :--- | :--- | :--- |
| **Auto Local (Default)** | Auto-detects running **Ollama** or **LM Studio** on your machine | Zero setup, 100% offline privacy |
| **Local / LAN Server** | Ollama, LM Studio, vLLM, or any OpenAI-compatible LAN server | Shared local GPU workstation |
| **Local CLI Agents** | **Claude Code (`claude`), Codex (`codex`), Antigravity (`agy`), OpenCode, Gemini CLI**, or any custom CLI | Reuse existing CLI logins without buying extra API keys (sandboxed in an empty temp dir) |
| **Custom Cloud API** | OpenAI, Anthropic Claude (native protocol), Gemini, DeepSeek, OpenRouter, or compatible proxies | Bring your own API key with built-in model fetch &amp; streaming diagnostics |

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| Desktop shell | Tauri 2 (Rust) |
| Frontend UI | React 19 + TypeScript + [Mason UI](https://github.com/bug-origin/mason-ui) + Motion + Tailwind CSS v4 |
| Document / Sheet / Slides engines | Custom lightweight rich-text engine + Canvas 2D virtual grid &amp; compiled AST formula engine + 16:9 slide stage |
| OOXML engine | Native Rust read/write (`zip` + `quick-xml`, zero-temp-allocation `std::fmt::Write` serialization) |
| AI runtime | Rust `reqwest` SSE streaming proxy + sandboxed local CLI agent adapter |

## Local Development &amp; Build

Prerequisites: Node.js 20+, `pnpm`, and the Rust toolchain (`rustc` / `cargo`).

```bash
# Install dependencies
pnpm install

# Launch Tauri desktop dev mode
pnpm tauri:dev

# Run frontend unit tests, performance benchmarks, and Rust OOXML roundtrip tests
pnpm test
cd src-tauri && cargo test

# Build a production installer (macOS .app / .dmg, Windows .msi / .exe, Linux .AppImage / .deb)
pnpm tauri:build

# Or build an Apple-signed, notarized macOS release with Tauri in-app update manifest (latest.json)
APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)" \
APPLE_NOTARY_PROFILE="your-notary-profile" \
./scripts/release.sh
```

## License

[MIT License](./LICENSE)
