import { ArrowDownLeft, ArrowUpRight, Check, ChevronDown, Copy, Send } from "lucide-react";
import { memo, useMemo } from "react";
import { extractInlinePreview, sliceLines, tokenizeJson, type JsonToken } from "../lib/jsonHighlight";
import {
  encodePayloadBase64,
  encodePayloadHex,
  formatByteSize,
  formatJsonPayload,
  formatTimestamp,
} from "../lib/mqttTopic";
import type { TopicColor } from "../lib/topicColors";
import type { MqttMessage, PayloadFormat } from "../lib/types";

const PREVIEW_RAW_CHAR_LIMIT = 12 * 1024;
const HUGE_PREVIEW_SLICE_CHARS = 4 * 1024;
const PREVIEW_MAX_LINES = 14;
const PREVIEW_SINGLE_LINE_CHAR_LIMIT = 2400;
const HIGHLIGHT_CHAR_LIMIT = 64 * 1024;
const MAX_CACHE_ENTRIES = 600;

interface CachedDisplay {
  text: string;
  tokens: JsonToken[] | null;
  isJsonValid: boolean;
  isBinaryFormat: boolean;
  isTruncated: boolean;
  totalLines: number;
  isLong: boolean;
}

const displayCache = new Map<string, CachedDisplay>();

function setCacheEntry(key: string, value: CachedDisplay) {
  if (displayCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = displayCache.keys().next().value;
    if (oldestKey !== undefined) displayCache.delete(oldestKey);
  }
  displayCache.set(key, value);
}

function getFormattedPayload(
  msg: MqttMessage,
  format: PayloadFormat,
  allowFullPayload: boolean,
): CachedDisplay {
  const key = `${msg.id}|${msg.timestampMs}|${format}|${allowFullPayload ? "1" : "0"}`;
  const hit = displayCache.get(key);
  if (hit) return hit;

  let text = "";
  let isJsonValid = false;
  let isBinaryFormat = false;
  let isTruncated = false;
  let totalLines = 1;
  let isLong = false;

  if (!allowFullPayload && msg.payload.length > PREVIEW_RAW_CHAR_LIMIT) {
    // Skip expensive JSON.parse / full encoding on >12 KB payloads until explicitly expanded.
    const head = msg.payload.slice(0, HUGE_PREVIEW_SLICE_CHARS);
    isTruncated = true;
    isLong = true;

    if (format === "base64") {
      text = encodePayloadBase64(head);
      isBinaryFormat = true;
    } else if (format === "hex") {
      text = encodePayloadHex(head);
      isBinaryFormat = true;
    } else {
      text = head;
    }

    const sliced = sliceLines(text, PREVIEW_MAX_LINES);
    text = sliced.text;
    totalLines = sliced.totalLines;
    if (text.length > PREVIEW_SINGLE_LINE_CHAR_LIMIT) {
      text = text.slice(0, PREVIEW_SINGLE_LINE_CHAR_LIMIT);
    }
  } else {
    let fullText = msg.payload;

    if (format === "json") {
      const res = formatJsonPayload(msg.payload);
      fullText = res.formatted;
      isJsonValid = res.valid;
    } else if (format === "base64") {
      fullText = encodePayloadBase64(msg.payload);
      isBinaryFormat = true;
    } else if (format === "hex") {
      fullText = encodePayloadHex(msg.payload);
      isBinaryFormat = true;
    }

    if (!allowFullPayload) {
      const sliced = sliceLines(fullText, PREVIEW_MAX_LINES);
      totalLines = sliced.totalLines;
      text = sliced.text;
      if (sliced.clipped) {
        isLong = true;
      }
      if (text.length > PREVIEW_SINGLE_LINE_CHAR_LIMIT) {
        text = `${text.slice(0, PREVIEW_SINGLE_LINE_CHAR_LIMIT)}…`;
        isLong = true;
        isTruncated = true;
      }
    } else {
      text = fullText;
      const counted = sliceLines(fullText, Number.MAX_SAFE_INTEGER);
      totalLines = counted.totalLines;
      isLong = totalLines > PREVIEW_MAX_LINES || fullText.length > PREVIEW_SINGLE_LINE_CHAR_LIMIT;
    }
  }

  const shouldHighlight =
    format === "json" &&
    (isJsonValid || isTruncated) &&
    text.length > 0 &&
    text.length <= HIGHLIGHT_CHAR_LIMIT &&
    !isBinaryFormat &&
    (isJsonValid || text.trimStart().startsWith("{") || text.trimStart().startsWith("["));

  const tokens = shouldHighlight ? tokenizeJson(text) : null;

  const entry: CachedDisplay = {
    text,
    tokens,
    isJsonValid,
    isBinaryFormat,
    isTruncated,
    totalLines,
    isLong,
  };
  setCacheEntry(key, entry);
  return entry;
}

export function formatMessageForCopy(msg: MqttMessage, format: PayloadFormat): string {
  return getFormattedPayload(msg, format, true).text;
}

function getTokenClassName(type: JsonToken["type"]): string | undefined {
  switch (type) {
    case "key":
      return "tok-key";
    case "string":
      return "tok-string";
    case "number":
      return "tok-number";
    case "boolean":
      return "tok-boolean";
    case "null":
      return "tok-null";
    case "punct":
      return "tok-punct";
    default:
      return undefined;
  }
}

interface MessageCardProps {
  msg: MqttMessage;
  payloadFormat: PayloadFormat;
  topicColor?: TopicColor;
  isCollapsed: boolean;
  isLongExpanded: boolean;
  isCopied: boolean;
  onToggleCollapse: (id: string) => void;
  onToggleLongExpand: (id: string) => void;
  onCopy: (id: string, formattedText: string) => void;
  onFillPublish: (topic: string, payload: string, qos: 0 | 1 | 2) => void;
}

