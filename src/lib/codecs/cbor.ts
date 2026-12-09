import { decodeBase64ToBytes, encodeBytesToBase64 } from "../mqttTopic";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: false });
const MAX_NESTING_DEPTH = 64;
const BREAK_SENTINEL = Symbol("CBOR_BREAK");

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function decodeFloat16(half: number): number {
  const exp = (half >> 10) & 0x1f;
  const mant = half & 0x3ff;
  let val: number;
  if (exp === 0) {
    val = mant * 2 ** -24;
  } else if (exp !== 31) {
    val = (mant + 1024) * 2 ** (exp - 25);
  } else {
    val = mant === 0 ? Infinity : NaN;
  }
  return half & 0x8000 ? -val : val;
}

class CborReader {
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
      throw new Error(`CBOR unexpected EOF at byte ${this.offset}`);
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

  private readSlice(len: number): Uint8Array {
    this.ensure(len);
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return slice;
  }

  private readArg(info: number): bigint {
    if (info < 24) return BigInt(info);
    if (info === 24) return BigInt(this.readU8());
    if (info === 25) return BigInt(this.readU16());
    if (info === 26) return BigInt(this.readU32());
    if (info === 27) return this.readU64();
    throw new Error(`CBOR invalid additional info ${info}`);
  }

  private readArgNum(info: number): number {
    const bi = this.readArg(info);
    if (bi > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("CBOR length exceeds safe integer range");
    }
    return Number(bi);
  }

  private readByteChunks(depth: number): Uint8Array {
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const item = this.readItem(depth + 1, true);
      if (item === BREAK_SENTINEL) break;
      if (!(item instanceof Uint8Array)) {
        throw new Error("CBOR indefinite byte string contains non-bytes chunk");
      }
      chunks.push(item);
      total += item.length;
    }
    const merged = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) {
      merged.set(c, pos);
      pos += c.length;
    }
    return merged;
  }

  private readItem(depth: number, rawBytesAsUint8 = false): unknown {
    if (depth > MAX_NESTING_DEPTH) {
      throw new Error("CBOR nesting depth exceeded limit");
    }
    const initial = this.readU8();
    const major = initial >> 5;
    const info = initial & 0x1f;

    if (major === 7 && info === 31) {
      return BREAK_SENTINEL;
    }

    switch (major) {
      case 0: {
        const v = this.readArg(info);
        return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString();
      }
      case 1: {
        const v = -1n - this.readArg(info);
        return v >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(v) : v.toString();
      }
      case 2: {
        const raw = info === 31 ? this.readByteChunks(depth) : this.readSlice(this.readArgNum(info));
        return rawBytesAsUint8 ? raw : { $bytes: encodeBytesToBase64(raw) };
      }
      case 3: {
        if (info === 31) {
          const parts: string[] = [];
          while (true) {
            const next = this.readItem(depth + 1, false);
            if (next === BREAK_SENTINEL) break;
            if (typeof next !== "string") {
              throw new Error("CBOR indefinite text string contains non-text chunk");
            }
            parts.push(next);
          }
          return parts.join("");
        }
        return utf8Decoder.decode(this.readSlice(this.readArgNum(info)));
      }
      case 4: {
        const out: unknown[] = [];
        if (info === 31) {
          while (true) {
            const next = this.readItem(depth + 1, false);
            if (next === BREAK_SENTINEL) break;
            out.push(next);
          }
          return out;
        }
        const len = this.readArgNum(info);
        for (let i = 0; i < len; i += 1) {
          const next = this.readItem(depth + 1, false);
          if (next === BREAK_SENTINEL) throw new Error("CBOR unexpected break in array");
          out.push(next);
        }
        return out;
      }
      case 5: {
        const out: Record<string, unknown> = {};
        const assignPair = (k: unknown, v: unknown) => {
          const keyStr =
            typeof k === "string"
              ? k
              : typeof k === "number" || typeof k === "boolean"
                ? String(k)
                : JSON.stringify(k);
          out[keyStr] = v;
        };
        if (info === 31) {
          while (true) {
            const k = this.readItem(depth + 1, false);
            if (k === BREAK_SENTINEL) break;
            const v = this.readItem(depth + 1, false);
            if (v === BREAK_SENTINEL) throw new Error("CBOR unexpected break in map");
            assignPair(k, v);
          }
          return out;
        }
        const len = this.readArgNum(info);
        for (let i = 0; i < len; i += 1) {
          const k = this.readItem(depth + 1, false);
          const v = this.readItem(depth + 1, false);
          assignPair(k, v);
        }
        return out;
      }
      case 6: {
        const tagNum = this.readArg(info);
        const inner = this.readItem(depth + 1, rawBytesAsUint8);
        if (inner === BREAK_SENTINEL) throw new Error("CBOR unexpected break after tag");
        if (tagNum === 1n && typeof inner === "number" && Number.isFinite(inner)) {
          return new Date(inner * 1000).toISOString();
        }
        if ((tagNum === 2n || tagNum === 3n) && isRecord(inner) && typeof inner.$bytes === "string") {
          const b = decodeBase64ToBytes(inner.$bytes);
          let magnitude = 0n;
          for (let i = 0; i < b.length; i += 1) {
            magnitude = (magnitude << 8n) | BigInt(b[i]!);
          }
          const signed = tagNum === 2n ? magnitude : -1n - magnitude;
          return signed.toString();
        }
        if (tagNum === 0n && typeof inner === "string") {
          return inner;
        }
        return { $tag: Number(tagNum), value: inner };
      }
      case 7: {
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22) return null;
        if (info === 23) return null; // CBOR undefined -> null in JSON display
        if (info === 24) return { $simple: this.readU8() };
        if (info === 25) return decodeFloat16(this.readU16());
        if (info === 26) {
          this.ensure(4);
          const v = this.view.getFloat32(this.offset, false);
          this.offset += 4;
          return v;
        }
        if (info === 27) {
          this.ensure(8);
          const v = this.view.getFloat64(this.offset, false);
          this.offset += 8;
          return v;
        }
        if (info < 20) return { $simple: info };
        throw new Error(`CBOR invalid major 7 additional info ${info}`);
      }
      default:
        throw new Error(`CBOR unsupported major type ${major}`);
    }
  }

  readRoot(): unknown {
    const val = this.readItem(0, false);
    if (val === BREAK_SENTINEL) {
      throw new Error("CBOR unexpected top-level break byte");
    }
    return val;
  }
}

