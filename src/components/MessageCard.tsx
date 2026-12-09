import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  GitCompareArrows,
  Reply,
  Send,
} from "lucide-react";
import { memo, useMemo, useState } from "react";
import { useI18n } from "../lib/i18n";
import {
  extractInlinePreview,
  getJsonTokenClassName,
  sliceLines,
  tokenizeJson,
  type JsonToken,
} from "../lib/jsonHighlight";
import {
  computeMessageFieldDiff,
  formatDiffValue,
  formatNumericDelta,
} from "../lib/messageDiff";
import { countActiveMqtt5Properties } from "../lib/mqtt5Props";
import {
  decodeMessagePayload,
  findMatchingCodecBinding,
  type PayloadCodecConfig,
} from "../lib/codecs/codecRegistry";
import {
  encodePayloadBase64,
  encodePayloadHex,
  formatByteCount,
  formatTimestamp,
  getMessageByteLength,
} from "../lib/mqttTopic";
import type { TimestampFormat } from "../lib/settings";
import type { TopicColor } from "../lib/topicColors";
import type { BinaryCodecKind, MqttMessage, MqttMessageProperties, PayloadFormat } from "../lib/types";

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
  codecUsed?: BinaryCodecKind;
  codecBadge?: string;
  codecError?: string;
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
  codecConfig?: PayloadCodecConfig,
  codecVersion = 0,
  longPayloadThreshold = PREVIEW_RAW_CHAR_LIMIT,
  jsonIndent: 2 | 4 = 2,
): CachedDisplay {
  const key = `${msg.id}|${msg.timestampMs}|${msg.payloadBase64 ? 1 : 0}|${format}|${allowFullPayload ? "1" : "0"}|v${codecVersion}|t${longPayloadThreshold}|i${jsonIndent}`;
  const hit = displayCache.get(key);
  if (hit) return hit;

  let text = "";
  let isJsonValid = false;
  let isBinaryFormat = false;
  let isTruncated = false;
  let totalLines = 1;
  let isLong = false;
  let codecUsed: BinaryCodecKind | undefined;
  let codecBadge: string | undefined;
  let codecError: string | undefined;

  const hasBinding =
    (format === "json" || format === "auto" || format === "protobuf") &&
    Boolean(findMatchingCodecBinding(codecConfig, msg.connectionId, msg.topic));

  const skipHugeOptimize =
    !allowFullPayload &&
    !hasBinding &&
    (format === "json" || format === "plaintext" || format === "base64" || format === "hex") &&
    msg.payload.length > longPayloadThreshold &&
    !msg.payloadBase64;

  if (skipHugeOptimize) {
    // Skip expensive JSON.parse / full encoding on large payloads until explicitly expanded.
    const head = msg.payload.slice(0, Math.min(HUGE_PREVIEW_SLICE_CHARS, longPayloadThreshold));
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
    const decoded = decodeMessagePayload(msg, format, codecConfig, msg.connectionId, jsonIndent);
    const fullText = decoded.text;
    isJsonValid = decoded.isJsonValid;
    isBinaryFormat = decoded.isBinaryFormat;
    codecUsed = decoded.codecUsed;
    codecBadge = decoded.codecBadge;
    codecError = decoded.codecError;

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
    (format === "json" ||
      format === "auto" ||
      format === "protobuf" ||
      format === "msgpack" ||
      format === "cbor" ||
      format === "sparkplug_b") &&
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
    codecUsed,
    codecBadge,
    codecError,
  };
  setCacheEntry(key, entry);
  return entry;
}

export function formatMessageForCopy(
  msg: MqttMessage,
  format: PayloadFormat,
  codecConfig?: PayloadCodecConfig,
  codecVersion = 0,
  jsonIndent: 2 | 4 = 2,
): string {
  return getFormattedPayload(
    msg,
    format,
    true,
    codecConfig,
    codecVersion,
    PREVIEW_RAW_CHAR_LIMIT,
    jsonIndent,
  ).text;
}

interface MessageCardProps {
  msg: MqttMessage;
  payloadFormat: PayloadFormat;
  codecConfig?: PayloadCodecConfig;
  codecVersion?: number;
  timestampFormat?: TimestampFormat;
  longPayloadThreshold?: number;
  jsonIndent?: 2 | 4;
  topicColor?: TopicColor;
  isCollapsed: boolean;
  isLongExpanded: boolean;
  isCopied: boolean;
  diffBaseline?: MqttMessage;
  isDiffPinnedBaseline?: boolean;
  isDiffUsingPinned?: boolean;
  isDiffOpen?: boolean;
  onToggleDiff?: (id: string) => void;
  onClearPinnedBaseline?: () => void;
  onToggleCollapse: (id: string) => void;
  onToggleLongExpand: (id: string) => void;
  onCopy: (id: string, formattedText: string) => void;
  onFillPublish: (
    topic: string,
    payload: string,
    qos: 0 | 1 | 2,
    properties?: MqttMessageProperties,
  ) => void;
  onReplyToMessage?: (responseTopic: string, correlationData?: string) => void;
}

