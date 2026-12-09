import { describe, expect, test } from "bun:test";
import {
  filterDiagnostics,
  formatDiagnosticsReportJson,
  formatDiagnosticsReportMarkdown,
  formatReasonCodeHex,
} from "./diagnostics";
import type { ConnectionDiagnosticEvent } from "./types";

const sampleEvents: ConnectionDiagnosticEvent[] = [
  {
    id: 1,
    connectionId: 7,
    timestampMs: 1700000000100,
    stage: "dial",
    level: "info",
    summary: "Dialing tls://broker.example.com:8883",
  },
  {
    id: 2,
    connectionId: 7,
    timestampMs: 1700000000245,
    stage: "connack",
    level: "error",
    summary: "CONNACK rejected",
    reasonCode: 0x87,
    reasonName: "Not authorized",
    reasonString: "invalid token",
    durationMs: 145,
    detail: "handshake failed",
  },
  {
    id: 3,
    connectionId: 7,
    timestampMs: 1700000000500,
    stage: "subscribe",
    level: "warn",
    summary: "SUBACK partial warning",
    reasonCode: 0x8f,
    reasonName: "Topic Filter invalid",
  },
];

describe("diagnostics helpers", () => {
  test("filters error and warn diagnostic events", () => {
    expect(filterDiagnostics(sampleEvents, "all")).toHaveLength(3);
    const errorsOnly = filterDiagnostics(sampleEvents, "errors");
    expect(errorsOnly.map((e) => e.id)).toEqual([2, 3]);
  });

  test("formats MQTT 5.0 reason code hex", () => {
    expect(formatReasonCodeHex(0)).toBe("0x00");
    expect(formatReasonCodeHex(0x87)).toBe("0x87");
  });

  test("generates Markdown and JSON troubleshooting reports", () => {
    const conn = {
      id: 7,
      name: "Prod Edge",
      brokerUrl: "mqtts://broker.example.com",
      port: 8883,
      protocolVersion: "5.0",
      clientId: "pilot-edge-1",
      tlsEnabled: true,
    };

    const md = formatDiagnosticsReportMarkdown(conn, sampleEvents, "en-US");
    expect(md).toContain("# MQTT Pilot Connection Diagnostics Report");
    expect(md).toContain("Prod Edge (ID 7)");
    expect(md).toContain("0x87 Not authorized");
    expect(md).toContain("145ms");

    const parsed = JSON.parse(formatDiagnosticsReportJson(conn, sampleEvents)) as {
      totalEvents: number;
      connection: { name: string };
      events: ConnectionDiagnosticEvent[];
    };
    expect(parsed.totalEvents).toBe(3);
    expect(parsed.connection.name).toBe("Prod Edge");
    expect(parsed.events[1]?.reasonCode).toBe(0x87);
  });
});
