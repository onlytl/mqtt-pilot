# MQTT Pilot Roadmap

**English** | [简体中文](./ROADMAP.zh-CN.md)

Proposed improvements for MQTT development, device testing, and broker diagnostics. [Release history](../CHANGELOG.md)

## Completed

- **v0.4.0:** MQTT 5.0 configuration, connection diagnostics and export, TLS certificate inspection, WebSocket headers, command palette and shortcuts, encrypted snapshots, and Protobuf, MessagePack, CBOR, and Sparkplug B codecs.
- **v0.4.1:** Fixes for overwrite restore, automation connection mapping, subscription recovery, publish and subscribe results, and simulator cleanup. See the [changelog](../CHANGELOG.md).

## Payload analysis and replay

- **Future codec extensions.** Consider Avro schema support and isolated custom codecs after the replay workflow is complete.
- **Message replay.** Replay selected or imported messages to a chosen connection, with topic remapping and controls for original timing, playback speed, or a fixed interval.
- **Saved queries.** Save and reuse topic scopes, search expressions, and time ranges across debugging sessions.

## Automation and device testing

- **Reusable simulation profiles.** Save and share device counts, startup ramp-up, topic and payload templates, and publishing rates for repeatable tests.
- **Scenario runs and assertions.** Chain publish and wait steps, assert that responses match within a time limit, and report pass or fail for each step.
- **Automation rule preview.** Evaluate rules against sample or recorded messages and preview replies and alerts before enabling the rules.

## Workspace and desktop workflow

- **OS credential store.** Migrate backup passphrases, cloud storage secrets, and broker credentials.
- **Restore preview.** List the connections, subscriptions, and templates that a snapshot restore will add, replace, or remove before applying it.
- **Packaged desktop verification.** Use the [release smoke checklist](RELEASE-SMOKE.md) on Windows, macOS, and Linux installers.
