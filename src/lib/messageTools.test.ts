import { describe, expect, test } from "bun:test";
import { computeMessageFieldDiff, formatDiffValue, formatNumericDelta } from "./messageDiff";
import { buildMessageExportFilename, serializeMessagesToCsv, serializeMessagesToJson } from "./messageExport";
import { compileMessageQuery, matchesTimeRange } from "./messageQuery";
import type { MqttMessage } from "./types";

function makeMsg(overrides: Partial<MqttMessage> = {}): MqttMessage {
  return {
    id: "m-1",
    connectionId: 101,
    topic: "xkjn_heat/365702032445AAAC/data",
    payload: JSON.stringify({
      rssi: -69,
      sn: "365702032445AAAC",
      devices: [
        {
          deviceId: "Smart_PLC",
          deviceState: 1,
          deviceData: {
            VW4000: 256,
            VW4012: 1280,
            VD4148: 54.58,
          },
        },
      ],
    }),
    direction: "received",
    qos: 0,
    retained: false,
    timestampMs: 1_796_200_000_000,
    ...overrides,
  };
}

describe("compileMessageQuery", () => {
  const plcMsg = makeMsg();
  const otherMsg = makeMsg({
    id: "m-2",
    topic: "alerts/power",
    payload: "VOLTAGE_SAG",
  });

  test("handles text mode case-insensitively across topic and payload", () => {
    const q = compileMessageQuery("smart_plc", "text");
    expect(q.ok).toBe(true);
    expect(q.isActive).toBe(true);
    expect(q.match(plcMsg)).toBe(true);
    expect(q.match(otherMsg)).toBe(false);
  });

  test("handles regex mode with raw patterns, slash flags, and invalid syntax", () => {
    const q1 = compileMessageQuery("VW40(12|14)", "regex");
    expect(q1.ok).toBe(true);
    expect(q1.match(plcMsg)).toBe(true);
    expect(q1.match(otherMsg)).toBe(false);

    const q2 = compileMessageQuery("/^alerts\\/power$/i", "regex");
    expect(q2.ok).toBe(true);
    expect(q2.match(otherMsg)).toBe(true);

    const bad = compileMessageQuery("[unclosed(", "regex");
    expect(bad.ok).toBe(false);
    expect(bad.error).toBeTruthy();
  });

  test("handles jsonpath existence, nested wildcards, recursive descent, filters, and comparisons", () => {
    expect(compileMessageQuery("$.devices[0].deviceData.VW4012", "jsonpath").match(plcMsg)).toBe(true);
    expect(compileMessageQuery("$..VW4012 == 1280", "jsonpath").match(plcMsg)).toBe(true);
    expect(compileMessageQuery("$..VW4012 > 2000", "jsonpath").match(plcMsg)).toBe(false);
    expect(compileMessageQuery("$.rssi < -60", "jsonpath").match(plcMsg)).toBe(true);
    expect(
      compileMessageQuery("$.devices[?(@.deviceId=='Smart_PLC')].deviceData.VW4000 == 256", "jsonpath").match(
        plcMsg,
      ),
    ).toBe(true);
    expect(compileMessageQuery("$.sn ~= /^3657/", "jsonpath").match(plcMsg)).toBe(true);
    expect(compileMessageQuery("$..VW4012 == 1280", "jsonpath").match(otherMsg)).toBe(false);

    const badPath = compileMessageQuery("$.devices[", "jsonpath");
    expect(badPath.ok).toBe(false);
    expect(badPath.error).toBeTruthy();
  });
});

