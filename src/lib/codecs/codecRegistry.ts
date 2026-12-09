import {
  decodeBase64ToBytes,
  encodeBytesToBase64,
  encodeBytesToHex,
  decodeHexToBytes,
  formatJsonPayload,
  getMessageRawBytes,
  matchesTopicFilter,
} from "../mqttTopic";
import type { BinaryCodecKind, MqttMessage, PayloadFormat, PublishBinaryEncoding } from "../types";
import { decodeCbor, encodeCbor } from "./cbor";
import { decodeMsgPack, encodeMsgPack } from "./msgpack";
import {
  decodeProtobufRaw,
  decodeProtobufWithSchema,
  encodeProtobufWithSchema,
  parseProtoSchema,
  type ParsedProtoSchema,
} from "./protobuf";
import { decodeSparkplugB, encodeSparkplugB } from "./sparkplugB";

const utf8Decoder = new TextDecoder("utf-8", { fatal: false });
const utf8Encoder = new TextEncoder();

export interface ProtoSchemaDef {
  id: string;
  name: string;
  content: string;
  updatedAtMs: number;
}

export interface TopicCodecBinding {
  id: string;
  name: string;
  enabled: boolean;
  /** `null` applies to all connections; a positive number targets one connection. */
  connectionId: number | null;
  topicFilter: string;
  codec: BinaryCodecKind;
  protoSchemaId?: string;
  protoMessageType?: string;
}

export interface PayloadCodecConfig {
  schemas: ProtoSchemaDef[];
  bindings: TopicCodecBinding[];
}

export interface DecodedPayloadResult {
  text: string;
  isJsonValid: boolean;
  isBinaryFormat: boolean;
  codecUsed?: BinaryCodecKind;
  codecBadge?: string;
  codecError?: string;
}

export interface EncodedPublishResult {
  bytes: Uint8Array;
  payloadBase64: string;
  byteLength: number;
}

const CODEC_STORAGE_KEY = "mqtt-pilot.payloadCodecs.v1";

export const DEFAULT_PAYLOAD_CODEC_CONFIG: PayloadCodecConfig = {
  schemas: [],
  bindings: [],
};

export const SAMPLE_PROTO_SCHEMA = `syntax = "proto3";
package iot.v1;

enum DeviceStatus {
  UNKNOWN = 0;
  ONLINE = 1;
  OFFLINE = 2;
  FAULT = 3;
}

message Telemetry {
  string device_id = 1;
  int64 timestamp = 2;
  double temperature = 3;
  float humidity = 4;
  DeviceStatus status = 5;
  repeated int32 registers = 6;
  map<string, string> tags = 7;
}
`;

const parsedSchemaCache = new Map<string, ParsedProtoSchema>();

/** Parses and memoizes a Protobuf schema definition by ID and content hash key. */
export function getParsedProtoSchema(schema: ProtoSchemaDef): ParsedProtoSchema {
  const key = `${schema.id}:${schema.content}`;
  const cached = parsedSchemaCache.get(key);
  if (cached) return cached;
  const parsed = parseProtoSchema(schema.content);
  if (parsedSchemaCache.size > 100) {
    const oldest = parsedSchemaCache.keys().next().value;
    if (oldest !== undefined) parsedSchemaCache.delete(oldest);
  }
  parsedSchemaCache.set(key, parsed);
  return parsed;
}

function isBinaryCodecKind(val: unknown): val is BinaryCodecKind {
  return val === "protobuf" || val === "msgpack" || val === "cbor" || val === "sparkplug_b";
}

/** Validates and normalizes persisted codec schemas and topic bindings safely. */
export function sanitizePayloadCodecConfig(raw: unknown): PayloadCodecConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { schemas: [], bindings: [] };
  }
  const src = raw as Partial<PayloadCodecConfig>;
  const schemas: ProtoSchemaDef[] = [];
  const schemaIds = new Set<string>();

  if (Array.isArray(src.schemas)) {
    for (const item of src.schemas) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Partial<ProtoSchemaDef>;
      const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : "";
      const name = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : "";
      const content = typeof rec.content === "string" ? rec.content : "";
      if (!id || !name || schemaIds.has(id)) continue;
      schemaIds.add(id);
      schemas.push({
        id,
        name,
        content,
        updatedAtMs: typeof rec.updatedAtMs === "number" && Number.isFinite(rec.updatedAtMs) ? rec.updatedAtMs : Date.now(),
      });
    }
  }

  const bindings: TopicCodecBinding[] = [];
  const bindingIds = new Set<string>();
  if (Array.isArray(src.bindings)) {
    for (const item of src.bindings) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Partial<TopicCodecBinding>;
      const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : "";
      const topicFilter = typeof rec.topicFilter === "string" ? rec.topicFilter.trim() : "";
      if (!id || !topicFilter || bindingIds.has(id) || !isBinaryCodecKind(rec.codec)) continue;
      bindingIds.add(id);
      const connectionId =
        typeof rec.connectionId === "number" && Number.isFinite(rec.connectionId) && rec.connectionId > 0
          ? rec.connectionId
          : null;
      bindings.push({
        id,
        name: typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : topicFilter,
        enabled: rec.enabled !== false,
        connectionId,
        topicFilter,
        codec: rec.codec,
        ...(typeof rec.protoSchemaId === "string" && rec.protoSchemaId
          ? { protoSchemaId: rec.protoSchemaId }
          : {}),
        ...(typeof rec.protoMessageType === "string" && rec.protoMessageType
          ? { protoMessageType: rec.protoMessageType }
          : {}),
      });
    }
  }

  return { schemas, bindings };
}

