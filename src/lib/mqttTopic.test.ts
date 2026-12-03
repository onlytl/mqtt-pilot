import { describe, expect, test } from "bun:test";
import type { Subscription, TopicFolder } from "../mygo";
import {
  collectFolderSubscriptions,
  composeBrokerUrl,
  encodePayloadBase64,
  encodePayloadHex,
  formatBrokerEndpoint,
  formatByteSize,
  formatJsonPayload,
  formatTimestamp,
  generateDefaultClientId,
  getFolderPath,
  isConcretePublishTopic,
  matchesTopicFilter,
  parseBrokerAddress,
  resolveSubscriptionDisplay,
  stripSharedSubscriptionPrefix,
} from "./mqttTopic";

describe("stripSharedSubscriptionPrefix", () => {
  test("strips valid $share/<group>/<topic>", () => {
    expect(stripSharedSubscriptionPrefix("$share/workers/sensors/+/temp")).toBe("sensors/+/temp");
  });

  test("preserves malformed shared subscriptions and normal filters", () => {
    expect(stripSharedSubscriptionPrefix("$share//sensors/temp")).toBe("$share//sensors/temp");
    expect(stripSharedSubscriptionPrefix("$share/group")).toBe("$share/group");
    expect(stripSharedSubscriptionPrefix("devices/#")).toBe("devices/#");
  });
});

describe("matchesTopicFilter", () => {
  test("matches exact topics", () => {
    expect(matchesTopicFilter("factory/line1/temp", "factory/line1/temp")).toBe(true);
    expect(matchesTopicFilter("factory/line1/temp", "factory/line2/temp")).toBe(false);
  });

  test("handles single-level '+' wildcard", () => {
    expect(matchesTopicFilter("factory/line1/temp", "factory/+/temp")).toBe(true);
    expect(matchesTopicFilter("factory/line1/humidity", "factory/+/temp")).toBe(false);
    expect(matchesTopicFilter("factory/line1/a/temp", "factory/+/temp")).toBe(false);
  });

  test("handles multi-level '#' wildcard including parent level", () => {
    expect(matchesTopicFilter("factory/line1/temp", "factory/#")).toBe(true);
    expect(matchesTopicFilter("factory", "factory/#")).toBe(true);
    expect(matchesTopicFilter("factory/a/b/c", "#")).toBe(true);
    expect(matchesTopicFilter("other/line1", "factory/#")).toBe(false);
  });

  test("handles $share prefix", () => {
    expect(matchesTopicFilter("devices/d-01/state", "$share/pool-a/devices/+/state")).toBe(true);
    expect(matchesTopicFilter("devices/d-01/error", "$share/pool-a/devices/+/state")).toBe(false);
  });

  test("excludes $SYS topics from leading '+' or '#' wildcards", () => {
    expect(matchesTopicFilter("$SYS/broker/clients/connected", "#")).toBe(false);
    expect(matchesTopicFilter("$SYS/broker/clients/connected", "+/broker/clients/connected")).toBe(false);
    expect(matchesTopicFilter("$SYS/broker/clients/connected", "$SYS/broker/#")).toBe(true);
    expect(matchesTopicFilter("$SYS/broker/clients/connected", "$SYS/+/clients/connected")).toBe(true);
  });
});

describe("collectFolderSubscriptions & getFolderPath", () => {
  const folders: TopicFolder[] = [
    { id: 1, connectionId: 1, parentId: 0, name: "车间" },
    { id: 2, connectionId: 1, parentId: 1, name: "温湿度" },
    { id: 3, connectionId: 1, parentId: 2, name: "冷链" },
    { id: 4, connectionId: 1, parentId: 0, name: "系统" },
  ];

  const subscriptions: Subscription[] = [
    { id: 10, connectionId: 1, folderId: 1, topicFilter: "workshop/status", qos: 0 },
    { id: 11, connectionId: 1, folderId: 2, topicFilter: "workshop/+/temp", qos: 1 },
    { id: 12, connectionId: 1, folderId: 3, topicFilter: "coldchain/#", qos: 1 },
    { id: 13, connectionId: 1, folderId: 4, topicFilter: "$SYS/broker/#", qos: 0 },
    { id: 14, connectionId: 1, folderId: 0, topicFilter: "alerts/#", qos: 2 },
  ];

  test("collects subscriptions recursively across nested folders", () => {
    const ids = collectFolderSubscriptions(1, folders, subscriptions).map((s) => s.id);
    expect(ids).toEqual([10, 11, 12]);

    const nestedIds = collectFolderSubscriptions(2, folders, subscriptions).map((s) => s.id);
    expect(nestedIds).toEqual([11, 12]);
  });

  test("guards against cyclic folder parents", () => {
    const cyclicFolders: TopicFolder[] = [
      { id: 1, connectionId: 1, parentId: 2, name: "A" },
      { id: 2, connectionId: 1, parentId: 1, name: "B" },
    ];
    const subs: Subscription[] = [
      { id: 1, connectionId: 1, folderId: 1, topicFilter: "a/#", qos: 0 },
      { id: 2, connectionId: 1, folderId: 2, topicFilter: "b/#", qos: 0 },
    ];
    expect(collectFolderSubscriptions(1, cyclicFolders, subs).map((s) => s.id)).toEqual([1, 2]);
    expect(getFolderPath(2, cyclicFolders)).toEqual(["A", "B"]);
  });

  test("resolves ordered folder path", () => {
    expect(getFolderPath(3, folders)).toEqual(["车间", "温湿度", "冷链"]);
    expect(getFolderPath(0, folders)).toEqual([]);
  });
});

