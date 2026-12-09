import { decodeBase64ToBytes, encodeBytesToBase64 } from "../mqttTopic";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: false });
const MAX_NESTING_DEPTH = 64;

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

class MsgPackReader {
  private readonly view: DataView;
  private offset = 0;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  private ensure(n: number): void {
    if (this.offset + n > this.bytes.length) {
      throw new Error(`MessagePack unexpected EOF at byte ${this.offset}`);
    }
  }

  private readU8(): number {
    this.ensure(1);
    const v = this.bytes[this.offset]!;
    this.offset += 1;
    return v;
  }

  private readU16(): number {
    this.ensure(2);
    const v = this.view.getUint16(this.offset, false);
    this.offset += 2;
    return v;
  }

  private readU32(): number {
    this.ensure(4);
    const v = this.view.getUint32(this.offset, false);
    this.offset += 4;
    return v;
  }

  private readU64(): bigint {
    this.ensure(8);
    const v = this.view.getBigUint64(this.offset, false);
    this.offset += 8;
    return v;
  }

  private readI8(): number {
    this.ensure(1);
    const v = this.view.getInt8(this.offset);
    this.offset += 1;
    return v;
  }

  private readI16(): number {
    this.ensure(2);
    const v = this.view.getInt16(this.offset, false);
    this.offset += 2;
    return v;
  }

  private readI32(): number {
    this.ensure(4);
    const v = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return v;
  }

  private readI64(): bigint {
    this.ensure(8);
    const v = this.view.getBigInt64(this.offset, false);
    this.offset += 8;
    return v;
  }

  private readF32(): number {
    this.ensure(4);
    const v = this.view.getFloat32(this.offset, false);
    this.offset += 4;
    return v;
  }

  private readF64(): number {
    this.ensure(8);
    const v = this.view.getFloat64(this.offset, false);
    this.offset += 8;
    return v;
  }

  private readSlice(len: number): Uint8Array {
    this.ensure(len);
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return slice;
  }

  private readStr(len: number): string {
    return utf8Decoder.decode(this.readSlice(len));
  }

  private readBin(len: number): { $bin: string } {
    return { $bin: encodeBytesToBase64(this.readSlice(len)) };
  }

  private decodeExt(len: number): unknown {
    const extType = this.readI8();
    const data = this.readSlice(len);
    // Standard MessagePack timestamp extension type = -1
    if (extType === -1) {
      if (len === 4) {
        const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
        const sec = dv.getUint32(0, false);
        return new Date(sec * 1000).toISOString();
      }
      if (len === 8) {
        const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
        const raw = dv.getBigUint64(0, false);
        const nsec = Number(raw >> 34n);
        const sec = Number(raw & 0x3ffffffffn);
        return new Date(sec * 1000 + Math.floor(nsec / 1_000_000)).toISOString();
      }
      if (len === 12) {
        const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
        const nsec = dv.getUint32(0, false);
        const sec = dv.getBigInt64(4, false);
        const ms = sec * 1000n + BigInt(Math.floor(nsec / 1_000_000));
        if (ms >= -8_640_000_000_000_000n && ms <= 8_640_000_000_000_000n) {
          return new Date(Number(ms)).toISOString();
        }
      }
    }
    return { $extType: extType, $data: encodeBytesToBase64(data) };
  }

  private readArray(len: number, depth: number): unknown[] {
    const out: unknown[] = [];
    for (let i = 0; i < len; i += 1) {
      out.push(this.readValue(depth + 1));
    }
    return out;
  }

