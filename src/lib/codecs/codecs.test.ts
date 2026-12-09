import { describe, expect, test } from "bun:test";
import { encodeBytesToBase64 } from "../mqttTopic";
import { decodeCbor, encodeCbor } from "./cbor";
import {
  SAMPLE_PROTO_SCHEMA,
  decodeMessagePayload,
  encodePublishPayload,
  findMatchingCodecBinding,
  sanitizePayloadCodecConfig,
  type PayloadCodecConfig,
} from "./codecRegistry";
import { decodeMsgPack, encodeMsgPack } from "./msgpack";
import {
  decodeProtobufRaw,
  decodeProtobufWithSchema,
  encodeProtobufWithSchema,
  parseProtoSchema,
} from "./protobuf";
import { decodeSparkplugB, encodeSparkplugB, parseSparkplugBTopic } from "./sparkplugB";

describe("MessagePack codec", () => {
  test("round-trips nested objects, numbers, arrays, null, booleans, and binary", () => {
    const sample = {
      device: "plc-01",
      active: true,
      err: null,
      temp: 23.5,
      neg: -42,
      count: 70000,
      tags: ["a", "b", 123],
      raw: { $bin: "AQID" },
    };
    const encoded = encodeMsgPack(sample);
    const decoded = decodeMsgPack(encoded) as Record<string, unknown>;
    expect(decoded).toEqual(sample);
  });

  test("decodes MessagePack timestamp ext (-1) into ISO string", () => {
    // fixext 4 with type -1 and 32-bit epoch 1700000000 (0x6553f100)
    const frame = new Uint8Array([0xd6, 0xff, 0x65, 0x53, 0xf1, 0x00]);
    expect(decodeMsgPack(frame)).toBe("2023-11-14T22:13:20.000Z");
  });

  test("rejects truncated and trailing payloads cleanly", () => {
    expect(() => decodeMsgPack(new Uint8Array())).toThrow();
    expect(() => decodeMsgPack(new Uint8Array([0x82, 0xa1, 0x61, 0x01]))).toThrow();
    expect(() => decodeMsgPack(new Uint8Array([0x01, 0x02]))).toThrow();
  });
});

describe("CBOR codec", () => {
  test("round-trips integers, floats, strings, arrays, maps, bytes, and semantic tags", () => {
    const sample = {
      id: "sensor-9",
      seq: 1024,
      neg: -999,
      flag: false,
      ratio: 3.25,
      bytes: { $bytes: "q83v" },
      tagged: { $tag: 32, value: "https://example.com" },
    };
    const encoded = encodeCbor(sample);
    const decoded = decodeCbor(encoded);
    expect(decoded).toEqual(sample);
  });

  test("decodes indefinite-length maps and half-precision floats (float16)", () => {
    // { "v": 1.5 } -> indefinite map bf, "v" 61 76, float16 1.5 f9 3e 00, break ff
    const bytes = new Uint8Array([0xbf, 0x61, 0x76, 0xf9, 0x3e, 0x00, 0xff]);
    expect(decodeCbor(bytes)).toEqual({ v: 1.5 });
  });
});

describe("Protobuf parser, schema encode/decode, and raw wire inspector", () => {
  test("parses nested messages, enums, maps, oneofs, and repeated fields", () => {
    const schema = parseProtoSchema(`
      syntax = "proto3";
      package factory;
      message Envelope {
        enum Kind {
          KIND_UNSPECIFIED = 0;
          KIND_METRIC = 1;
        }
        message Meta {
          string site = 1;
          sint32 offset = 2;
        }
        string id = 1;
        Kind kind = 2;
        Meta meta = 3;
        repeated int32 values = 4;
        map<string, int32> counters = 5;
        oneof body {
          string note = 6;
          bytes raw = 7;
        }
      }
    `);

    expect(schema.errors).toEqual([]);
    expect(schema.messageNames).toContain("factory.Envelope");
    expect(schema.messageNames).toContain("factory.Envelope.Meta");

    const input = {
      id: "dev-100",
      kind: "KIND_METRIC",
      meta: { site: "hall-A", offset: -17 },
      values: [10, 20, -5],
      counters: { ok: 12, warn: 1 },
      note: "steady",
    };

    const encoded = encodeProtobufWithSchema(input, schema, "factory.Envelope");
    const decoded = decodeProtobufWithSchema(encoded, schema, "factory.Envelope");
    expect(decoded).toEqual(input);

    // Schemaless raw wire decode also extracts string, enum number, nested sub-message, and unknown fields cleanly
    const rawDecoded = decodeProtobufRaw(encoded);
    expect(rawDecoded["1"]).toBe("dev-100");
    expect(rawDecoded["2"]).toBe(1);
    expect(rawDecoded["6"]).toBe("steady");
  });

  test("works with built-in SAMPLE_PROTO_SCHEMA including camelCase encode alias", () => {
    const schema = parseProtoSchema(SAMPLE_PROTO_SCHEMA);
    expect(schema.errors).toEqual([]);
    const encoded = encodeProtobufWithSchema(
      {
        deviceId: "pump-7",
        timestamp: 1733700000000,
        temperature: 42.5,
        humidity: 60.5,
        status: "ONLINE",
        registers: [1, 2, 3],
        tags: { zone: "north" },
      },
      schema,
      "iot.v1.Telemetry",
    );
    const decoded = decodeProtobufWithSchema(encoded, schema, "iot.v1.Telemetry");
    expect(decoded.device_id).toBe("pump-7");
    expect(decoded.status).toBe("ONLINE");
    expect(decoded.registers).toEqual([1, 2, 3]);
    expect(decoded.tags).toEqual({ zone: "north" });
  });
});