describe("formatJsonPayload & payload encoders", () => {
  test("pretty-prints valid JSON and preserves invalid payloads", () => {
    const ok = formatJsonPayload('{"temp":24.6,"ok":true}');
    expect(ok.valid).toBe(true);
    expect(ok.formatted).toBe('{\n  "temp": 24.6,\n  "ok": true\n}');

    const bad = formatJsonPayload("ONLINE 200ms");
    expect(bad.valid).toBe(false);
    expect(bad.formatted).toBe("ONLINE 200ms");
  });

  test("encodes ASCII and UTF-8 payloads to Base64 and Hex", () => {
    expect(encodePayloadBase64("hello")).toBe("aGVsbG8=");
    expect(encodePayloadBase64("温度")).toBe("5rip5bqm");
    expect(encodePayloadHex("AB")).toBe("41 42");
    expect(encodePayloadHex("温")).toBe("E6 B8 A9");
  });

  test("formats timestamp as YYYY-MM-DD HH:mm:ss", () => {
    const sample = new Date(2026, 11, 2, 15, 3, 9).getTime();
    expect(formatTimestamp(sample)).toBe("2026-12-02 15:03:09");
  });

  test("generates mqtt-pilot-<random> client IDs", () => {
    const id = generateDefaultClientId();
    expect(id).toMatch(/^mqtt-pilot-[a-z0-9]{8}$/);
  });

  test("parses, composes, and formats broker endpoints with protocol and port", () => {
    expect(parseBrokerAddress("mqtt://mqtt.xaxkjn.cn:11883", 1883, false)).toEqual({
      protocol: "mqtt",
      host: "mqtt.xaxkjn.cn",
      port: 11883,
    });
    expect(parseBrokerAddress("ws://127.0.0.1:8083/mqtt", 8083, false)).toEqual({
      protocol: "ws",
      host: "127.0.0.1/mqtt",
      port: 8083,
    });
    expect(parseBrokerAddress("broker.local", 0, true)).toEqual({
      protocol: "mqtts",
      host: "broker.local",
      port: 8883,
    });
    expect(composeBrokerUrl("wss", "mqtt://broker.example.com/mqtt")).toBe("wss://broker.example.com/mqtt");
    expect(formatBrokerEndpoint({ brokerUrl: "192.168.8.201", port: 1883, tlsEnabled: false })).toBe(
      "mqtt://192.168.8.201:1883",
    );
    expect(formatBrokerEndpoint({ brokerUrl: "mqtts://broker.local", port: 8883, tlsEnabled: true })).toBe(
      "mqtts://broker.local:8883",
    );
  });

  test("identifies concrete publishable topics and byte sizes", () => {
    expect(isConcretePublishTopic("devices/a-1/cmd")).toBe(true);
    expect(isConcretePublishTopic("devices/+/cmd")).toBe(false);
    expect(isConcretePublishTopic("devices/#")).toBe(false);
    expect(formatByteSize("hello")).toBe("5 B");
    expect(formatByteSize("a".repeat(1536))).toBe("1.5 KB");
  });
});

describe("resolveSubscriptionDisplay", () => {
  test("shows topic and hovers alias in topic mode", () => {
    expect(
      resolveSubscriptionDisplay(
        { topicFilter: "factory/line-a/temp", alias: "产线A温度", enabled: true },
        "topic",
      ),
    ).toEqual({
      label: "factory/line-a/temp",
      tooltip: "产线A温度",
      useMonospace: true,
    });

    expect(
      resolveSubscriptionDisplay(
        { topicFilter: "factory/line-a/temp", alias: "产线A温度", enabled: false },
        "topic",
        "zh-CN",
      ),
    ).toEqual({
      label: "factory/line-a/temp",
      tooltip: "产线A温度（已停用）",
      useMonospace: true,
    });
  });

  test("shows alias and hovers topic in alias mode", () => {
    expect(
      resolveSubscriptionDisplay(
        { topicFilter: "factory/line-a/temp", alias: "产线A温度", enabled: true },
        "alias",
      ),
    ).toEqual({
      label: "产线A温度",
      tooltip: "factory/line-a/temp",
      useMonospace: false,
    });

    expect(
      resolveSubscriptionDisplay(
        { topicFilter: "factory/line-a/temp", alias: "Line A Temp", enabled: false },
        "alias",
        "en-US",
      ),
    ).toEqual({
      label: "Line A Temp",
      tooltip: "factory/line-a/temp (Disabled)",
      useMonospace: false,
    });
  });

  test("falls back to topic when alias is empty in alias mode", () => {
    expect(
      resolveSubscriptionDisplay(
        { topicFilter: "sensors/#", alias: "   ", enabled: true },
        "alias",
      ),
    ).toEqual({
      label: "sensors/#",
      tooltip: undefined,
      useMonospace: true,
    });

    expect(
      resolveSubscriptionDisplay(
        { topicFilter: "sensors/#", alias: "", enabled: false },
        "alias",
        "zh-CN",
      ),
    ).toEqual({
      label: "sensors/#",
      tooltip: "已停用订阅",
      useMonospace: true,
    });
  });
});
