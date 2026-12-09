import type { AppLocale } from "./i18n";
import { compileMessageQuery } from "./messageQuery";
import { matchesTopicFilter } from "./mqttTopic";
import { renderPublishTemplateText } from "./publishVariables";
import type { MqttMessage, MqttMessageProperties } from "./types";

export type AutomationRuleKind = "auto-reply" | "alert";
export type AutomationMatchMode = "any" | "text" | "regex" | "jsonpath";
export type AutomationAlertSeverity = "info" | "warning" | "error";

export interface AutomationRule {
  id: string;
  name: string;
  enabled: boolean;
  kind: AutomationRuleKind;
  /** `null` applies to all connections; positive number targets a specific connection ID. */
  connectionId: number | null;
  topicFilter: string;
  matchMode: AutomationMatchMode;
  matchPattern: string;
  cooldownMs: number;
  // Auto-reply action
  useResponseTopic: boolean;
  replyTopic: string;
  replyPayload: string;
  replyQos: 0 | 1 | 2;
  replyRetained: boolean;
  delayMs: number;
  // Alert action
  alertSeverity: AutomationAlertSeverity;
  alertMessage: string;
  desktopNotify: boolean;
}

export interface AutomationLogEntry {
  id: string;
  timestampMs: number;
  connectionId: number;
  ruleId: string;
  ruleName: string;
  kind: AutomationRuleKind;
  severity: AutomationAlertSeverity;
  sourceTopic: string;
  targetTopic?: string;
  summary: string;
  status: "ok" | "error";
}

export interface SimulatorDraftConfig {
  deviceCount: number;
  clientIdPrefix: string;
  topicTemplate: string;
  payloadTemplate: string;
  qos: 0 | 1 | 2;
  retained: boolean;
  intervalMs: number;
  messagesPerDevice: number;
  rampUpMs: number;
}

export interface AutoReplyPlan {
  topic: string;
  payload: string;
  qos: 0 | 1 | 2;
  retained: boolean;
  delayMs: number;
  properties?: MqttMessageProperties;
}

export const DEFAULT_SIMULATOR_DRAFT_CONFIG: SimulatorDraftConfig = {
  deviceCount: 10,
  clientIdPrefix: "sim-dev-",
  topicTemplate: "devices/{{deviceId}}/telemetry",
  payloadTemplate:
    '{\n  "deviceId": "{{deviceId}}",\n  "index": {{deviceIndex}},\n  "seq": {{seq}},\n  "temperature": {{randomFloat(21.0,29.5,2)}},\n  "humidity": {{randomInt(40,68)}},\n  "ts": {{timestamp}}\n}',
  qos: 0,
  retained: false,
  intervalMs: 2000,
  messagesPerDevice: 0,
  rampUpMs: 500,
};

const RULES_STORAGE_KEY = "mqtt-pilot.automationRules.v1";

