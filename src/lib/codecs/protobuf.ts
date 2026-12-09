import { decodeBase64ToBytes, encodeBytesToBase64 } from "../mqttTopic";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: false });
const utf8StrictDecoder = new TextDecoder("utf-8", { fatal: true });

// -------------------- Low-level Protobuf Wire Helpers --------------------

export const WIRE_VARINT = 0;
export const WIRE_FIXED64 = 1;
export const WIRE_BYTES = 2;
export const WIRE_START_GROUP = 3;
export const WIRE_END_GROUP = 4;
export const WIRE_FIXED32 = 5;

export class ProtoWireReader {
  private offset = 0;
  private readonly view: DataView;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get hasMore(): boolean {
    return this.offset < this.bytes.length;
  }

  readVarintBigInt(): bigint {
    let result = 0n;
    let shift = 0n;
    for (let i = 0; i < 10; i += 1) {
      if (this.offset >= this.bytes.length) {
        throw new Error(`Protobuf unexpected EOF reading varint at offset ${this.offset}`);
      }
      const b = this.bytes[this.offset]!;
      this.offset += 1;
      result |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) {
        return result;
      }
      shift += 7n;
    }
    throw new Error("Protobuf varint overflow (>10 bytes)");
  }

  readVarintNumber(): number {
    const bi = this.readVarintBigInt();
    if (bi > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("Protobuf length/tag varint exceeds safe integer");
    }
    return Number(bi);
  }

  readTag(): { fieldNumber: number; wireType: number } {
    const tag = this.readVarintNumber();
    const fieldNumber = tag >>> 3;
    const wireType = tag & 0x07;
    if (fieldNumber <= 0) {
      throw new Error(`Protobuf invalid field number ${fieldNumber}`);
    }
    return { fieldNumber, wireType };
  }

  readFixed32Bytes(): Uint8Array {
    if (this.offset + 4 > this.bytes.length) {
      throw new Error("Protobuf unexpected EOF reading fixed32");
    }
    const slice = this.bytes.subarray(this.offset, this.offset + 4);
    this.offset += 4;
    return slice;
  }

  readUint32LE(): number {
    const s = this.readFixed32Bytes();
    return new DataView(s.buffer, s.byteOffset, s.byteLength).getUint32(0, true);
  }

  readInt32LE(): number {
    const s = this.readFixed32Bytes();
    return new DataView(s.buffer, s.byteOffset, s.byteLength).getInt32(0, true);
  }

  readFloat32LE(): number {
    const s = this.readFixed32Bytes();
    return new DataView(s.buffer, s.byteOffset, s.byteLength).getFloat32(0, true);
  }

  readFixed64Bytes(): Uint8Array {
    if (this.offset + 8 > this.bytes.length) {
      throw new Error("Protobuf unexpected EOF reading fixed64");
    }
    const slice = this.bytes.subarray(this.offset, this.offset + 8);
    this.offset += 8;
    return slice;
  }

  readUint64LE(): bigint {
    const s = this.readFixed64Bytes();
    return new DataView(s.buffer, s.byteOffset, s.byteLength).getBigUint64(0, true);
  }

  readInt64LE(): bigint {
    const s = this.readFixed64Bytes();
    return new DataView(s.buffer, s.byteOffset, s.byteLength).getBigInt64(0, true);
  }

  readFloat64LE(): number {
    const s = this.readFixed64Bytes();
    return new DataView(s.buffer, s.byteOffset, s.byteLength).getFloat64(0, true);
  }

  readLengthDelimited(): Uint8Array {
    const len = this.readVarintNumber();
    if (this.offset + len > this.bytes.length) {
      throw new Error(`Protobuf length-delimited field (${len}B) truncated at offset ${this.offset}`);
    }
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return slice;
  }

  readString(): string {
    return utf8Decoder.decode(this.readLengthDelimited());
  }

  skipField(wireType: number): void {
    switch (wireType) {
      case WIRE_VARINT:
        this.readVarintBigInt();
        return;
      case WIRE_FIXED64:
        this.readFixed64Bytes();
        return;
      case WIRE_BYTES:
        this.readLengthDelimited();
        return;
      case WIRE_FIXED32:
        this.readFixed32Bytes();
        return;
      case WIRE_START_GROUP:
        while (this.hasMore) {
          const next = this.readTag();
          if (next.wireType === WIRE_END_GROUP) return;
          this.skipField(next.wireType);
        }
        return;
      default:
        throw new Error(`Protobuf unsupported wire type ${wireType}`);
    }
  }
}

export class ProtoWireWriter {
  private buf: number[] = [];

  writeByte(b: number): void {
    this.buf.push(b & 0xff);
  }

