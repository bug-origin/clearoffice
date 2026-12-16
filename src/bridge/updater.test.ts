import { describe, expect, it } from "vitest";
import { computeDownloadPercent, formatBytes, formatReleaseDate, formatUpdaterError, summarizeReleaseNotes } from "./updater";

describe("updater helpers", () => {
  it("formats byte sizes cleanly", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(4_272_375)).toBe("4.07 MB");
  });

  it("computes clamped download percentage", () => {
    expect(computeDownloadPercent(0, null)).toBeNull();
    expect(computeDownloadPercent(0, 0)).toBeNull();
    expect(computeDownloadPercent(50, 200)).toBe(25);
    expect(computeDownloadPercent(250, 200)).toBe(100);
  });

  it("formats release dates and strips markdown heading markers", () => {
    expect(formatReleaseDate("2026-12-16T08:05:00Z")).toBe("2026-12-16");
    expect(formatReleaseDate("not-a-date")).toBeUndefined();
    expect(summarizeReleaseNotes("## ClearOffice v0.2.0\n\n- In-app updates\n- Apple notarization")).toBe(
      "ClearOffice v0.2.0\n- In-app updates\n- Apple notarization",
    );
  });

  it("maps raw updater failures to user-friendly messages in English and Chinese", () => {
    expect(formatUpdaterError(new Error("signature verification failed"), "en")).toContain("Signature verification failed");
    expect(formatUpdaterError(new Error("request timed out"), "en")).toContain("Timed out");
    expect(formatUpdaterError(new Error("status 404 Not Found"), "en")).toContain("latest.json");
    expect(formatUpdaterError(new Error("permission denied on /Applications"), "en")).toContain("read-only");
    expect(formatUpdaterError(new Error("signature verification failed"), "zh")).not.toBe(
      formatUpdaterError(new Error("signature verification failed"), "en")
    );
  });
});
