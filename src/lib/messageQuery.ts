import type { AppLocale } from "./i18n";
import type { MqttMessage, MessageSearchMode, MessageTimeRange } from "./types";

export interface CompiledMessageQuery {
  ok: boolean;
  error: string | null;
  isActive: boolean;
  match: (msg: MqttMessage) => boolean;
}

type ComparisonOp = "==" | "!=" | ">=" | "<=" | ">" | "<" | "~=";

type PathSegment =
  | { kind: "prop"; key: string }
  | { kind: "wildcard" }
  | { kind: "recursive"; key?: string }
  | { kind: "index"; index: number }
  | { kind: "slice"; start?: number; end?: number }
  | { kind: "filter"; field: string; op?: ComparisonOp; rhs?: unknown; regex?: RegExp };

const JSON_CACHE_LIMIT = 800;
const parsedJsonCache = new Map<string, { valid: boolean; value: unknown }>();

function getCachedJsonPayload(msg: MqttMessage): { valid: boolean; value: unknown } {
  const key = `${msg.id}|${msg.timestampMs}|${msg.payload.length}`;
  const hit = parsedJsonCache.get(key);
  if (hit !== undefined) {
    return hit;
  }

  let entry: { valid: boolean; value: unknown };
  const trimmed = msg.payload.trim();
  if (!trimmed) {
    entry = { valid: false, value: undefined };
  } else {
    try {
      entry = { valid: true, value: JSON.parse(trimmed) };
    } catch {
      entry = { valid: false, value: undefined };
    }
  }

  if (parsedJsonCache.size >= JSON_CACHE_LIMIT) {
    const oldest = parsedJsonCache.keys().next().value;
    if (oldest !== undefined) parsedJsonCache.delete(oldest);
  }
  parsedJsonCache.set(key, entry);
  return entry;
}

function parseRegexLiteral(raw: string, defaultFlags: string): RegExp {
  const slashMatch = /^\/([\s\S]+)\/([a-zA-Z]*)$/.exec(raw);
  if (slashMatch) {
    const pattern = slashMatch[1] ?? "";
    const safeFlags = (slashMatch[2] ?? "").replace(/[gy]/g, "");
    return new RegExp(pattern, safeFlags);
  }
  return new RegExp(raw, defaultFlags);
}

function parseLiteralValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2)
  ) {
    const quote = trimmed[0]!;
    return trimmed
      .slice(1, -1)
      .replace(new RegExp(`\\\\${quote}`, "g"), quote)
      .replace(/\\\\/g, "\\");
  }
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null") return null;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  return trimmed;
}

function splitTopLevelComparison(
  expr: string,
  locale: AppLocale,
): { pathPart: string; op?: ComparisonOp; rhsRaw?: string } | { error: string } {
  let bracketDepth = 0;
  let quoteChar: string | null = null;
  let inRegex = false;

  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i]!;
    if (quoteChar) {
      if (ch === "\\" && i + 1 < expr.length) {
        i += 1;
        continue;
      }
      if (ch === quoteChar) quoteChar = null;
      continue;
    }
    if (inRegex) {
      if (ch === "\\" && i + 1 < expr.length) {
        i += 1;
        continue;
      }
      if (ch === "/") inRegex = false;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quoteChar = ch;
      continue;
    }
    if (ch === "[" || ch === "(") {
      bracketDepth += 1;
      continue;
    }
    if (ch === "]" || ch === ")") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      continue;
    }
    if (bracketDepth === 0) {
      const two = expr.slice(i, i + 2);
      if (two === "==" || two === "!=" || two === ">=" || two === "<=" || two === "~=") {
        const pathPart = expr.slice(0, i).trim();
        const rhsRaw = expr.slice(i + 2).trim();
        if (!pathPart || !rhsRaw) {
          return {
            error:
              locale === "en-US"
                ? `JSONPath comparison "${two}" is missing a left or right operand`
                : `JSONPath 比较表达式 "${two}" 缺少左值或右值`,
          };
        }
        return { pathPart, op: two, rhsRaw };
      }
      if (ch === ">" || ch === "<") {
        const pathPart = expr.slice(0, i).trim();
        const rhsRaw = expr.slice(i + 1).trim();
        if (!pathPart || !rhsRaw) {
          return {
            error:
              locale === "en-US"
                ? `JSONPath comparison "${ch}" is missing a left or right operand`
                : `JSONPath 比较表达式 "${ch}" 缺少左值或右值`,
          };
        }
        return { pathPart, op: ch, rhsRaw };
      }
      if (ch === "/") {
        inRegex = true;
      }
    }
  }

  return { pathPart: expr.trim() };
}

