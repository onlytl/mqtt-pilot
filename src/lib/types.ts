export type BinaryCodecKind = "protobuf" | "msgpack" | "cbor" | "sparkplug_b";

export type PayloadFormat = "auto" | "json" | "plaintext" | "base64" | "hex" | BinaryCodecKind;

export type PublishPayloadFormat = "json" | "plaintext";

export type PublishBinaryEncoding = "none" | "hex" | "base64" | BinaryCodecKind;

export type MessageDirection = "received" | "published";

export type MessageDirectionFilter = "all" | MessageDirection;

export type MessageSearchMode = "text" | "regex" | "jsonpath";

export type MessageTimeRangePreset = "all" | "5m" | "15m" | "1h" | "24h" | "custom";

export interface MessageTimeRange {
  preset: MessageTimeRangePreset;
  startMs: number | null;
  endMs: number | null;
}

export type ConnectionStatus = "disconnected" | "connecting" | "connected";

export type ConnectionAuthType = "none" | "basic" | "cert";

export interface MqttUserProperty {
  key: string;
  value: string;
}

export interface MqttMessageProperties {
  payloadFormatIndicator?: number;
  contentType?: string;
  messageExpiryInterval?: number;
  responseTopic?: string;
  correlationData?: string;
  topicAlias?: number;
  userProperties?: MqttUserProperty[];
}

export type DiagnosticStage =
  | "dial"
  | "connack"
  | "subscribe"
  | "unsubscribe"
  | "reconnect"
  | "disconnect"
  | "error";

export type DiagnosticLevel = "info" | "success" | "warn" | "error";

export interface ConnectionDiagnosticEvent {
  id: number;
  connectionId: number;
  timestampMs: number;
  stage: DiagnosticStage | string;
  level: DiagnosticLevel | string;
  summary: string;
  detail?: string;
  reasonCode?: number;
  reasonName?: string;
  reasonString?: string;
  durationMs?: number;
}

export interface MqttMessage {
  id: string;
  connectionId: number;
  topic: string;
  payload: string;
  payloadBase64?: string;
  direction: MessageDirection;
  qos: 0 | 1 | 2;
  retained: boolean;
  timestampMs: number;
  properties?: MqttMessageProperties;
}

export type TopicFilterScope =
  | { kind: "all" }
  | { kind: "folder"; folderId: number }
  | { kind: "subscription"; subscriptionId: number };

export interface PublishDraft {
  topic: string;
  payload: string;
  qos: 0 | 1 | 2;
  retained: boolean;
  format: PublishPayloadFormat;
  binaryEncoding?: PublishBinaryEncoding;
  protoSchemaId?: string;
  protoMessageType?: string;
  properties?: MqttMessageProperties;
}

export interface PublishTemplateSaveInput {
  id?: number;
  folderId?: number;
  name: string;
  topic: string;
  payload: string;
  qos: 0 | 1 | 2;
  retained: boolean;
  format: PublishPayloadFormat;
  properties?: MqttMessageProperties;
}

export interface ScheduledPublishConfig {
  intervalMs: number;
  totalCount: number;
}

export interface ScheduledPublishStatus {
  running: boolean;
  sentCount: number;
  totalCount: number;
  intervalMs: number;
  topic: string;
}
