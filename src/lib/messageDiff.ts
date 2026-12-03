export type FieldDiffKind = "changed" | "added" | "removed";

export interface FieldDiffEntry {
  path: string;
  parentPath: string;
  leafKey: string;
  kind: FieldDiffKind;
  before?: unknown;
  after?: unknown;
  numericDelta?: number;
}

export type MessageDiffResult =
  | {
      mode: "json";
      entries: FieldDiffEntry[];
      unchangedCount: number;
      totalBeforeFields: number;
      totalAfterFields: number;
    }
  | {
      mode: "text";
      changed: boolean;
      beforeText: string;
      afterText: string;
      entries: FieldDiffEntry[];
      unchangedCount: number;
    };

function splitDisplayPath(path: string): { parentPath: string; leafKey: string } {
  const lastDot = path.lastIndexOf(".");
  if (lastDot !== -1) {
    return {
      parentPath: path.slice(0, lastDot + 1),
      leafKey: path.slice(lastDot + 1),
    };
  }
  return { parentPath: "", leafKey: path };
}

function appendPropertyPath(prefix: string, key: string): string {
  const safeKey = /^[A-Za-z0-9_$-]+$/.test(key) ? key : `["${key}"]`;
  if (!prefix) return safeKey;
  if (safeKey.startsWith("[")) return `${prefix}${safeKey}`;
  return `${prefix}.${safeKey}`;
}

function flattenJsonFields(value: unknown, prefix: string, target: Map<string, unknown>): void {
  if (value === null || typeof value !== "object") {
    target.set(prefix || "$", value);
    return;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      target.set(prefix || "$", []);
      return;
    }
    for (let i = 0; i < value.length; i += 1) {
      const nextPath = `${prefix}[${i}]`;
      flattenJsonFields(value[i], nextPath, target);
    }
    return;
  }

  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length === 0) {
    target.set(prefix || "$", {});
    return;
  }
  for (const key of keys) {
    const nextPath = appendPropertyPath(prefix, key);
    flattenJsonFields(obj[key], nextPath, target);
  }
}

function areLeafValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b) && a.length === 0 && b.length === 0) return true;
  if (
    a !== null &&
    b !== null &&
    typeof a === "object" &&
    typeof b === "object" &&
    !Array.isArray(a) &&
    !Array.isArray(b) &&
    Object.keys(a as object).length === 0 &&
    Object.keys(b as object).length === 0
  ) {
    return true;
  }
  return false;
}

const KIND_ORDER: Record<FieldDiffKind, number> = {
  changed: 0,
  added: 1,
  removed: 2,
};

/**
 * Computes field-level diffs between an older baseline payload and a newer payload.
 * Falls back to raw text comparison if either payload is not valid JSON.
 */
export function computeMessageFieldDiff(
  beforePayload: string,
  afterPayload: string,
): MessageDiffResult {
  let beforeParsed: unknown;
  let afterParsed: unknown;
  let bothJson = true;

  try {
    beforeParsed = JSON.parse(beforePayload.trim());
  } catch {
    bothJson = false;
  }

  if (bothJson) {
    try {
      afterParsed = JSON.parse(afterPayload.trim());
    } catch {
      bothJson = false;
    }
  }

  if (!bothJson) {
    return {
      mode: "text",
      changed: beforePayload !== afterPayload,
      beforeText: beforePayload,
      afterText: afterPayload,
      entries: [],
      unchangedCount: 0,
    };
  }

  const beforeMap = new Map<string, unknown>();
  const afterMap = new Map<string, unknown>();
  flattenJsonFields(beforeParsed, "", beforeMap);
  flattenJsonFields(afterParsed, "", afterMap);

  const entries: FieldDiffEntry[] = [];
  let unchangedCount = 0;

  for (const [path, beforeVal] of beforeMap.entries()) {
    if (!afterMap.has(path)) {
      const { parentPath, leafKey } = splitDisplayPath(path);
      entries.push({ path, parentPath, leafKey, kind: "removed", before: beforeVal });
      continue;
    }
    const afterVal = afterMap.get(path);
    if (areLeafValuesEqual(beforeVal, afterVal)) {
      unchangedCount += 1;
    } else {
      const { parentPath, leafKey } = splitDisplayPath(path);
      const numericDelta =
        typeof beforeVal === "number" &&
        typeof afterVal === "number" &&
        Number.isFinite(beforeVal) &&
        Number.isFinite(afterVal)
          ? Math.round((afterVal - beforeVal) * 1e6) / 1e6
          : undefined;
      entries.push({
        path,
        parentPath,
        leafKey,
        kind: "changed",
        before: beforeVal,
        after: afterVal,
        numericDelta,
      });
    }
  }

  for (const [path, afterVal] of afterMap.entries()) {
    if (!beforeMap.has(path)) {
      const { parentPath, leafKey } = splitDisplayPath(path);
      entries.push({ path, parentPath, leafKey, kind: "added", after: afterVal });
    }
  }

  entries.sort((a, b) => {
    const kindDiff = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (kindDiff !== 0) return kindDiff;
    return a.path.localeCompare(b.path, undefined, { numeric: true });
  });

  return {
    mode: "json",
    entries,
    unchangedCount,
    totalBeforeFields: beforeMap.size,
    totalAfterFields: afterMap.size,
  };
}

/**
 * Formats a primitive or empty-container diff value cleanly for compact UI display.
 */
export function formatDiffValue(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

/**
 * Formats a numeric delta with explicit sign (`+1024`, `-3.5`).
 */
export function formatNumericDelta(delta: number): string {
  return delta > 0 ? `+${delta}` : String(delta);
}
