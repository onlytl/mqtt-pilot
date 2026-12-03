import { describe, expect, test } from "bun:test";
import {
  buildTopicTimeSeries,
  computeNiceYBounds,
  computeShortFieldNames,
  extractNumericFieldsFromPayload,
  formatChartNumber,
  summarizeChartTopics,
} from "./messageChart";
import type { MqttMessage } from "./types";

function makeMsg(
  id: string,
  topic: string,
  payload: string,
  timestampMs: number,
): MqttMessage {
  return {
    id,
    connectionId: 1,
    topic,
    payload,
    direction: "received",
    qos: 0,
    retained: false,
    timestampMs,
  };
}

describe("messageChart numeric extraction and time-series", () => {
  test("extracts nested numeric fields and ignores non-JSON or non-finite values", () => {
    expect(extractNumericFieldsFromPayload("plain text")).toBeNull();
    expect(extractNumericFieldsFromPayload('{"status":"ok","online":true}')).toBeNull();

    const extracted = extractNumericFieldsFromPayload(
      '{"temp":24.5,"plc":{"VW4012":512},"channels":[{"val":10},{"val":20}],"flag":false}',
    );
    expect(extracted).not.toBeNull();
    expect(Array.from(extracted!.entries())).toEqual([
      ["temp", 24.5],
      ["plc.VW4012", 512],
      ["channels[0].val", 10],
      ["channels[1].val", 20],
    ]);

    const bare = extractNumericFieldsFromPayload("42.25");
    expect(bare?.get("$")).toBe(42.25);
  });

  test("summarizes chartable topics sorted by latest timestamp descending", () => {
    const messages: MqttMessage[] = [
      makeMsg("1", "sensors/a", '{"temp": 21}', 1000),
      makeMsg("2", "sensors/text-only", "ONLINE", 5000),
      makeMsg("3", "sensors/b", '{"rpm": 1200, "load": 0.6}', 3000),
      makeMsg("4", "sensors/a", '{"temp": 23}', 2000),
    ];

    expect(summarizeChartTopics(messages)).toEqual([
      { topic: "sensors/b", sampleCount: 1, latestTimestampMs: 3000, fieldCount: 2 },
      { topic: "sensors/a", sampleCount: 2, latestTimestampMs: 2000, fieldCount: 1 },
    ]);
  });

  test("builds chronological series from newest-first messages and calculates stats/delta", () => {
    // Newest-first message order matching App runtime state.
    const messages: MqttMessage[] = [
      makeMsg("m3", "factory/plc", '{"temp": 26.5, "pressure": 102}', 3000),
      makeMsg("m2", "factory/plc", '{"temp": 24.0, "pressure": 100}', 2000),
      makeMsg("m-other", "factory/other", '{"temp": 99}', 2500),
      makeMsg("m1", "factory/plc", '{"temp": 22.5, "pressure": 101}', 1000),
    ];

    const res = buildTopicTimeSeries(messages, "factory/plc", 10);
    expect(res.totalFrames).toBe(3);
    expect(res.fields).toEqual(["pressure", "temp"]);
    expect(res.minTimestampMs).toBe(1000);
    expect(res.maxTimestampMs).toBe(3000);

    const temp = res.seriesMap.get("temp")!;
    expect(temp.points.map((p) => p.value)).toEqual([22.5, 24.0, 26.5]);
    expect(temp.latest).toBe(26.5);
    expect(temp.min).toBe(22.5);
    expect(temp.max).toBe(26.5);
    expect(temp.avg).toBeCloseTo((22.5 + 24 + 26.5) / 3, 6);
    expect(temp.delta).toBe(2.5);

    const capped = buildTopicTimeSeries(messages, "factory/plc", 2);
    expect(capped.totalFrames).toBe(2);
    expect(capped.seriesMap.get("temp")!.points.map((p) => p.value)).toEqual([24.0, 26.5]);
  });

  test("computes nice Y bounds for normal, negative, and constant series", () => {
    const flat = computeNiceYBounds(25, 25);
    expect(flat.min).toBeLessThan(25);
    expect(flat.max).toBeGreaterThan(25);
    expect(flat.ticks.length).toBeGreaterThanOrEqual(2);

    const neg = computeNiceYBounds(-18, 42);
    expect(neg.min).toBeLessThanOrEqual(-18);
    expect(neg.max).toBeGreaterThanOrEqual(42);

    expect(formatChartNumber(0)).toBe("0");
    expect(formatChartNumber(24.123456)).toBe("24.1235");
  });

  test("computeShortFieldNames strips complete shared prefixes safely", () => {
    const shared = computeShortFieldNames([
      "devices[0].deviceData.VD4140",
      "devices[0].deviceData.VD4144",
      "devices[0].deviceData.VD4148",
    ]);
    expect(shared.commonPrefix).toBe("devices[0].deviceData.");
    expect(shared.shortNames.get("devices[0].deviceData.VD4140")).toBe("VD4140");
    expect(shared.shortNames.get("devices[0].deviceData.VD4144")).toBe("VD4144");
    expect(shared.shortNames.get("devices[0].deviceData.VD4148")).toBe("VD4148");

    const noMidSegmentStrip = computeShortFieldNames(["devices[0].a", "devices[1].a"]);
    expect(noMidSegmentStrip.commonPrefix).toBe("");
    expect(noMidSegmentStrip.shortNames.get("devices[0].a")).toBe("devices[0].a");
    expect(noMidSegmentStrip.shortNames.get("devices[1].a")).toBe("devices[1].a");

    const single = computeShortFieldNames(["devices[0].temp"]);
    expect(single.commonPrefix).toBe("");
    expect(single.shortNames.get("devices[0].temp")).toBe("devices[0].temp");

    const nested = computeShortFieldNames(["a.b", "a.b.c"]);
    expect(nested.commonPrefix).toBe("a.");
    expect(nested.shortNames.get("a.b")).toBe("b");
    expect(nested.shortNames.get("a.b.c")).toBe("b.c");
  });
});
