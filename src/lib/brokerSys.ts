import type { MqttMessage } from "./types";

export type BrokerSysCategory = "broker" | "clients" | "messages" | "load" | "memory" | "other";
export type BrokerSysUnit = "count" | "bytes" | "rate" | "seconds" | "text";

export interface BrokerSysEntry {
  topic: string;
  shortPath: string;
  category: BrokerSysCategory;
  value: string;
  numericValue: number | null;
  previousNumericValue: number | null;
  delta: number | null;
  unit: BrokerSysUnit;
  retained: boolean;
  updatedAtMs: number;
  updateCount: number;
}

export interface BrokerSysLoadRow {
  id:
    | "messagesReceived"
    | "messagesSent"
    | "publishReceived"
    | "publishSent"
    | "bytesReceived"
    | "bytesSent"
    | "connections"
    | "sockets";
  unit: "rate" | "bytes";
  m1: number | null;
  m5: number | null;
  m15: number | null;
}

export interface BrokerSysOverview {
  brokerType: "mosquitto" | "emqx" | "generic";
  nodes: string[];
  activeNode: string | null;
  version: string | null;
  sysDescr: string | null;
  uptimeRaw: string | null;
  uptimeFormatted: string | null;
  timestampText: string | null;
  clientsConnected: number | null;
  clientsTotal: number | null;
  clientsDisconnected: number | null;
  clientsMax: number | null;
  subscriptionsCount: number | null;
  retainedCount: number | null;
  messagesReceived: number | null;
  messagesSent: number | null;
  messagesStored: number | null;
  messagesDropped: number | null;
  bytesReceived: number | null;
  bytesSent: number | null;
  heapCurrentBytes: number | null;
  heapMaxBytes: number | null;
  loadRates: BrokerSysLoadRow[];
  entries: BrokerSysEntry[];
  categoryCounts: Record<BrokerSysCategory, number>;
  totalTopics: number;
  lastUpdatedMs: number | null;
}

export function isSysTopic(topic: string): boolean {
  return topic === "$SYS" || topic.startsWith("$SYS/");
}

/**
 * Extracts a numeric telemetry value from $SYS payloads such as "42", "12.34",
 * "123456 seconds", or "4096 bytes". Rejects multi-word prose like broker versions
 * ("mosquitto version 2.0.18") or ISO timestamps ("2026-12-03T14:00:00Z").
 */
export function parseSysNumericValue(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }

  const withUnit = trimmed.match(
    /^([+-]?\d+(?:\.\d+)?)\s*(?:seconds?|secs?|ms|s|bytes?|B|KB|MB|GB|msg\/s|msgs\/min|%)?$/i,
  );
  if (withUnit && withUnit[1] !== undefined) {
    const n = Number(withUnit[1]);
    return Number.isFinite(n) ? n : null;
  }

  return null;
}

export function extractSysShortPath(topic: string): string {
  if (!isSysTopic(topic)) return topic;
  const emqxMatch = topic.match(/^\$SYS\/brokers\/([^/]+)\/(.+)$/);
  if (emqxMatch && emqxMatch[2]) {
    return emqxMatch[2];
  }
  if (topic.startsWith("$SYS/broker/")) {
    return topic.slice("$SYS/broker/".length);
  }
  if (topic.startsWith("$SYS/")) {
    return topic.slice("$SYS/".length);
  }
  return topic;
}

