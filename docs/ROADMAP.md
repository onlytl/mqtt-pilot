<div align="center">

# MQTT Pilot Roadmap

**English** | [简体中文](./ROADMAP.zh-CN.md)

</div>

This document outlines the shipped baseline (`v0.1.0`) and planned feature tracks for **MQTT Pilot**.

---

## Shipped in `v0.1.0`

- [x] Compact three-column desktop workbench (Connections, Topics, Message Stream & Collapsible Publish Drawer)
- [x] Folder hierarchy & CRUD for Connections and Topic Subscriptions backed by local SQLite + Goose migrations
- [x] MQTT 5.0 & 3.1.1 over `mqtt://`, `mqtts://`, `ws://`, and `wss://` with Basic and TLS Client Certificate authentication
- [x] Pre-save **Test Connection** diagnostics with latency feedback
- [x] Subscription **Enable / Disable** toggle synced with live broker sessions (`SUBSCRIBE` / `UNSUBSCRIBE`)
- [x] High-performance normal-flow virtualized message stream (`O(1)` inline preview, linear JSON tokenizer, lazy parsing for large payloads, batched ingestion, and scroll anchoring)
- [x] View modes (`JSON`, `Plaintext`, `Base64`, `Hex`), direction counts, pause/resume toggle, sticky collapse/expand-all, and scoped message clearing
- [x] Context-aware native & application right-click menus plus selectable payload copying
- [x] Full Settings Center (English / Simplified Chinese i18n, Light / Dark / System theme, UI vs. Payload font isolation with live font preview, animation toggle, JSON workspace export/import, support info, and Developer Mode + WebView console)

---

## Planned Feature Tracks

### Track 1: MQTT Protocol Depth (MQTTX Parity)

- **Last Will & Testament (LWT)**
  - Add Will Topic, Will Payload, Will QoS, and Will Retain fields to Connection Advanced Config so brokers automatically broadcast offline notices on unexpected disconnects.
- **Complete MQTT 5.0 Properties**
  - Connection properties: `Clean Start`, `Session Expiry Interval`, `Receive Maximum`, and custom `User Properties`.
  - Publish & incoming message metadata: `Message Expiry Interval`, `Content Type`, `Response Topic`, `Correlation Data`, and `User Properties` rendered directly on message cards.
- **TLS & Certificate Ergonomics**
  - Add an `InsecureSkipVerify` toggle for internal/self-signed broker debugging.
  - Add native OS file-picker buttons beside CA certificate, client certificate, and private key path inputs.

### Track 2: Debugging & Productivity Tools

- **Publish Templates & Scheduled Sending**
  - Save reusable Topic + Payload templates for one-click loading into the publish editor.
  - Add interval-based and count-limited auto-publishing (e.g., every `1s` / `5s`) for device simulation and PLC/sensor stress testing.
- **Advanced Search, Export & Payload Diff**
  - Filter messages by time range, Regular Expression, or JSONPath expression.
  - Export filtered messages to `JSON` or `CSV`.
  - Highlight field-level diffs between consecutive payloads on the same topic to spot telemetry/register changes immediately.
- **Tree Ordering & Visual Tagging**
  - Drag-and-drop sorting for folders, connections, and subscriptions.
  - Custom color tags for priority topics and per-connection persistence of UI expand/filter state.

### Track 3: Industrial IoT Codecs & Telemetry Visualization

- **Pluggable Payload Codecs & Scripting**
  - Support **Protobuf** (`.proto` schema loading and binary decoding), **MessagePack**, and sandboxed custom JavaScript encoder/decoder/generator scripts.
- **Real-Time Telemetry Charts**
  - Plot live time-series line charts directly from numeric JSON fields (e.g., PLC registers or sensor telemetry) inside the message workspace without external tools.

### Track 4: Diagnostics, Shortcuts & Release Distribution

- **Connection Event Diagnostics & Command Shortcuts**
  - Dedicated diagnostic log / status timeline for handshake, subscription, and auto-reconnect lifecycle events.
  - Command-palette style quick switcher (`Ctrl+K`) and full keyboard shortcut help dialog.
- **Multi-Platform Packaging & CI**
  - Automated GitHub Actions builds and installers/portable packages for Windows, macOS, and Linux alongside custom app icons and E2E desktop smoke checks.