export const MessageCard = memo(function MessageCard({
  msg,
  payloadFormat,
  topicColor,
  isCollapsed,
  isLongExpanded,
  isCopied,
  onToggleCollapse,
  onToggleLongExpand,
  onCopy,
  onFillPublish,
}: MessageCardProps) {
  const isReceived = msg.direction === "received";

  const sizeLabel = useMemo(() => formatByteSize(msg.payload), [msg.payload]);
  const timeLabel = useMemo(() => formatTimestamp(msg.timestampMs), [msg.timestampMs]);
  const inlinePreview = useMemo(
    () => (isCollapsed ? extractInlinePreview(msg.payload, 140) : ""),
    [isCollapsed, msg.payload],
  );

  const display = isCollapsed
    ? null
    : getFormattedPayload(msg, payloadFormat, isLongExpanded);

  const isExpandedScroll =
    Boolean(isLongExpanded && display && (display.totalLines > 24 || display.text.length > 2400));

  function handleCopyClick(e: React.MouseEvent) {
    e.stopPropagation();
    const fullText = getFormattedPayload(msg, payloadFormat, true).text;
    onCopy(msg.id, fullText);
  }

  function handleFillClick(e: React.MouseEvent) {
    e.stopPropagation();
    onFillPublish(msg.topic, msg.payload, msg.qos);
  }

  function handleToggleBtnClick(e: React.MouseEvent) {
    e.stopPropagation();
    onToggleCollapse(msg.id);
  }

  return (
    <article
      data-message-id={msg.id}
      className={`message-card ${isReceived ? "is-received" : "is-published"}${
        isCollapsed ? " is-collapsed" : ""
      }`}
    >
      <div className="message-card-header" onClick={() => onToggleCollapse(msg.id)}>
        <div className="message-card-meta">
          <span className={`message-dir-pill ${isReceived ? "is-received" : "is-published"}`}>
            {isReceived ? (
              <ArrowDownLeft size={11} strokeWidth={2.2} aria-hidden="true" />
            ) : (
              <ArrowUpRight size={11} strokeWidth={2.2} aria-hidden="true" />
            )}
            {isReceived ? "接收" : "发布"}
          </span>

          {topicColor ? (
            <span className={`topic-color-dot is-${topicColor}`} aria-hidden="true" />
          ) : null}
          <span className="message-topic" title={msg.topic}>
            {msg.topic}
          </span>

          <span className="message-meta-chip">QoS {msg.qos}</span>
          {msg.retained ? <span className="message-meta-chip is-retain">Retain</span> : null}

          {!isCollapsed &&
          payloadFormat === "json" &&
          display &&
          !display.isJsonValid &&
          !display.isTruncated ? (
            <span className="message-meta-chip">文本</span>
          ) : null}

          {!isCollapsed && display?.isTruncated ? (
            <span className="message-meta-chip is-perf">摘要预览</span>
          ) : null}

          {isCollapsed && inlinePreview ? (
            <span className="message-inline-preview" title={inlinePreview}>
              {inlinePreview}
            </span>
          ) : null}
        </div>

        <div className="message-card-right">
          <div className="message-card-actions">
            <button
              type="button"
              className="message-icon-btn"
              title={isCopied ? "已复制" : "复制消息内容"}
              aria-label={isCopied ? "已复制" : "复制消息内容"}
              onClick={handleCopyClick}
            >
              {isCopied ? (
                <Check size={12} strokeWidth={2} aria-hidden="true" />
              ) : (
                <Copy size={12} strokeWidth={1.7} aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              className="message-icon-btn"
              title="填入发布区重发"
              aria-label="填入发布区重发"
              onClick={handleFillClick}
            >
              <Send size={12} strokeWidth={1.7} aria-hidden="true" />
            </button>
          </div>

          <span className="message-size">{sizeLabel}</span>
          <time className="message-time">{timeLabel}</time>

          <button
            type="button"
            className="message-icon-btn"
            title={isCollapsed ? "展开消息" : "收起消息"}
            aria-label={isCollapsed ? "展开消息" : "收起消息"}
            aria-expanded={!isCollapsed}
            onClick={handleToggleBtnClick}
          >
            <ChevronDown
              size={13}
              strokeWidth={1.8}
              className={`message-chevron-icon${isCollapsed ? " is-collapsed" : ""}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {!isCollapsed && display ? (
        <>
          <div className={`message-card-body${isExpandedScroll ? " is-expanded-scroll" : ""}`}>
            {display.tokens ? (
              <pre className="json-highlight-pre">
                {display.tokens.map((tok, idx) => {
                  const cls = getTokenClassName(tok.type);
                  return cls ? (
                    <span key={idx} className={cls}>
                      {tok.text}
                    </span>
                  ) : (
                    tok.text
                  );
                })}
              </pre>
            ) : (
              <pre
                className={`message-plaintext${display.isBinaryFormat ? " is-binary-encoded" : ""}`}
              >
                {display.text}
              </pre>
            )}
          </div>

          {display.isLong ? (
            <div className="message-expand-bar">
              <button
                type="button"
                className="message-expand-btn"
                onClick={() => onToggleLongExpand(msg.id)}
              >
                {isLongExpanded
                  ? "收起内容"
                  : display.isTruncated
                    ? `展开完整内容 (${sizeLabel})`
                    : `展开完整内容 (共 ${display.totalLines} 行)`}
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </article>
  );
});