  private readMap(len: number, depth: number): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (let i = 0; i < len; i += 1) {
      const k = this.readValue(depth + 1);
      const v = this.readValue(depth + 1);
      const keyStr =
        typeof k === "string" ? k : typeof k === "number" || typeof k === "boolean" ? String(k) : JSON.stringify(k);
      out[keyStr] = v;
    }
    return out;
  }

  readValue(depth = 0): unknown {
    if (depth > MAX_NESTING_DEPTH) {
      throw new Error("MessagePack nesting depth exceeded limit");
    }
    const prefix = this.readU8();

    if (prefix <= 0x7f) return prefix;
    if (prefix <= 0x8f) return this.readMap(prefix & 0x0f, depth);
    if (prefix <= 0x9f) return this.readArray(prefix & 0x0f, depth);
    if (prefix <= 0xbf) return this.readStr(prefix & 0x1f);
    if (prefix >= 0xe0) return prefix - 0x100;

    switch (prefix) {
      case 0xc0:
        return null;
      case 0xc1:
        throw new Error("MessagePack reserved opcode 0xc1");
      case 0xc2:
        return false;
      case 0xc3:
        return true;
      case 0xc4:
        return this.readBin(this.readU8());
      case 0xc5:
        return this.readBin(this.readU16());
      case 0xc6:
        return this.readBin(this.readU32());
      case 0xc7:
        return this.decodeExt(this.readU8());
      case 0xc8:
        return this.decodeExt(this.readU16());
      case 0xc9:
        return this.decodeExt(this.readU32());
      case 0xca:
        return this.readF32();
      case 0xcb:
        return this.readF64();
      case 0xcc:
        return this.readU8();
      case 0xcd:
        return this.readU16();
      case 0xce:
        return this.readU32();
      case 0xcf: {
        const v = this.readU64();
        return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString();
      }
      case 0xd0:
        return this.readI8();
      case 0xd1:
        return this.readI16();
      case 0xd2:
        return this.readI32();
      case 0xd3: {
        const v = this.readI64();
        return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER)
          ? Number(v)
          : v.toString();
      }
      case 0xd4:
        return this.decodeExt(1);
      case 0xd5:
        return this.decodeExt(2);
      case 0xd6:
        return this.decodeExt(4);
      case 0xd7:
        return this.decodeExt(8);
      case 0xd8:
        return this.decodeExt(16);
      case 0xd9:
        return this.readStr(this.readU8());
      case 0xda:
        return this.readStr(this.readU16());
      case 0xdb:
        return this.readStr(this.readU32());
      case 0xdc:
        return this.readArray(this.readU16(), depth);
      case 0xdd:
        return this.readArray(this.readU32(), depth);
      case 0xde:
        return this.readMap(this.readU16(), depth);
      case 0xdf:
        return this.readMap(this.readU32(), depth);
      default:
        throw new Error(`Unsupported MessagePack prefix 0x${prefix.toString(16)}`);
    }
  }
}

/** Decodes a complete MessagePack binary frame into a JSON-compatible JS value. */
export function decodeMsgPack(bytes: Uint8Array): unknown {
  if (bytes.length === 0) {
    throw new Error("Empty MessagePack payload");
  }
  const reader = new MsgPackReader(bytes);
  const value = reader.readValue(0);
  if (reader.remaining > 0) {
    throw new Error(`MessagePack trailing ${reader.remaining} unexpected byte(s)`);
  }
  return value;
}

class ByteWriter {
  private buf: number[] = [];

  pushByte(b: number): void {
    this.buf.push(b & 0xff);
  }

  pushBytes(arr: Uint8Array): void {
    for (let i = 0; i < arr.length; i += 1) {
      this.buf.push(arr[i]!);
    }
  }

  pushU16(v: number): void {
    this.buf.push((v >>> 8) & 0xff, v & 0xff);
  }

  pushU32(v: number): void {
    this.buf.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  }

  pushU64(v: bigint): void {
    const tmp = new Uint8Array(8);
    new DataView(tmp.buffer).setBigUint64(0, v, false);
    this.pushBytes(tmp);
  }

  pushI64(v: bigint): void {
    const tmp = new Uint8Array(8);
    new DataView(tmp.buffer).setBigInt64(0, v, false);
    this.pushBytes(tmp);
  }

  pushF64(v: number): void {
    const tmp = new Uint8Array(8);
    new DataView(tmp.buffer).setFloat64(0, v, false);
    this.pushBytes(tmp);
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.buf);
  }
}

function encodeString(writer: ByteWriter, str: string): void {
  const bytes = utf8Encoder.encode(str);
  const len = bytes.length;
  if (len <= 31) {
    writer.pushByte(0xa0 | len);
  } else if (len <= 0xff) {
    writer.pushByte(0xd9);
    writer.pushByte(len);
  } else if (len <= 0xffff) {
    writer.pushByte(0xda);
    writer.pushU16(len);
  } else {
    writer.pushByte(0xdb);
    writer.pushU32(len);
  }
  writer.pushBytes(bytes);
}