function parseFilterExpression(inner: string, locale: AppLocale): PathSegment | { error: string } {
  const match = /^\?\(\s*@(?:\.([A-Za-z0-9_$-]+)|\[(['"])([^'"]+)\2\])\s*(?:(==|!=|>=|<=|~=|>|<)\s*([\s\S]+))?\s*\)$/.exec(
    inner.trim(),
  );
  if (!match) {
    return {
      error:
        locale === "en-US"
          ? `Unsupported filter syntax: [${inner}]`
          : `暂不支持的过滤语法：[${inner}]`,
    };
  }
  const field = match[1] ?? match[3] ?? "";
  const op = match[4] as ComparisonOp | undefined;
  const rhsRaw = match[5];
  if (!field) {
    return { error: locale === "en-US" ? "Filter condition is missing field name" : "过滤条件缺少字段名" };
  }
  if (!op) {
    return { kind: "filter", field };
  }
  if (!rhsRaw || !rhsRaw.trim()) {
    return { error: locale === "en-US" ? "Filter condition is missing comparison value" : "过滤条件缺少比较值" };
  }
  if (op === "~=") {
    try {
      return { kind: "filter", field, op, regex: parseRegexLiteral(rhsRaw.trim(), "i") };
    } catch {
      return {
        error:
          locale === "en-US"
            ? "Invalid regular expression inside filter condition"
            : "过滤条件中的正则表达式无效",
      };
    }
  }
  return { kind: "filter", field, op, rhs: parseLiteralValue(rhsRaw) };
}

function parseJsonPathSegments(
  rawPath: string,
  locale: AppLocale,
): { segments: PathSegment[] } | { error: string } {
  let path = rawPath.trim();
  if (!path) {
    return { error: locale === "en-US" ? "Please enter a JSONPath expression" : "请输入 JSONPath 表达式" };
  }

  if (path === "$") {
    return { segments: [] };
  }
  if (path.startsWith("$")) {
    path = path.slice(1);
    if (!path.startsWith(".") && !path.startsWith("[")) {
      return {
        error:
          locale === "en-US"
            ? 'JSONPath root "$" must be followed by ".", "..", or "["'
            : 'JSONPath 根节点 "$" 后请使用 "."、".." 或 "["',
      };
    }
  } else if (!path.startsWith(".") && !path.startsWith("[")) {
    path = `.${path}`;
  }

  const segments: PathSegment[] = [];
  let i = 0;

  while (i < path.length) {
    if (path.startsWith("..", i)) {
      i += 2;
      if (i >= path.length) {
        return {
          error:
            locale === "en-US"
              ? 'Recursive operator ".." cannot end an expression'
              : '递归操作符 ".." 后不能为空',
        };
      }
      if (path[i] === "*") {
        segments.push({ kind: "recursive" });
        i += 1;
        continue;
      }
      if (path[i] === "[") {
        segments.push({ kind: "recursive" });
        continue;
      }
      const start = i;
      while (i < path.length && path[i] !== "." && path[i] !== "[") {
        i += 1;
      }
      const key = path.slice(start, i).trim();
      if (!key) {
        return {
          error:
            locale === "en-US"
              ? 'Missing property name after recursive operator ".."'
              : '递归操作符 ".." 后缺少属性名',
        };
      }
      segments.push({ kind: "recursive", key });
      continue;
    }

    if (path[i] === ".") {
      i += 1;
      if (i >= path.length) {
        return {
          error:
            locale === "en-US"
              ? 'JSONPath cannot end with "."'
              : 'JSONPath 末尾不能以 "." 结束',
        };
      }
      if (path[i] === "*") {
        segments.push({ kind: "wildcard" });
        i += 1;
        continue;
      }
      if (path[i] === "[") {
        continue;
      }
      const start = i;
      while (i < path.length && path[i] !== "." && path[i] !== "[") {
        i += 1;
      }
      const key = path.slice(start, i).trim();
      if (!key) {
        return {
          error:
            locale === "en-US"
              ? "Empty property name in JSONPath"
              : "JSONPath 中存在无效的空属性名",
        };
      }
      segments.push({ kind: "prop", key });
      continue;
    }

    if (path[i] === "[") {
      let depth = 1;
      let quote: string | null = null;
      let j = i + 1;
      while (j < path.length && depth > 0) {
        const ch = path[j]!;
        if (quote) {
          if (ch === "\\" && j + 1 < path.length) {
            j += 2;
            continue;
          }
          if (ch === quote) quote = null;
        } else if (ch === "'" || ch === '"') {
          quote = ch;
        } else if (ch === "[") {
          depth += 1;
        } else if (ch === "]") {
          depth -= 1;
        }
        j += 1;
      }
      if (depth !== 0) {
        return {
          error:
            locale === "en-US"
              ? 'Unclosed "[" bracket in JSONPath'
              : 'JSONPath 中括号 "[" 未闭合',
        };
      }

      const inner = path.slice(i + 1, j - 1).trim();
      i = j;

      if (!inner) {
        return {
          error:
            locale === "en-US"
              ? "Empty bracket selector [] in JSONPath"
              : "JSONPath 中括号内不能为空",
        };
      }
      if (inner === "*") {
        segments.push({ kind: "wildcard" });
        continue;
      }
      if (inner.startsWith("?")) {
        const filterSeg = parseFilterExpression(inner, locale);
        if ("error" in filterSeg) return filterSeg;
        segments.push(filterSeg);
        continue;
      }
      if (
        (inner.startsWith("'") && inner.endsWith("'") && inner.length >= 2) ||
        (inner.startsWith('"') && inner.endsWith('"') && inner.length >= 2)
      ) {
        segments.push({ kind: "prop", key: String(parseLiteralValue(inner)) });
        continue;
      }
      if (/^-?\d+$/.test(inner)) {
        segments.push({ kind: "index", index: Number(inner) });
        continue;
      }
      const sliceMatch = /^(-?\d*):(-?\d*)$/.exec(inner);
      if (sliceMatch) {
        const startStr = sliceMatch[1];
        const endStr = sliceMatch[2];
        segments.push({
          kind: "slice",
          start: startStr ? Number(startStr) : undefined,
          end: endStr ? Number(endStr) : undefined,
        });
        continue;
      }
      return {
        error:
          locale === "en-US"
            ? `Invalid index or property selector: [${inner}]`
            : `无效的索引或属性选择器：[${inner}]`,
      };
    }

    return {
      error:
        locale === "en-US"
          ? `JSONPath syntax error at position ${i + 1}`
          : `JSONPath 语法错误（位置 ${i + 1}）`,
    };
  }

  return { segments };
}

function compareJsonValue(lhs: unknown, op: ComparisonOp, rhs: unknown, regex?: RegExp): boolean {
  if (op === "~=") {
    if (!regex || lhs === undefined || typeof lhs === "object") {
      if (lhs !== null && typeof lhs === "object") return false;
    }
    if (lhs === undefined) return false;
    return regex ? regex.test(String(lhs)) : false;
  }

  if (op === "==") {
    if (lhs === rhs) return true;
    if (typeof lhs === "number" && typeof rhs === "number") return lhs === rhs;
    return false;
  }
  if (op === "!=") {
    return lhs !== rhs;
  }

  if (typeof lhs === "number" && typeof rhs === "number") {
    switch (op) {
      case ">":
        return lhs > rhs;
      case ">=":
        return lhs >= rhs;
      case "<":
        return lhs < rhs;
      case "<=":
        return lhs <= rhs;
    }
  }
  if (typeof lhs === "string" && typeof rhs === "string") {
    switch (op) {
      case ">":
        return lhs > rhs;
      case ">=":
        return lhs >= rhs;
      case "<":
        return lhs < rhs;
      case "<=":
        return lhs <= rhs;
    }
  }
  return false;
}

function collectRecursive(root: unknown, key: string | undefined, out: unknown[]) {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === null || typeof node !== "object") continue;

    if (Array.isArray(node)) {
      if (key === undefined) {
        for (const item of node) out.push(item);
      }
      for (let i = node.length - 1; i >= 0; i -= 1) {
        stack.push(node[i]);
      }
    } else {
      const obj = node as Record<string, unknown>;
      const keys = Object.keys(obj);
      if (key === undefined) {
        for (const k of keys) out.push(obj[k]);
      } else if (Object.prototype.hasOwnProperty.call(obj, key)) {
        out.push(obj[key]);
      }
      for (let i = keys.length - 1; i >= 0; i -= 1) {
        stack.push(obj[keys[i]!]);
      }
    }
  }
}

function evaluateJsonPath(root: unknown, segments: readonly PathSegment[]): unknown[] {
  let current: unknown[] = [root];

  for (const seg of segments) {
    if (current.length === 0) break;
    const next: unknown[] = [];

    for (const node of current) {
      switch (seg.kind) {
        case "prop": {
          if (node !== null && typeof node === "object" && !Array.isArray(node)) {
            const obj = node as Record<string, unknown>;
            if (Object.prototype.hasOwnProperty.call(obj, seg.key)) {
              next.push(obj[seg.key]);
            }
          }
          break;
        }
        case "wildcard": {
          if (Array.isArray(node)) {
            for (const item of node) next.push(item);
          } else if (node !== null && typeof node === "object") {
            for (const value of Object.values(node as Record<string, unknown>)) {
              next.push(value);
            }
          }
          break;
        }
        case "recursive": {
          collectRecursive(node, seg.key, next);
          break;
        }
        case "index": {
          if (Array.isArray(node)) {
            const idx = seg.index < 0 ? node.length + seg.index : seg.index;
            if (idx >= 0 && idx < node.length) {
              next.push(node[idx]);
            }
          }
          break;
        }
        case "slice": {
          if (Array.isArray(node)) {
            for (const item of node.slice(seg.start, seg.end)) {
              next.push(item);
            }
          }
          break;
        }
        case "filter": {
          const candidates = Array.isArray(node)
            ? node
            : node !== null && typeof node === "object"
              ? [node]
              : [];
          for (const item of candidates) {
            if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
            const obj = item as Record<string, unknown>;
            if (!Object.prototype.hasOwnProperty.call(obj, seg.field)) continue;
            const fieldVal = obj[seg.field];
            if (!seg.op) {
              if (fieldVal !== undefined && fieldVal !== null && fieldVal !== false) {
                next.push(item);
              }
            } else if (compareJsonValue(fieldVal, seg.op, seg.rhs, seg.regex)) {
              next.push(item);
            }
          }
          break;
        }
      }
    }

    current = next;
  }

  return current;
}

/**
 * Compiles a message query string according to the active search mode (`text`, `regex`, or `jsonpath`).
 */
export function compileMessageQuery(
  rawQuery: string,
  mode: MessageSearchMode,
  locale: AppLocale = "zh-CN",
): CompiledMessageQuery {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return { ok: true, error: null, isActive: false, match: () => true };
  }

  if (mode === "text") {
    const q = trimmed.toLowerCase();
    return {
      ok: true,
      error: null,
      isActive: true,
      match: (msg) =>
        msg.topic.toLowerCase().includes(q) || msg.payload.toLowerCase().includes(q),
    };
  }

  if (mode === "regex") {
    try {
      const re = parseRegexLiteral(trimmed, "i");
      return {
        ok: true,
        error: null,
        isActive: true,
        match: (msg) => re.test(msg.topic) || re.test(msg.payload),
      };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : locale === "en-US"
              ? "Invalid regular expression syntax"
              : "正则表达式语法错误",
        isActive: true,
        match: () => true,
      };
    }
  }

  const split = splitTopLevelComparison(trimmed, locale);
  if ("error" in split) {
    return { ok: false, error: split.error, isActive: true, match: () => true };
  }

  const parsedPath = parseJsonPathSegments(split.pathPart, locale);
  if ("error" in parsedPath) {
    return { ok: false, error: parsedPath.error, isActive: true, match: () => true };
  }

  let topOp = split.op;
  let topRhs: unknown;
  let topRegex: RegExp | undefined;
  if (topOp && split.rhsRaw !== undefined) {
    if (topOp === "~=") {
      try {
        topRegex = parseRegexLiteral(split.rhsRaw, "i");
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : locale === "en-US"
                ? "Invalid regular expression in JSONPath"
                : "JSONPath 正则表达式无效",
          isActive: true,
          match: () => true,
        };
      }
    } else {
      topRhs = parseLiteralValue(split.rhsRaw);
    }
  }

  const segments = parsedPath.segments;
  return {
    ok: true,
    error: null,
    isActive: true,
    match: (msg) => {
      const parsed = getCachedJsonPayload(msg);
      if (!parsed.valid) return false;
      const matches = evaluateJsonPath(parsed.value, segments);
      if (matches.length === 0) return false;
      if (!topOp) return true;
      return matches.some((val) => compareJsonValue(val, topOp, topRhs, topRegex));
    },
  };
}

