import { describe, expect, test } from "bun:test";
import { hasPublishVariables, renderPublishTemplateText } from "./publishVariables";

describe("publishVariables", () => {
  test("passes through text without placeholders unchanged", () => {
    const plain = '{"device":"plc-01","ok":true}';
    expect(hasPublishVariables(plain)).toBe(false);
    expect(renderPublishTemplateText(plain, { seq: 5, nowMs: 1_796_200_000_456 })).toBe(plain);
  });

  test("expands seq, timestamps, isoTime, uuid, randomInt, and randomFloat tokens", () => {
    const template =
      '{"seq":{{seq}},"ts":{{timestamp}},"ms":{{timestampMs}},"iso":"{{isoTime}}","id":"{{uuid}}","vw":{{randomInt(200,250)}},"temp":{{randomFloat(30,20,1)}}}';
    expect(hasPublishVariables(template)).toBe(true);

    const out = renderPublishTemplateText(template, { seq: 12, nowMs: 1_796_200_000_456 });
    const parsed = JSON.parse(out) as {
      seq: number;
      ts: number;
      ms: number;
      iso: string;
      id: string;
      vw: number;
      temp: number;
    };

    expect(parsed.seq).toBe(12);
    expect(parsed.ts).toBe(1_796_200_000);
    expect(parsed.ms).toBe(1_796_200_000_456);
    expect(parsed.iso).toBe(new Date(1_796_200_000_456).toISOString());
    expect(parsed.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(Number.isInteger(parsed.vw)).toBe(true);
    expect(parsed.vw).toBeGreaterThanOrEqual(200);
    expect(parsed.vw).toBeLessThanOrEqual(250);
    expect(parsed.temp).toBeGreaterThanOrEqual(20);
    expect(parsed.temp).toBeLessThanOrEqual(30);
  });

  test("preserves unknown placeholders verbatim", () => {
    const raw = '{"custom":{{unknownToken}},"bad":{{randomInt(foo,bar)}}}';
    expect(renderPublishTemplateText(raw, { seq: 1 })).toBe(raw);
  });
});