function encodeBinary(writer: ByteWriter, bytes: Uint8Array): void {
  const len = bytes.length;
  if (len <= 0xff) {
    writer.pushByte(0xc4);
    writer.pushByte(len);
  } else if (len <= 0xffff) {
    writer.pushByte(0xc5);
    writer.pushU16(len);
  } else {
    writer.pushByte(0xc6);
    writer.pushU32(len);
  }
  writer.pushBytes(bytes);
}

function encodeNumber(writer: ByteWriter, num: number): void {
  if (!Number.isFinite(num)) {
    writer.pushByte(0xcb);
    writer.pushF64(num);
    return;
  }
  if (Number.isInteger(num) && !Object.is(num, -0)) {
    if (num >= 0 && num <= 0x7f) {
      writer.pushByte(num);
      return;
    }
    if (num >= -32 && num < 0) {
      writer.pushByte(num & 0xff);
      return;
    }
    if (num >= 0 && num <= 0xff) {
      writer.pushByte(0xcc);
      writer.pushByte(num);
      return;
    }
    if (num >= 0 && num <= 0xffff) {
      writer.pushByte(0xcd);
      writer.pushU16(num);
      return;
    }
    if (num >= 0 && num <= 0xffffffff) {
      writer.pushByte(0xce);
      writer.pushU32(num);
      return;
    }
    if (num >= -128 && num <= 127) {
      writer.pushByte(0xd0);
      writer.pushByte(num & 0xff);
      return;
    }
    if (num >= -32768 && num <= 32767) {
      writer.pushByte(0xd1);
      writer.pushU16(num & 0xffff);
      return;
    }
    if (num >= -2147483648 && num <= 2147483647) {
      writer.pushByte(0xd2);
      writer.pushU32(num >>> 0);
      return;
    }
    if (Number.isSafeInteger(num)) {
      if (num >= 0) {
        writer.pushByte(0xcf);
        writer.pushU64(BigInt(num));
      } else {
        writer.pushByte(0xd3);
        writer.pushI64(BigInt(num));
      }
      return;
    }
  }
  writer.pushByte(0xcb);
  writer.pushF64(num);
}

function encodeValue(writer: ByteWriter, value: unknown, depth: number): void {
  if (depth > MAX_NESTING_DEPTH) {
    throw new Error("MessagePack encode nesting depth exceeded limit");
  }
  if (value === null || value === undefined) {
    writer.pushByte(0xc0);
    return;
  }
  if (typeof value === "boolean") {
    writer.pushByte(value ? 0xc3 : 0xc2);
    return;
  }
  if (typeof value === "number") {
    encodeNumber(writer, value);
    return;
  }
  if (typeof value === "string") {
    encodeString(writer, value);
    return;
  }
  if (value instanceof Uint8Array) {
    encodeBinary(writer, value);
    return;
  }
  if (Array.isArray(value)) {
    const len = value.length;
    if (len <= 15) {
      writer.pushByte(0x90 | len);
    } else if (len <= 0xffff) {
      writer.pushByte(0xdc);
      writer.pushU16(len);
    } else {
      writer.pushByte(0xdd);
      writer.pushU32(len);
    }
    for (const item of value) {
      encodeValue(writer, item, depth + 1);
    }
    return;
  }
  if (isRecord(value)) {
    if (typeof value.$bin === "string" && Object.keys(value).length === 1) {
      encodeBinary(writer, decodeBase64ToBytes(value.$bin));
      return;
    }
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    const len = entries.length;
    if (len <= 15) {
      writer.pushByte(0x80 | len);
    } else if (len <= 0xffff) {
      writer.pushByte(0xde);
      writer.pushU16(len);
    } else {
      writer.pushByte(0xdf);
      writer.pushU32(len);
    }
    for (const [k, v] of entries) {
      encodeString(writer, k);
      encodeValue(writer, v, depth + 1);
    }
    return;
  }
  throw new Error(`Unsupported value type for MessagePack: ${typeof value}`);
}

/** Encodes a JSON value (supporting `{ "$bin": "<base64>" }`) into MessagePack binary bytes. */
export function encodeMsgPack(value: unknown): Uint8Array {
  const writer = new ByteWriter();
  encodeValue(writer, value, 0);
  return writer.toUint8Array();
}