  writeRaw(bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i += 1) {
      this.buf.push(bytes[i]!);
    }
  }

  writeVarintBigInt(value: bigint): void {
    let v = BigInt.asUintN(64, value);
    while (v >= 0x80n) {
      this.buf.push(Number((v & 0x7fn) | 0x80n));
      v >>= 7n;
    }
    this.buf.push(Number(v));
  }

  writeVarintNumber(value: number): void {
    this.writeVarintBigInt(BigInt(Math.trunc(value)));
  }

  writeTag(fieldNumber: number, wireType: number): void {
    this.writeVarintNumber((fieldNumber << 3) | (wireType & 0x07));
  }

  writeUint32LE(value: number): void {
    const tmp = new Uint8Array(4);
    new DataView(tmp.buffer).setUint32(0, value >>> 0, true);
    this.writeRaw(tmp);
  }

  writeInt32LE(value: number): void {
    const tmp = new Uint8Array(4);
    new DataView(tmp.buffer).setInt32(0, value | 0, true);
    this.writeRaw(tmp);
  }

  writeFloat32LE(value: number): void {
    const tmp = new Uint8Array(4);
    new DataView(tmp.buffer).setFloat32(0, value, true);
    this.writeRaw(tmp);
  }

  writeUint64LE(value: bigint): void {
    const tmp = new Uint8Array(8);
    new DataView(tmp.buffer).setBigUint64(0, BigInt.asUintN(64, value), true);
    this.writeRaw(tmp);
  }

  writeInt64LE(value: bigint): void {
    const tmp = new Uint8Array(8);
    new DataView(tmp.buffer).setBigInt64(0, BigInt.asIntN(64, value), true);
    this.writeRaw(tmp);
  }

  writeFloat64LE(value: number): void {
    const tmp = new Uint8Array(8);
    new DataView(tmp.buffer).setFloat64(0, value, true);
    this.writeRaw(tmp);
  }

  writeBytesField(fieldNumber: number, data: Uint8Array): void {
    this.writeTag(fieldNumber, WIRE_BYTES);
    this.writeVarintNumber(data.length);
    this.writeRaw(data);
  }

  writeStringField(fieldNumber: number, text: string): void {
    this.writeBytesField(fieldNumber, utf8Encoder.encode(text));
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.buf);
  }
}

export function zigzagDecode32(n: bigint): number {
  const u = BigInt.asUintN(32, n);
  return Number((u >> 1n) ^ -(u & 1n)) | 0;
}

export function zigzagEncode32(n: number): bigint {
  const signed = BigInt(Math.trunc(n));
  return BigInt.asUintN(32, (signed << 1n) ^ (signed >> 31n));
}

export function zigzagDecode64(n: bigint): bigint {
  const u = BigInt.asUintN(64, n);
  return BigInt.asIntN(64, (u >> 1n) ^ -(u & 1n));
}

export function zigzagEncode64(n: bigint): bigint {
  const signed = BigInt.asIntN(64, n);
  return BigInt.asUintN(64, (signed << 1n) ^ (signed >> 63n));
}

export function formatBigIntForJson(v: bigint): number | string {
  if (v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER)) {
    return Number(v);
  }
  return v.toString();
}

export function bigIntFromUnknown(val: unknown): bigint {
  if (typeof val === "bigint") return val;
  if (typeof val === "number") return BigInt(Math.trunc(val));
  if (typeof val === "string") return BigInt(val.trim());
  if (typeof val === "boolean") return val ? 1n : 0n;
  throw new Error(`Cannot convert ${String(val)} to integer`);
}

// -------------------- .proto Schema Parser --------------------

export interface ProtoFieldDef {
  number: number;
  name: string;
  typeName: string;
  repeated: boolean;
  optional: boolean;
  isMap: boolean;
  mapKeyType?: string;
  mapValueType?: string;
  oneofGroup?: string;
}

export interface ProtoEnumDef {
  fullName: string;
  valuesByNumber: Record<number, string>;
  numbersByName: Record<string, number>;
}

export interface ProtoMessageDef {
  fullName: string;
  fields: ProtoFieldDef[];
  fieldsByNumber: Record<number, ProtoFieldDef>;
}

export interface ParsedProtoSchema {
  syntax: "proto2" | "proto3";
  packageName: string;
  messages: Record<string, ProtoMessageDef>;
  enums: Record<string, ProtoEnumDef>;
  messageNames: string[];
  errors: string[];
}

const SCALAR_TYPES = new Set([
  "double",
  "float",
  "int32",
  "int64",
  "uint32",
  "uint64",
  "sint32",
  "sint64",
  "fixed32",
  "fixed64",
  "sfixed32",
  "sfixed64",
  "bool",
  "string",
  "bytes",
]);

