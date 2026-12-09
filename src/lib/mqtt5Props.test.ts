import { describe, expect, test } from "bun:test";
import {
  countActiveMqtt5Properties,
  normalizeMqtt5Properties,
  renderMqtt5PropertiesVariables,
} from "./mqtt5Props";

describe("mqtt5Props helpers", () => {
  test("counts and normalizes active MQTT 5.0 properties", () => {
    expect(countActiveMqtt5Properties(undefined)).toBe(0);
    expect(normalizeMqtt5Properties({})).toBeUndefined();

    const normalized = normalizeMqtt5Properties({
      payloadFormatIndicator: 1,
      contentType: "  application/json  ",
      responseTopic: "  rpc/reply  ",
      correlationData: "req-42",
      messageExpiryInterval: 60.4,
      topicAlias: 5,
      userProperties: [
        { key: " env ", value: "prod" },
        { key: "   ", value: "ignored" },
      ],
    });

    expect(normalized).toEqual({
      payloadFormatIndicator: 1,
      contentType: "application/json",
      responseTopic: "rpc/reply",
      correlationData: "req-42",
      messageExpiryInterval: 60,
      topicAlias: 5,
      userProperties: [{ key: "env", value: "prod" }],
    });
    expect(countActiveMqtt5Properties(normalized)).toBe(7);

    expect(normalizeMqtt5Properties({ topicAlias: 0, messageExpiryInterval: -1 })).toBeUndefined();
  });

  test("expands dynamic publish variables inside MQTT 5.0 string properties", () => {
    const rendered = renderMqtt5PropertiesVariables(
      {
        responseTopic: "rpc/reply/{{seq}}",
        correlationData: "corr-{{seq}}-{{timestamp}}",
        messageExpiryInterval: 30,
        userProperties: [{ key: "ts", value: "{{timestampMs}}" }],
      },
      { seq: 7, nowMs: 1700000000123 },
    );

    expect(rendered).toEqual({
      responseTopic: "rpc/reply/7",
      correlationData: "corr-7-1700000000",
      messageExpiryInterval: 30,
      userProperties: [{ key: "ts", value: "1700000000123" }],
    });
  });
});
