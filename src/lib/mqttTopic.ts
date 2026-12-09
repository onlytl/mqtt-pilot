import type { Connection, Subscription, TopicFolder } from "../mygo";

/** Removes a valid `$share/<group>/` shared subscription prefix before topic matching. */
export function stripSharedSubscriptionPrefix(filter: string): string {
  if (!filter.startsWith("$share/")) {
    return filter;
  }
  const rest = filter.slice("$share/".length);
  const slashIndex = rest.indexOf("/");
  if (slashIndex <= 0 || slashIndex === rest.length - 1) {
    return filter;
  }
  const group = rest.slice(0, slashIndex);
  if (group.includes("+") || group.includes("#")) {
    return filter;
  }
  return rest.slice(slashIndex + 1);
}

/** Evaluates whether an MQTT topic matches a subscription filter according to MQTT wildcard rules. */
export function matchesTopicFilter(topic: string, rawFilter: string): boolean {
  if (!topic || !rawFilter) {
    return false;
  }
  const filter = stripSharedSubscriptionPrefix(rawFilter);
  if (!filter) {
    return false;
  }

  // MQTT spec: filters starting with '+' or '#' must not match topics starting with '$'.
  if (topic.startsWith("$") && (filter.startsWith("+") || filter.startsWith("#"))) {
    return false;
  }

  const topicLevels = topic.split("/");
  const filterLevels = filter.split("/");

  for (let i = 0; i < filterLevels.length; i += 1) {
    const f = filterLevels[i];
    if (f === "#") {
      return i === filterLevels.length - 1;
    }
    if (i >= topicLevels.length) {
      return false;
    }
    if (f !== "+" && f !== topicLevels[i]) {
      return false;
    }
  }

  return topicLevels.length === filterLevels.length;
}

/**
 * Recursively collects all subscriptions inside the given folder and its nested subfolders.
 * Uses a visited set to guard against malformed cyclic parent links.
 */
export function collectFolderSubscriptions(
  folderId: number,
  folders: TopicFolder[],
  subscriptions: Subscription[],
): Subscription[] {
  const childrenByParent = new Map<number, number[]>();
  for (const folder of folders) {
    const list = childrenByParent.get(folder.parentId);
    if (list) list.push(folder.id);
    else childrenByParent.set(folder.parentId, [folder.id]);
  }

  const folderIds = new Set<number>();
  const queue = [folderId];
  while (queue.length > 0) {
    const current = queue.pop()!;
    if (folderIds.has(current)) continue;
    folderIds.add(current);
    for (const childId of childrenByParent.get(current) ?? []) {
      if (!folderIds.has(childId)) {
        queue.push(childId);
      }
    }
  }

  return subscriptions.filter((sub) => folderIds.has(sub.folderId));
}

/** Returns the ordered folder names from root down to `folderId` (cycle-guarded). */
export function getFolderPath(folderId: number, folders: TopicFolder[]): string[] {
  const byId = new Map<number, TopicFolder>();
  for (const folder of folders) {
    byId.set(folder.id, folder);
  }

  const path: string[] = [];
  const visited = new Set<number>();
  let currentId = folderId;

  while (currentId !== 0 && !visited.has(currentId)) {
    visited.add(currentId);
    const folder = byId.get(currentId);
    if (!folder) break;
    path.unshift(folder.name);
    currentId = folder.parentId;
  }

  return path;
}

/** Parses JSON payloads into 2-space or 4-space formatted text, preserving invalid inputs unchanged. */
export function formatJsonPayload(
  raw: string,
  indent: 2 | 4 = 2,
): { valid: boolean; formatted: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, formatted: raw };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return { valid: true, formatted: JSON.stringify(parsed, null, indent) };
  } catch {
    return { valid: false, formatted: raw };
  }
}

const utf8Encoder = new TextEncoder();

/** Encodes raw bytes to Base64 without UTF-8 loss. */
export function encodeBytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Decodes a Base64 string into raw bytes, throwing on invalid input. */
export function decodeBase64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, "");
  if (cleaned.length === 0) return new Uint8Array(0);
  const binary = atob(cleaned);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/** Encodes raw bytes to space-separated uppercase Hex. */
export function encodeBytesToHex(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    parts.push(bytes[i]!.toString(16).toUpperCase().padStart(2, "0"));
  }
  return parts.join(" ");
}