/**
 * Evaluates whether a message timestamp falls inside the selected preset or custom time range.
 */
export function matchesTimeRange(
  timestampMs: number,
  timeRange: MessageTimeRange,
  nowMs = Date.now(),
): boolean {
  switch (timeRange.preset) {
    case "5m":
      return timestampMs >= nowMs - 5 * 60_000;
    case "15m":
      return timestampMs >= nowMs - 15 * 60_000;
    case "1h":
      return timestampMs >= nowMs - 60 * 60_000;
    case "24h":
      return timestampMs >= nowMs - 24 * 60 * 60_000;
    case "custom": {
      if (timeRange.startMs !== null && timestampMs < timeRange.startMs) {
        return false;
      }
      if (timeRange.endMs !== null && timestampMs > timeRange.endMs) {
        return false;
      }
      return true;
    }
    case "all":
    default:
      return true;
  }
}

/**
 * Formats an epoch millisecond timestamp as a local `YYYY-MM-DDTHH:mm` value for `datetime-local` inputs.
 */
export function formatDateTimeLocalValue(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Parses a `datetime-local` input string into epoch milliseconds, returning `null` when empty or invalid.
 */
export function parseDateTimeLocalValue(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const ms = new Date(trimmed).getTime();
  return Number.isFinite(ms) ? ms : null;
}