/** Loads persisted codec schemas and topic bindings from `localStorage`. */
export function loadPayloadCodecConfig(): PayloadCodecConfig {
  if (typeof window === "undefined") return DEFAULT_PAYLOAD_CODEC_CONFIG;
  try {
    const raw = window.localStorage.getItem(CODEC_STORAGE_KEY);
    if (!raw) return DEFAULT_PAYLOAD_CODEC_CONFIG;
    return sanitizePayloadCodecConfig(JSON.parse(raw));
  } catch {
    return DEFAULT_PAYLOAD_CODEC_CONFIG;
  }
}

/** Saves codec schemas and topic bindings into `localStorage`. */
export function savePayloadCodecConfig(config: PayloadCodecConfig): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CODEC_STORAGE_KEY, JSON.stringify(sanitizePayloadCodecConfig(config)));
  } catch {
    // Ignore storage quota errors
  }
}

/** Finds the highest-priority enabled codec binding matching `(connectionId, topic)`. */
export function findMatchingCodecBinding(
  config: PayloadCodecConfig | undefined,
  connectionId: number | undefined,
  topic: string,
): TopicCodecBinding | undefined {
  if (!config || config.bindings.length === 0 || !topic) return undefined;

  if (connectionId !== undefined && connectionId > 0) {
    const scoped = config.bindings.find(
      (b) => b.enabled && b.connectionId === connectionId && matchesTopicFilter(topic, b.topicFilter),
    );
    if (scoped) return scoped;
  }

  return config.bindings.find(
    (b) => b.enabled && b.connectionId === null && matchesTopicFilter(topic, b.topicFilter),
  );
}

function codecDisplayName(codec: BinaryCodecKind): string {
  switch (codec) {
    case "protobuf":
      return "Protobuf";
    case "msgpack":
      return "MessagePack";
    case "cbor":
      return "CBOR";
    case "sparkplug_b":
      return "Sparkplug B";
  }
}

