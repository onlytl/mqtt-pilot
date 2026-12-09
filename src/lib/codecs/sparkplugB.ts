import { decodeBase64ToBytes, encodeBytesToBase64 } from "../mqttTopic";
import {
  WIRE_BYTES,
  WIRE_FIXED32,
  WIRE_FIXED64,
  WIRE_VARINT,
  ProtoWireReader,
  ProtoWireWriter,
  bigIntFromUnknown,
  formatBigIntForJson,
} from "./protobuf";

export const SPARKPLUG_DATATYPES: Record<number, string> = {
  1: "Int8",
  2: "Int16",
  3: "Int32",
  4: "Int64",
  5: "UInt8",
  6: "UInt16",
  7: "UInt32",
  8: "UInt64",
  9: "Float",
  10: "Double",
  11: "Boolean",
  12: "String",
  13: "DateTime",
  14: "Text",
  15: "UUID",
  16: "DataSet",
  17: "Bytes",
  18: "File",
  19: "Template",
};

const DATATYPE_NAME_TO_ID: Record<string, number> = Object.fromEntries(
  Object.entries(SPARKPLUG_DATATYPES).map(([id, name]) => [name.toLowerCase(), Number(id)]),
);

export interface SparkplugTopicInfo {
  namespace: string;
  groupId: string;
  messageType: string;
  edgeNodeId: string;
  deviceId?: string;
}

/** Parses standard Sparkplug B topics (`spBv1.0/<group_id>/<message_type>/<edge_node_id>[/<device_id>]`). */
export function parseSparkplugBTopic(topic: string): SparkplugTopicInfo | null {
  const parts = topic.split("/");
  if (parts.length < 4 || parts[0] !== "spBv1.0") return null;
  return {
    namespace: parts[0]!,
    groupId: parts[1] ?? "",
    messageType: parts[2] ?? "",
    edgeNodeId: parts[3] ?? "",
    ...(parts[4] ? { deviceId: parts.slice(4).join("/") } : {}),
  };
}

function safeTimestampIso(msVal: number | string): string | undefined {
  const n = typeof msVal === "number" ? msVal : Number(msVal);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  try {
    return new Date(n).toISOString();
  } catch {
    return undefined;
  }
}

function interpretInt32ByDatatype(raw: bigint, datatype?: number): number {
  const u32 = Number(BigInt.asUintN(32, raw));
  switch (datatype) {
    case 1: // Int8
      return ((u32 & 0xff) << 24) >> 24;
    case 2: // Int16
      return ((u32 & 0xffff) << 16) >> 16;
    case 3: // Int32
      return u32 | 0;
    default:
      return u32;
  }
}

function interpretInt64ByDatatype(raw: bigint, datatype?: number): number | string {
  if (datatype === 4) {
    return formatBigIntForJson(BigInt.asIntN(64, raw));
  }
  return formatBigIntForJson(BigInt.asUintN(64, raw));
}

function decodeMetaData(bytes: Uint8Array): Record<string, unknown> {
  const reader = new ProtoWireReader(bytes);
  const out: Record<string, unknown> = {};
  while (reader.hasMore) {
    const { fieldNumber, wireType } = reader.readTag();
    switch (fieldNumber) {
      case 1:
        out.is_multi_part = reader.readVarintBigInt() !== 0n;
        break;
      case 2:
        out.content_type = reader.readString();
        break;
      case 3:
        out.size = formatBigIntForJson(reader.readVarintBigInt());
        break;
      case 4:
        out.seq = formatBigIntForJson(reader.readVarintBigInt());
        break;
      case 5:
        out.file_name = reader.readString();
        break;
      case 6:
        out.file_type = reader.readString();
        break;
      case 7:
        out.md5 = reader.readString();
        break;
      case 8:
        out.description = reader.readString();
        break;
      default:
        reader.skipField(wireType);
    }
  }
  return out;
}