describe("matchesTimeRange", () => {
  const now = 1_796_200_000_000;

  test("filters relative presets and custom inclusive bounds", () => {
    expect(matchesTimeRange(now - 2 * 60_000, { preset: "5m", startMs: null, endMs: null }, now)).toBe(true);
    expect(matchesTimeRange(now - 6 * 60_000, { preset: "5m", startMs: null, endMs: null }, now)).toBe(false);
    expect(matchesTimeRange(now - 50 * 60_000, { preset: "1h", startMs: null, endMs: null }, now)).toBe(true);

    const custom = { preset: "custom" as const, startMs: now - 10_000, endMs: now };
    expect(matchesTimeRange(now - 10_000, custom, now)).toBe(true);
    expect(matchesTimeRange(now - 10_001, custom, now)).toBe(false);
    expect(matchesTimeRange(now + 1, custom, now)).toBe(false);
  });
});

describe("messageExport helpers", () => {
  test("exports formatted JSON and UTF-8 BOM RFC-4180 CSV", () => {
    const msgs: MqttMessage[] = [
      makeMsg({ id: "1", topic: "plc/line-a", payload: '{"VW4012":1280,"msg":"hello, world"}' }),
      makeMsg({ id: "2", topic: "plain/text", payload: 'line1\n"quoted"', direction: "published", retained: true }),
    ];

    const jsonOut = JSON.parse(serializeMessagesToJson(msgs, { connectionName: "Broker", scopeLabel: "全部主题" }));
    expect(jsonOut.count).toBe(2);
    expect(jsonOut.connectionName).toBe("Broker");
    expect(jsonOut.messages[0].payloadJson).toEqual({ VW4012: 1280, msg: "hello, world" });
    expect(jsonOut.messages[1].payloadJson).toBeUndefined();

    const csvOut = serializeMessagesToCsv(msgs);
    expect(csvOut.startsWith("\uFEFFtimestamp,timestampMs,direction,topic,qos,retained,sizeBytes,payload")).toBe(true);
    expect(csvOut).toContain('"{""VW4012"":1280,""msg"":""hello, world""}"');
    expect(csvOut).toContain('"line1\n""quoted"""');

    const filename = buildMessageExportFilename("Prod Broker / 01", "csv", new Date(2026, 11, 3, 9, 5, 4));
    expect(filename).toBe("Prod-Broker-01-messages-20261203-090504.csv");
  });
});

describe("computeMessageFieldDiff", () => {
  test("detects changed PLC registers, numeric deltas, added and removed fields", () => {
    const before = JSON.stringify({
      rssi: -71,
      devices: [
        {
          deviceId: "Smart_PLC",
          deviceData: { VW4000: 256, VW4012: 1280, VD4148: 54.5, LEGACY: 1 },
        },
      ],
    });
    const after = JSON.stringify({
      rssi: -68,
      devices: [
        {
          deviceId: "Smart_PLC",
          deviceData: { VW4000: 256, VW4012: 1536, VD4148: 52.25, NEW_REG: 99 },
        },
      ],
    });

    const diff = computeMessageFieldDiff(before, after);
    expect(diff.mode).toBe("json");
    if (diff.mode !== "json") return;

    expect(diff.unchangedCount).toBe(2); // deviceId + VW4000
    expect(diff.entries.map((e) => `${e.kind}:${e.path}`)).toEqual([
      "changed:devices[0].deviceData.VD4148",
      "changed:devices[0].deviceData.VW4012",
      "changed:rssi",
      "added:devices[0].deviceData.NEW_REG",
      "removed:devices[0].deviceData.LEGACY",
    ]);

    const vw4012 = diff.entries.find((e) => e.leafKey === "VW4012");
    expect(vw4012?.numericDelta).toBe(256);
    expect(formatNumericDelta(256)).toBe("+256");
    expect(formatDiffValue("abc")).toBe('"abc"');

    const vd4148 = diff.entries.find((e) => e.leafKey === "VD4148");
    expect(vd4148?.numericDelta).toBe(-2.25);
    expect(formatNumericDelta(-2.25)).toBe("-2.25");
  });

  test("falls back to text mode when either payload is non-JSON", () => {
    const diff = computeMessageFieldDiff("raw-1", "raw-2");
    expect(diff.mode).toBe("text");
    if (diff.mode === "text") {
      expect(diff.changed).toBe(true);
    }
  });
});
