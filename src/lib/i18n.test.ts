import { describe, expect, test } from "bun:test";
import {
  APP_ICON_COLOR_OPTIONS,
  buildAppIconSvgDataUri,
  normalizeAppIconColor,
} from "./appIcon";
import { getLocaleMessages, translate, type I18nKey } from "./i18n";
import { compileMessageQuery } from "./messageQuery";
import { formatPublishVariableTooltip } from "./publishVariables";

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{[A-Za-z0-9_]+\}/g) ?? [];
  return Array.from(new Set(matches)).sort();
}

describe("i18n completeness and interpolation", () => {
  test("en-US dictionary has no CJK characters and matches zh-CN placeholders", () => {
    const zh = getLocaleMessages("zh-CN");
    const en = getLocaleMessages("en-US");
    const keys = Object.keys(zh) as I18nKey[];

    expect(Object.keys(en).sort()).toEqual([...keys].sort());

    for (const key of keys) {
      const zhVal = zh[key];
      const enVal = en[key];
      expect(enVal.trim().length).toBeGreaterThan(0);
      expect(/[\u4e00-\u9fff]/.test(enVal)).toBe(false);
      expect(extractPlaceholders(enVal)).toEqual(extractPlaceholders(zhVal));
    }
  });

  test("interpolates parameters in both zh-CN and en-US", () => {
    expect(translate("zh-CN", "messages.dirAll", { count: 12 })).toBe("全部 12");
    expect(translate("en-US", "messages.dirAll", { count: 12 })).toBe("All 12");
    expect(translate("en-US", "templates.appliedToast", { name: "Demo" })).toBe(
      'Loaded template "Demo"',
    );
  });

  test("localizes dynamic variable hints and message query errors into English", () => {
    const enHints = formatPublishVariableTooltip("en-US");
    expect(/[\u4e00-\u9fff]/.test(enHints)).toBe(false);
    expect(enHints).toContain("{{seq}}");

    const invalidQuery = compileMessageQuery("$..", "jsonpath", "en-US");
    expect(invalidQuery.ok).toBe(false);
    expect(invalidQuery.error).toBeTruthy();
    expect(/[\u4e00-\u9fff]/.test(invalidQuery.error!)).toBe(false);
  });
});

describe("app icon presets and SVG generator", () => {
  test("normalizes known and unknown icon colors", () => {
    expect(normalizeAppIconColor("BLUE")).toBe("blue");
    expect(normalizeAppIconColor(" invalid ")).toBe("default");
    expect(normalizeAppIconColor(null)).toBe("default");
  });

  test("renders SVG data URIs containing matching preset colors", () => {
    for (const preset of APP_ICON_COLOR_OPTIONS) {
      const uri = buildAppIconSvgDataUri(preset.value);
      expect(uri.startsWith("data:image/svg+xml,")).toBe(true);
      const decoded = decodeURIComponent(uri.slice("data:image/svg+xml,".length));
      expect(decoded).toContain(preset.bg);
      expect(decoded).toContain(preset.border);
      expect(decoded).toContain(preset.fg);
    }
  });
});