/** Parses Hex input (supports spaces, colons, `0x` prefixes, newlines) into bytes. */
export function decodeHexToBytes(input: string): Uint8Array {
  const stripped = input.replace(/0x/gi, "").replace(/[\s:,\-_]+/g, "");
  if (stripped.length === 0) return new Uint8Array(0);
  if (stripped.length % 2 !== 0) {
    throw new Error("Hex string must have an even number of digits");
  }
  if (!/^[0-9a-fA-F]+$/.test(stripped)) {
    throw new Error("Hex string contains invalid characters");
  }
  const out = new Uint8Array(stripped.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(stripped.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** Resolves lossless wire bytes from an MqttMessage (preferring `payloadBase64` when present). */
export function getMessageRawBytes(msg: { payload: string; payloadBase64?: string }): Uint8Array {
  if (msg.payloadBase64) {
    try {
      return decodeBase64ToBytes(msg.payloadBase64);
    } catch {
      // Fall back to UTF-8 text if malformed base64 ever arrives
    }
  }
  return utf8Encoder.encode(msg.payload);
}

/** Computes exact wire byte length of an MqttMessage. */
export function getMessageByteLength(msg: { payload: string; payloadBase64?: string }): number {
  if (msg.payloadBase64) {
    const cleaned = msg.payloadBase64.replace(/\s+/g, "");
    if (cleaned.length > 0) {
      let padding = 0;
      if (cleaned.endsWith("==")) padding = 2;
      else if (cleaned.endsWith("=")) padding = 1;
      return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
    }
  }
  return utf8Encoder.encode(msg.payload).length;
}

/** Formats a byte count into a compact human-readable string. */
export function formatByteCount(byteLength: number): string {
  if (!Number.isFinite(byteLength) || byteLength <= 0) return "0 B";
  if (byteLength < 1024) return `${byteLength} B`;
  if (byteLength < 1024 * 1024) return `${(byteLength / 1024).toFixed(1)} KB`;
  return `${(byteLength / (1024 * 1024)).toFixed(2)} MB`;
}

/** Encodes a payload string as UTF-8 Base64. */
export function encodePayloadBase64(text: string): string {
  return encodeBytesToBase64(utf8Encoder.encode(text));
}

/** Encodes a payload string as space-separated uppercase UTF-8 Hex bytes. */
export function encodePayloadHex(text: string): string {
  return encodeBytesToHex(utf8Encoder.encode(text));
}

/** Formats epoch milliseconds in full date-time (`YYYY-MM-DD HH:mm:ss`), compact `HH:mm:ss.SSS`, or relative form. */
export function formatTimestamp(
  ms: number,
  format: "full" | "timeMs" | "relative" = "full",
  locale: "zh-CN" | "en-US" = "zh-CN",
  nowMs: number = Date.now(),
): string {
  const date = new Date(ms);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");

  if (format === "timeMs") {
    const sss = String(date.getMilliseconds()).padStart(3, "0");
    return `${hh}:${mm}:${ss}.${sss}`;
  }

  if (format === "relative") {
    const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
    if (diffSec < 5) return locale === "zh-CN" ? "刚刚" : "just now";
    if (diffSec < 60) return locale === "zh-CN" ? `${diffSec}秒前` : `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return locale === "zh-CN" ? `${diffMin}分钟前` : `${diffMin}m ago`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return locale === "zh-CN" ? `${diffHour}小时前` : `${diffHour}h ago`;
    const diffDay = Math.floor(diffHour / 24);
    if (diffDay < 7) return locale === "zh-CN" ? `${diffDay}天前` : `${diffDay}d ago`;
  }

  const yyyy = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}-${mo}-${dd} ${hh}:${mm}:${ss}`;
}

/** Formats UTF-8 byte size into a compact human-readable string. */
export function formatByteSize(text: string): string {
  return formatByteCount(utf8Encoder.encode(text).length);
}

/** Returns true if a subscription topic filter contains no wildcards and can be published directly. */
export function isConcretePublishTopic(filter: string): boolean {
  const stripped = stripSharedSubscriptionPrefix(filter).trim();
  return stripped.length > 0 && !stripped.includes("+") && !stripped.includes("#");
}

/** Generates a default MQTT Client ID with the given prefix (default `mqtt-pilot-`) + 8 chars. */
export function generateDefaultClientId(prefix = "mqtt-pilot-"): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let suffix = "";
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i += 1) {
      suffix += chars[bytes[i]! % chars.length];
    }
  } else {
    for (let i = 0; i < 8; i += 1) {
      suffix += chars[Math.floor(Math.random() * chars.length)];
    }
  }
  const cleanPrefix = prefix.trim() || "mqtt-pilot-";
  return `${cleanPrefix}${suffix}`;
}

/** Supported MQTT transport protocols for Broker connections. */
export type BrokerProtocol = "mqtt" | "mqtts" | "ws" | "wss";

export const DEFAULT_PROTOCOL_PORTS: Record<BrokerProtocol, number> = {
  mqtt: 1883,
  mqtts: 8883,
  ws: 8083,
  wss: 8084,
};

/**
 * Splits a stored or legacy Broker URL (e.g. `mqtt://host:11883` or `192.168.1.10`)
 * into transport protocol, host(+path), and port.
 */
export function parseBrokerAddress(
  brokerUrl: string,
  port: number,
  tlsEnabled: boolean,
): { protocol: BrokerProtocol; host: string; port: number } {
  const raw = brokerUrl.trim();
  const fallbackProtocol: BrokerProtocol = tlsEnabled ? "mqtts" : "mqtt";

  if (!raw) {
    return {
      protocol: fallbackProtocol,
      host: "",
      port: port > 0 ? port : DEFAULT_PROTOCOL_PORTS[fallbackProtocol],
    };
  }

  const withScheme = raw.includes("://") ? raw : `${fallbackProtocol}://${raw}`;
  try {
    const parsed = new URL(withScheme);
    let protocol: BrokerProtocol = fallbackProtocol;
    switch (parsed.protocol.replace(/:$/, "").toLowerCase()) {
      case "mqtt":
      case "tcp":
        protocol = "mqtt";
        break;
      case "mqtts":
      case "tls":
      case "ssl":
        protocol = "mqtts";
        break;
      case "ws":
        protocol = "ws";
        break;
      case "wss":
        protocol = "wss";
        break;
    }

    const embeddedPort = parsed.port ? Number(parsed.port) : 0;
    let resolvedPort = port;
    if (embeddedPort >= 1 && embeddedPort <= 65535 && (!resolvedPort || resolvedPort === DEFAULT_PROTOCOL_PORTS[protocol] || resolvedPort === 1883)) {
      resolvedPort = embeddedPort;
    }
    if (!resolvedPort || resolvedPort < 1 || resolvedPort > 65535) {
      resolvedPort = DEFAULT_PROTOCOL_PORTS[protocol];
    }

    const pathname = parsed.pathname === "/" ? "" : parsed.pathname;
    const host = `${parsed.hostname}${pathname}${parsed.search}`;
    return { protocol, host, port: resolvedPort };
  } catch {
    const stripped = raw.replace(/^(mqtts?|wss?|tcp|tls|ssl):\/\//i, "");
    return {
      protocol: fallbackProtocol,
      host: stripped,
      port: port > 0 ? port : DEFAULT_PROTOCOL_PORTS[fallbackProtocol],
    };
  }
}

/** Composes a normalized protocol-prefixed Broker URL from a protocol selector and host input. */
export function composeBrokerUrl(protocol: BrokerProtocol, hostInput: string): string {
  const cleaned = hostInput.trim().replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, "");
  return cleaned ? `${protocol}://${cleaned}` : "";
}

/** Formats a connection's broker address with port for compact display. */
export function formatBrokerEndpoint(connection: Pick<Connection, "brokerUrl" | "port" | "tlsEnabled">): string {
  const { protocol, host, port } = parseBrokerAddress(connection.brokerUrl, connection.port, connection.tlsEnabled);
  if (!host) return "";
  const slashIdx = host.indexOf("/");
  if (slashIdx >= 0) {
    return `${protocol}://${host.slice(0, slashIdx)}:${port}${host.slice(slashIdx)}`;
  }
  return `${protocol}://${host}:${port}`;
}

export interface SubscriptionDisplayInfo {
  label: string;
  tooltip?: string;
  useMonospace: boolean;
}

/**
 * Resolves the visible label and hover tooltip for a subscription row given the display mode.
 * Falls back to `topicFilter` when `mode === "alias"` and alias is empty.
 */
export function resolveSubscriptionDisplay(
  subscription: { topicFilter: string; alias: string; enabled: boolean },
  mode: "topic" | "alias",
  locale: "zh-CN" | "en-US" = "zh-CN",
): SubscriptionDisplayInfo {
  const alias = subscription.alias.trim();
  const topic = subscription.topicFilter;
  const disabledSuffix = subscription.enabled
    ? ""
    : locale === "en-US"
      ? " (Disabled)"
      : "（已停用）";
  const disabledOnly = locale === "en-US" ? "Disabled subscription" : "已停用订阅";

  if (mode === "alias" && alias) {
    return {
      label: alias,
      tooltip: `${topic}${disabledSuffix}`,
      useMonospace: false,
    };
  }

  return {
    label: topic,
    tooltip: alias ? `${alias}${disabledSuffix}` : disabledSuffix ? disabledOnly : undefined,
    useMonospace: true,
  };
}
