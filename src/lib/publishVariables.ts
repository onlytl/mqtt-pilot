import type { AppLocale } from "./i18n";

export interface PublishVariableContext {
  seq: number;
  nowMs?: number;
}

export interface PublishVariableHint {
  token: string;
  description: string;
  enDescription: string;
}

export const PUBLISH_VARIABLE_HINTS: readonly PublishVariableHint[] = [
  {
    token: "{{seq}}",
    description: "每次发送递增序号（1, 2, 3…）",
    enDescription: "Auto-incrementing counter per send (1, 2, 3…)",
  },
  {
    token: "{{timestamp}}",
    description: "当前 Unix 秒级时间戳",
    enDescription: "Current Unix timestamp in seconds",
  },
  {
    token: "{{timestampMs}}",
    description: "当前 Unix 毫秒级时间戳",
    enDescription: "Current Unix timestamp in milliseconds",
  },
  {
    token: "{{isoTime}}",
    description: "ISO-8601 UTC 时间字符串",
    enDescription: "ISO-8601 UTC timestamp string",
  },
  {
    token: "{{randomInt(0,100)}}",
    description: "闭区间随机整数 [min, max]",
    enDescription: "Random integer in [min, max]",
  },
  {
    token: "{{randomFloat(0,100,2)}}",
    description: "随机小数 [min, max]，可选小数位数",
    enDescription: "Random float in [min, max] with optional decimals",
  },
  {
    token: "{{uuid}}",
    description: "随机 UUID v4",
    enDescription: "Random UUID v4",
  },
];

export function formatPublishVariableTooltip(locale: AppLocale): string {
  const sep = locale === "en-US" ? "; " : "；";
  return PUBLISH_VARIABLE_HINTS.map(
    (item) => `${item.token}: ${locale === "en-US" ? item.enDescription : item.description}`,
  ).join(sep);
}

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)(?:\(\s*([^)]*?)\s*\))?\s*\}\}/g;

function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0");
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-a${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

/**
 * Reports whether input text contains at least one `{{...}}` placeholder expression.
 */
export function hasPublishVariables(text: string): boolean {
  if (!text.includes("{{")) return false;
  PLACEHOLDER_RE.lastIndex = 0;
  return PLACEHOLDER_RE.test(text);
}

/**
 * Expands supported dynamic placeholder variables (`{{seq}}`, `{{timestamp}}`, `{{randomInt(a,b)}}`, etc.).
 * Plain strings without matching tokens are returned untouched.
 */
export function renderPublishTemplateText(
  input: string,
  ctx: PublishVariableContext,
): string {
  if (!input.includes("{{")) return input;
  const nowMs = ctx.nowMs ?? Date.now();
  const timestampSec = Math.floor(nowMs / 1000);
  let isoCached: string | null = null;

  return input.replace(PLACEHOLDER_RE, (fullMatch, nameRaw: string, argsRaw?: string) => {
    const name = nameRaw.trim();

    if (name === "seq" && !argsRaw) {
      return String(ctx.seq);
    }
    if (name === "timestamp" && !argsRaw) {
      return String(timestampSec);
    }
    if (name === "timestampMs" && !argsRaw) {
      return String(nowMs);
    }
    if (name === "isoTime" && !argsRaw) {
      if (isoCached === null) {
        isoCached = new Date(nowMs).toISOString();
      }
      return isoCached;
    }
    if (name === "uuid" && !argsRaw) {
      return generateUuid();
    }

    if (name === "randomInt" && argsRaw !== undefined) {
      const parts = argsRaw.split(",").map((p) => Number(p.trim()));
      if (parts.length === 2 && parts.every((n) => Number.isFinite(n))) {
        let min = Math.ceil(Math.min(parts[0]!, parts[1]!));
        let max = Math.floor(Math.max(parts[0]!, parts[1]!));
        if (max < min) {
          const tmp = min;
          min = max;
          max = tmp;
        }
        return String(Math.floor(Math.random() * (max - min + 1)) + min);
      }
      return fullMatch;
    }

    if (name === "randomFloat" && argsRaw !== undefined) {
      const parts = argsRaw.split(",").map((p) => Number(p.trim()));
      if ((parts.length === 2 || parts.length === 3) && parts.every((n) => Number.isFinite(n))) {
        const min = Math.min(parts[0]!, parts[1]!);
        const max = Math.max(parts[0]!, parts[1]!);
        const decimals =
          parts.length === 3 ? Math.min(6, Math.max(0, Math.round(parts[2]!))) : 2;
        const val = Math.random() * (max - min) + min;
        return val.toFixed(decimals);
      }
      return fullMatch;
    }

    return fullMatch;
  });
}