export const MessageCard = memo(function MessageCard({
  msg,
  payloadFormat,
  codecConfig,
  codecVersion = 0,
  timestampFormat = "full",
  longPayloadThreshold = PREVIEW_RAW_CHAR_LIMIT,
  jsonIndent = 2,
  topicColor,
  isCollapsed,
  isLongExpanded,
  isCopied,
  diffBaseline,
  isDiffPinnedBaseline = false,
  isDiffUsingPinned = false,
  isDiffOpen = false,
  onToggleDiff,
  onClearPinnedBaseline,
  onToggleCollapse,
  onToggleLongExpand,
  onCopy,
  onFillPublish,
  onReplyToMessage,
}: MessageCardProps) {
  const { t, locale } = useI18n();
  const isReceived = msg.direction === "received";
  const [showRawWithDiff, setShowRawWithDiff] = useState(false);

  const propsCount = useMemo(() => countActiveMqtt5Properties(msg.properties), [msg.properties]);

  const sizeLabel = useMemo(
    () => formatByteCount(getMessageByteLength(msg)),
    [msg],
  );
  const timeLabel = useMemo(
    () => formatTimestamp(msg.timestampMs, timestampFormat, locale),
    [msg.timestampMs, timestampFormat, locale],
  );
  const baselineTimeLabel = useMemo(
    () => (diffBaseline ? formatTimestamp(diffBaseline.timestampMs, timestampFormat, locale) : ""),
    [diffBaseline, timestampFormat, locale],
  );
  const inlinePreview = useMemo(
    () => (isCollapsed ? extractInlinePreview(msg.payload, 140) : ""),
    [isCollapsed, msg.payload],
  );

  const diffVisible = !isCollapsed && isDiffOpen && Boolean(diffBaseline);
  const showPayloadBody = !isCollapsed && (!diffVisible || showRawWithDiff);

  const display = showPayloadBody
    ? getFormattedPayload(
        msg,
        payloadFormat,
        isLongExpanded,
        codecConfig,
        codecVersion,
        longPayloadThreshold,
        jsonIndent,
      )
    : null;

  const diffResult = useMemo(() => {
    if (!diffVisible || !diffBaseline) return null;
    const beforeDecoded = decodeMessagePayload(
      diffBaseline,
      payloadFormat,
      codecConfig,
      diffBaseline.connectionId,
    );
    const currentDecoded = decodeMessagePayload(msg, payloadFormat, codecConfig, msg.connectionId);
    const beforeRaw =
      beforeDecoded.codecUsed && !beforeDecoded.codecError ? beforeDecoded.text : diffBaseline.payload;
    const currentRaw =
      currentDecoded.codecUsed && !currentDecoded.codecError ? currentDecoded.text : msg.payload;
    return computeMessageFieldDiff(beforeRaw, currentRaw);
  }, [codecConfig, diffBaseline, diffVisible, msg, payloadFormat]);

  const isExpandedScroll =
    Boolean(isLongExpanded && display && (display.totalLines > 24 || display.text.length > 2400));

  function handleDiffClick(e: React.MouseEvent) {
    e.stopPropagation();
    onToggleDiff?.(msg.id);
  }

  function handleCopyClick(e: React.MouseEvent) {
    e.stopPropagation();
    const fullText = getFormattedPayload(msg, payloadFormat, true, codecConfig, codecVersion).text;
    onCopy(msg.id, fullText);
  }

  function handleFillClick(e: React.MouseEvent) {
    e.stopPropagation();
    const filledPayload =
      display?.codecUsed && !display.codecError
        ? getFormattedPayload(msg, payloadFormat, true, codecConfig, codecVersion).text
        : msg.payload;
    onFillPublish(msg.topic, filledPayload, msg.qos, msg.properties);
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
            {isReceived ? t("messages.received") : t("messages.published")}
          </span>

          {topicColor ? (
            <span className={`topic-color-dot is-${topicColor}`} aria-hidden="true" />
          ) : null}
          <span className="message-topic" title={msg.topic}>
            {msg.topic}
          </span>

          <span className="message-meta-chip">QoS {msg.qos}</span>
          {msg.retained ? <span className="message-meta-chip is-retain">Retain</span> : null}
          {propsCount > 0 ? (
            <span className="message-meta-chip is-mqtt5">
              {t("props.cardBadgeCount", { count: propsCount })}
            </span>
          ) : null}
          {isDiffPinnedBaseline ? (
            <span className="message-meta-chip is-diff-baseline">{t("diff.badgeBaseline")}</span>
          ) : null}

          {!isCollapsed && display?.codecBadge ? (
            <span className={`message-meta-chip is-codec${display.codecError ? " is-error" : ""}`}>
              {display.codecBadge}
            </span>
          ) : null}

          {!isCollapsed &&
          payloadFormat === "json" &&
          display &&
          !display.isJsonValid &&
          !display.isTruncated &&
          !display.codecUsed ? (
            <span className="message-meta-chip">{t("messages.textBadge")}</span>
          ) : null}

          {!isCollapsed && display?.isTruncated ? (
            <span className="message-meta-chip is-perf">{t("messages.previewBadge")}</span>
          ) : null}

          {isCollapsed && inlinePreview ? (
            <span className="message-inline-preview" title={inlinePreview}>
              {inlinePreview}
            </span>
          ) : null}
        </div>

        <div className="message-card-right">
          <div className="message-card-actions">
            {diffBaseline && onToggleDiff ? (
              <button
                type="button"
                className={`message-icon-btn${isDiffOpen ? " is-active" : ""}`}
                title={
                  isDiffOpen
                    ? t("diff.closeTooltip")
                    : isDiffUsingPinned
                      ? t("diff.pinnedTooltip")
                      : t("diff.previousTooltip")
                }
                aria-label={isDiffOpen ? t("diff.closeTooltip") : t("diff.aria")}
                aria-pressed={isDiffOpen}
                onClick={handleDiffClick}
              >
                <GitCompareArrows size={12} strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}

            <button
              type="button"
              className="message-icon-btn"
              title={isCopied ? t("messages.copied") : t("messages.copyPayload")}
              aria-label={isCopied ? t("messages.copied") : t("messages.copyPayload")}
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
              title={t("messages.resend")}
              aria-label={t("messages.resend")}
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
            title={isCollapsed ? t("messages.expandMsg") : t("messages.collapseMsg")}
            aria-label={isCollapsed ? t("messages.expandMsg") : t("messages.collapseMsg")}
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

      {!isCollapsed && propsCount > 0 && msg.properties ? (
        <div className="message-props-box">
          <div className="message-props-chips">
            {msg.properties.contentType ? (
              <span className="message-props-chip">
                <span className="message-props-k">{t("props.contentType")}:</span>
                <code className="message-props-v">{msg.properties.contentType}</code>
              </span>
            ) : null}

            {msg.properties.payloadFormatIndicator === 0 ||
            msg.properties.payloadFormatIndicator === 1 ? (
              <span className="message-props-chip">
                <span className="message-props-k">{t("props.payloadFormat")}:</span>
                <code className="message-props-v">
                  {msg.properties.payloadFormatIndicator === 1
                    ? t("props.payloadFormatChip1")
                    : t("props.payloadFormatChip0")}
                </code>
              </span>
            ) : null}

            {msg.properties.responseTopic ? (
              <span className="message-props-chip">
                <span className="message-props-k">{t("props.responseTopic")}:</span>
                <code className="message-props-v">{msg.properties.responseTopic}</code>
                {onReplyToMessage ? (
                  <button
                    type="button"
                    className="message-props-reply-btn"
                    title={t("props.replyTooltip")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onReplyToMessage(
                        msg.properties!.responseTopic!,
                        msg.properties?.correlationData,
                      );
                    }}
                  >
                    <Reply size={11} strokeWidth={2} aria-hidden="true" />
                    <span>{t("props.replyAction")}</span>
                  </button>
                ) : null}
              </span>
            ) : null}

            {msg.properties.correlationData ? (
              <span className="message-props-chip">
                <span className="message-props-k">{t("props.correlationData")}:</span>
                <code className="message-props-v">{msg.properties.correlationData}</code>
              </span>
            ) : null}

            {msg.properties.messageExpiryInterval !== undefined ? (
              <span className="message-props-chip">
                <span className="message-props-k">{t("props.messageExpiry")}:</span>
                <code className="message-props-v">
                  {t("props.expiryValue", { seconds: msg.properties.messageExpiryInterval })}
                </code>
              </span>
            ) : null}

            {msg.properties.topicAlias !== undefined ? (
              <span className="message-props-chip">
                <span className="message-props-k">{t("props.topicAlias")}:</span>
                <code className="message-props-v">
                  {t("props.aliasValue", { alias: msg.properties.topicAlias })}
                </code>
              </span>
            ) : null}

            {msg.properties.userProperties?.map((up, idx) => (
              <span key={`${up.key}:${idx}`} className="message-props-chip is-user">
                <span className="message-props-k">{up.key}=</span>
                <code className="message-props-v">{up.value}</code>
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {diffVisible && diffResult ? (
        <div className="message-diff-panel">
          <div className="message-diff-header">
            <div className="message-diff-summary">
              {diffResult.mode === "json" ? (
                <span>
                  {diffResult.entries.length > 0
                    ? t("diff.changedSummary", {
                        changed: diffResult.entries.length,
                        unchanged: diffResult.unchangedCount,
                      })
                    : t("diff.unchangedSummary", { count: diffResult.unchangedCount })}
                </span>
              ) : (
                <span>{diffResult.changed ? t("diff.textChanged") : t("diff.textSame")}</span>
              )}
              <span className="message-diff-ref-time">
                {isDiffUsingPinned ? t("diff.baselineRef") : t("diff.previousRef")} {baselineTimeLabel}
              </span>
            </div>

            <div className="message-diff-controls">
              {isDiffUsingPinned && onClearPinnedBaseline ? (
                <button
                  type="button"
                  className="message-diff-ctrl-btn"
                  onClick={onClearPinnedBaseline}
                >
                  {t("diff.backToPrevious")}
                </button>
              ) : null}
              <button
                type="button"
                className="message-diff-ctrl-btn"
                onClick={() => setShowRawWithDiff((v) => !v)}
              >
                {showRawWithDiff ? t("diff.only") : t("diff.showFull")}
              </button>
            </div>
          </div>

          {diffResult.mode === "json" ? (
            diffResult.entries.length === 0 ? (
              <div className="message-diff-empty">{t("diff.jsonSame")}</div>
            ) : (
              <div className="message-diff-list">
                {diffResult.entries.map((entry) => (
                  <div key={`${entry.kind}:${entry.path}`} className={`message-diff-row is-${entry.kind}`}>
                    <span className="diff-kind-badge">
                      {entry.kind === "changed" ? "~" : entry.kind === "added" ? "+" : "-"}
                    </span>
                    <span className="diff-path" title={entry.path}>
                      {entry.parentPath ? (
                        <span className="diff-path-parent">{entry.parentPath}</span>
                      ) : null}
                      <span className="diff-path-leaf">{entry.leafKey}</span>
                    </span>
                    <span className="diff-values">
                      {entry.kind === "changed" ? (
                        <>
                          <span className="diff-val-before">{formatDiffValue(entry.before)}</span>
                          <span className="diff-arrow" aria-hidden="true">→</span>
                          <span className="diff-val-after">{formatDiffValue(entry.after)}</span>
                          {entry.numericDelta !== undefined && entry.numericDelta !== 0 ? (
                            <span
                              className={`diff-delta ${
                                entry.numericDelta > 0 ? "is-pos" : "is-neg"
                              }`}
                            >
                              {formatNumericDelta(entry.numericDelta)}
                            </span>
                          ) : null}
                        </>
                      ) : entry.kind === "added" ? (
                        <span className="diff-val-after">{formatDiffValue(entry.after)}</span>
                      ) : (
                        <span className="diff-val-before">{formatDiffValue(entry.before)}</span>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="message-diff-text-fallback">
              <div>
                <span className="diff-text-label">{t("diff.baselineLabel")}</span>
                <code>{diffResult.beforeText.slice(0, 200)}</code>
              </div>
              <div>
                <span className="diff-text-label">{t("diff.currentLabel")}</span>
                <code>{diffResult.afterText.slice(0, 200)}</code>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {showPayloadBody && display ? (
        <>
          {display.codecError ? (
            <div className="message-codec-error">
              {t("codecs.cardDecodeError", { error: display.codecError })}
            </div>
          ) : display.codecBadge === "Protobuf (Raw)" ? (
            <div className="message-codec-hint">{t("codecs.protoRawFallback")}</div>
          ) : null}

          <div className={`message-card-body${isExpandedScroll ? " is-expanded-scroll" : ""}`}>
            {display.tokens ? (
              <pre className="json-highlight-pre">
                {display.tokens.map((tok, idx) => {
                  const cls = getJsonTokenClassName(tok.type);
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
                  ? t("messages.collapseContent")
                  : display.isTruncated
                    ? t("messages.expandFullSize", { size: sizeLabel })
                    : t("messages.expandFullLines", { lines: display.totalLines })}
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </article>
  );
});
