import type { DocKind } from "@/types/app";

export type ConvertFormatId =
  | "pdf"
  | "docx"
  | "md"
  | "html"
  | "txt"
  | "pptx"
  | "xlsx"
  | "csv"
  | "tsv"
  | "json";

export interface FormatMeta {
  id: ConvertFormatId;
  badge: string;
  ext: string;
  tint: string;
  family: "doc" | "sheet" | "slides" | "pdf";
}

export const CONVERT_FORMAT_META: Record<ConvertFormatId, FormatMeta> = {
  pdf: { id: "pdf", badge: "PDF", ext: "pdf", tint: "text-mason-rose", family: "pdf" },
  docx: { id: "docx", badge: "DOCX", ext: "docx", tint: "text-mason-blue", family: "doc" },
  md: { id: "md", badge: "MD", ext: "md", tint: "text-mason-ink", family: "doc" },
  html: { id: "html", badge: "HTML", ext: "html", tint: "text-mason-amber", family: "doc" },
  txt: { id: "txt", badge: "TXT", ext: "txt", tint: "text-mason-muted", family: "doc" },
  pptx: { id: "pptx", badge: "PPTX", ext: "pptx", tint: "text-slides", family: "slides" },
  xlsx: { id: "xlsx", badge: "XLSX", ext: "xlsx", tint: "text-mason-emerald", family: "sheet" },
  csv: { id: "csv", badge: "CSV", ext: "csv", tint: "text-mason-emerald", family: "sheet" },
  tsv: { id: "tsv", badge: "TSV", ext: "tsv", tint: "text-mason-emerald", family: "sheet" },
  json: { id: "json", badge: "JSON", ext: "json", tint: "text-mason-amber", family: "sheet" },
};

export const ALL_CONVERTIBLE_SOURCE_EXTS: readonly string[] = [
  "docx",
  "md",
  "markdown",
  "txt",
  "html",
  "htm",
  "pdf",
  "xlsx",
  "csv",
  "tsv",
  "json",
  "pptx",
];

const TARGET_MATRIX: Record<ConvertFormatId, readonly ConvertFormatId[]> = {
  docx: ["pdf", "md", "html", "pptx", "txt"],
  md: ["docx", "pdf", "html", "pptx", "txt"],
  txt: ["docx", "md", "pdf", "html"],
  html: ["docx", "md", "pdf", "txt"],
  pdf: ["docx", "md", "txt"],
  xlsx: ["pdf", "csv", "tsv", "json", "md", "html", "docx"],
  csv: ["xlsx", "pdf", "tsv", "json", "md", "html", "docx"],
  tsv: ["xlsx", "pdf", "csv", "json", "md", "html", "docx"],
  json: ["xlsx", "csv", "tsv", "md", "html", "pdf"],
  pptx: ["pdf", "docx", "md", "html", "txt"],
};

const DEFAULT_TARGET: Record<ConvertFormatId, ConvertFormatId> = {
  docx: "pdf",
  md: "docx",
  txt: "docx",
  html: "docx",
  pdf: "docx",
  xlsx: "pdf",
  csv: "xlsx",
  tsv: "xlsx",
  json: "xlsx",
  pptx: "pdf",
};

const EDITOR_EXPORTS: Record<DocKind, readonly ConvertFormatId[]> = {
  word: ["pdf", "docx", "md", "html", "pptx", "txt"],
  sheet: ["pdf", "xlsx", "csv", "tsv", "json", "md", "html", "docx"],
  slides: ["pdf", "pptx", "docx", "md", "html", "txt"],
};

const CLEAROFFICE_EDITABLE_EXTS = new Set(["docx", "md", "txt", "xlsx", "csv", "tsv", "pptx"]);

export function normalizeConvertExt(pathOrExt: string): ConvertFormatId | null {
  const trimmed = pathOrExt.trim();
  const raw = trimmed.includes(".")
    ? trimmed.slice(trimmed.lastIndexOf(".") + 1).toLowerCase()
    : trimmed.toLowerCase();
  const mapped = raw === "markdown" ? "md" : raw === "htm" ? "html" : raw;
  return mapped in TARGET_MATRIX ? (mapped as ConvertFormatId) : null;
}

export function getSupportedTargets(pathOrExt: string): readonly ConvertFormatId[] {
  const ext = normalizeConvertExt(pathOrExt);
  return ext ? TARGET_MATRIX[ext] : [];
}

export function getDefaultTarget(pathOrExt: string): ConvertFormatId | null {
  const ext = normalizeConvertExt(pathOrExt);
  return ext ? DEFAULT_TARGET[ext] : null;
}

export function getCommonTargets(sourceExts: string[]): ConvertFormatId[] {
  if (sourceExts.length === 0) return [];
  const sets = sourceExts.map((s) => new Set(getSupportedTargets(s)));
  const first = getSupportedTargets(sourceExts[0]);
  return first.filter((fmt) => sets.every((set) => set.has(fmt)));
}

export function getEditorExportFormats(kind: DocKind): readonly ConvertFormatId[] {
  return EDITOR_EXPORTS[kind];
}

export function isEditableInClearOffice(ext: string): boolean {
  const norm = normalizeConvertExt(ext);
  return norm ? CLEAROFFICE_EDITABLE_EXTS.has(norm) : false;
}

export function fileBaseName(path: string): string {
  const parts = path.split(/[/\\]/);
  return parts[parts.length - 1] || path;
}

export function fileStem(path: string): string {
  const base = fileBaseName(path);
  const idx = base.lastIndexOf(".");
  return idx > 0 ? base.slice(0, idx) : base;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
