<p align="center">
  <img src="./public/icon.svg" width="88" height="88" alt="ClearOffice Logo" />
</p>

<h1 align="center">ClearOffice</h1>

<p align="center">
  <a href="./README.md">English</a> &nbsp;|&nbsp; <strong>简体中文</strong>
</p>

<p align="center">
  <strong>给非重度办公用户的 ~5 MB 开源轻量 Word / Excel / PowerPoint 套件</strong><br/>
  告别高价订阅与几个 GB 的巨型安装包 · 秒开原生多窗口 · 真正能直接干活的内置 AI 副驾驶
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
  <a href="https://github.com/bug-origin/clearoffice/releases/latest"><strong>下载最新正式版（macOS Apple Silicon · 已签名公证）</strong></a>
  &nbsp;·&nbsp;
  <a href="#界面预览">界面预览</a>
  &nbsp;·&nbsp;
  <a href="#高频办公场景覆盖度">功能覆盖度</a>
  &nbsp;·&nbsp;
  <a href="#内置-ai-副驾驶">AI 副驾驶</a>
</p>

---

## 界面预览

| Word 文档 · A4 纸面与 AI 校对 | Excel 表格 · 虚拟网格与动态公式 |
| :---: | :---: |
| ![ClearOffice Word](./docs/screenshots/zh/word.png) | ![ClearOffice Excel](./docs/screenshots/zh/excel.png) |
| **PPT 演示 · 16:9 舞台与 AI 排版** | **偏好设置 · 语言切换、外观与应用内更新** |
| ![ClearOffice PPT](./docs/screenshots/zh/slides.png) | ![ClearOffice Settings](./docs/screenshots/zh/settings.png) |

---

## 下载与安装

