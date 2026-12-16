<p align="center">
  <img src="./public/icon.svg" width="88" height="88" alt="ClearOffice Logo" />
</p>

<h1 align="center">ClearOffice</h1>

<p align="center">
  <strong>~5 MB 极致轻量的开源 Word / Excel / PowerPoint 桌面办公套件（内置可执行 AI 副驾驶）</strong><br/>
  单客户端 · 独立多窗口 · 10 万行 Canvas 表格 · Rust 原生 OOXML 双向读写
</p>

<p align="center">
  <img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" />
  <img src="https://img.shields.io/badge/App%20Size-~5%20MB-10b981.svg" alt="App Size: ~5 MB" />
  <img src="https://img.shields.io/badge/Tauri%202-Rust%20%2B%20React%2019-f59e0b.svg" alt="Tauri 2 + React 19" />
</p>

---

传统办公套件动辄数 GB 安装包与高内存占用，而日常高频工作只需要**秒开、丝滑、够用的 `.docx` / `.xlsx` / `.pptx` 查看与编辑，以及真正能帮你改文档、算公式、出图、做演示的 AI 副驾驶**。

ClearOffice 基于 **Tauri 2 + React 19 + [Mason UI](https://github.com/bug-origin/mason-ui) + Motion + Rust 原生引擎** 从零构建，仅 ~5 MB 体积即可覆盖日常 Word / Excel / PPT 高频办公场景。

## 核心特性

### 1. 单客户端 · 多独立原生窗口 · 系统默认关联
- 每次新建或打开文档均派生独立原生窗口；重复打开同一文件自动聚焦已有窗口。
- 内置独立小型引导窗口与偏好设置窗口，支持一键安装到 `/Applications` 并设为系统 `.docx` / `.xlsx` / `.pptx` / `.csv` / `.md` 默认打开应用。

### 2. 三大轻量高性能编辑器
- **Word（`.docx` / `.md` / `.txt`）**
  - A4 纸面与宽屏流式视图、大纲侧栏、多级标题/字号（12–36px）/行距/页眉页脚、富文本样式与荧光高亮、可勾选待办清单（`☐`/`☑`）、完整表格行列编辑、本地/剪贴板/拖拽插图与缩放、`/` 斜杠命令、查找替换、打印与导出 PDF。
- **Excel（`.xlsx` / `.csv` / `.tsv`）**
  - **10 万行 Canvas 2D 虚拟网格**：稀疏前缀和索引（$O(\log K)$ 行列定位与命中测试）+ `requestAnimationFrame` 命令式渲染，滚动、拖选、列宽拖拽、自动填充与冻结首行全程丝滑。
  - **纯 TypeScript 预编译 AST 公式引擎**：内置 59 个高频函数（`SUM`, `AVERAGE`, `SUMIFS`, `COUNTIFS`, `AVERAGEIF`, `XLOOKUP`, `VLOOKUP`, `INDEX/MATCH`, `IF`, `IFS`, `IFERROR`, `IFNA`, `TEXTJOIN`, `DATEDIF` 等），支持跨工作表引用与响应式依赖图局部重算。
  - 支持行列增删、合并单元格、按列排序与筛选、`⌘F` 查找替换，以及零依赖纯 SVG 柱状图 / 折线图 / 饼图预览与 PNG 导出。
- **PowerPoint（`.pptx`）**
  - 左侧 `React.memo` 胶片缩略图栏 + 16:9 画布 + 演讲者备注栏；拖拽/缩放/旋转采用 GPU `translate3d` 合成零重渲染，松手一次提交；支持 `Shift` 多选与框选、6 向对齐、旋转手柄、跨页复制粘贴、6 种图形/表格/图片、不可变结构共享撤销栈、全屏放映模式（支持键盘翻页与演讲备注浮层）以及多页打印导出 PDF。

### 3. 内置可执行 AI 副驾驶（Copilot v2）
- **结构化多步可执行方案**：AI 回复不仅给出清晰分析，还生成带步骤预览的**可执行方案卡片**，一键落盘到文档/表格/幻灯片，**全部改动支持 `⌘Z` 撤销**。
  - **Word**：结构化大纲上下文、划选文本中英分词级 **Diff 对比预览**、全篇精准多点纠错、开头插入摘要与待办、一键结构化重写。
  - **Excel**：全表列统计画像 + 自动扫描 `#DIV/0!` / `#REF!` 等公式错误；支持按精确坐标批量写入动态公式、范围格式化与异常标红、一键新建汇总工作表、直接生成可视化图表与排序。
  - **PPT**：支持 6 种版式（含 `metrics` 大数字 KPI 指标卡）、原地优化当前页排版、一键统一整套视觉配色主题、批量写入全套演讲者备注。
- **4 种自由接入模式**（Rust 原生代理，密钥仅留本机）：
  1. **自动本地**：自动发现运行中的 Ollama / LM Studio（优先选用已加载显存模型）。
  2. **本地 / 局域网服务**：兼容 Ollama、LM Studio、vLLM 等。
  3. **本机 CLI Agent**：直接复用本机已登录的 **Claude Code / Codex / Antigravity (`agy`) / OpenCode / Gemini CLI** 或自定义 CLI（空目录沙箱隔离）。
  4. **自定义云端 API**：内置 OpenAI、Claude（原生协议）、Gemini、DeepSeek、OpenRouter 预设，支持一键拉取模型列表与流式测速诊断。

### 4. Rust 原生 OOXML 读写引擎
- 基于 `zip` + `quick-xml` 实现 `.docx` / `.xlsx` / `.pptx` 原生解析与打包，采用零临时分配 `std::fmt::Write` 写入与批量切片转义，通过全部往返读写单元测试。

## 技术栈

| 层级 | 选型 |
| :--- | :--- |
| 桌面容器 | Tauri 2 (Rust) |
| 前端 UI | React 19 + TypeScript + [Mason UI](https://github.com/bug-origin/mason-ui) + Motion + Tailwind CSS v4 |
| 文档 / 表格 / 演示内核 | 自研轻量富文本内核 + Canvas 2D 网格 & AST 公式引擎 + 16:9 演示舞台 |
| 格式解析 | Rust 原生 OOXML 引擎（`zip` + `quick-xml`） |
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
```

## 开源协议

[MIT License](./LICENSE)
