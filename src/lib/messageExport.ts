import { isMyGo } from "mygo-runtime";
import { System } from "../mygo";
import { formatByteSize, formatTimestamp } from "./mqttTopic";
import type { MqttMessage } from "./types";

export interface MessageExportMeta {
  connectionName?: string;
  scopeLabel?: string;
}

export interface SaveTextFileOptions {
  title: string;
  defaultName: string;
  extension: "json" | "csv";
  content: string;
  mimeType: string;
  fileDescription?: string;
}

export interface SaveTextFileOutcome {
  saved: boolean;
  path: string;
}

function tryParseJson(raw: string): unknown | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Serializes filtered MQTT messages into a structured JSON document, including parsed JSON payloads where valid.
 */
export function serializeMessagesToJson(
  messages: readonly MqttMessage[],
  meta: MessageExportMeta = {},
): string {
  const records = messages.map((msg) => {
    const parsed = tryParseJson(msg.payload);
    return {
      id: msg.id,
      timestamp: formatTimestamp(msg.timestampMs),
      timestampMs: msg.timestampMs,
      direction: msg.direction,
      topic: msg.topic,
      qos: msg.qos,
      retained: msg.retained,
      size: formatByteSize(msg.payload),
      payload: msg.payload,
      ...(parsed !== undefined ? { payloadJson: parsed } : {}),
    };
  });

  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      connectionName: meta.connectionName ?? "",
      scope: meta.scopeLabel ?? "all",
      count: records.length,
      messages: records,
    },
    null,
    2,
  );
}

/**
 * Serializes filtered MQTT messages into UTF-8 BOM CSV compatible with spreadsheet tools.
 */
export function serializeMessagesToCsv(messages: readonly MqttMessage[]): string {
  const encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  const header = "timestamp,timestampMs,direction,topic,qos,retained,sizeBytes,payload";
  const rows = messages.map((msg) => {
    const byteLength = encoder ? encoder.encode(msg.payload).length : msg.payload.length;
    return [
      escapeCsvCell(formatTimestamp(msg.timestampMs)),
      String(msg.timestampMs),
      escapeCsvCell(msg.direction),
      escapeCsvCell(msg.topic),
      String(msg.qos),
      msg.retained ? "true" : "false",
      String(byteLength),
      escapeCsvCell(msg.payload),
    ].join(",");
  });

  return `\uFEFF${[header, ...rows].join("\r\n")}`;
}

/**
 * Builds a sanitized export filename containing connection name and export timestamp.
 */
export function buildMessageExportFilename(
  connectionName: string | undefined,
  ext: "json" | "csv",
  now = new Date(),
): string {
  const safeName = (connectionName ?? "mqtt")
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "mqtt";
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${safeName}-messages-${stamp}.${ext}`;
}

/**
 * Triggers a browser/WebView file download for the generated text payload.
 */
export function triggerTextDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

type BrowserSavePickerWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName?: string;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<{
    name?: string;
    createWritable: () => Promise<{
      write: (data: string) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
};

/**
 * Prompts the user to pick a save directory and file name via native MyGo dialog (or browser picker fallback),
 * then writes the exported text content and returns the saved status and chosen file path.
 */
export async function saveTextFileWithPicker({
  title,
  defaultName,
  extension,
  content,
  mimeType,
  fileDescription,
}: SaveTextFileOptions): Promise<SaveTextFileOutcome> {
  if (isMyGo()) {
    const res = await System.saveTextFile({
      title,
      defaultName,
      extension,
      content,
    });
    return { saved: res.saved, path: res.path };
  }

  const win = typeof window !== "undefined" ? (window as BrowserSavePickerWindow) : undefined;
  if (win?.showSaveFilePicker) {
    try {
      const mimeBase = mimeType.split(";")[0] || "text/plain";
      const handle = await win.showSaveFilePicker({
        suggestedName: defaultName,
        types: [
          {
            description: fileDescription ?? `${extension.toUpperCase()} File`,
            accept: { [mimeBase]: [`.${extension}`] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      return { saved: true, path: handle.name ?? defaultName };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return { saved: false, path: "" };
      }
      throw err;
    }
  }

  triggerTextDownload(defaultName, content, mimeType);
  return { saved: true, path: "" };
}