- **macOS（Apple Silicon）**：前往 [GitHub Releases 最新版本](https://github.com/bug-origin/clearoffice/releases/latest) 下载 `ClearOffice_*_aarch64.dmg`（仅 **~3.9 MB**，已通过 Apple Developer ID 签名与 Apple 公证），拖入「应用程序」即可直接打开。后续新版本支持在 **「偏好设置 → 通用 → 软件更新」** 中自动检测、校验签名并一键应用内升级；界面默认英文，可在 **「偏好设置 → 通用 → 语言」** 一键切换 **English / 简体中文**。
- **macOS Intel / Windows / Linux**：可克隆源码后运行 `pnpm install && pnpm tauri:build` 构建对应平台原生安装包。

---

## 为什么做 ClearOffice？

很多时候我们并不是重度财务、排版师或 PPT 设计师，但日常总避不开这些真实场景：打开别人发来的 `.docx` 合同/方案改几段话、看一份 `.xlsx` 报价表算几个汇总公式、或者临时改几页 `.pptx` 汇报材料。

为了这 80%–90% 的高频需求，传统办公软件往往带来三个痛点：

1. **订阅贵、限制多**：为了偶尔编辑一下文档，动辄按年续费会员，还要忍受弹窗与云盘绑定。
2. **安装包巨大、太吃资源**：动辄 2–4 GB 安装体积 + 常驻后台进程，打开一个小表格也要等好几秒。
3. **内置 AI 难用且封闭**：不仅要额外买 AI 订阅，还大多只是个浮在旁边的聊天框，改完还得自己来回复制粘贴。

**ClearOffice 的目标很明确**：不做大而全的重型巨无霸，专注把**日常高频的 80%–90% 办公场景**做到极致轻量、秒开丝滑、完全开源免费（MIT），并配上一个**真正能直接操作文档的 AI 副驾驶**。

| 对比维度 | 传统重型办公套件 | ClearOffice |
| :--- | :--- | :--- |
| 安装包体积 | 2 GB – 4 GB+ | **~5 MB** |
| 授权费用 | 按年付费订阅 / 广告会员 | **MIT 完全开源免费** |
| 启动与多文档 | 较慢、内存占用高 | **Rust 原生秒开、单客户端多独立窗口** |
| 系统集成 | 绑定全家桶更新器 | **一键设为 `.docx` / `.xlsx` / `.pptx` / `.csv` / `.md` 默认打开方式 + GitHub Releases 应用内静默签名更新** |
| 界面语言 | 往往需另下语言包 | **内置 English（默认）/ 简体中文，设置内即时切换** |
| AI 能力 | 需额外付费订阅，模型封闭 | **免费自选本地模型 / 本机 CLI Agent / 自带 API Key，结果一键落盘可撤销** |

---

## 高频办公场景覆盖度

ClearOffice 坚持**「高频场景做透，低频重度场景果断舍弃」**，换取极致的体积与流畅度：

| 套件模块 | 支持格式 | 日常高频场景覆盖度 | 已完整覆盖的核心能力 | 刻意不做（低频重度） |
| :--- | :--- | :---: | :--- | :--- |
| **Word 文档** | `.docx`<br/>`.md` `.txt` | **~90%** | A4 纸面与宽屏流式视图、大纲目录跳转、多级标题/字号（12–36px）/行距/打印页眉页脚、粗/斜/下划线/删除线/字色/高亮/对齐、有序/无序/可勾选待办清单（`☐`/`☑`）、完整表格行列增删、本地/剪贴板/拖拽插图与缩放、超链接、`/` 斜杠命令、查找替换、打印/导出 PDF | VBA 宏、邮件合并、复杂多栏分节排版、多人批注修订追踪 |
| **Excel 表格** | `.xlsx`<br/>`.csv` `.tsv` | **~90%** | 10 万行 Canvas 2D 虚拟网格（$O(\log K)$ 稀疏前缀和定位）、**59 个内置公式**（`SUM`/`AVERAGE`/`SUMIFS`/`COUNTIFS`/`AVERAGEIF`/`XLOOKUP`/`VLOOKUP`/`INDEX+MATCH`/`IF`/`IFERROR`/`IFNA`/`TEXTJOIN`/`DATEDIF` 等与跨表引用）、拖拽自动填充、行列增删、合并单元格、冻结首行、按列排序与筛选、数值/货币/百分比格式、`⌘F` 查找替换、多工作表、纯 SVG 柱/折/饼图预览与导出 PNG | VBA 宏、Power Query / Power Pivot、复杂动态透视表、外部数据库连接 |
| **PPT 演示** | `.pptx` | **~88%** | 左侧缩略图管理（新建/复制/换序/删除）、16:9 编辑舞台、文本框/6 种图形/表格/图片（支持粘贴与拖拽）、GPU `translate3d` 零重渲染拖拽/缩放/旋转、`Shift` 多选与框选、6 向对齐、图层顺序、跨页复制粘贴、主题背景、演讲者备注、全屏放映模式（键盘翻页 + 备注浮层）、多页打印导出 PDF | 复杂时间轴路径动画、3D 切换特效、音视频剪辑、SmartArt 专有编辑、母版编程 |
| **格式转换** | `.docx` `.xlsx` `.pptx` `.md` `.csv` `.tsv` `.json` `.html` `.txt` `.pdf` | **~95%** | 启动台纯本地批量拖拽转换工作台 + Word/Excel/PPT 顶栏一键「导出」；零体积原生分页矢量 PDF（A4 与 16:9 满页）、Markdown/Word 自动分页转 PPTX、JSON ↔ Excel/CSV 双向互转、PPTX 转 Word/Markdown 讲义，以及支持 macOS 原生 Apple Vision OCR 扫描件兜底的 PDF → DOCX/MD/TXT | 破解加密 PDF、CAD/EPS 专业矢量格式转换 |

---

## 内置 AI 副驾驶

按下 `⌘⇧A` 随时呼出。ClearOffice 的 AI 不只是聊两句给建议，而是**读懂整份文档/全表数据/整套幻灯片后，直接输出可检查、一键执行、且支持 `⌘Z` 撤销的多步操作方案**：

- **Word 智能写作与校对**
  - 自动携带文档大纲、表格结构与划选文本；
  - **全篇精准校对**：找出错别字、语病与术语不统一，列出精确 `原词 → 修正` 清单，一键批量替换；
  - **可视化 Diff 对比改写**：划选段落做润色/精简/翻译时，直接在侧栏展示红删绿增的逐词对比，确认后再应用；
  - **执行摘要与待办**：一键提炼核心结论 + 可勾选 `☐` 待办清单插入文档开头，或一键将杂乱草稿结构化重组。
- **Excel 数据分析与自动建模**
  - 自动扫描至多 2,000 行构建**全表列统计画像**，自动捕获 `#DIV/0!` / `#REF!` / `#NAME?` 等公式错误与精确坐标；
  - **一键执行动作**：按精确单元格坐标写入动态公式（绝不写死静态结果）、按范围设置货币/百分比格式与异常标红、一键新建带跨表公式的「汇总分析」工作表、直接生成并弹出柱状图 / 折线图 / 饼图、按列排序。
- **PPT 演示生成与视觉升级**
  - 支持 6 种高密度专业版式（含 `metrics` 大数字 KPI 指标卡、双栏对比、表格、封面与总结）；
  - **一键执行动作**：根据主题生成 6 页完整演示、**原地精简并升级当前页排版**、AI 一键统一全套幻灯片视觉配色主题、一次性为全部页面批量写入口语化演讲者备注。

### 4 种开放式模型接入（零绑定，密钥仅存本机）

| 接入模式 | 支持对象 | 适用人群 |
| :--- | :--- | :--- |
| **自动本地（默认）** | 自动探测本机运行中的 **Ollama** / **LM Studio** | 零配置、完全离线隐私 |
| **本地 / 局域网服务** | Ollama、LM Studio、vLLM、任意内网服务 | 局域网 GPU 共享 |
| **本机 CLI Agent** | **Claude Code (`claude`)、Codex (`codex`)、Antigravity (`agy`)、OpenCode、Gemini CLI** 及自定义 CLI | 直接复用本机已登录订阅，无需另买 API Key（空目录沙箱隔离） |
| **自定义云端 API** | OpenAI、Claude（原生协议）、Gemini、DeepSeek、OpenRouter 及任意兼容中转 | 自带 Key 按量付费，内置一键拉取模型与流式测速诊断 |

---

## 技术栈

| 层级 | 选型 |
| :--- | :--- |
| 桌面容器 | Tauri 2 (Rust) |
| 前端 UI | React 19 + TypeScript + [Mason UI](https://github.com/bug-origin/mason-ui) + Motion + Tailwind CSS v4 |
| 文档 / 表格 / 演示内核 | 自研轻量富文本内核 + Canvas 2D 虚拟网格 & 预编译 AST 公式引擎 + 16:9 演示舞台 |
| OOXML 格式引擎 | Rust 原生读写（`zip` + `quick-xml`，零临时分配 `std::fmt::Write` 序列化） |
| AI 代理 | Rust `reqwest` SSE 流式引擎 + 本机 CLI Agent 沙箱适配器 |

## 本地开发与构建

前置环境：Node.js 20+、`pnpm`、Rust 工具链（`rustc` / `cargo`）。

```bash
# 安装依赖
pnpm install

# 启动 Tauri 桌面端开发模式
pnpm tauri:dev

# 运行前端单测、性能基准测试与 Rust OOXML 往返测试
pnpm test
cd src-tauri && cargo test

# 构建生产安装包（macOS .app / .dmg，Windows .msi / .exe，Linux .AppImage / .deb）
pnpm tauri:build

# 或构建带 Apple 签名公证与 Tauri 应用内更新清单（latest.json）的 macOS 发布包
APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)" \
APPLE_NOTARY_PROFILE="your-notary-profile" \
./scripts/release.sh
```

## 开源协议

[MIT License](./LICENSE)
