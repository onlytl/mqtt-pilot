import type { ConnectionDiagnosticEvent } from "./types";
import type { AppLocale } from "./i18n";

export type DiagnosticFilterMode = "all" | "errors";

export interface DiagnosticConnectionSummary {
  id: number;
  name: string;
  brokerUrl: string;
  port: number;
  protocolVersion: string;
  clientId?: string;
  tlsEnabled?: boolean;
  tlsInsecureSkipVerify?: boolean;
}

export function filterDiagnostics(
  events: ConnectionDiagnosticEvent[],
  mode: DiagnosticFilterMode,
): ConnectionDiagnosticEvent[] {
  if (mode === "all") return events;
  return events.filter(
    (ev) => ev.level === "error" || ev.level === "warn" || ev.stage === "error",
  );
}

export function formatDiagTimestamp(timestampMs: number): string {
  const d = new Date(timestampMs);
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const pad3 = (n: number) => String(n).padStart(3, "0");
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${pad3(d.getMilliseconds())}`;
}

export function formatReasonCodeHex(code: number): string {
  return `0x${code.toString(16).toUpperCase().padStart(2, "0")}`;
}

export function formatDiagnosticsReportMarkdown(
  conn: DiagnosticConnectionSummary | null | undefined,
  events: ConnectionDiagnosticEvent[],
  lang: AppLocale,
): string {
  const isZh = lang === "zh-CN";
  const generatedAt = new Date().toISOString();
  const lines: string[] = [];

  lines.push(isZh ? "# MQTT Pilot 连接诊断报告" : "# MQTT Pilot Connection Diagnostics Report");
  lines.push("");
  lines.push(`- ${isZh ? "生成时间" : "Generated At"}: \`${generatedAt}\``);

  if (conn) {
    lines.push(`- ${isZh ? "连接名称" : "Connection"}: ${conn.name} (ID ${conn.id})`);
    lines.push(`- Broker: \`${conn.brokerUrl}:${conn.port}\``);
    lines.push(`- ${isZh ? "协议版本" : "Protocol"}: MQTT ${conn.protocolVersion}`);
    if (conn.clientId) {
      lines.push(`- Client ID: \`${conn.clientId}\``);
    }
    if (conn.tlsEnabled) {
      lines.push(
        `- TLS: ${conn.tlsInsecureSkipVerify ? (isZh ? "已启用 (跳过校验)" : "Enabled (InsecureSkipVerify)") : (isZh ? "已启用" : "Enabled")}`,
      );
    }
  }
  lines.push(`- ${isZh ? "事件总数" : "Total Events"}: ${events.length}`);
  lines.push("");

  if (events.length === 0) {
    lines.push(isZh ? "_暂无诊断事件记录。_" : "_No diagnostic events recorded._");
    return lines.join("\n");
  }

  lines.push(
    isZh
      ? "| 时间 | 阶段 | 级别 | 摘要 | Reason Code | 耗时 | 详情 |"
      : "| Time | Stage | Level | Summary | Reason Code | Duration | Detail |",
  );
  lines.push("| --- | --- | --- | --- | --- | --- | --- |");

  const esc = (s?: string) => (s ? s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ") : "");
  for (const ev of events) {
    const timeStr = new Date(ev.timestampMs).toISOString();
    const reasonStr =
      ev.reasonCode !== undefined
        ? `${formatReasonCodeHex(ev.reasonCode)}${ev.reasonName ? ` ${ev.reasonName}` : ""}`
        : "";
    const durStr = ev.durationMs !== undefined ? `${ev.durationMs}ms` : "";
    const detailCombined = [ev.reasonString, ev.detail].filter(Boolean).join(" / ");
    lines.push(
      `| \`${timeStr}\` | \`${ev.stage}\` | ${ev.level} | ${esc(ev.summary)} | ${esc(reasonStr)} | ${durStr} | ${esc(detailCombined)} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

export function formatDiagnosticsReportJson(
  conn: DiagnosticConnectionSummary | null | undefined,
  events: ConnectionDiagnosticEvent[],
): string {
  return JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      connection: conn ?? null,
      totalEvents: events.length,
      events,
    },
    null,
    2,
  );
}
