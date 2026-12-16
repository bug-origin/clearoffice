import { describe, expect, it } from "vitest";
import {
  formatFileSize,
  getCommonTargets,
  getDefaultTarget,
  getEditorExportFormats,
  getSupportedTargets,
  isEditableInClearOffice,
  normalizeConvertExt,
} from "./convert";

describe("format conversion matrix", () => {
  it("normalizes extensions and paths accurately", () => {
    expect(normalizeConvertExt("/Users/test/report.DOCX")).toBe("docx");
    expect(normalizeConvertExt("notes.markdown")).toBe("md");
    expect(normalizeConvertExt("page.HTM")).toBe("html");
    expect(normalizeConvertExt("archive.zip")).toBeNull();
  });

  it("returns valid target sets and smart defaults for every supported family", () => {
    expect(getDefaultTarget("report.docx")).toBe("pdf");
    expect(getDefaultTarget("notes.md")).toBe("docx");
    expect(getDefaultTarget("data.csv")).toBe("xlsx");
    expect(getDefaultTarget("payload.json")).toBe("xlsx");
    expect(getDefaultTarget("deck.pptx")).toBe("pdf");
    expect(getDefaultTarget("paper.pdf")).toBe("docx");

    expect(getSupportedTargets("docx")).toContain("pptx");
    expect(getSupportedTargets("pptx")).toContain("docx");
    expect(getSupportedTargets("xlsx")).toContain("json");
    expect(getSupportedTargets("json")).toContain("xlsx");
  });

  it("computes common batch targets cleanly", () => {
    expect(getCommonTargets(["docx", "xlsx", "pptx"])).toEqual(["pdf", "md", "html"]);
    expect(getCommonTargets(["csv", "json"])).toEqual(["xlsx", "pdf", "tsv", "md", "html"]);
    expect(getCommonTargets([])).toEqual([]);
  });

  it("identifies ClearOffice-editable outputs and editor export menus", () => {
    expect(isEditableInClearOffice("docx")).toBe(true);
    expect(isEditableInClearOffice("pptx")).toBe(true);
    expect(isEditableInClearOffice("pdf")).toBe(false);
    expect(isEditableInClearOffice("html")).toBe(false);
    expect(getEditorExportFormats("word")[0]).toBe("pdf");
    expect(getEditorExportFormats("sheet")).toContain("json");
    expect(getEditorExportFormats("slides")).toContain("docx");
  });

  it("formats file sizes cleanly", () => {
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(15360)).toBe("15.0 KB");
    expect(formatFileSize(2.5 * 1024 * 1024)).toBe("2.50 MB");
  });
});
