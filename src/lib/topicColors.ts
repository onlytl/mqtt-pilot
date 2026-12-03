import type { Subscription } from "../mygo";
import { matchesTopicFilter } from "./mqttTopic";

export type TopicColor =
  | ""
  | "blue"
  | "green"
  | "orange"
  | "red"
  | "purple"
  | "teal"
  | "yellow"
  | "pink";

export interface TopicColorOption {
  value: TopicColor;
  label: string;
  enLabel: string;
}

export const TOPIC_COLOR_OPTIONS: TopicColorOption[] = [
  { value: "", label: "无标签色", enLabel: "None" },
  { value: "blue", label: "海洋蓝", enLabel: "Blue" },
  { value: "green", label: "翡翠绿", enLabel: "Green" },
  { value: "orange", label: "琥珀橙", enLabel: "Orange" },
  { value: "red", label: "朱砂红", enLabel: "Red" },
  { value: "purple", label: "丁香紫", enLabel: "Purple" },
  { value: "teal", label: "青黛绿", enLabel: "Teal" },
  { value: "yellow", label: "明黄", enLabel: "Yellow" },
  { value: "pink", label: "玫粉", enLabel: "Pink" },
];

const VALID_COLORS = new Set<string>(TOPIC_COLOR_OPTIONS.map((item) => item.value));

export function isTopicColor(value: string): value is TopicColor {
  return VALID_COLORS.has(value);
}

export function normalizeTopicColor(value?: string | null): TopicColor {
  if (!value) return "";
  const normalized = value.trim().toLowerCase();
  return isTopicColor(normalized) ? normalized : "";
}

/**
 * Resolves the display color tag for an incoming or published topic based on saved subscriptions.
 * Prefers exact topic matches first, then enabled wildcard matches, then any matching subscription.
 */
export function resolveMessageTopicColor(
  topic: string,
  subscriptions: readonly Subscription[],
): TopicColor {
  if (!topic || subscriptions.length === 0) return "";

  let fallbackWildcard: TopicColor = "";
  let disabledMatch: TopicColor = "";

  for (const sub of subscriptions) {
    const color = normalizeTopicColor(sub.color);
    if (!color) continue;
    if (!matchesTopicFilter(topic, sub.topicFilter)) continue;

    if (sub.topicFilter === topic) {
      if (sub.enabled) return color;
      if (!disabledMatch) disabledMatch = color;
      continue;
    }

    if (sub.enabled) {
      if (!fallbackWildcard) fallbackWildcard = color;
    } else if (!disabledMatch) {
      disabledMatch = color;
    }
  }

  return fallbackWildcard || disabledMatch;
}