function decodePropertyValue(bytes: Uint8Array, depth: number): unknown {
  if (depth > 16) return null;
  const reader = new ProtoWireReader(bytes);
  let propType = 0;
  let isNull = false;
  let val: unknown;

  while (reader.hasMore) {
    const { fieldNumber, wireType } = reader.readTag();
    switch (fieldNumber) {
      case 1:
        propType = reader.readVarintNumber();
        break;
      case 2:
        isNull = reader.readVarintBigInt() !== 0n;
        break;
      case 3:
        val = interpretInt32ByDatatype(reader.readVarintBigInt(), propType);
        break;
      case 4:
        val = interpretInt64ByDatatype(reader.readVarintBigInt(), propType);
        break;
      case 5:
        val = wireType === WIRE_FIXED32 ? reader.readFloat32LE() : reader.skipField(wireType);
        break;
      case 6:
        val = wireType === WIRE_FIXED64 ? reader.readFloat64LE() : reader.skipField(wireType);
        break;
      case 7:
        val = reader.readVarintBigInt() !== 0n;
        break;
      case 8:
        val = reader.readString();
        break;
      case 9:
        val = decodePropertySet(reader.readLengthDelimited(), depth + 1);
        break;
      case 10: {
        const listBytes = reader.readLengthDelimited();
        const lr = new ProtoWireReader(listBytes);
        const list: unknown[] = [];
        while (lr.hasMore) {
          const t = lr.readTag();
          if (t.fieldNumber === 1 && t.wireType === WIRE_BYTES) {
            list.push(decodePropertySet(lr.readLengthDelimited(), depth + 1));
          } else {
            lr.skipField(t.wireType);
          }
        }
        val = list;
        break;
      }
      default:
        reader.skipField(wireType);
    }
  }
  return isNull ? null : val;
}

function decodePropertySet(bytes: Uint8Array, depth: number): Record<string, unknown> {
  const reader = new ProtoWireReader(bytes);
  const keys: string[] = [];
  const values: unknown[] = [];
  while (reader.hasMore) {
    const { fieldNumber, wireType } = reader.readTag();
    if (fieldNumber === 1 && wireType === WIRE_BYTES) {
      keys.push(reader.readString());
    } else if (fieldNumber === 2 && wireType === WIRE_BYTES) {
      values.push(decodePropertyValue(reader.readLengthDelimited(), depth + 1));
    } else {
      reader.skipField(wireType);
    }
  }
  const result: Record<string, unknown> = {};
  for (let i = 0; i < keys.length; i += 1) {
    result[keys[i]!] = values[i] ?? null;
  }
  return result;
}

function decodeDataSet(bytes: Uint8Array): Record<string, unknown> {
  const reader = new ProtoWireReader(bytes);
  let numColumns = 0;
  const columns: string[] = [];
  const types: number[] = [];
  const rows: unknown[][] = [];

  while (reader.hasMore) {
    const { fieldNumber, wireType } = reader.readTag();
    switch (fieldNumber) {
      case 1:
        numColumns = reader.readVarintNumber();
        break;
      case 2:
        columns.push(reader.readString());
        break;
      case 3:
        if (wireType === WIRE_BYTES) {
          const packed = new ProtoWireReader(reader.readLengthDelimited());
          while (packed.hasMore) types.push(packed.readVarintNumber());
        } else {
          types.push(reader.readVarintNumber());
        }
        break;
      case 4: {
        const rowReader = new ProtoWireReader(reader.readLengthDelimited());
        const row: unknown[] = [];
        while (rowReader.hasMore) {
          const rt = rowReader.readTag();
          if (rt.fieldNumber === 1 && rt.wireType === WIRE_BYTES) {
            const elemReader = new ProtoWireReader(rowReader.readLengthDelimited());
            let elemVal: unknown = null;
            while (elemReader.hasMore) {
              const et = elemReader.readTag();
              switch (et.fieldNumber) {
                case 1:
                  elemVal = Number(BigInt.asUintN(32, elemReader.readVarintBigInt()));
                  break;
                case 2:
                  elemVal = formatBigIntForJson(BigInt.asUintN(64, elemReader.readVarintBigInt()));
                  break;
                case 3:
                  elemVal = elemReader.readFloat32LE();
                  break;
                case 4:
                  elemVal = elemReader.readFloat64LE();
                  break;
                case 5:
                  elemVal = elemReader.readVarintBigInt() !== 0n;
                  break;
                case 6:
                  elemVal = elemReader.readString();
                  break;
                default:
                  elemReader.skipField(et.wireType);
              }
            }
            row.push(elemVal);
          } else {
            rowReader.skipField(rt.wireType);
          }
        }
        rows.push(row);
        break;
      }
      default:
        reader.skipField(wireType);
    }
  }

  return {
    num_of_columns: numColumns || columns.length,
    columns,
    types: types.map((t) => SPARKPLUG_DATATYPES[t] ?? t),
    rows,
  };
}

