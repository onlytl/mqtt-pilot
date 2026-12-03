import type { MqttMessage } from "./types";

export const CHART_SERIES_COLORS = [
  "#2563eb",
  "#16a34a",
  "#ea580c",
  "#7c3aed",
  "#0d9488",
  "#e11d48",
  "#d97706",
  "#db2777",
  "#0284c7",
  "#65a30d",
  "#9333ea",
  "#dc2626",
] as const;

export interface ChartTopicSummary {
  topic: string;
  sampleCount: number;
  latestTimestampMs: number;
  fieldCount: number;
}

export interface ChartDataPoint {
  messageId: string;
  timestampMs: number;
  value: number;
}

export interface ChartFieldSeries {
  field: string;
  points: ChartDataPoint[];
  latest: number;
  min: number;
  max: number;
  avg: number;
  delta: number | null;
}

export interface TopicTimeSeriesResult {
  topic: string;
  totalFrames: number;
  fields: string[];
  seriesMap: Map<string, ChartFieldSeries>;
  minTimestampMs: number;
  maxTimestampMs: number;
}

const NUMERIC_CACHE_LIMIT = 1000;
const numericFieldCache = new Map<string, Map<string, number> | null>();

function appendPropertyPath(prefix: string, key: string): string {
  const safeKey = /^[A-Za-z0-9_$-]+$/.test(key) ? key : `["${key}"]`;
  if (!prefix) return safeKey;
  if (safeKey.startsWith("[")) return `${prefix}${safeKey}`;
  return `${prefix}.${safeKey}`;
}

function collectNumericFields(value: unknown, prefix: string, target: Map<string, number>): void {
  if (typeof value === "number") {
    if (Number.isFinite(value)) {
      target.set(prefix || "$", value);
    }
    return;
  }
  if (value === null || typeof value !== "object") {
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      collectNumericFields(value[i], `${prefix}[${i}]`, target);
    }
    return;
  }
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    collectNumericFields(obj[key], appendPropertyPath(prefix, key), target);
  }
}

/**
 * Parses a JSON payload and extracts all finite numeric leaf paths (`temp`, `plc.VW4012`, `arr[0].v`).
 * Returns `null` if the payload is not valid JSON or contains no numeric fields.
 */
export function extractNumericFieldsFromPayload(payload: string): Map<string, number> | null {
  const trimmed = payload.trim();
  if (!trimmed) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  const target = new Map<string, number>();
  collectNumericFields(parsed, "", target);
  return target.size > 0 ? target : null;
}

export function getMessageNumericFields(msg: MqttMessage): Map<string, number> | null {
  const key = `${msg.id}|${msg.timestampMs}|${msg.payload.length}`;
  if (numericFieldCache.has(key)) {
    return numericFieldCache.get(key) ?? null;
  }

  const parsed = extractNumericFieldsFromPayload(msg.payload);
  if (numericFieldCache.size >= NUMERIC_CACHE_LIMIT) {
    const oldest = numericFieldCache.keys().next().value;
    if (oldest !== undefined) numericFieldCache.delete(oldest);
  }
  numericFieldCache.set(key, parsed);
  return parsed;
}

/**
 * Summarizes concrete topics that have at least one structured JSON message with numeric fields.
 * Ordered by latest sample timestamp descending.
 */
export function summarizeChartTopics(messages: readonly MqttMessage[]): ChartTopicSummary[] {
  const byTopic = new Map<
    string,
    { sampleCount: number; latestTimestampMs: number; fields: Set<string> }
  >();

  for (const msg of messages) {
    const numFields = getMessageNumericFields(msg);
    if (!numFields) continue;

    let acc = byTopic.get(msg.topic);
    if (!acc) {
      acc = {
        sampleCount: 0,
        latestTimestampMs: msg.timestampMs,
        fields: new Set<string>(),
      };
      byTopic.set(msg.topic, acc);
    }
    acc.sampleCount += 1;
    if (msg.timestampMs > acc.latestTimestampMs) {
      acc.latestTimestampMs = msg.timestampMs;
    }
    for (const field of numFields.keys()) {
      acc.fields.add(field);
    }
  }

  const summaries: ChartTopicSummary[] = [];
  for (const [topic, acc] of byTopic.entries()) {
    summaries.push({
      topic,
      sampleCount: acc.sampleCount,
      latestTimestampMs: acc.latestTimestampMs,
      fieldCount: acc.fields.size,
    });
  }

  summaries.sort((a, b) => {
    if (b.latestTimestampMs !== a.latestTimestampMs) {
      return b.latestTimestampMs - a.latestTimestampMs;
    }
    return a.topic.localeCompare(b.topic, undefined, { numeric: true });
  });

  return summaries;
}

/**
 * Extracts chronological time-series data for all numeric fields under a concrete topic,
 * capped to the latest `maxPoints` frames.
 */
