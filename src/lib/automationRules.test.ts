import { describe, expect, it } from "bun:test";
import {
  createAckPresetRule,
  createThresholdAlertPresetRule,
  evaluateAutomationRule,
  extractJsonDotPath,
  mergeRestoredAutomationRules,
  renderAutomationTemplate,
  resolveAutoReplyPlan,
  sanitizeAutomationRules,
  type AutomationRule,
} from "./automationRules";
import type { MqttMessage } from "./types";

function makeIncoming(
  overrides: Partial<MqttMessage> = {},
): MqttMessage {
  return {
    id: "m-1",
    connectionId: 101,
    topic: "devices/plc-08/cmd",
    payload: '{"action":"restart","params":{"delay":2}}',
    direction: "received",
    qos: 1,
    retained: false,
    timestampMs: 1700000000000,
    ...overrides,
  };
}

describe("automationRules engine", () => {
  it("extracts dot/array JSON paths and expands topic segments", () => {
    const msg = makeIncoming();
    expect(extractJsonDotPath(msg.payload, "action")).toBe("restart");
    expect(extractJsonDotPath(msg.payload, "$.params.delay")).toBe("2");
    expect(extractJsonDotPath('{"list":[{"val":99}]}', "list[0].val")).toBe("99");
    expect(extractJsonDotPath("not-json", "action")).toBe("");

    const rendered = renderAutomationTemplate(
      "dev={{segment(1)}}|last={{segment(-1)}}|act={{json(action)}}|seq={{seq}}|t={{topic}}",
      msg,
      4,
      1700000000000,
    );
    expect(rendered).toBe(
      "dev=plc-08|last=cmd|act=restart|seq=4|t=devices/plc-08/cmd",
    );
  });

  it("evaluates wildcard topics, match modes, connection scope, and loop guard", () => {
    const alertRule: AutomationRule = {
      id: "r-alert",
      ...createThresholdAlertPresetRule(101, "en-US"),
    };

    const hotMsg = makeIncoming({
      id: "m-hot",
      topic: "factory/zone-a/temp",
      payload: '{"temperature":85.4}',
    });
    expect(evaluateAutomationRule(alertRule, hotMsg, "en-US").matched).toBe(true);

    const coolMsg = makeIncoming({
      id: "m-cool",
      topic: "factory/zone-a/temp",
      payload: '{"temperature":62.0}',
    });
    expect(evaluateAutomationRule(alertRule, coolMsg, "en-US").matched).toBe(false);

    // Loop guard ignores published messages
    expect(
      evaluateAutomationRule(alertRule, { ...hotMsg, direction: "published" }, "en-US").matched,
    ).toBe(false);

    // Scoped connection mismatch does not trigger
    expect(
      evaluateAutomationRule(alertRule, { ...hotMsg, connectionId: 202 }, "en-US").matched,
    ).toBe(false);

    // Global connectionId=null matches any connection
    expect(
      evaluateAutomationRule({ ...alertRule, connectionId: null }, { ...hotMsg, connectionId: 202 }, "en-US")
        .matched,
    ).toBe(true);
  });

  it("resolves MQTT 5.0 Response Topic & Correlation Data and falls back to template replyTopic", () => {
    const ackRule: AutomationRule = {
      id: "r-ack",
      ...createAckPresetRule(101, "en-US"),
    };

    const msgWithMqtt5 = makeIncoming({
      properties: {
        responseTopic: "rpc/reply/client-9",
        correlationData: "corr-42",
      },
    });
    const planMqtt5 = resolveAutoReplyPlan(ackRule, msgWithMqtt5, 3, 1700000000000);
    expect(planMqtt5?.topic).toBe("rpc/reply/client-9");
    expect(planMqtt5?.properties?.correlationData).toBe("corr-42");
    expect(planMqtt5?.payload).toContain('"seq": 3');

    const msgFallback = makeIncoming({ properties: undefined });
    const planFallback = resolveAutoReplyPlan(ackRule, msgFallback, 5, 1700000000000);
    expect(planFallback?.topic).toBe("devices/plc-08/ack");
    expect(planFallback?.properties).toBeUndefined();
  });

  it("sanitizes corrupted persisted rules safely", () => {
    const sanitized = sanitizeAutomationRules([
      null,
      {
        id: "r1",
        name: "My Rule",
        kind: "auto-reply",
        topicFilter: "sensors/#",
        matchMode: "text",
        matchPattern: "ping",
        cooldownMs: -50,
        delayMs: 999999,
        replyQos: 2,
      },
    ]);
    expect(sanitized).toHaveLength(1);
    expect(sanitized[0]?.cooldownMs).toBe(0);
    expect(sanitized[0]?.delayMs).toBe(60_000);
    expect(sanitized[0]?.replyQos).toBe(2);
    expect(sanitizeAutomationRules("invalid")).toEqual([]);
  });
});

it("merges restored rules without overwriting rules scoped to existing connections", () => {
  const [localScoped, global] = sanitizeAutomationRules([
    { id: "same", connectionId: 1 },
    { id: "global", connectionId: null },
  ]);
  const restored = sanitizeAutomationRules([
    { id: "same", connectionId: 3 },
    { id: "global", connectionId: null },
  ]);
  const merged = mergeRestoredAutomationRules([localScoped!, global!], restored);
  expect(merged.map((rule) => rule.connectionId)).toEqual([1, null, 3]);
  expect(merged[0]).toBe(localScoped!);
  expect(new Set(merged.map((rule) => rule.id)).size).toBe(3);
});