function decodeMetric(bytes: Uint8Array, depth: number): Record<string, unknown> {
  if (depth > 24) throw new Error("Sparkplug B template nesting exceeded limit");
  const reader = new ProtoWireReader(bytes);
  const out: Record<string, unknown> = {};
  let datatype: number | undefined;
  let rawIntVal: bigint | undefined;
  let rawLongVal: bigint | undefined;
  let hasExplicitValue = false;
  let hoistedValue: unknown;

  while (reader.hasMore) {
    const { fieldNumber, wireType } = reader.readTag();
    switch (fieldNumber) {
      case 1:
        out.name = reader.readString();
        break;
      case 2:
        out.alias = formatBigIntForJson(reader.readVarintBigInt());
        break;
      case 3: {
        const ts = formatBigIntForJson(reader.readVarintBigInt());
        out.timestamp = ts;
        const iso = safeTimestampIso(ts);
        if (iso) out.timestampIso = iso;
        break;
      }
      case 4:
        datatype = reader.readVarintNumber();
        out.datatype = datatype;
        if (SPARKPLUG_DATATYPES[datatype]) {
          out.datatypeName = SPARKPLUG_DATATYPES[datatype];
        }
        break;
      case 5:
        out.is_historical = reader.readVarintBigInt() !== 0n;
        break;
      case 6:
        out.is_transient = reader.readVarintBigInt() !== 0n;
        break;
      case 7:
        out.is_null = reader.readVarintBigInt() !== 0n;
        break;
      case 8:
        out.metadata = decodeMetaData(reader.readLengthDelimited());
        break;
      case 9:
        out.properties = decodePropertySet(reader.readLengthDelimited(), depth + 1);
        break;
      case 10:
        rawIntVal = reader.readVarintBigInt();
        hasExplicitValue = true;
        break;
      case 11:
        rawLongVal = reader.readVarintBigInt();
        hasExplicitValue = true;
        break;
      case 12:
        hoistedValue = reader.readFloat32LE();
        hasExplicitValue = true;
        break;
      case 13:
        hoistedValue = reader.readFloat64LE();
        hasExplicitValue = true;
        break;
      case 14:
        hoistedValue = reader.readVarintBigInt() !== 0n;
        hasExplicitValue = true;
        break;
      case 15:
        hoistedValue = reader.readString();
        hasExplicitValue = true;
        break;
      case 16:
        hoistedValue = encodeBytesToBase64(reader.readLengthDelimited());
        hasExplicitValue = true;
        break;
      case 17:
        hoistedValue = decodeDataSet(reader.readLengthDelimited());
        hasExplicitValue = true;
        break;
      case 18:
        hoistedValue = decodeTemplate(reader.readLengthDelimited(), depth + 1);
        hasExplicitValue = true;
        break;
      default:
        reader.skipField(wireType);
    }
  }

  if (rawIntVal !== undefined) {
    hoistedValue = interpretInt32ByDatatype(rawIntVal, datatype);
  } else if (rawLongVal !== undefined) {
    hoistedValue = interpretInt64ByDatatype(rawLongVal, datatype);
  }

  if (out.is_null === true && !hasExplicitValue) {
    out.value = null;
  } else if (hasExplicitValue) {
    out.value = hoistedValue;
  }
  return out;
}