export function classifySysTopic(topic: string): {
  category: BrokerSysCategory;
  unit: BrokerSysUnit;
} {
  const short = extractSysShortPath(topic).toLowerCase();

  let unit: BrokerSysUnit = "count";
  if (
    short.includes("version") ||
    short.includes("sysdescr") ||
    short.includes("timestamp") ||
    short.includes("datetime") ||
    short.includes("hostname") ||
    short.includes("os")
  ) {
    unit = "text";
  } else if (short.includes("uptime")) {
    unit = "seconds";
  } else if (short.startsWith("load/bytes/")) {
    unit = "bytes";
  } else if (short.startsWith("load/")) {
    unit = "rate";
  } else if (short.includes("bytes") || short.includes("heap") || short.includes("memory")) {
    unit = "bytes";
  }

  let category: BrokerSysCategory = "other";
  if (
    short === "version" ||
    short === "uptime" ||
    short === "timestamp" ||
    short === "sysdescr" ||
    short === "datetime" ||
    short.startsWith("subscriptions/") ||
    short.startsWith("retained ") ||
    short.startsWith("stats/subscriptions") ||
    short.startsWith("stats/retained") ||
    short.startsWith("stats/topics") ||
    short.startsWith("node/")
  ) {
    category = "broker";
  } else if (
    short.startsWith("clients/") ||
    short.startsWith("stats/connections") ||
    short.startsWith("stats/sessions") ||
    short.includes("client")
  ) {
    category = "clients";
  } else if (short.startsWith("load/")) {
    category = "load";
  } else if (short.startsWith("heap/") || short.includes("memory")) {
    category = "memory";
  } else if (
    short.startsWith("messages/") ||
    short.startsWith("publish/") ||
    short.startsWith("bytes/") ||
    short.startsWith("metrics/") ||
    short.startsWith("store/")
  ) {
    category = "messages";
  }

  return { category, unit };
}

export function applySysMessages(
  prev: ReadonlyMap<string, BrokerSysEntry>,
  messages: readonly MqttMessage[],
): Map<string, BrokerSysEntry> {
  const next = new Map(prev);
  // Incoming messages often arrive newest-first; apply oldest-first so updateCount & delta stay accurate.
  const ordered = [...messages]
    .filter((m) => isSysTopic(m.topic))
    .sort((a, b) => a.timestampMs - b.timestampMs);

  for (const msg of ordered) {
    const existing = next.get(msg.topic);
    const trimmedVal = msg.payload.trim();
    const numericValue = parseSysNumericValue(trimmedVal);
    const { category, unit } = classifySysTopic(msg.topic);

    const prevNum = existing?.numericValue ?? null;
    const delta =
      numericValue !== null && prevNum !== null
        ? Number((numericValue - prevNum).toFixed(4))
        : existing?.delta ?? null;

    next.set(msg.topic, {
      topic: msg.topic,
      shortPath: extractSysShortPath(msg.topic),
      category,
      value: trimmedVal,
      numericValue,
      previousNumericValue: prevNum,
      delta,
      unit,
      retained: msg.retained,
      updatedAtMs: Math.max(msg.timestampMs, existing?.updatedAtMs ?? 0),
      updateCount: (existing?.updateCount ?? 0) + 1,
    });
  }

  return next;
}

const LOAD_SPEC_LIST: ReadonlyArray<{
  id: BrokerSysLoadRow["id"];
  paths: readonly string[];
  unit: "rate" | "bytes";
}> = [
  { id: "messagesReceived", paths: ["load/messages/received"], unit: "rate" },
  { id: "messagesSent", paths: ["load/messages/sent"], unit: "rate" },
  { id: "publishReceived", paths: ["load/publish/received"], unit: "rate" },
  { id: "publishSent", paths: ["load/publish/sent"], unit: "rate" },
  { id: "bytesReceived", paths: ["load/bytes/received"], unit: "bytes" },
  { id: "bytesSent", paths: ["load/bytes/sent"], unit: "bytes" },
  { id: "connections", paths: ["load/connections"], unit: "rate" },
  { id: "sockets", paths: ["load/sockets"], unit: "rate" },
];