function stripProtoComments(source: string): string {
  let out = "";
  let i = 0;
  let inString: '"' | "'" | null = null;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (inString) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += source[i + 1]!;
        i += 2;
        continue;
      }
      if (ch === inString) {
        inString = null;
      }
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") {
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i + 1 < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i += 1;
      }
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function findMatchingBrace(src: string, openIdx: number): number {
  let depth = 0;
  let inString: '"' | "'" | null = null;
  for (let i = openIdx; i < src.length; i += 1) {
    const ch = src[i]!;
    if (inString) {
      if (ch === "\\" && i + 1 < src.length) {
        i += 1;
        continue;
      }
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseFieldStatement(stmt: string, oneofGroup?: string): ProtoFieldDef | null {
  const cleaned = stmt.replace(/\[[^\]]*\]\s*$/, "").trim();
  if (!cleaned) return null;

  const mapMatch = /^map\s*<\s*([.\w]+)\s*,\s*([.\w]+)\s*>\s+(\w+)\s*=\s*(\d+)$/.exec(cleaned);
  if (mapMatch) {
    return {
      number: Number.parseInt(mapMatch[4]!, 10),
      name: mapMatch[3]!,
      typeName: "map",
      repeated: true,
      optional: false,
      isMap: true,
      mapKeyType: mapMatch[1]!,
      mapValueType: mapMatch[2]!,
    };
  }

  const fieldMatch = /^(?:(repeated|optional|required)\s+)?([.\w]+)\s+(\w+)\s*=\s*(\d+)$/.exec(
    cleaned,
  );
  if (!fieldMatch) return null;

  const qualifier = fieldMatch[1] ?? "";
  return {
    number: Number.parseInt(fieldMatch[4]!, 10),
    name: fieldMatch[3]!,
    typeName: fieldMatch[2]!,
    repeated: qualifier === "repeated",
    optional: qualifier === "optional",
    isMap: false,
    oneofGroup,
  };
}

/** Parses a `.proto` text definition into messages and enums usable for runtime encode/decode. */
export function parseProtoSchema(source: string): ParsedProtoSchema {
  const cleaned = stripProtoComments(source);
  let syntax: "proto2" | "proto3" = "proto3";
  let packageName = "";
  const messages: Record<string, ProtoMessageDef> = {};
  const enums: Record<string, ProtoEnumDef> = {};
  const errors: string[] = [];

  const syntaxMatch = /\bsyntax\s*=\s*["'](proto2|proto3)["']\s*;/.exec(cleaned);
  if (syntaxMatch?.[1] === "proto2") syntax = "proto2";

  const pkgMatch = /(?:^|[\s;])package\s+([A-Za-z_][\w.]*)\s*;/.exec(cleaned);
  if (pkgMatch?.[1]) packageName = pkgMatch[1];

  const parseEnumBody = (fullName: string, body: string) => {
    const valuesByNumber: Record<number, string> = {};
    const numbersByName: Record<string, number> = {};
    const statements = body.split(";");
    for (const rawStmt of statements) {
      const s = rawStmt.replace(/\[[^\]]*\]\s*$/, "").trim();
      if (!s || /^option\s+/.test(s) || /^reserved\s+/.test(s)) continue;
      const m = /^([A-Za-z_]\w*)\s*=\s*(-?\d+|0x[0-9a-fA-F]+)$/.exec(s);
      if (m) {
        const valName = m[1]!;
        const num = m[2]!.startsWith("0x")
          ? Number.parseInt(m[2]!.slice(2), 16)
          : Number.parseInt(m[2]!, 10);
        if (valuesByNumber[num] === undefined) {
          valuesByNumber[num] = valName;
        }
        numbersByName[valName] = num;
      }
    }
    enums[fullName] = { fullName, valuesByNumber, numbersByName };
  };

  const parseMessageBody = (prefix: string, body: string, oneofName?: string): ProtoFieldDef[] => {
    const fields: ProtoFieldDef[] = [];
    let i = 0;
    while (i < body.length) {
      while (i < body.length && (/\s/.test(body[i]!) || body[i] === ";")) i += 1;
      if (i >= body.length) break;

      const rest = body.slice(i);
      const declMatch = /^(message|enum|oneof)\s+([A-Za-z_]\w*)\s*\{/.exec(rest);
      if (declMatch) {
        const kind = declMatch[1]!;
        const declName = declMatch[2]!;
        const openBraceIdx = i + declMatch[0]!.length - 1;
        const closeBraceIdx = findMatchingBrace(body, openBraceIdx);
        if (closeBraceIdx < 0) {
          errors.push(`Unclosed ${kind} block "${declName}"`);
          break;
        }
        const innerBody = body.slice(openBraceIdx + 1, closeBraceIdx);
        if (kind === "message") {
          const fullName = prefix ? `${prefix}.${declName}` : declName;
          const nestedFields = parseMessageBody(fullName, innerBody);
          const fieldsByNumber: Record<number, ProtoFieldDef> = {};
          for (const f of nestedFields) fieldsByNumber[f.number] = f;
          messages[fullName] = { fullName, fields: nestedFields, fieldsByNumber };
        } else if (kind === "enum") {
          const fullName = prefix ? `${prefix}.${declName}` : declName;
          parseEnumBody(fullName, innerBody);
        } else if (kind === "oneof") {
          const oneofFields = parseMessageBody(prefix, innerBody, declName);
          fields.push(...oneofFields);
        }
        i = closeBraceIdx + 1;
        continue;
      }

      // Consume up to next ';' (outside string/brackets) or block brace.
      let stmtEnd = i;
      let inStr: '"' | "'" | null = null;
      while (stmtEnd < body.length) {
        const ch = body[stmtEnd]!;
        if (inStr) {
          if (ch === "\\" && stmtEnd + 1 < body.length) {
            stmtEnd += 2;
            continue;
          }
          if (ch === inStr) inStr = null;
          stmtEnd += 1;
          continue;
        }
        if (ch === '"' || ch === "'") {
          inStr = ch;
          stmtEnd += 1;
          continue;
        }
        if (ch === ";") break;
        stmtEnd += 1;
      }
      const stmt = body.slice(i, stmtEnd).trim();
      i = stmtEnd + 1;

      if (
        !stmt ||
        /^(syntax|package|import|option|reserved|extensions|extend)\b/.test(stmt)
      ) {
        continue;
      }
      const parsedField = parseFieldStatement(stmt, oneofName);
      if (parsedField) {
        fields.push(parsedField);
      }
    }
    return fields;
  };

  parseMessageBody(packageName, cleaned);

  const messageNames = Object.keys(messages).sort((a, b) => a.localeCompare(b));
  if (messageNames.length === 0 && errors.length === 0) {
    errors.push("No message definitions found in .proto schema");
  }

  return {
    syntax,
    packageName,
    messages,
    enums,
    messageNames,
    errors,
  };
}

function resolveTypeName(
  rawType: string,
  enclosingFullName: string,
  schema: ParsedProtoSchema,
): { kind: "scalar" | "enum" | "message" | "unknown"; fullName: string } {
  const cleaned = rawType.startsWith(".") ? rawType.slice(1) : rawType;
  if (SCALAR_TYPES.has(cleaned)) {
    return { kind: "scalar", fullName: cleaned };
  }

  const lookup = (candidate: string): "enum" | "message" | null => {
    if (schema.messages[candidate]) return "message";
    if (schema.enums[candidate]) return "enum";
    return null;
  };

  if (rawType.startsWith(".")) {
    const found = lookup(cleaned);
    return { kind: found ?? "unknown", fullName: cleaned };
  }

  // Walk enclosing scopes from innermost to package root.
  const parts = enclosingFullName ? enclosingFullName.split(".") : [];
  for (let i = parts.length; i >= 0; i -= 1) {
    const scope = parts.slice(0, i).join(".");
    const candidate = scope ? `${scope}.${cleaned}` : cleaned;
    const found = lookup(candidate);
    if (found) return { kind: found, fullName: candidate };
  }

  return { kind: "unknown", fullName: cleaned };
}

function resolveMessageDef(schema: ParsedProtoSchema, messageType: string): ProtoMessageDef {
  const direct = schema.messages[messageType];
  if (direct) return direct;
  if (schema.packageName) {
    const prefixed = schema.messages[`${schema.packageName}.${messageType}`];
    if (prefixed) return prefixed;
  }
  const suffix = `.${messageType}`;
  const matchedName = schema.messageNames.find((n) => n === messageType || n.endsWith(suffix));
  if (matchedName && schema.messages[matchedName]) {
    return schema.messages[matchedName]!;
  }
  throw new Error(`Protobuf message type "${messageType}" not found in schema`);
}

function isPackableScalar(scalarType: string): boolean {
  return scalarType !== "string" && scalarType !== "bytes";
}

function readScalarValue(reader: ProtoWireReader, scalarType: string, wireType: number): unknown {
  switch (scalarType) {
    case "double":
      if (wireType !== WIRE_FIXED64) throw new Error("Expected 64-bit wire type for double");
      return reader.readFloat64LE();
    case "float":
      if (wireType !== WIRE_FIXED32) throw new Error("Expected 32-bit wire type for float");
      return reader.readFloat32LE();
    case "fixed64":
      if (wireType !== WIRE_FIXED64) throw new Error("Expected 64-bit wire type for fixed64");
      return formatBigIntForJson(reader.readUint64LE());
    case "sfixed64":
      if (wireType !== WIRE_FIXED64) throw new Error("Expected 64-bit wire type for sfixed64");
      return formatBigIntForJson(reader.readInt64LE());
    case "fixed32":
      if (wireType !== WIRE_FIXED32) throw new Error("Expected 32-bit wire type for fixed32");
      return reader.readUint32LE();
    case "sfixed32":
      if (wireType !== WIRE_FIXED32) throw new Error("Expected 32-bit wire type for sfixed32");
      return reader.readInt32LE();
    case "bool":
      if (wireType !== WIRE_VARINT) throw new Error("Expected varint wire type for bool");
      return reader.readVarintBigInt() !== 0n;
    case "int32":
      if (wireType !== WIRE_VARINT) throw new Error("Expected varint wire type for int32");
      return Number(BigInt.asIntN(32, reader.readVarintBigInt()));
    case "uint32":
      if (wireType !== WIRE_VARINT) throw new Error("Expected varint wire type for uint32");
      return Number(BigInt.asUintN(32, reader.readVarintBigInt()));
    case "sint32":
      if (wireType !== WIRE_VARINT) throw new Error("Expected varint wire type for sint32");
      return zigzagDecode32(reader.readVarintBigInt());
    case "int64":
      if (wireType !== WIRE_VARINT) throw new Error("Expected varint wire type for int64");
      return formatBigIntForJson(BigInt.asIntN(64, reader.readVarintBigInt()));
    case "uint64":
      if (wireType !== WIRE_VARINT) throw new Error("Expected varint wire type for uint64");
      return formatBigIntForJson(BigInt.asUintN(64, reader.readVarintBigInt()));
    case "sint64":
      if (wireType !== WIRE_VARINT) throw new Error("Expected varint wire type for sint64");
      return formatBigIntForJson(zigzagDecode64(reader.readVarintBigInt()));
    case "string":
      if (wireType !== WIRE_BYTES) throw new Error("Expected length-delimited wire type for string");
      return reader.readString();
    case "bytes":
      if (wireType !== WIRE_BYTES) throw new Error("Expected length-delimited wire type for bytes");
      return encodeBytesToBase64(reader.readLengthDelimited());
    default:
      throw new Error(`Unsupported scalar type "${scalarType}"`);
  }
}

function wireTypeForPackedScalar(scalarType: string): number {
  switch (scalarType) {
    case "double":
    case "fixed64":
    case "sfixed64":
      return WIRE_FIXED64;
    case "float":
    case "fixed32":
    case "sfixed32":
      return WIRE_FIXED32;
    default:
      return WIRE_VARINT;
  }
}

function decodeMessageInternal(
  bytes: Uint8Array,
  schema: ParsedProtoSchema,
  msgDef: ProtoMessageDef,
  depth: number,
): Record<string, unknown> {
  if (depth > 48) {
    throw new Error("Protobuf decode depth exceeded limit");
  }
  const reader = new ProtoWireReader(bytes);
  const out: Record<string, unknown> = {};
  const unknownFields: Record<string, unknown> = {};

  while (reader.hasMore) {
    const { fieldNumber, wireType } = reader.readTag();
    const field = msgDef.fieldsByNumber[fieldNumber];
    if (!field) {
      const rawVal = decodeRawFieldValue(reader, wireType, depth + 1);
      appendFieldValue(unknownFields, String(fieldNumber), rawVal);
      continue;
    }

    if (field.isMap && field.mapKeyType && field.mapValueType) {
      if (wireType !== WIRE_BYTES) {
        reader.skipField(wireType);
        continue;
      }
      const entryBytes = reader.readLengthDelimited();
      const entryDef: ProtoMessageDef = {
        fullName: `${msgDef.fullName}.${field.name}_Entry`,
        fields: [],
        fieldsByNumber: {
          1: { number: 1, name: "key", typeName: field.mapKeyType, repeated: false, optional: false, isMap: false },
          2: { number: 2, name: "value", typeName: field.mapValueType, repeated: false, optional: false, isMap: false },
        },
      };
      const entryObj = decodeMessageInternal(entryBytes, schema, entryDef, depth + 1);
      const mapObj = (
        typeof out[field.name] === "object" && out[field.name] !== null && !Array.isArray(out[field.name])
          ? out[field.name]
          : {}
      ) as Record<string, unknown>;
      mapObj[String(entryObj.key ?? "")] = entryObj.value ?? null;
      out[field.name] = mapObj;
      continue;
    }

    const resolved = resolveTypeName(field.typeName, msgDef.fullName, schema);

    if (field.repeated && wireType === WIRE_BYTES && (resolved.kind === "enum" || (resolved.kind === "scalar" && isPackableScalar(resolved.fullName)))) {
      const packed = reader.readLengthDelimited();
      const packedReader = new ProtoWireReader(packed);
      const elemWire = resolved.kind === "enum" ? WIRE_VARINT : wireTypeForPackedScalar(resolved.fullName);
      const arr = Array.isArray(out[field.name]) ? (out[field.name] as unknown[]) : [];
      while (packedReader.hasMore) {
        if (resolved.kind === "enum") {
          const num = Number(BigInt.asIntN(32, packedReader.readVarintBigInt()));
          arr.push(schema.enums[resolved.fullName]?.valuesByNumber[num] ?? num);
        } else {
          arr.push(readScalarValue(packedReader, resolved.fullName, elemWire));
        }
      }
      out[field.name] = arr;
      continue;
    }

    let decodedVal: unknown;
    if (resolved.kind === "scalar") {
      decodedVal = readScalarValue(reader, resolved.fullName, wireType);
    } else if (resolved.kind === "enum") {
      if (wireType !== WIRE_VARINT) {
        reader.skipField(wireType);
        continue;
      }
      const num = Number(BigInt.asIntN(32, reader.readVarintBigInt()));
      decodedVal = schema.enums[resolved.fullName]?.valuesByNumber[num] ?? num;
    } else if (resolved.kind === "message") {
      if (wireType !== WIRE_BYTES) {
        reader.skipField(wireType);
        continue;
      }
      const subBytes = reader.readLengthDelimited();
      decodedVal = decodeMessageInternal(
        subBytes,
        schema,
        schema.messages[resolved.fullName]!,
        depth + 1,
      );
    } else {
      decodedVal = decodeRawFieldValue(reader, wireType, depth + 1);
    }

    if (field.repeated) {
      const arr = Array.isArray(out[field.name]) ? (out[field.name] as unknown[]) : [];
      arr.push(decodedVal);
      out[field.name] = arr;
    } else {
      out[field.name] = decodedVal;
    }
  }

  if (Object.keys(unknownFields).length > 0) {
    out._unknown = unknownFields;
  }
  return out;
}

/** Decodes a Protobuf binary frame using a parsed `.proto` schema and target message type. */
export function decodeProtobufWithSchema(
  bytes: Uint8Array,
  schema: ParsedProtoSchema,
  messageType: string,
): Record<string, unknown> {
  const msgDef = resolveMessageDef(schema, messageType);
  return decodeMessageInternal(bytes, schema, msgDef, 0);
}

function toCamelCase(name: string): string {
  return name.replace(/_([a-zA-Z0-9])/g, (_, ch: string) => ch.toUpperCase());
}

function findFieldValueInObject(obj: Record<string, unknown>, fieldName: string): unknown {
  if (fieldName in obj) return obj[fieldName];
  const camel = toCamelCase(fieldName);
  if (camel in obj) return obj[camel];
  return undefined;
}

function writeScalarToWriter(
  writer: ProtoWireWriter,
  scalarType: string,
  val: unknown,
  withTagFieldNum?: number,
): void {
  switch (scalarType) {
    case "double":
      if (withTagFieldNum !== undefined) writer.writeTag(withTagFieldNum, WIRE_FIXED64);
      writer.writeFloat64LE(Number(val));
      return;
    case "float":
      if (withTagFieldNum !== undefined) writer.writeTag(withTagFieldNum, WIRE_FIXED32);
      writer.writeFloat32LE(Number(val));
      return;
    case "fixed64":
      if (withTagFieldNum !== undefined) writer.writeTag(withTagFieldNum, WIRE_FIXED64);
      writer.writeUint64LE(bigIntFromUnknown(val));
      return;
    case "sfixed64":
      if (withTagFieldNum !== undefined) writer.writeTag(withTagFieldNum, WIRE_FIXED64);
      writer.writeInt64LE(bigIntFromUnknown(val));
      return;
    case "fixed32":
      if (withTagFieldNum !== undefined) writer.writeTag(withTagFieldNum, WIRE_FIXED32);
      writer.writeUint32LE(Number(val));
      return;
    case "sfixed32":
      if (withTagFieldNum !== undefined) writer.writeTag(withTagFieldNum, WIRE_FIXED32);
      writer.writeInt32LE(Number(val));
      return;
    case "bool":
      if (withTagFieldNum !== undefined) writer.writeTag(withTagFieldNum, WIRE_VARINT);
      writer.writeVarintNumber(val ? 1 : 0);
      return;
    case "int32":
      if (withTagFieldNum !== undefined) writer.writeTag(withTagFieldNum, WIRE_VARINT);
      writer.writeVarintBigInt(BigInt(Math.trunc(Number(val))));
      return;
    case "uint32":
      if (withTagFieldNum !== undefined) writer.writeTag(withTagFieldNum, WIRE_VARINT);
      writer.writeVarintNumber(Number(val) >>> 0);
      return;
    case "sint32":
      if (withTagFieldNum !== undefined) writer.writeTag(withTagFieldNum, WIRE_VARINT);
      writer.writeVarintBigInt(zigzagEncode32(Number(val)));
      return;
    case "int64":
      if (withTagFieldNum !== undefined) writer.writeTag(withTagFieldNum, WIRE_VARINT);
      writer.writeVarintBigInt(bigIntFromUnknown(val));
      return;
    case "uint64":
      if (withTagFieldNum !== undefined) writer.writeTag(withTagFieldNum, WIRE_VARINT);
      writer.writeVarintBigInt(BigInt.asUintN(64, bigIntFromUnknown(val)));
      return;
    case "sint64":
      if (withTagFieldNum !== undefined) writer.writeTag(withTagFieldNum, WIRE_VARINT);
      writer.writeVarintBigInt(zigzagEncode64(bigIntFromUnknown(val)));
      return;
    case "string":
      if (withTagFieldNum !== undefined) {
        writer.writeStringField(withTagFieldNum, String(val ?? ""));
      }
      return;
    case "bytes": {
      if (withTagFieldNum !== undefined) {
        const raw =
          val instanceof Uint8Array
            ? val
            : typeof val === "string"
              ? decodeBase64ToBytes(val)
              : utf8Encoder.encode(String(val ?? ""));
        writer.writeBytesField(withTagFieldNum, raw);
      }
      return;
    }
    default:
      throw new Error(`Unsupported scalar type "${scalarType}"`);
  }
}

function encodeEnumNumber(enumDef: ProtoEnumDef | undefined, val: unknown): number {
  if (typeof val === "number") return Math.trunc(val);
  if (typeof val === "string") {
    const trimmed = val.trim();
    const mapped = enumDef?.numbersByName[trimmed];
    if (mapped !== undefined) return mapped;
    const parsed = Number.parseInt(trimmed, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new Error(`Invalid enum value "${String(val)}" for ${enumDef?.fullName ?? "enum"}`);
}

function encodeMessageInternal(
  value: Record<string, unknown>,
  schema: ParsedProtoSchema,
  msgDef: ProtoMessageDef,
  depth: number,
): Uint8Array {
  if (depth > 48) {
    throw new Error("Protobuf encode depth exceeded limit");
  }
  const writer = new ProtoWireWriter();

  for (const field of msgDef.fields) {
    const rawVal = findFieldValueInObject(value, field.name);
    if (rawVal === undefined || rawVal === null) continue;

    if (field.isMap && field.mapKeyType && field.mapValueType) {
      if (typeof rawVal !== "object" || Array.isArray(rawVal)) {
        throw new Error(`Field "${field.name}" must be an object map`);
      }
      const entryDef: ProtoMessageDef = {
        fullName: `${msgDef.fullName}.${field.name}_Entry`,
        fields: [
          { number: 1, name: "key", typeName: field.mapKeyType, repeated: false, optional: false, isMap: false },
          { number: 2, name: "value", typeName: field.mapValueType, repeated: false, optional: false, isMap: false },
        ],
        fieldsByNumber: {},
      };
      for (const [k, v] of Object.entries(rawVal as Record<string, unknown>)) {
        if (v === undefined) continue;
        const typedKey: unknown = field.mapKeyType === "string" ? k : Number(k);
        const entryBytes = encodeMessageInternal({ key: typedKey, value: v }, schema, entryDef, depth + 1);
        writer.writeBytesField(field.number, entryBytes);
      }
      continue;
    }

    const resolved = resolveTypeName(field.typeName, msgDef.fullName, schema);

    if (field.repeated) {
      if (!Array.isArray(rawVal)) {
        throw new Error(`Repeated field "${field.name}" must be an array`);
      }
      if (rawVal.length === 0) continue;

      if (schema.syntax === "proto3" && (resolved.kind === "enum" || (resolved.kind === "scalar" && isPackableScalar(resolved.fullName)))) {
        const packed = new ProtoWireWriter();
        for (const item of rawVal) {
          if (resolved.kind === "enum") {
            packed.writeVarintBigInt(BigInt(encodeEnumNumber(schema.enums[resolved.fullName], item)));
          } else {
            writeScalarToWriter(packed, resolved.fullName, item);
          }
        }
        writer.writeBytesField(field.number, packed.toUint8Array());
        continue;
      }

      for (const item of rawVal) {
        if (item === undefined || item === null) continue;
        if (resolved.kind === "scalar") {
          writeScalarToWriter(writer, resolved.fullName, item, field.number);
        } else if (resolved.kind === "enum") {
          writer.writeTag(field.number, WIRE_VARINT);
          writer.writeVarintBigInt(BigInt(encodeEnumNumber(schema.enums[resolved.fullName], item)));
        } else if (resolved.kind === "message") {
          if (typeof item !== "object" || Array.isArray(item)) {
            throw new Error(`Nested message item in "${field.name}" must be an object`);
          }
          const subBytes = encodeMessageInternal(
            item as Record<string, unknown>,
            schema,
            schema.messages[resolved.fullName]!,
            depth + 1,
          );
          writer.writeBytesField(field.number, subBytes);
        } else {
          throw new Error(`Unknown Protobuf type "${field.typeName}" on field "${field.name}"`);
        }
      }
      continue;
    }

    if (resolved.kind === "scalar") {
      writeScalarToWriter(writer, resolved.fullName, rawVal, field.number);
    } else if (resolved.kind === "enum") {
      writer.writeTag(field.number, WIRE_VARINT);
      writer.writeVarintBigInt(BigInt(encodeEnumNumber(schema.enums[resolved.fullName], rawVal)));
    } else if (resolved.kind === "message") {
      if (typeof rawVal !== "object" || Array.isArray(rawVal)) {
        throw new Error(`Field "${field.name}" must be a nested object`);
      }
      const subBytes = encodeMessageInternal(
        rawVal as Record<string, unknown>,
        schema,
        schema.messages[resolved.fullName]!,
        depth + 1,
      );
      writer.writeBytesField(field.number, subBytes);
    } else {
      throw new Error(`Unknown Protobuf type "${field.typeName}" on field "${field.name}"`);
    }
  }

  return writer.toUint8Array();
}

/** Encodes a JSON object into Protobuf wire bytes according to a parsed `.proto` schema and message type. */
export function encodeProtobufWithSchema(
  value: Record<string, unknown>,
  schema: ParsedProtoSchema,
  messageType: string,
): Uint8Array {
  const msgDef = resolveMessageDef(schema, messageType);
  return encodeMessageInternal(value, schema, msgDef, 0);
}

// -------------------- Schemaless Wire Inspector --------------------

function appendFieldValue(target: Record<string, unknown>, key: string, value: unknown): void {
  if (!(key in target)) {
    target[key] = value;
    return;
  }
  const existing = target[key];
  if (Array.isArray(existing)) {
    existing.push(value);
  } else {
    target[key] = [existing, value];
  }
}

function isLikelyPrintableUtf8(slice: Uint8Array): string | null {
  if (slice.length === 0) return "";
  try {
    const decoded = utf8StrictDecoder.decode(slice);
    let controlCount = 0;
    for (let i = 0; i < decoded.length; i += 1) {
      const code = decoded.charCodeAt(i);
      if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
        controlCount += 1;
      }
    }
    if (controlCount === 0) return decoded;
  } catch {
    // Not valid UTF-8
  }
  return null;
}

function tryDecodeRawInternal(bytes: Uint8Array, depth: number): Record<string, unknown> {
  if (depth > 16) {
    throw new Error("Protobuf raw decode depth exceeded");
  }
  const reader = new ProtoWireReader(bytes);
  const out: Record<string, unknown> = {};
  while (reader.hasMore) {
    const { fieldNumber, wireType } = reader.readTag();
    const val = decodeRawFieldValue(reader, wireType, depth + 1);
    appendFieldValue(out, String(fieldNumber), val);
  }
  return out;
}

function decodeRawFieldValue(reader: ProtoWireReader, wireType: number, depth: number): unknown {
  switch (wireType) {
    case WIRE_VARINT: {
      const bi = reader.readVarintBigInt();
      return formatBigIntForJson(BigInt.asIntN(64, bi));
    }
    case WIRE_FIXED64: {
      const s = reader.readFixed64Bytes();
      const dv = new DataView(s.buffer, s.byteOffset, s.byteLength);
      return {
        fixed64: formatBigIntForJson(dv.getBigUint64(0, true)),
        double: dv.getFloat64(0, true),
      };
    }
    case WIRE_FIXED32: {
      const s = reader.readFixed32Bytes();
      const dv = new DataView(s.buffer, s.byteOffset, s.byteLength);
      return {
        fixed32: dv.getUint32(0, true),
        float: dv.getFloat32(0, true),
      };
    }
    case WIRE_BYTES: {
      const slice = reader.readLengthDelimited();
      if (slice.length === 0) return "";
      const printable = isLikelyPrintableUtf8(slice);
      if (printable !== null) {
        return printable;
      }
      if (depth < 8 && slice.length >= 2) {
        try {
          const nested = tryDecodeRawInternal(slice, depth + 1);
          if (Object.keys(nested).length > 0) return nested;
        } catch {
          // Not a nested Protobuf frame
        }
      }
      return { $bytes: encodeBytesToBase64(slice) };
    }
    default:
      throw new Error(`Unsupported wire type ${wireType}`);
  }
}

/** Decodes arbitrary Protobuf wire bytes without a `.proto` schema using field numbers as keys. */
export function decodeProtobufRaw(bytes: Uint8Array): Record<string, unknown> {
  if (bytes.length === 0) {
    throw new Error("Empty Protobuf payload");
  }
  return tryDecodeRawInternal(bytes, 0);
}