function decodeTemplate(bytes: Uint8Array, depth: number): Record<string, unknown> {
  const reader = new ProtoWireReader(bytes);
  const out: Record<string, unknown> = {};
  const metrics: Record<string, unknown>[] = [];
  const params: Record<string, unknown>[] = [];

  while (reader.hasMore) {
    const { fieldNumber, wireType } = reader.readTag();
    switch (fieldNumber) {
      case 1:
        out.version = reader.readString();
        break;
      case 2:
        metrics.push(decodeMetric(reader.readLengthDelimited(), depth + 1));
        break;
      case 3: {
        const pr = new ProtoWireReader(reader.readLengthDelimited());
        const pObj: Record<string, unknown> = {};
        let pType = 0;
        while (pr.hasMore) {
          const pt = pr.readTag();
          switch (pt.fieldNumber) {
            case 1:
              pObj.name = pr.readString();
              break;
            case 2:
              pType = pr.readVarintNumber();
              pObj.type = SPARKPLUG_DATATYPES[pType] ?? pType;
              break;
            case 3:
              pObj.value = interpretInt32ByDatatype(pr.readVarintBigInt(), pType);
              break;
            case 4:
              pObj.value = interpretInt64ByDatatype(pr.readVarintBigInt(), pType);
              break;
            case 5:
              pObj.value = pr.readFloat32LE();
              break;
            case 6:
              pObj.value = pr.readFloat64LE();
              break;
            case 7:
              pObj.value = pr.readVarintBigInt() !== 0n;
              break;
            case 8:
              pObj.value = pr.readString();
              break;
            default:
              pr.skipField(pt.wireType);
          }
        }
        params.push(pObj);
        break;
      }
      case 4:
        out.template_ref = reader.readString();
        break;
      case 5:
        out.is_definition = reader.readVarintBigInt() !== 0n;
        break;
      default:
        reader.skipField(wireType);
    }
  }
  if (metrics.length > 0) out.metrics = metrics;
  if (params.length > 0) out.parameters = params;
  return out;
}

/** Decodes an Eclipse Tahu Sparkplug B (`spBv1.0`) binary payload into structured JSON. */
export function decodeSparkplugB(bytes: Uint8Array, topic?: string): Record<string, unknown> {
  if (bytes.length === 0) {
    throw new Error("Empty Sparkplug B payload");
  }
  const reader = new ProtoWireReader(bytes);
  const out: Record<string, unknown> = {};
  const topicInfo = topic ? parseSparkplugBTopic(topic) : null;
  if (topicInfo) {
    out._topic = topicInfo;
  }

  const metrics: Record<string, unknown>[] = [];
  while (reader.hasMore) {
    const { fieldNumber, wireType } = reader.readTag();
    switch (fieldNumber) {
      case 1: {
        if (wireType !== WIRE_VARINT) {
          reader.skipField(wireType);
          break;
        }
        const ts = formatBigIntForJson(reader.readVarintBigInt());
        out.timestamp = ts;
        const iso = safeTimestampIso(ts);
        if (iso) out.timestampIso = iso;
        break;
      }
      case 2:
        if (wireType === WIRE_BYTES) {
          metrics.push(decodeMetric(reader.readLengthDelimited(), 0));
        } else {
          reader.skipField(wireType);
        }
        break;
      case 3:
        if (wireType === WIRE_VARINT) {
          out.seq = formatBigIntForJson(reader.readVarintBigInt());
        } else {
          reader.skipField(wireType);
        }
        break;
      case 4:
        if (wireType === WIRE_BYTES) {
          out.uuid = reader.readString();
        } else {
          reader.skipField(wireType);
        }
        break;
      case 5:
        if (wireType === WIRE_BYTES) {
          out.body = encodeBytesToBase64(reader.readLengthDelimited());
        } else {
          reader.skipField(wireType);
        }
        break;
      default:
        reader.skipField(wireType);
    }
  }
  out.metrics = metrics;
  return out;
}

// -------------------- Sparkplug B Encoder --------------------

function resolveSparkplugDatatype(rawType: unknown, value: unknown): number {
  if (typeof rawType === "number" && Number.isFinite(rawType)) {
    return Math.trunc(rawType);
  }
  if (typeof rawType === "string") {
    const mapped = DATATYPE_NAME_TO_ID[rawType.trim().toLowerCase()];
    if (mapped) return mapped;
  }
  if (typeof value === "boolean") return 11; // Boolean
  if (typeof value === "number") {
    return Number.isInteger(value) ? 3 : 10; // Int32 or Double
  }
  if (typeof value === "string") return 12; // String
  return 12;
}

