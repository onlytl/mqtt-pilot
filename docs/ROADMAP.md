# MQTT Pilot Roadmap

**English** | [简体中文](./ROADMAP.zh-CN.md)

Proposed improvements for MQTT development, device testing, and broker diagnostics. [Release history](../CHANGELOG.md)

## MQTT protocol and diagnostics

- **More MQTT 5.0 controls.** Add Receive Maximum and User Properties for CONNECT, Content Type and Payload Format Indicator for PUBLISH, and the No Local, Retain As Published, and Retain Handling subscription options.
- **Connection event timeline.** Show handshake, subscription, and reconnect events in order, with MQTT reason codes where available and an export for troubleshooting.
- **TLS certificate tooling.** Add native file pickers for CA certificates, client certificates, and private keys. Surface certificate expiration and hostname mismatch and offer an explicit certificate verification override for development connections.

## Payload analysis and replay

- **Pluggable payload codecs.** Load Protobuf and Avro schemas, decode MessagePack, and run custom payload encoders, decoders, and generators in a sandbox.
- **Message replay.** Replay selected or imported messages to a chosen connection, with topic remapping and controls for original timing, playback speed, or a fixed interval.
- **Saved queries.** Save and reuse topic scopes, search expressions, and time ranges across debugging sessions.

## Automation and device testing

- **Reusable simulation profiles.** Save and share device counts, startup ramp-up, topic and payload templates, and publishing rates for repeatable tests.
- **Scenario runs and assertions.** Chain publish and wait steps, assert that responses match within a time limit, and report pass or fail for each step.
- **Automation rule preview.** Evaluate rules against sample or recorded messages and preview replies and alerts before enabling the rules.

## Workspace and desktop workflow

- **Credential storage and encrypted backups.** Store broker and cloud storage credentials in the OS credential store. Offer encrypted local and cloud snapshots for workspaces that include sensitive configuration.
- **Restore preview.** List the connections, subscriptions, and templates that a snapshot restore will add, replace, or remove before applying it.
- **Command palette and shortcut help.** Search and switch connections or topics and invoke common actions from the keyboard.
- **Desktop smoke tests.** Exercise packaged builds on Windows, macOS, and Linux by launching the app, connecting to a local broker, and verifying publish and subscribe behavior.
