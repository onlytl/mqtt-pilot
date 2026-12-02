import { describe, expect, test } from "bun:test";
import { extractInlinePreview, sliceLines, tokenizeJson } from "./jsonHighlight";
import { resolveMessageFontCss, resolveUiFontCss } from "./settings";

describe("tokenizeJson", () => {
  test("distinguishes keys, strings, numbers, booleans, null, and punctuation", () => {
    const input = '{\n  "device": "sensor-1",\n  "temp": -23.5,\n  "ok": true,\n  "err": null\n}';
    const tokens = tokenizeJson(input);

    expect(tokens.find((t) => t.text === '"device"')?.type).toBe("key");
    expect(tokens.find((t) => t.text === '"sensor-1"')?.type).toBe("string");
    expect(tokens.find((t) => t.text === "-23.5")?.type).toBe("number");
    expect(tokens.find((t) => t.text === "true")?.type).toBe("boolean");
    expect(tokens.find((t) => t.text === "null")?.type).toBe("null");
    expect(tokens.some((t) => t.type === "punct" && t.text === ":")).toBe(true);
    expect(tokens.map((t) => t.text).join("")).toBe(input);
  });

  test("handles escaped quotes inside strings cleanly", () => {
    const input = '{"msg": "hello \\"world\\""}';
    const tokens = tokenizeJson(input);
    expect(tokens.find((t) => t.type === "key")?.text).toBe('"msg"');
    expect(tokens.find((t) => t.type === "string")?.text).toBe('"hello \\"world\\""');
  });
});

describe("sliceLines", () => {
  test("slices multi-line strings and reports total line count", () => {
    const text = Array.from({ length: 20 }, (_, i) => `line-${i + 1}`).join("\n");
    const sliced = sliceLines(text, 5);
    expect(sliced.clipped).toBe(true);
    expect(sliced.totalLines).toBe(20);
    expect(sliced.text.split("\n")).toHaveLength(5);
    expect(sliced.text).toBe("line-1\nline-2\nline-3\nline-4\nline-5");
  });

  test("preserves strings within maxLines without clipping", () => {
    const text = "a\nb\nc";
    const sliced = sliceLines(text, 5);
    expect(sliced.clipped).toBe(false);
    expect(sliced.totalLines).toBe(3);
    expect(sliced.text).toBe(text);
  });
});

describe("extractInlinePreview", () => {
  test("collapses whitespace and truncates long payloads in O(1)", () => {
    const payload = '{\n  "timestamp": 1796200150,\n  "items": [1, 2, 3]\n}';
    expect(extractInlinePreview(payload, 140)).toBe('{ "timestamp": 1796200150, "items": [1, 2, 3] }');

    const huge = "x".repeat(500);
    const preview = extractInlinePreview(huge, 24);
    expect(preview).toBe(`${"x".repeat(24)}…`);
  });
});

describe("font CSS resolvers", () => {
  test("do not emit circular var(--font-family-*) references", () => {
    const uiDefault = resolveUiFontCss("");
    const uiCustom = resolveUiFontCss("Microsoft YaHei UI");
    const msgDefault = resolveMessageFontCss("");
    const msgCustom = resolveMessageFontCss("JetBrains Mono");

    expect(uiDefault.includes("var(--font-family-")).toBe(false);
    expect(uiCustom.startsWith('"Microsoft YaHei UI", ')).toBe(true);
    expect(uiCustom.includes("var(--font-family-")).toBe(false);

    expect(msgDefault.includes("var(--font-family-")).toBe(false);
    expect(msgCustom.startsWith('"JetBrains Mono", ')).toBe(true);
    expect(msgCustom.includes("var(--font-family-")).toBe(false);
  });
});
