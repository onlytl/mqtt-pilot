import { describe, expect, test } from "bun:test";
import {
  applySysMessages,
  classifySysTopic,
  formatSysBytes,
  formatSysCount,
  formatSysUptime,
  isSysTopic,
  parseBrokerSysOverview,
  parseSysNumericValue,
} from "./brokerSys";
import type { MqttMessage } from "./types";

function makeMsg(topic: string, payload: string, timestampMs: number, retained = true): MqttMessage {
  return {
    id: `${topic}-${timestampMs}`,
    connectionId: 1,
    topic,
    payload,
    direction: "received",
    qos: 0,
    retained,
    timestampMs,
  };
}

describe("brokerSys structured parser and formatters", () => {
  test("detects $SYS topics and parses numeric payloads safely", () => {
    expect(isSysTopic("$SYS")).toBe(true);
    expect(isSysTopic("$SYS/broker/version")).toBe(true);
    expect(isSysTopic("sensors/temp")).toBe(false);

    expect(parseSysNumericValue("42")).toBe(42);
    expect(parseSysNumericValue("148.50")).toBe(148.5);
    expect(parseSysNumericValue("174290 seconds")).toBe(174290);
    expect(parseSysNumericValue("4096 bytes")).toBe(4096);
    expect(parseSysNumericValue("mosquitto version 2.0.18")).toBeNull();
    expect(parseSysNumericValue("2026-12-03T14:00:00Z")).toBeNull();

    expect(classifySysTopic("$SYS/broker/clients/connected")).toEqual({
      category: "clients",
      unit: "count",
    });
    expect(classifySysTopic("$SYS/broker/load/bytes/sent/1min")).toEqual({
      category: "load",
      unit: "bytes",
    });
    expect(classifySysTopic("$SYS/broker/heap/current")).toEqual({
      category: "memory",
      unit: "bytes",
    });
  });

  test("parses Mosquitto overview, load matrix, and tracks deltas across updates", () => {
    const initial = applySysMessages(new Map(), [
      makeMsg("$SYS/broker/version", "mosquitto version 2.0.18", 1000),
      makeMsg("$SYS/broker/uptime", "174290 seconds", 1000),
      makeMsg("$SYS/broker/clients/connected", "40", 1000),
      makeMsg("$SYS/broker/clients/total", "55", 1000),
      makeMsg("$SYS/broker/clients/maximum", "128", 1000),
      makeMsg("$SYS/broker/subscriptions/count", "190", 1000),
      makeMsg("$SYS/broker/retained messages/count", "38", 1000),
      makeMsg("$SYS/broker/messages/received", "1000", 1000),
      makeMsg("$SYS/broker/messages/sent", "2400", 1000),
      makeMsg("$SYS/broker/bytes/received", "2048", 1000),
      makeMsg("$SYS/broker/bytes/sent", "1048576", 1000),
      makeMsg("$SYS/broker/heap/current", "14829568", 1000),
      makeMsg("$SYS/broker/heap/maximum", "20971520", 1000),
      makeMsg("$SYS/broker/load/messages/received/1min", "148.5", 1000),
      makeMsg("$SYS/broker/load/messages/received/5min", "139.2", 1000),
      makeMsg("$SYS/broker/load/messages/received/15min", "126.8", 1000),
    ]);

    const updated = applySysMessages(initial, [
      makeMsg("$SYS/broker/clients/connected", "45", 2000),
      makeMsg("$SYS/broker/messages/received", "1125", 2000),
    ]);

    const connectedEntry = updated.get("$SYS/broker/clients/connected");
    expect(connectedEntry?.numericValue).toBe(45);
    expect(connectedEntry?.previousNumericValue).toBe(40);
    expect(connectedEntry?.delta).toBe(5);
    expect(connectedEntry?.updateCount).toBe(2);

    const overview = parseBrokerSysOverview(updated.values());
    expect(overview.brokerType).toBe("mosquitto");
    expect(overview.version).toBe("mosquitto version 2.0.18");
    expect(overview.uptimeFormatted).toBe("2d 0h 24m");
    expect(overview.clientsConnected).toBe(45);
    expect(overview.clientsTotal).toBe(55);
    expect(overview.clientsMax).toBe(128);
    expect(overview.subscriptionsCount).toBe(190);
    expect(overview.retainedCount).toBe(38);
    expect(overview.messagesReceived).toBe(1125);
    expect(overview.messagesSent).toBe(2400);
    expect(overview.bytesReceived).toBe(2048);
    expect(overview.bytesSent).toBe(1048576);
    expect(overview.heapCurrentBytes).toBe(14829568);
    expect(overview.heapMaxBytes).toBe(20971520);
    expect(overview.loadRates).toHaveLength(1);
    expect(overview.loadRates[0]).toEqual({
      id: "messagesReceived",
      unit: "rate",
      m1: 148.5,
      m5: 139.2,
      m15: 126.8,
    });
  });

  test("parses multi-node EMQX $SYS metrics and allows switching active node", () => {
    const entries = applySysMessages(new Map(), [
      makeMsg("$SYS/brokers/emqx@10.0.0.1/version", "5.8.0", 1000),
      makeMsg("$SYS/brokers/emqx@10.0.0.1/uptime", "1 days, 2 hours, 3 minutes, 4 seconds", 1000),
      makeMsg("$SYS/brokers/emqx@10.0.0.1/stats/connections.count", "310", 1000),
      makeMsg("$SYS/brokers/emqx@10.0.0.1/metrics/messages.received", "50000", 1000),
      makeMsg("$SYS/brokers/emqx@10.0.0.2/version", "5.8.0", 1000),
      makeMsg("$SYS/brokers/emqx@10.0.0.2/stats/connections.count", "180", 1000),
      makeMsg("$SYS/brokers/emqx@10.0.0.2/metrics/messages.received", "22000", 1000),
    ]);

    const node1 = parseBrokerSysOverview(entries.values(), "emqx@10.0.0.1");
    expect(node1.brokerType).toBe("emqx");
    expect(node1.nodes).toEqual(["emqx@10.0.0.1", "emqx@10.0.0.2"]);
    expect(node1.activeNode).toBe("emqx@10.0.0.1");
    expect(node1.clientsConnected).toBe(310);
    expect(node1.messagesReceived).toBe(50000);

    const node2 = parseBrokerSysOverview(entries.values(), "emqx@10.0.0.2");
    expect(node2.activeNode).toBe("emqx@10.0.0.2");
    expect(node2.clientsConnected).toBe(180);
    expect(node2.messagesReceived).toBe(22000);
  });

  test("formats bytes, counts, and uptimes cleanly", () => {
    expect(formatSysBytes(512)).toBe("512 B");
    expect(formatSysBytes(2048)).toBe("2 KB");
    expect(formatSysBytes(1572864)).toBe("1.5 MB");
    expect(formatSysCount(1234567)).toBe("1,234,567");
    expect(formatSysUptime("3665 seconds")).toBe("1h 1m 5s");
    expect(formatSysUptime("58")).toBe("58s");
  });
});