/** Decodes a complete CBOR binary frame (RFC 8949) into a JSON-compatible JS value. */
export function decodeCbor(bytes: Uint8Array): unknown {
  if (bytes.length === 0) {
    throw new Error("Empty CBOR payload");
  }
  const reader = new CborReader(bytes);
  const value = reader.readRoot();
  if (reader.remaining > 0) {
    throw new Error(`CBOR trailing ${reader.remaining} unexpected byte(s)`);
  }
  return value;
}

class CborWriter {
  private buf: number[] = [];

  pushByte(b: number): void {
    this.buf.push(b & 0xff);
  }

  pushBytes(arr: Uint8Array): void {
    for (let i = 0; i < arr.length; i += 1) {
      this.buf.push(arr[i]!);
    }
  }

  pushHeader(major: number, arg: number | bigint): void {
    const prefix = (major & 0x07) << 5;
    const val = typeof arg === "bigint" ? arg : BigInt(arg);
    if (val < 0n) {
      throw new Error("CBOR negative header argument");
    }
    if (val < 24n) {
      this.buf.push(prefix | Number(val));
      return;
    }
    if (val <= 0xffn) {
      this.buf.push(prefix | 24, Number(val));
      return;
    }
    if (val <= 0xffffn) {
      const n = Number(val);
      this.buf.push(prefix | 25, (n >>> 8) & 0xff, n & 0xff);
      return;
    }
    if (val <= 0xffffffffn) {
      const n = Number(val);
      this.buf.push(prefix | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
      return;
    }
    this.buf.push(prefix | 27);
    const tmp = new Uint8Array(8);
    new DataView(tmp.buffer).setBigUint64(0, val, false);
    this.pushBytes(tmp);
  }

  pushFloat64(v: number): void {
    this.buf.push(0xfb);
    const tmp = new Uint8Array(8);
    new DataView(tmp.buffer).setFloat64(0, v, false);
    this.pushBytes(tmp);
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.buf);
  }
}

function encodeCborValue(writer: CborWriter, value: unknown, depth: number): void {
  if (depth > MAX_NESTING_DEPTH) {
    throw new Error("CBOR encode nesting depth exceeded limit");
  }
  if (value === null || value === undefined) {
    writer.pushByte(0xf6);
    return;
  }
  if (typeof value === "boolean") {
    writer.pushByte(value ? 0xf5 : 0xf4);
    return;
  }
  if (typeof value === "number") {
    if (Number.isInteger(value) && Number.isSafeInteger(value) && !Object.is(value, -0)) {
      if (value >= 0) {
        writer.pushHeader(0, value);
      } else {
        writer.pushHeader(1, BigInt(-1) - BigInt(value));
      }
      return;
    }
    writer.pushFloat64(value);
    return;
  }
  if (typeof value === "string") {
    const encoded = utf8Encoder.encode(value);
    writer.pushHeader(3, encoded.length);
    writer.pushBytes(encoded);
    return;
  }
  if (value instanceof Uint8Array) {
    writer.pushHeader(2, value.length);
    writer.pushBytes(value);
    return;
  }
  if (Array.isArray(value)) {
    writer.pushHeader(4, value.length);
    for (const item of value) {
      encodeCborValue(writer, item, depth + 1);
    }
    return;
  }
  if (isRecord(value)) {
    if (typeof value.$bytes === "string" && Object.keys(value).length === 1) {
      const raw = decodeBase64ToBytes(value.$bytes);
      writer.pushHeader(2, raw.length);
      writer.pushBytes(raw);
      return;
    }
    if (typeof value.$tag === "number" && "value" in value && Object.keys(value).length === 2) {
      writer.pushHeader(6, value.$tag);
      encodeCborValue(writer, value.value, depth + 1);
      return;
    }
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    writer.pushHeader(5, entries.length);
    for (const [k, v] of entries) {
      const keyBytes = utf8Encoder.encode(k);
      writer.pushHeader(3, keyBytes.length);
      writer.pushBytes(keyBytes);
      encodeCborValue(writer, v, depth + 1);
    }
    return;
  }
  throw new Error(`Unsupported value type for CBOR: ${typeof value}`);
}

/** Encodes a JSON value (supporting `{ "$bytes": "<base64>" }` and `{ "$tag": n, "value": ... }`) into CBOR bytes. */
export function encodeCbor(value: unknown): Uint8Array {
  const writer = new CborWriter();
  encodeCborValue(writer, value, 0);
  return writer.toUint8Array();
}