function writeSparkplugMetric(writer: ProtoWireWriter, m: Record<string, unknown>): void {
  if (typeof m.name === "string" && m.name.length > 0) {
    writer.writeStringField(1, m.name);
  }
  if (m.alias !== undefined && m.alias !== null) {
    writer.writeTag(2, WIRE_VARINT);
    writer.writeVarintBigInt(bigIntFromUnknown(m.alias));
  }
  if (m.timestamp !== undefined && m.timestamp !== null) {
    writer.writeTag(3, WIRE_VARINT);
    writer.writeVarintBigInt(bigIntFromUnknown(m.timestamp));
  }

  const val = m.value;
  const datatype = resolveSparkplugDatatype(m.datatype ?? m.datatypeName, val);
  writer.writeTag(4, WIRE_VARINT);
  writer.writeVarintNumber(datatype);

  if (m.is_historical) {
    writer.writeTag(5, WIRE_VARINT);
    writer.writeVarintNumber(1);
  }
  if (m.is_transient) {
    writer.writeTag(6, WIRE_VARINT);
    writer.writeVarintNumber(1);
  }

  const isNull = m.is_null === true || val === null || val === undefined;
  if (isNull) {
    writer.writeTag(7, WIRE_VARINT);
    writer.writeVarintNumber(1);
    return;
  }

  switch (datatype) {
    case 1:
    case 2:
    case 3:
    case 5:
    case 6:
    case 7:
      writer.writeTag(10, WIRE_VARINT);
      writer.writeVarintNumber(Number(val) >>> 0);
      break;
    case 4:
    case 8:
    case 13: // DateTime
      writer.writeTag(11, WIRE_VARINT);
      writer.writeVarintBigInt(BigInt.asUintN(64, bigIntFromUnknown(val)));
      break;
    case 9:
      writer.writeTag(12, WIRE_FIXED32);
      writer.writeFloat32LE(Number(val));
      break;
    case 10:
      writer.writeTag(13, WIRE_FIXED64);
      writer.writeFloat64LE(Number(val));
      break;
    case 11:
      writer.writeTag(14, WIRE_VARINT);
      writer.writeVarintNumber(val ? 1 : 0);
      break;
    case 17:
    case 18: {
      const raw =
        val instanceof Uint8Array
          ? val
          : typeof val === "string"
            ? decodeBase64ToBytes(val)
            : new Uint8Array(0);
      writer.writeBytesField(16, raw);
      break;
    }
    default:
      writer.writeStringField(15, String(val));
      break;
  }
}

/** Encodes a Sparkplug B JSON object (`{ timestamp, seq, uuid, metrics: [...] }`) to binary protobuf wire bytes. */
export function encodeSparkplugB(input: Record<string, unknown>): Uint8Array {
  const writer = new ProtoWireWriter();
  if (input.timestamp !== undefined && input.timestamp !== null) {
    writer.writeTag(1, WIRE_VARINT);
    writer.writeVarintBigInt(bigIntFromUnknown(input.timestamp));
  }
  if (Array.isArray(input.metrics)) {
    for (const item of input.metrics) {
      if (typeof item === "object" && item !== null && !Array.isArray(item)) {
        const mw = new ProtoWireWriter();
        writeSparkplugMetric(mw, item as Record<string, unknown>);
        writer.writeBytesField(2, mw.toUint8Array());
      }
    }
  }
  if (input.seq !== undefined && input.seq !== null) {
    writer.writeTag(3, WIRE_VARINT);
    writer.writeVarintBigInt(bigIntFromUnknown(input.seq));
  }
  if (typeof input.uuid === "string" && input.uuid.length > 0) {
    writer.writeStringField(4, input.uuid);
  }
  if (typeof input.body === "string" && input.body.length > 0) {
    writer.writeBytesField(5, decodeBase64ToBytes(input.body));
  }
  return writer.toUint8Array();
}