export function parseBrokerSysOverview(
  entriesIterable: Iterable<BrokerSysEntry>,
  preferredNode?: string | null,
): BrokerSysOverview {
  const allEntries = Array.from(entriesIterable).sort((a, b) => a.topic.localeCompare(b.topic));

  const categoryCounts: Record<BrokerSysCategory, number> = {
    broker: 0,
    clients: 0,
    messages: 0,
    load: 0,
    memory: 0,
    other: 0,
  };

  let hasMosquittoPrefix = false;
  const emqxNodeSet = new Set<string>();
  let lastUpdatedMs: number | null = null;

  for (const entry of allEntries) {
    categoryCounts[entry.category] += 1;
    if (lastUpdatedMs === null || entry.updatedAtMs > lastUpdatedMs) {
      lastUpdatedMs = entry.updatedAtMs;
    }
    if (entry.topic.startsWith("$SYS/broker/")) {
      hasMosquittoPrefix = true;
    }
    const emqxMatch = entry.topic.match(/^\$SYS\/brokers\/([^/]+)\//);
    if (emqxMatch && emqxMatch[1]) {
      emqxNodeSet.add(emqxMatch[1]);
    }
  }

  const nodes = Array.from(emqxNodeSet).sort();
  const brokerType: BrokerSysOverview["brokerType"] =
    nodes.length > 0 ? "emqx" : hasMosquittoPrefix ? "mosquitto" : "generic";

  const activeNode =
    brokerType === "emqx"
      ? preferredNode && emqxNodeSet.has(preferredNode)
        ? preferredNode
        : (nodes[0] ?? null)
      : null;

  const byShortPath = new Map<string, BrokerSysEntry>();
  for (const entry of allEntries) {
    if (brokerType === "emqx" && activeNode) {
      const nodePrefix = `$SYS/brokers/${activeNode}/`;
      if (entry.topic.startsWith(nodePrefix)) {
        byShortPath.set(entry.topic.slice(nodePrefix.length), entry);
      }
    } else {
      byShortPath.set(entry.shortPath, entry);
    }
  }

  const pickText = (...paths: string[]): string | null => {
    for (const p of paths) {
      const found = byShortPath.get(p);
      if (found && found.value !== "") return found.value;
    }
    return null;
  };

  const pickNumber = (...paths: string[]): number | null => {
    for (const p of paths) {
      const found = byShortPath.get(p);
      if (found && found.numericValue !== null) return found.numericValue;
    }
    return null;
  };

  const uptimeRaw = pickText("uptime");
  const loadRates: BrokerSysLoadRow[] = [];
  for (const spec of LOAD_SPEC_LIST) {
    let m1: number | null = null;
    let m5: number | null = null;
    let m15: number | null = null;
    for (const basePath of spec.paths) {
      m1 = m1 ?? pickNumber(`${basePath}/1min`);
      m5 = m5 ?? pickNumber(`${basePath}/5min`);
      m15 = m15 ?? pickNumber(`${basePath}/15min`);
    }
    if (m1 !== null || m5 !== null || m15 !== null) {
      loadRates.push({ id: spec.id, unit: spec.unit, m1, m5, m15 });
    }
  }

  return {
    brokerType,
    nodes,
    activeNode,
    version: pickText("version"),
    sysDescr: pickText("sysdescr"),
    uptimeRaw,
    uptimeFormatted: uptimeRaw ? formatSysUptime(uptimeRaw) : null,
    timestampText: pickText("timestamp", "datetime"),
    clientsConnected: pickNumber(
      "clients/connected",
      "clients/active",
      "stats/connections.count",
    ),
    clientsTotal: pickNumber("clients/total"),
    clientsDisconnected: pickNumber("clients/disconnected", "clients/inactive"),
    clientsMax: pickNumber("clients/maximum", "stats/connections.max"),
    subscriptionsCount: pickNumber("subscriptions/count", "stats/subscriptions.count"),
    retainedCount: pickNumber("retained messages/count", "stats/retained.count"),
    messagesReceived: pickNumber("messages/received", "metrics/messages.received"),
    messagesSent: pickNumber("messages/sent", "metrics/messages.sent"),
    messagesStored: pickNumber("messages/stored", "store/messages/count"),
    messagesDropped: pickNumber(
      "publish/messages/dropped",
      "messages/dropped",
      "metrics/messages.dropped",
    ),
    bytesReceived: pickNumber("bytes/received", "metrics/bytes.received"),
    bytesSent: pickNumber("bytes/sent", "metrics/bytes.sent"),
    heapCurrentBytes: pickNumber("heap/current", "heap/current size"),
    heapMaxBytes: pickNumber("heap/maximum", "heap/maximum size"),
    loadRates,
    entries: allEntries,
    categoryCounts,
    totalTopics: allEntries.length,
    lastUpdatedMs,
  };
}

export function formatSysBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return "-";
  const abs = Math.abs(bytes);
  if (abs < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"] as const;
  let value = abs / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const signed = bytes < 0 ? -value : value;
  const formatted = Math.abs(signed) >= 100 ? signed.toFixed(1) : signed.toFixed(2);
  return `${formatted.replace(/\.0+$/, "").replace(/(\.\d)0$/, "$1")} ${units[idx]}`;
}

export function formatSysCount(val: number): string {
  if (!Number.isFinite(val)) return "-";
  if (Number.isInteger(val)) {
    return val.toLocaleString("en-US");
  }
  return Number(val.toFixed(2)).toLocaleString("en-US");
}

export function formatSysUptime(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "-";
  const secNum = parseSysNumericValue(trimmed);
  if (secNum !== null && /^\d+(?:\.\d+)?(?:\s*(?:seconds?|secs?|s))?$/i.test(trimmed)) {
    const total = Math.max(0, Math.floor(secNum));
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (days > 0) return `${days}d ${hours}h ${mins}m`;
    if (hours > 0) return `${hours}h ${mins}m ${secs}s`;
    if (mins > 0) return `${mins}m ${secs}s`;
    return `${secs}s`;
  }
  return trimmed;
}

export function createPreviewSysMessages(connectionId: number, now = Date.now()): MqttMessage[] {
  const samplePairs: ReadonlyArray<[string, string]> = [
    ["$SYS/broker/version", "mosquitto version 2.0.18"],
    ["$SYS/broker/uptime", "174290 seconds"],
    ["$SYS/broker/timestamp", new Date(now).toISOString()],
    ["$SYS/broker/clients/connected", "42"],
    ["$SYS/broker/clients/total", "56"],
    ["$SYS/broker/clients/disconnected", "14"],
    ["$SYS/broker/clients/maximum", "128"],
    ["$SYS/broker/subscriptions/count", "194"],
    ["$SYS/broker/retained messages/count", "38"],
    ["$SYS/broker/messages/received", "1842390"],
    ["$SYS/broker/messages/sent", "3691024"],
    ["$SYS/broker/messages/stored", "64"],
    ["$SYS/broker/publish/messages/dropped", "0"],
    ["$SYS/broker/bytes/received", "294812400"],
    ["$SYS/broker/bytes/sent", "584103920"],
    ["$SYS/broker/heap/current", "14829568"],
    ["$SYS/broker/heap/maximum", "20971520"],
    ["$SYS/broker/load/messages/received/1min", "148.50"],
    ["$SYS/broker/load/messages/received/5min", "139.20"],
    ["$SYS/broker/load/messages/received/15min", "126.80"],
    ["$SYS/broker/load/messages/sent/1min", "296.40"],
    ["$SYS/broker/load/messages/sent/5min", "278.10"],
    ["$SYS/broker/load/messages/sent/15min", "254.00"],
    ["$SYS/broker/load/bytes/received/1min", "28416"],
    ["$SYS/broker/load/bytes/received/5min", "26120"],
    ["$SYS/broker/load/bytes/received/15min", "24090"],
    ["$SYS/broker/load/bytes/sent/1min", "56920"],
    ["$SYS/broker/load/bytes/sent/5min", "52400"],
    ["$SYS/broker/load/bytes/sent/15min", "48110"],
  ];

  return samplePairs.map(([topic, payload], index) => ({
    id: `preview-sys-${connectionId}-${now}-${index}`,
    connectionId,
    topic,
    payload,
    direction: "received",
    qos: 0,
    retained: true,
    timestampMs: now,
  }));
}
