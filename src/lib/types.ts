export type PayloadFormat = "json" | "plaintext" | "base64" | "hex";

export type PublishPayloadFormat = "json" | "plaintext";

export type MessageDirection = "received" | "published";

export type MessageDirectionFilter = "all" | MessageDirection;

export type ConnectionStatus = "disconnected" | "connecting" | "connected";

export type ConnectionAuthType = "none" | "basic" | "cert";

export interface MqttMessage {
  id: string;
  connectionId: number;
  topic: string;
  payload: string;
  direction: MessageDirection;
  qos: 0 | 1 | 2;
  retained: boolean;
  timestampMs: number;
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
}
