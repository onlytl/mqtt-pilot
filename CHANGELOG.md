# Changelog

All notable changes to **MQTT Pilot** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.4.1] - 2026-12-09

### Fixed

- Abort overwrite restore if the protective snapshot cannot be created, and report a safety snapshot only when one exists.
- Restore connection-scoped automation rules against the correct connection IDs and preserve existing rules during a merge.
- Apply subscription changes made while offline after reconnect, including removing stale filters from resumed broker sessions.
- Report broker rejections of MQTT 5.0 QoS 2 publishes instead of recording a successful send.
- Stop simulated devices before deleting their connection or replacing the workspace.
- Report per-topic MQTT 3.1.1 subscription rejections on first connect, during live changes, and after reconnect; show the granted QoS on success.

## [0.4.0] - 2026-12-09

### Added

- **Binary Payload Codecs**: Built-in Protobuf (schema manager and raw wire inspector), MessagePack, CBOR, and Sparkplug B decoding and publish encoding with topic-level codec bindings.
- **Global Command Palette & Keyboard Shortcuts**: Added `Ctrl+K` / `Cmd+K` quick launcher for switching connections, executing workspace commands, and opening the keyboard shortcuts reference (`Ctrl+/` or `?`).
- **Connection Diagnostics Timeline**: Chronological per-connection handshake, `CONNACK`, `SUBACK`/`UNSUB`, reconnect, disconnect, and MQTT 5.0 Reason Code timeline drawer with one-click Markdown and JSON report export.
- **MQTT 5.0 Completion, TLS Certificate Inspector & WebSocket Headers**: Added `Receive Maximum` and `CONNECT User Properties`, `PUBLISH Content Type` and `Payload Format Indicator`, `SUBSCRIBE No Local` / `Retain As Published` / `Retain Handling`, native certificate picker with X.509 validity and hostname inspection, dev TLS skip-verify switch, and custom WebSocket HTTP headers.
- **Enhanced Settings, Backup Encryption, Storage Maintenance & Outbound Proxy**: Added payload font size, interface density, timestamp format, long-payload threshold, JSON indentation, connection/publish/startup defaults, SQLite message pruning and `VACUUM`, AES-256-GCM encrypted backups, secret-redacted workspace export, HTTP/HTTPS/SOCKS5 outbound proxy settings for updates and cloud sync, and enriched About support info with pre-filled GitHub Issue reporting.

### Changed

- Added **Expand All / Collapse All** folder actions to the Topics sidebar menu.
- Added bilingual project website built for GitHub Pages.

## [0.3.1] - 2026-12-07

### Fixed

- The Topic Tree payload preview now expands to show short messages even when the history list is full. Long payloads remain scrollable within the preview.

### Changed

- Updated the English and Simplified Chinese READMEs with download instructions, a current feature overview, and screenshots of the time-series chart, Topic Tree, and automatic replies. Refreshed the roadmap to reflect future work.

## [0.3.0] - 2026-12-07

### Added

- **MQTT Topic Tree** with topic filtering, payload inspection, message history, and controls to clear retained messages.
- **Connection Automation** with automatic replies, alerts, and an activity log. Rules can match topic filters and inspect payloads, and replies can use MQTT 5.0 Response Topic and Correlation Data.
- **MQTT Device Simulator** that publishes templated payloads from multiple simulated clients at configurable intervals.
- **Workspace Backups** with manual and scheduled snapshots, retention controls, and merge or replace restore modes. Cloud backup and restore support WebDAV and S3-compatible storage.

## [0.2.1] - 2026-12-07

### Changed
- **Single-Source Collapsible Changelog in Settings**:
  - Replaced the separate static TypeScript changelog list with build-time parsing of `CHANGELOG.md` as the single source of truth for offline viewing in **Settings → About Us**, alongside a quick **GitHub Releases** link.
  - Added collapsible version cards in **Settings → About Us** that expand only the currently running version by default and keep historical releases collapsed.

## [0.2.0] - 2026-12-07

### Added
- **Auto-Update Experience**:
  - Background update check on launch (configurable via **Settings → Features → Auto-check updates on launch**) and manual **Check Now** action in **Settings → Features** and **About Us**.
  - Version indicator (`vX.Y.Z`) beside **Settings** in the connection sidebar footer; switches to a highlighted **Update / 新版本** badge when a newer release is found.
  - Native **Update Dialog** displaying version transition, release date, changelog notes, live download/install progress bar, signed MyGo in-app self-update support (`Install & Restart`), and browser fallback.
- **Cross-Platform CI & GitHub Release Pipeline**:
  - Added `.github/workflows/ci.yml` for automated TypeScript, Vite, Bun test, Go vet, and CGO-free Go test checks.
  - Added `.github/workflows/release.yml` triggered by `v*` tags (and manual dispatch) to build Windows (`*-setup-*.exe` NSIS installer + `-portable.zip`), macOS (`.dmg` for Apple Silicon & Intel), and Linux (`.AppImage`, `.deb`, `.rpm`, `PKGBUILD`, `.tar.gz`), plus `SHA256SUMS.txt`.
  - Added `bun run release <patch|minor|major|X.Y.Z> [--push]` helper script (`scripts/release.ts`) to bump versions, update `CHANGELOG.md`, run verification suites, commit, and tag releases in one command.
- **Global Shared Publish Templates**:
  - Unified publish templates into a global cross-connection library with multi-level folder trees, drag-and-drop reordering, context menus, batch management, and JSON import/export.
- **MQTT 5.0 Extended Properties & Session / Will Configuration**:
  - Added connection-level Clean Start / Clean Session, Session Expiry Interval, authentication method collapsing, and Last Will & Testament (LWT) configuration.
  - Added MQTT 5.0 Message Expiry Interval, Response Topic, Correlation Data, User Properties, and Topic Alias editing plus one-click reply prefill on incoming message cards.
- **Multi-Connection Tabs & Split Workspace**:
  - Added multi-connection tab bar, side-by-side split pane workspace, Broker `$SYS/#` monitor drawer, and numeric payload time-series charts.

## [0.1.0] - 2026-12-02

### Added
- Compact three-column desktop workbench powered by Go + MyGo + React with resizable and collapsible Connections, Topics, and Publish Drawer panels.
- SQLite-backed connection and subscription catalogs supporting multi-level folders, drag-and-drop sorting, TLS/SSL connections, MQTT 5.0 & 3.1.1, and pre-save connectivity testing.
- Virtualized message stream with JSON / Plaintext / Base64 / Hex decoding, search/topic filters, message export, scheduled publishing, and bilingual (`zh-CN` / `en-US`) Settings center.