/** Decodes raw bytes with one of the 4 supported binary codecs and formats the result as JSON. */
export function decodeBinaryWithCodec(
  rawBytes: Uint8Array,
  codec: BinaryCodecKind,
  options?: {
    topic?: string;
    schema?: ProtoSchemaDef;
    messageType?: string;
    jsonIndent?: 2 | 4;
  },
): DecodedPayloadResult {
  try {
    let decoded: unknown;
    let badge = codecDisplayName(codec);

    switch (codec) {
      case "msgpack":
        decoded = decodeMsgPack(rawBytes);
        break;
      case "cbor":
        decoded = decodeCbor(rawBytes);
        break;
      case "sparkplug_b":
        decoded = decodeSparkplugB(rawBytes, options?.topic);
        break;
      case "protobuf": {
        if (options?.schema && options?.messageType) {
          const parsed = getParsedProtoSchema(options.schema);
          decoded = decodeProtobufWithSchema(rawBytes, parsed, options.messageType);
          const shortType = options.messageType.split(".").pop() ?? options.messageType;
          badge = `Protobuf · ${shortType}`;
        } else {
          decoded = decodeProtobufRaw(rawBytes);
          badge = "Protobuf (Raw)";
        }
        break;
      }
    }

    return {
      text: JSON.stringify(decoded, null, options?.jsonIndent ?? 2),
      isJsonValid: true,
      isBinaryFormat: false,
      codecUsed: codec,
      codecBadge: badge,
    };
  } catch (err) {
    return {
      text: encodeBytesToHex(rawBytes),
      isJsonValid: false,
      isBinaryFormat: true,
      codecUsed: codec,
      codecBadge: `${codecDisplayName(codec)}!`,
      codecError: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Decodes an `MqttMessage` according to the active view `format` and configured `codecConfig` bindings.
 * Preserves lossless raw bytes via `msg.payloadBase64` for Base64/Hex/Binary codecs.
 */
export function decodeMessagePayload(
  msg: Pick<MqttMessage, "topic" | "payload" | "payloadBase64" | "connectionId">,
  format: PayloadFormat,
  codecConfig?: PayloadCodecConfig,
  activeConnectionId?: number,
  jsonIndent: 2 | 4 = 2,
): DecodedPayloadResult {
  const rawBytes = getMessageRawBytes(msg);

  if (format === "plaintext") {
    return {
      text: msg.payloadBase64 ? utf8Decoder.decode(rawBytes) : msg.payload,
      isJsonValid: false,
      isBinaryFormat: false,
    };
  }
  if (format === "base64") {
    return {
      text: encodeBytesToBase64(rawBytes),
      isJsonValid: false,
      isBinaryFormat: true,
    };
  }
  if (format === "hex") {
    return {
      text: encodeBytesToHex(rawBytes),
      isJsonValid: false,
      isBinaryFormat: true,
    };
  }

  const connId = activeConnectionId ?? msg.connectionId;
  const matchedBinding = findMatchingCodecBinding(codecConfig, connId, msg.topic);
  const resolveBindingSchema = (b: TopicCodecBinding | undefined) =>
    b?.protoSchemaId ? codecConfig?.schemas.find((s) => s.id === b.protoSchemaId) : undefined;

  if (format === "msgpack" || format === "cbor" || format === "sparkplug_b" || format === "protobuf") {
    const schema =
      format === "protobuf" && matchedBinding?.codec === "protobuf"
        ? resolveBindingSchema(matchedBinding)
        : undefined;
    const messageType =
      format === "protobuf" && matchedBinding?.codec === "protobuf"
        ? matchedBinding.protoMessageType
        : undefined;
    return decodeBinaryWithCodec(rawBytes, format, {
      topic: msg.topic,
      schema,
      messageType,
      jsonIndent,
    });
  }

  // `auto` or `json` format: honor explicit enabled topic bindings first.
  if (matchedBinding) {
    const schema =
      matchedBinding.codec === "protobuf" ? resolveBindingSchema(matchedBinding) : undefined;
    return decodeBinaryWithCodec(rawBytes, matchedBinding.codec, {
      topic: msg.topic,
      schema,
      messageType: matchedBinding.protoMessageType,
      jsonIndent,
    });
  }

  if (format === "auto") {
    if (msg.topic.startsWith("spBv1.0/") && rawBytes.length > 0) {
      const spResult = decodeBinaryWithCodec(rawBytes, "sparkplug_b", {
        topic: msg.topic,
        jsonIndent,
      });
      if (!spResult.codecError) {
        return spResult;
      }
    }
    const jsonRes = formatJsonPayload(msg.payload, jsonIndent);
    if (jsonRes.valid) {
      return {
        text: jsonRes.formatted,
        isJsonValid: true,
        isBinaryFormat: false,
      };
    }
    return {
      text: msg.payload,
      isJsonValid: false,
      isBinaryFormat: false,
    };
  }

  // Default `"json"` view without matched binding: preserve standard JSON formatting behavior.
  const res = formatJsonPayload(msg.payload, jsonIndent);
  return {
    text: res.formatted,
    isJsonValid: res.valid,
    isBinaryFormat: false,
  };
}

/** Encodes publish editor input (JSON / Hex / Base64) into raw bytes and `payloadBase64` for `MQTT.publish`. */
export function encodePublishPayload(
  payloadText: string,
  encoding: PublishBinaryEncoding,
  options?: {
    schema?: ProtoSchemaDef;
    messageType?: string;
  },
): EncodedPublishResult {
  let bytes: Uint8Array;

  switch (encoding) {
    case "none":
      bytes = utf8Encoder.encode(payloadText);
      break;
    case "hex":
      bytes = decodeHexToBytes(payloadText);
      break;
    case "base64":
      bytes = decodeBase64ToBytes(payloadText);
      break;
    case "msgpack": {
      const parsed: unknown = payloadText.trim() ? JSON.parse(payloadText) : {};
      bytes = encodeMsgPack(parsed);
      break;
    }
    case "cbor": {
      const parsed: unknown = payloadText.trim() ? JSON.parse(payloadText) : {};
      bytes = encodeCbor(parsed);
      break;
    }
    case "sparkplug_b": {
      const parsed: unknown = payloadText.trim() ? JSON.parse(payloadText) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Sparkplug B payload JSON must be an object");
      }
      bytes = encodeSparkplugB(parsed as Record<string, unknown>);
      break;
    }
    case "protobuf": {
      if (!options?.schema || !options.messageType) {
        throw new Error("Select a Protobuf schema and message type before publishing");
      }
      const parsedProtoSchema = getParsedProtoSchema(options.schema);
      const parsed: unknown = payloadText.trim() ? JSON.parse(payloadText) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Protobuf payload JSON must be an object");
      }
      bytes = encodeProtobufWithSchema(
        parsed as Record<string, unknown>,
        parsedProtoSchema,
        options.messageType,
      );
      break;
    }
  }

  return {
    bytes,
    payloadBase64: encodeBytesToBase64(bytes),
    byteLength: bytes.length,
  };
}