export function buildTopicTimeSeries(
  messages: readonly MqttMessage[],
  topic: string,
  maxPoints = 200,
): TopicTimeSeriesResult {
  const chronological: { msg: MqttMessage; fields: Map<string, number> }[] = [];

  // Messages are stored newest-first; iterate backwards to preserve arrival order when timestamps tie.
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!;
    if (msg.topic !== topic) continue;
    const fields = getMessageNumericFields(msg);
    if (!fields) continue;
    chronological.push({ msg, fields });
  }

  chronological.sort((a, b) => a.msg.timestampMs - b.msg.timestampMs);

  const cap = Math.max(1, Math.round(maxPoints));
  const windowed =
    chronological.length > cap
      ? chronological.slice(chronological.length - cap)
      : chronological;

  const rawPointsByField = new Map<string, ChartDataPoint[]>();
  for (const item of windowed) {
    for (const [field, value] of item.fields.entries()) {
      let arr = rawPointsByField.get(field);
      if (!arr) {
        arr = [];
        rawPointsByField.set(field, arr);
      }
      arr.push({
        messageId: item.msg.id,
        timestampMs: item.msg.timestampMs,
        value,
      });
    }
  }

  const fields = Array.from(rawPointsByField.keys()).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );

  const seriesMap = new Map<string, ChartFieldSeries>();
  for (const field of fields) {
    const points = rawPointsByField.get(field)!;
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (const pt of points) {
      if (pt.value < min) min = pt.value;
      if (pt.value > max) max = pt.value;
      sum += pt.value;
    }
    const latest = points[points.length - 1]!.value;
    const prev = points.length >= 2 ? points[points.length - 2]!.value : undefined;
    const delta =
      prev !== undefined ? Math.round((latest - prev) * 1e6) / 1e6 : null;

    seriesMap.set(field, {
      field,
      points,
      latest,
      min,
      max,
      avg: sum / points.length,
      delta,
    });
  }

  const minTimestampMs = windowed.length > 0 ? windowed[0]!.msg.timestampMs : 0;
  const maxTimestampMs = windowed.length > 0 ? windowed[windowed.length - 1]!.msg.timestampMs : 0;

  return {
    topic,
    totalFrames: windowed.length,
    fields,
    seriesMap,
    minTimestampMs,
    maxTimestampMs,
  };
}

/**
 * Computes human-readable rounded Y-axis min/max bounds and tick values.
 */
export function computeNiceYBounds(
  minVal: number,
  maxVal: number,
  targetTicks = 5,
): { min: number; max: number; ticks: number[] } {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
    return { min: 0, max: 10, ticks: [0, 2.5, 5, 7.5, 10] };
  }

  let lo = Math.min(minVal, maxVal);
  let hi = Math.max(minVal, maxVal);

  if (lo === hi) {
    const pad = Math.max(Math.abs(lo) * 0.1, 1);
    lo -= pad;
    hi += pad;
  } else {
    const span = hi - lo;
    lo -= span * 0.06;
    hi += span * 0.06;
  }

  const rawRange = hi - lo;
  const tickCount = Math.max(2, targetTicks);
  const roughStep = rawRange / (tickCount - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / mag;

  let niceNorm = 1;
  if (norm > 5) niceNorm = 10;
  else if (norm > 2) niceNorm = 5;
  else if (norm > 1) niceNorm = 2;

  const step = niceNorm * mag;
  const niceMin = Math.floor(lo / step) * step;
  const niceMax = Math.ceil(hi / step) * step;

  const ticks: number[] = [];
  const count = Math.min(10, Math.max(2, Math.round((niceMax - niceMin) / step) + 1));
  for (let i = 0; i < count; i += 1) {
    const v = niceMin + i * step;
    ticks.push(Math.abs(v) < step * 1e-9 ? 0 : Math.round(v * 1e9) / 1e9);
  }

  return {
    min: ticks[0]!,
    max: ticks[ticks.length - 1]!,
    ticks,
  };
}

export function formatChartNumber(val: number): string {
  if (!Number.isFinite(val)) return "-";
  const abs = Math.abs(val);
  if (abs === 0) return "0";
  if (abs >= 1e7 || (abs > 0 && abs < 1e-4)) {
    return val.toExponential(2);
  }
  const rounded = Math.round(val * 1e4) / 1e4;
  return String(rounded);
}

export function formatChartTimeLabel(tsMs: number, showDate = false): string {
  const d = new Date(tsMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  if (!showDate) return time;
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${time}`;
}

export interface ShortenedFieldNames {
  commonPrefix: string;
  shortNames: Map<string, string>;
}

/**
 * Strip complete leading dot-delimited segments shared by all fields (preserving
 * at least one trailing segment). Never strips partial characters mid-segment.
 * For < 2 fields, returns empty commonPrefix and identity map.
 */
export function computeShortFieldNames(fields: readonly string[]): ShortenedFieldNames {
  const shortNames = new Map<string, string>();
  if (fields.length < 2) {
    for (const f of fields) shortNames.set(f, f);
    return { commonPrefix: "", shortNames };
  }

  const splitList = fields.map((f) => f.split("."));
  const minSegments = Math.min(...splitList.map((parts) => parts.length));
  let commonSegments = 0;
  for (let i = 0; i < minSegments - 1; i++) {
    const seg = splitList[0]![i];
    if (splitList.every((parts) => parts[i] === seg)) {
      commonSegments += 1;
    } else {
      break;
    }
  }

  if (commonSegments === 0) {
    for (const f of fields) shortNames.set(f, f);
    return { commonPrefix: "", shortNames };
  }

  const commonPrefix = `${splitList[0]!.slice(0, commonSegments).join(".")}.`;
  for (let idx = 0; idx < fields.length; idx++) {
    const full = fields[idx]!;
    const short = splitList[idx]!.slice(commonSegments).join(".");
    shortNames.set(full, short || full);
  }
  return { commonPrefix, shortNames };
}
