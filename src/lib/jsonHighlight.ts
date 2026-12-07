export type JsonTokenType =
  | "key"
  | "string"
  | "number"
  | "boolean"
  | "null"
  | "punct"
  | "plain";

export interface JsonToken {
  type: JsonTokenType;
  text: string;
}

export interface SlicedLinesResult {
  text: string;
  totalLines: number;
  clipped: boolean;
}

const MAX_INLINE_SCAN_CHARS = 280;

/**
 * Single-pass linear scanner that tokenizes JSON text into syntax spans
 * without allocating regex captures or DOM ranges.
 */
export function tokenizeJson(source: string): JsonToken[] {
  const len = source.length;
  if (len === 0) return [];

  const tokens: JsonToken[] = [];
  let i = 0;

  while (i < len) {
    const ch = source.charCodeAt(i);

    // Whitespace run
    if (ch === 32 || ch === 10 || ch === 13 || ch === 9) {
      const start = i;
      i += 1;
      while (i < len) {
        const c = source.charCodeAt(i);
        if (c !== 32 && c !== 10 && c !== 13 && c !== 9) break;
        i += 1;
      }
      tokens.push({ type: "plain", text: source.slice(start, i) });
      continue;
    }

    // String (check if followed by ':' after optional whitespace => key)
    if (ch === 34) {
      const start = i;
      i += 1;
      while (i < len) {
        const c = source.charCodeAt(i);
        if (c === 92) {
          i += i + 1 < len ? 2 : 1;
          continue;
        }
        if (c === 34) {
          i += 1;
          break;
        }
        i += 1;
      }

      let lookahead = i;
      while (lookahead < len) {
        const lc = source.charCodeAt(lookahead);
        if (lc !== 32 && lc !== 10 && lc !== 13 && lc !== 9) break;
        lookahead += 1;
      }
      const isKey = lookahead < len && source.charCodeAt(lookahead) === 58;
      tokens.push({
        type: isKey ? "key" : "string",
        text: source.slice(start, i),
      });
      continue;
    }

    // Structural punctuation: { } [ ] , :
    if (
      ch === 123 ||
      ch === 125 ||
      ch === 91 ||
      ch === 93 ||
      ch === 44 ||
      ch === 58
    ) {
      tokens.push({ type: "punct", text: source[i]! });
      i += 1;
      continue;
    }

    // Number: optional '-' followed by digit
    if (
      (ch >= 48 && ch <= 57) ||
      (ch === 45 && i + 1 < len && source.charCodeAt(i + 1) >= 48 && source.charCodeAt(i + 1) <= 57)
    ) {
      const start = i;
      i += 1;
      while (i < len) {
        const c = source.charCodeAt(i);
        if (
          (c >= 48 && c <= 57) ||
          c === 46 ||
          c === 101 ||
          c === 69 ||
          c === 43 ||
          c === 45
        ) {
          i += 1;
        } else {
          break;
        }
      }
      tokens.push({ type: "number", text: source.slice(start, i) });
      continue;
    }

    // Keywords: true / false / null
    if (ch === 116 && source.startsWith("true", i)) {
      tokens.push({ type: "boolean", text: "true" });
      i += 4;
      continue;
    }
    if (ch === 102 && source.startsWith("false", i)) {
      tokens.push({ type: "boolean", text: "false" });
      i += 5;
      continue;
    }
    if (ch === 110 && source.startsWith("null", i)) {
      tokens.push({ type: "null", text: "null" });
      i += 4;
      continue;
    }

    // Fallback plain characters until next delimiter
    const start = i;
    i += 1;
    while (i < len) {
      const c = source.charCodeAt(i);
      if (
        c === 32 ||
        c === 10 ||
        c === 13 ||
        c === 9 ||
        c === 34 ||
        c === 123 ||
        c === 125 ||
        c === 91 ||
        c === 93 ||
        c === 44 ||
        c === 58
      ) {
        break;
      }
      i += 1;
    }
    tokens.push({ type: "plain", text: source.slice(start, i) });
  }

  return tokens;
}

/**
 * Counts lines once and returns at most `maxLines` lines when `totalLines > maxLines`.
 */
export function sliceLines(text: string, maxLines: number): SlicedLinesResult {
  if (text.length === 0 || maxLines <= 0) {
    return { text: maxLines <= 0 ? "" : text, totalLines: text.length === 0 ? 1 : 0, clipped: false };
  }

  let totalLines = 1;
  let cutIndex = -1;

  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      if (totalLines === maxLines && cutIndex === -1) {
        cutIndex = i;
      }
      totalLines += 1;
    }
  }

  if (cutIndex === -1 || totalLines <= maxLines) {
    return { text, totalLines, clipped: false };
  }

  return {
    text: text.slice(0, cutIndex),
    totalLines,
    clipped: true,
  };
}

const JSON_TOKEN_CLASS_MAP: Partial<Record<JsonTokenType, string>> = {
  key: "tok-key",
  string: "tok-string",
  number: "tok-number",
  boolean: "tok-boolean",
  null: "tok-null",
  punct: "tok-punct",
};

/** Maps a JSON token type to its syntax-highlight CSS class name. */
export function getJsonTokenClassName(type: JsonTokenType): string | undefined {
  return JSON_TOKEN_CLASS_MAP[type];
}

/**
 * Produces a compact single-line O(1) preview snippet for collapsed message headers.
 */
export function extractInlinePreview(payload: string, maxChars = 140): string {
  if (!payload || maxChars <= 0) return "";
  const head = payload.length > MAX_INLINE_SCAN_CHARS ? payload.slice(0, MAX_INLINE_SCAN_CHARS) : payload;
  const collapsed = head.replace(/\s+/g, " ").trim();
  if (!collapsed) return "";
  if (collapsed.length <= maxChars && payload.length <= MAX_INLINE_SCAN_CHARS) {
    return collapsed;
  }
  const clipped = collapsed.slice(0, maxChars).trimEnd();
  return `${clipped}…`;
}