describe("Sparkplug B codec", () => {
  test("parses Sparkplug B topics and round-trips metrics payload", () => {
    const topic = "spBv1.0/plantA/DDATA/edge01/plc02";
    expect(parseSparkplugBTopic(topic)).toEqual({
      namespace: "spBv1.0",
      groupId: "plantA",
      messageType: "DDATA",
      edgeNodeId: "edge01",
      deviceId: "plc02",
    });

    const wire = encodeSparkplugB({
      timestamp: 1700000000000,
      seq: 12,
      metrics: [
        { name: "Temperature", datatype: "Double", value: 36.6 },
        { name: "Alarm", datatype: "Boolean", value: true },
        { name: "Delta", datatype: "Int16", value: -12 },
        { name: "Mode", datatype: "String", value: "AUTO" },
      ],
    });

    const decoded = decodeSparkplugB(wire, topic) as {
      _topic: { deviceId: string };
      seq: number;
      metrics: Array<{ name: string; datatypeName: string; value: unknown }>;
    };
    expect(decoded._topic.deviceId).toBe("plc02");
    expect(decoded.seq).toBe(12);
    expect(decoded.metrics.map((m) => [m.name, m.datatypeName, m.value])).toEqual([
      ["Temperature", "Double", 36.6],
      ["Alarm", "Boolean", true],
      ["Delta", "Int16", -12],
      ["Mode", "String", "AUTO"],
    ]);
  });
});

describe("codecRegistry binding resolution and publish encoding", () => {
  const sampleConfig: PayloadCodecConfig = {
    schemas: [
      {
        id: "sch-1",
        name: "telemetry.proto",
        content: SAMPLE_PROTO_SCHEMA,
        updatedAtMs: 1,
      },
    ],
    bindings: [
      {
        id: "b-global",
        name: "Global MsgPack",
        enabled: true,
        connectionId: null,
        topicFilter: "devices/+/telemetry",
        codec: "msgpack",
      },
      {
        id: "b-conn2",
        name: "Conn 2 Protobuf",
        enabled: true,
        connectionId: 2,
        topicFilter: "devices/+/telemetry",
        codec: "protobuf",
        protoSchemaId: "sch-1",
        protoMessageType: "iot.v1.Telemetry",
      },
    ],
  };

  test("prefers connection-scoped enabled binding over global binding", () => {
    expect(findMatchingCodecBinding(sampleConfig, 1, "devices/d1/telemetry")?.id).toBe("b-global");
    expect(findMatchingCodecBinding(sampleConfig, 2, "devices/d1/telemetry")?.id).toBe("b-conn2");
  });

  test("encodes publish payload to payloadBase64 and decodes via matching topic binding", () => {
    const encoded = encodePublishPayload(
      JSON.stringify({ device_id: "node-8", temperature: 29.25, status: "ONLINE" }),
      "protobuf",
      {
        schema: sampleConfig.schemas[0],
        messageType: "iot.v1.Telemetry",
      },
    );
    expect(encoded.byteLength).toBeGreaterThan(0);

    const decoded = decodeMessagePayload(
      {
        connectionId: 2,
        topic: "devices/node-8/telemetry",
        payload: "",
        payloadBase64: encoded.payloadBase64,
      },
      "json",
      sampleConfig,
      2,
    );

    expect(decoded.codecUsed).toBe("protobuf");
    expect(decoded.codecError).toBeUndefined();
    const obj = JSON.parse(decoded.text) as Record<string, unknown>;
    expect(obj.device_id).toBe("node-8");
    expect(obj.status).toBe("ONLINE");
  });

  test("supports hex and base64 publish encoding and sanitizes corrupted storage configs", () => {
    const hexOut = encodePublishPayload("0x08 96 01", "hex");
    expect(Array.from(hexOut.bytes)).toEqual([0x08, 0x96, 0x01]);
    expect(hexOut.payloadBase64).toBe(encodeBytesToBase64(new Uint8Array([0x08, 0x96, 0x01])));

    expect(() => encodePublishPayload("08 A", "hex")).toThrow();

    const cleaned = sanitizePayloadCodecConfig({
      schemas: [{ id: "s1", name: "a.proto", content: "syntax=\"proto3\";" }, { bad: true }],
      bindings: [{ id: "b1", topicFilter: "spBv1.0/#", codec: "sparkplug_b" }, { codec: "invalid" }],
    });
    expect(cleaned.schemas).toHaveLength(1);
    expect(cleaned.bindings).toHaveLength(1);
  });
});
