import { describe, expect, it } from "vitest";
import { enMessages } from "./en";
import { zhMessages } from "./zh";
import { localeTag, normalizeLanguage, tr } from "./index";

describe("i18n catalogs", () => {
  it("defaults to English and normalizes language codes", () => {
    expect(normalizeLanguage(undefined)).toBe("en");
    expect(normalizeLanguage("en")).toBe("en");
    expect(normalizeLanguage("en-US")).toBe("en");
    expect(normalizeLanguage("zh")).toBe("zh");
    expect(normalizeLanguage("zh-CN")).toBe("zh");
    expect(localeTag("en")).toBe("en-US");
    expect(localeTag("zh")).toBe("zh-CN");
  });

  it("keeps complete key parity and non-empty strings across en and zh catalogs", () => {
    const enKeys = Object.keys(enMessages).sort();
    const zhKeys = Object.keys(zhMessages).sort();
    expect(zhKeys).toEqual(enKeys);
    for (const k of enKeys) {
      expect(enMessages[k as keyof typeof enMessages].trim().length).toBeGreaterThan(0);
      expect(zhMessages[k as keyof typeof zhMessages].trim().length).toBeGreaterThan(0);
    }
  });

  it("interpolates placeholder parameters cleanly", () => {
    expect(tr("en", "launcher.newVersion", { version: "0.3.0" })).toBe("New v0.3.0");
    expect(tr("zh", "launcher.newVersion", { version: "0.3.0" })).toContain("0.3.0");
  });
});
