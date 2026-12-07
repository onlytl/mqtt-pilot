<div align="center">

# MQTT Pilot

**A cross-platform desktop MQTT 5.0 / 3.1.1 client built with Go, MyGo, React, and Astryx UI.**

**English** | [简体中文](./README.zh-CN.md)

[![Version](https://img.shields.io/badge/version-v0.1.0-blue.svg)](./docs/RELEASE_NOTES_v0.1.0.md)
[![Go](https://img.shields.io/badge/Go-1.27+-00ADD8?logo=go&logoColor=white)](https://go.dev/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![MQTT](https://img.shields.io/badge/MQTT-5.0%20%7C%203.1.1-660066)](https://mqtt.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

</div>

---

## Overview

**MQTT Pilot** is a desktop MQTT client built on a Go backend and a native system WebView shell. Powered by [MyGo](https://github.com/egoist/mygo), Eclipse Paho MQTT libraries, embedded SQLite storage, and a React 19 + [Astryx UI](https://astryx.atmeta.com/) frontend, it provides connection management, hierarchical topic filtering, message querying and field diffing, payload templates, and scheduled publishing.

## Key Features

- **Connection & Session Management**
  - Supports MQTT `5.0` and `3.1.1` over `mqtt://`, `mqtts://`, `ws://`, and `wss://`.
  - Supports `None`, `Basic` (username/password), and `TLS Client Certificate` (CA, Client Cert, Client Key) authentication.
  - Pre-save **Test Connection** check with round-trip latency reporting, plus configurable Keep Alive, Connect Timeout, Auto-Reconnect, and Reconnect Interval.
  - Multi-level connection folder trees with drag-and-drop reordering, search, active-connection locate, and local SQLite persistence.
- **Subscription Management**
  - Multi-level topic folders with drag-and-drop reordering and scoped filtering by topic, folder, or all topics.
  - Individual **Enable / Disable** toggles and batch **Enable All / Disable All** actions synced with live Broker sessions and preserved across reconnects.
  - Subscription aliases and color tags, plus a sidebar toggle between **Show Topic** and **Show Alias** (hovering reveals the counterpart field) with a configurable default in Settings.
- **Message Querying, Field Diff & Export**
  - Virtualized message stream supporting `JSON` (with syntax highlighting), `Plaintext`, `Base64`, and `Hex` views alongside inline text selection copying.
  - Direction counters (`All / In / Out`), preset and custom time-range filtering, and `Text`, `Regex`, and `JSONPath` (including comparisons and recursive descent) search modes.
  - Field-level Diff inspection comparing a message against the previous frame on the same topic or a pinned baseline frame, with numeric delta calculation.
  - Pause/resume incoming traffic, global expand/collapse, scoped message clearing (active topic, folder, or all), and filtered export to `JSON` or `CSV` via native save dialogs.
- **Publishing, Template Manager & Scheduled Sending**
  - Integrated `CodeMirror 6` payload editor supporting `JSON` validation/formatting and `Plaintext` mode, QoS (`0/1/2`) and Retain controls, and one-click resend from message history.
  - Per-connection publish templates with quick saving and a split-pane Template Manager dialog (search, create, edit, duplicate, delete, and double-click to apply).
  - Dynamic variable expansion in topics and payloads: `{{seq}}`, `{{timestamp}}`, `{{timestampMs}}`, `{{isoTime}}`, `{{randomInt(min,max)}}`, `{{randomFloat(min,max[,decimals])}}`, and `{{uuid}}`.
  - Independent per-connection background scheduled publishing with configurable interval and total count (or continuous loop), continuing across connection switches with live status indicators.
- **Workspace Preferences & Backup**
  - Full **English / 简体中文** localization, **Light / Dark / System** theme modes, animation toggle, and separate OS font selection for Interface Font and Message Payload Font.
  - Per-connection view state memory (selected scope, filters, payload format, and collapse states).
  - Configurable toast notifications (level, screen corner position, auto-hide duration, max visible count, and preview trigger).
  - Full workspace `JSON` export/import backup (folders, connections, topic folders, subscriptions, and publish templates), copyable support diagnostics, and Developer Mode (`F12` / `Ctrl+Shift+I`).

## Tech Stack

| Layer | Technology | Role |
| --- | --- | --- |
| Desktop Host & Shell | Go + [MyGo](https://github.com/egoist/mygo) | Native window lifecycle, OS WebView container, native file dialogs/menus, and TypeScript RPC binding generation |
| MQTT Protocol | Eclipse Paho (`paho.golang` / `paho.mqtt.golang`) | MQTT 5.0 / 3.1.1 sessions, subscription syncing, publishing, and connection testing |
| Storage | SQLite (`modernc.org/sqlite`) + Goose | Pure-Go embedded SQLite persistence with versioned SQL migrations |
| Frontend UI | React 19 + TypeScript + Astryx UI (`@astryxdesign/core`) | Workbench layout, trees, dialogs, menus, themes, toast notifications, and i18n |
| Editor & Icons | CodeMirror 6 + Lucide React | JSON/Plaintext payload editing with lint support and vector icons |
| Tooling | Bun + Vite | Dependency management, TypeScript checking, unit testing, and frontend bundling |

## Project Structure

```text
mqtt-pilot/
├── main.go                       # MyGo desktop window entry point, service bindings & native menus
├── mygo.config.ts                # MyGo build & binding generation config
├── internal/
│   ├── mqttclient/               # Paho MQTT 5.0 / 3.1.1 sessions, TLS builder & connection tester
│   ├── storage/migrations/       # Embedded Goose SQLite schema migrations
│   └── workspace/                # Connections, subscriptions, templates, live runtime, fonts & backup services
├── src/
│   ├── components/               # UI components (ExplorerTree, MessagePane, VirtualMessageList, MessageCard, PublishTemplateDialog, SettingsDialog, etc.)
│   ├── lib/                      # Topic matching, query engine, field diff, export, publish variables, settings & i18n
│   ├── main.tsx                  # Theme, i18n, global font variables, toast viewport & Developer Mode shortcuts
│   ├── App.tsx                   # Workbench state, per-connection background schedulers & Go RPC integration
│   ├── mygo.ts                   # Auto-generated Go service bindings (`bun run generate`)
│   └── style.css                 # Workbench layout & component styles
└── docs/                         # Release notes and related documentation
```

## Getting Started

### Prerequisites

- **Go** `1.27+`
- **Bun** `1.x+`
- **OS WebView**: Microsoft Edge WebView2 on Windows (pre-installed on Windows 10/11), WebKit on macOS, or WebKitGTK on Linux.

### Install & Run in Development

```bash
# 1. Install frontend dependencies
bun install

# 2. Launch the full desktop application in dev mode (Vite HMR + Go backend)
bun run dev

# Or preview the web UI standalone without the Go desktop shell
bun run dev:web
```

### Build Production Desktop App

```bash
# Builds the frontend and packages the native executable into build/
bun run build
```

### Regenerating Bindings & Running Tests

```bash
# Regenerate src/mygo.ts after modifying exported Go service structs/methods
bun run generate

# Run Go unit & storage tests (CGO-free) and static analysis
CGO_ENABLED=0 go test -count=1 ./...
go vet ./...

# Run frontend unit tests & TypeScript + Vite build check
bun test
bun run build:web
```

### Releasing a New Version (GitHub Actions Cross-Platform Pipeline)

Pushing a semver tag (`v*`) triggers [`.github/workflows/release.yml`](.github/workflows/release.yml) to build Windows (NSIS installer & portable `.zip`), macOS (`.dmg` for `arm64` & `amd64`), and Linux (`.AppImage`, `.deb`, `.rpm`, `PKGBUILD`, `.tar.gz`), generate `SHA256SUMS.txt`, and publish the GitHub Release using notes from [`CHANGELOG.md`](./CHANGELOG.md):

```bash
# Bump version (patch | minor | major | X.Y.Z), update CHANGELOG.md, verify tests, commit, and create tag
bun run release minor

# Push commit & tag to trigger the cross-platform GitHub Release workflow (or pass --push above)
git push origin HEAD --follow-tags
```

> **Signed In-App Updates (Optional):** Run `go tool mygo keygen` once, store `mygo-update.pub` in GitHub Repository Variable `MYGO_UPDATER_PUBLIC_KEY` and `mygo-update.key` in Repository Secret `MYGO_UPDATER_PRIVATE_KEY` to enable verified delta/self-updates inside the desktop app. Without those keys, the app still notifies users on new releases and opens the direct asset download / GitHub Release page.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Enter` | Publish message (when Publish Drawer is focused) |
| `F12` / `Ctrl+Shift+I` | Toggle Developer Tools Console (requires **Settings → Features → Developer Mode**) |

## Roadmap

- [x] **MQTT 5.0 Extended Properties**: Support Message Expiry Interval, Response Topic, Correlation Data, User Properties, and Topic Alias
- [x] **Session & Will Configuration**: Add Last Will and Testament (LWT), Clean Start / Clean Session, and Session Expiry Interval options
- [ ] **Custom Payload Codecs**: Support Protobuf / Avro schema decoding and user-defined transform scripts
- [x] **Payload Time-Series Visualization**: Plot numeric payload fields over time per topic
- [x] **Multi-Connection Tabs & Split View**: Keep multiple connection panes open side by side or in tabs
- [x] **Broker `$SYS` Monitor**: Dedicated view for parsing and displaying `$SYS/#` broker metrics
- [x] **Shared Template Library & Batch Management**: Global cross-connection publish templates with multi-level folders, drag-and-drop reordering, context menus, batch actions, and JSON import/export
- [x] **Cross-Platform Packaging & Auto-Update**: GitHub Actions release pipeline for Windows, macOS (`.dmg`), and Linux (`AppImage` / `.deb` / `.rpm`) plus built-in update checking & installation

## Contributing

Contributions, bug reports, and feature suggestions are welcome! Please open an issue or submit a pull request against `main`. Before submitting a PR, ensure both Go tests (`CGO_ENABLED=0 go test -count=1 ./...`) and frontend checks (`bun test && bun run build:web`) pass.

## License

Licensed under the [MIT License](./LICENSE).