function newRuleId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `rule-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function clampNum(v: unknown, fallback: number, minVal: number, maxVal: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.max(minVal, Math.min(maxVal, Math.round(v)));
}

/** Sanitizes an array of persisted automation rules. */
export function sanitizeAutomationRules(raw: unknown): AutomationRule[] {
  if (!Array.isArray(raw)) return [];
  const list: AutomationRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const src = item as Partial<AutomationRule>;
    const id = typeof src.id === "string" && src.id.trim() ? src.id.trim() : newRuleId();
    const kind: AutomationRuleKind = src.kind === "alert" ? "alert" : "auto-reply";
    const matchMode: AutomationMatchMode =
      src.matchMode === "text" || src.matchMode === "regex" || src.matchMode === "jsonpath"
        ? src.matchMode
        : "any";
    const alertSeverity: AutomationAlertSeverity =
      src.alertSeverity === "warning" || src.alertSeverity === "error" ? src.alertSeverity : "info";
    const replyQos: 0 | 1 | 2 = src.replyQos === 0 || src.replyQos === 2 ? src.replyQos : 1;
    const connectionId =
      typeof src.connectionId === "number" && Number.isFinite(src.connectionId) && src.connectionId > 0
        ? src.connectionId
        : null;

    list.push({
      id,
      name: typeof src.name === "string" && src.name.trim() ? src.name.trim() : "Rule",
      enabled: Boolean(src.enabled ?? true),
      kind,
      connectionId,
      topicFilter: typeof src.topicFilter === "string" && src.topicFilter.trim() ? src.topicFilter.trim() : "#",
      matchMode,
      matchPattern: typeof src.matchPattern === "string" ? src.matchPattern : "",
      cooldownMs: clampNum(src.cooldownMs, 0, 0, 3_600_000),
      useResponseTopic: Boolean(src.useResponseTopic ?? true),
      replyTopic: typeof src.replyTopic === "string" ? src.replyTopic : "",
      replyPayload: typeof src.replyPayload === "string" ? src.replyPayload : "",
      replyQos,
      replyRetained: Boolean(src.replyRetained),
      delayMs: clampNum(src.delayMs, 0, 0, 60_000),
      alertSeverity,
      alertMessage: typeof src.alertMessage === "string" ? src.alertMessage : "",
      desktopNotify: Boolean(src.desktopNotify),
    });
  }
  return list;
}

/** Merge imported rules without stealing the identity of an existing rule. */
export function mergeRestoredAutomationRules(
  current: AutomationRule[],
  restored: AutomationRule[],
): AutomationRule[] {
  const result = [...current];
  const ids = new Set(current.map((rule) => rule.id));
  const currentScopes = new Map(current.map((rule) => [rule.id, rule.connectionId]));
  for (const rule of restored) {
    if (currentScopes.has(rule.id) && currentScopes.get(rule.id) === rule.connectionId) continue;
    let id = rule.id;
    while (ids.has(id)) id = newRuleId();
    ids.add(id);
    result.push(id === rule.id ? rule : { ...rule, id });
  }
  return result;
}

export function loadAutomationRules(): AutomationRule[] {
  try {
    const raw = localStorage.getItem(RULES_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeAutomationRules(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveAutomationRules(rules: readonly AutomationRule[]): void {
  try {
    localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(rules));
  } catch {
    // Ignore storage write errors
  }
}

/** Extracts a dot/index path (e.g. `data.temp` or `$.sensors[0].val`) from a JSON payload string. */
export function extractJsonDotPath(payload: string, dotPath: string): string {
  const clean = dotPath.trim().replace(/^\$\.?/, "");
  if (!clean) return "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return "";
  }

  const normalized = clean.replace(/\[(\d+)\]/g, ".$1");
  const segments = normalized.split(".").filter((s) => s.length > 0);
  let cur: unknown = parsed;

  for (const seg of segments) {
    if (cur === null || cur === undefined) return "";
    if (Array.isArray(cur)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return "";
      cur = cur[idx];
    } else if (typeof cur === "object") {
      cur = (cur as Record<string, unknown>)[seg];
    } else {
      return "";
    }
  }

  if (cur === undefined || cur === null) return "";
  if (typeof cur === "string" || typeof cur === "number" || typeof cur === "boolean") {
    return String(cur);
  }
  try {
    return JSON.stringify(cur);
  } catch {
    return "";
  }
}

/**
 * Expands automation context placeholders (`{{topic}}`, `{{payload}}`, `{{segment(n)}}`, `{{json(path)}}`)
 * as well as standard publish template variables (`{{seq}}`, `{{timestamp}}`, `{{uuid}}`, etc.).
 */
export function renderAutomationTemplate(
  template: string,
  incoming: Pick<MqttMessage, "topic" | "payload">,
  seq: number,
  nowMs?: number,
): string {
  if (!template.includes("{{")) return template;

  const segments = incoming.topic.split("/");
  const withContext = template.replace(
    /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)(?:\(\s*([^)]*?)\s*\))?\s*\}\}/g,
    (fullMatch, nameRaw: string, argRaw?: string) => {
      const name = nameRaw.trim();
      if (name === "topic" && argRaw === undefined) {
        return incoming.topic;
      }
      if (name === "payload" && argRaw === undefined) {
        return incoming.payload;
      }
      if (name === "segment" && argRaw !== undefined) {
        const idx = Number(argRaw.trim());
        if (!Number.isInteger(idx)) return "";
        const targetIdx = idx < 0 ? segments.length + idx : idx;
        return targetIdx >= 0 && targetIdx < segments.length ? (segments[targetIdx] ?? "") : "";
      }
      if (name === "json" && argRaw !== undefined) {
        return extractJsonDotPath(incoming.payload, argRaw);
      }
      return fullMatch;
    },
  );

  return renderPublishTemplateText(withContext, { seq, nowMs });
}

/** Checks whether an incoming message matches an enabled automation rule. */
export function evaluateAutomationRule(
  rule: AutomationRule,
  msg: MqttMessage,
  locale: AppLocale,
): { matched: boolean; error?: string } {
  if (!rule.enabled) return { matched: false };
  // Strict loop guard: only trigger on incoming broker messages.
  if (msg.direction !== "received") return { matched: false };
  if (rule.connectionId !== null && rule.connectionId !== msg.connectionId) {
    return { matched: false };
  }

  const filter = rule.topicFilter.trim() || "#";
  if (!matchesTopicFilter(msg.topic, filter)) {
    return { matched: false };
  }

  if (rule.matchMode === "any" || !rule.matchPattern.trim()) {
    return { matched: true };
  }

  const query = compileMessageQuery(rule.matchPattern, rule.matchMode, locale);
  if (!query.ok) {
    return { matched: false, error: query.error ?? undefined };
  }
  return { matched: query.match(msg) };
}

/** Resolves the outbound PUBLISH packet for an auto-reply rule and matched incoming message. */
export function resolveAutoReplyPlan(
  rule: AutomationRule,
  msg: MqttMessage,
  seq: number,
  nowMs?: number,
): AutoReplyPlan | null {
  if (rule.kind !== "auto-reply") return null;

  const incomingResponseTopic = msg.properties?.responseTopic?.trim() ?? "";
  const targetTopic =
    rule.useResponseTopic && incomingResponseTopic
      ? incomingResponseTopic
      : renderAutomationTemplate(rule.replyTopic, msg, seq, nowMs).trim();

  if (!targetTopic) return null;

  const renderedPayload = renderAutomationTemplate(rule.replyPayload, msg, seq, nowMs);
  const correlationData =
    rule.useResponseTopic && msg.properties?.correlationData
      ? msg.properties.correlationData
      : undefined;

  return {
    topic: targetTopic,
    payload: renderedPayload,
    qos: rule.replyQos,
    retained: rule.replyRetained,
    delayMs: rule.delayMs,
    ...(correlationData ? { properties: { correlationData } } : {}),
  };
}

export function createAckPresetRule(
  connectionId: number | null,
  locale: AppLocale,
): Omit<AutomationRule, "id"> {
  return {
    name: locale === "zh-CN" ? "设备指令自动回包 ACK" : "Device Command Auto-ACK",
    enabled: true,
    kind: "auto-reply",
    connectionId,
    topicFilter: "devices/+/cmd",
    matchMode: "any",
    matchPattern: "",
    cooldownMs: 0,
    useResponseTopic: true,
    replyTopic: "devices/{{segment(1)}}/ack",
    replyPayload:
      '{\n  "status": "ok",\n  "cmdTopic": "{{topic}}",\n  "seq": {{seq}},\n  "ts": {{timestamp}}\n}',
    replyQos: 1,
    replyRetained: false,
    delayMs: 50,
    alertSeverity: "info",
    alertMessage: "",
    desktopNotify: false,
  };
}

export function createThresholdAlertPresetRule(
  connectionId: number | null,
  locale: AppLocale,
): Omit<AutomationRule, "id"> {
  return {
    name: locale === "zh-CN" ? "温度超阈值告警 (> 80)" : "High Temperature Alert (> 80)",
    enabled: true,
    kind: "alert",
    connectionId,
    topicFilter: "#",
    matchMode: "jsonpath",
    matchPattern: "$.temperature > 80",
    cooldownMs: 5000,
    useResponseTopic: false,
    replyTopic: "",
    replyPayload: "",
    replyQos: 1,
    replyRetained: false,
    delayMs: 0,
    alertSeverity: "warning",
    alertMessage:
      locale === "zh-CN"
        ? "主题 {{topic}} 触发高温告警：temperature={{json(temperature)}}"
        : "High temperature on {{topic}}: temperature={{json(temperature)}}",
    desktopNotify: true,
  };
}

export function createErrorKeywordAlertPresetRule(
  connectionId: number | null,
  locale: AppLocale,
): Omit<AutomationRule, "id"> {
  return {
    name: locale === "zh-CN" ? "异常/故障关键字告警" : "Error / Fault Keyword Alert",
    enabled: true,
    kind: "alert",
    connectionId,
    topicFilter: "#",
    matchMode: "regex",
    matchPattern: "/\\b(error|fault|critical|panic)\\b/i",
    cooldownMs: 3000,
    useResponseTopic: false,
    replyTopic: "",
    replyPayload: "",
    replyQos: 1,
    replyRetained: false,
    delayMs: 0,
    alertSeverity: "error",
    alertMessage:
      locale === "zh-CN"
        ? "捕获异常消息 [{{topic}}]：{{payload}}"
        : "Fault detected on [{{topic}}]: {{payload}}",
    desktopNotify: true,
  };
}
