<div align="center">

# MQTT Pilot

**A lightweight, high-performance desktop MQTT 5.0 / 3.1.1 client built with Go, MyGo, React, and Astryx UI.**

**English** | [简体中文](./README.zh-CN.md)

[![Version](https://img.shields.io/badge/version-v0.1.0-blue.svg)](./docs/RELEASE_NOTES_v0.1.0.md)
[![Go](https://img.shields.io/badge/Go-1.27+-00ADD8?logo=go&logoColor=white)](https://go.dev/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![MQTT](https://img.shields.io/badge/MQTT-5.0%20%7C%203.1.1-660066)](https://mqtt.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

</div>

---

## Overview

**MQTT Pilot** is a compact, fast native desktop MQTT workbench engineered for IoT and industrial telemetry debugging. By combining a pure-Go MQTT & SQLite backend with a native WebView shell ([MyGo](https://github.com/egoist/mygo)) and a clean [Astryx UI](https://astryx.atmeta.com/) frontend, it keeps memory footprint small while staying smooth under high-frequency multi-kilobyte message bursts.

## Key Features

- **Compact Three-Column Workbench**
  - Collapsible and resizable **Connections** tree, **Topics** tree, **Message Stream**, and bottom **Publish Drawer** (`CodeMirror 6` JSON/Plaintext editor).
- **Live MQTT 5.0 & 3.1.1 Runtime**
  - Supports `mqtt://`, `mqtts://`, `ws://`, and `wss://` protocols with `No Auth`, `Basic Auth`, and `TLS Client Certificate` (CA / Client Cert / Client Key) authentication.
  - Pre-save **Test Connection** verification with round-trip latency reporting.
  - Configurable Keep Alive, Connect Timeout, Auto-Reconnect, and Reconnect Period.
- **Hierarchical Connections & Toggleable Subscriptions**
  - Organize connections and topic filters into nested folders persisted in local SQLite.
  - Hover subscriptions to inspect aliases, and right-click to **Enable / Disable** a subscription (unsubscribing immediately from live sessions and skipping disabled topics on reconnect).
- **High-Performance Virtualized Message Stream**
  - Normal-flow virtualized rendering handles large message histories and multi-KB JSON payloads smoothly without card overlap.
  - Supports `JSON` (with fast linear syntax highlighting), `Plaintext`, `Base64`, and `Hex` views, direction counters (`All / Received / Published`), **Pause / Resume**, sticky **Collapse All / Expand All**, text selection inside payloads, and **Scoped Clear** (clears only the active topic/folder or all messages).
- **Polished Desktop Experience & Settings Center**
  - Context-aware right-click menus across trees, cards, message stream, and editable fields.
  - **English / 简体中文** language switching, **Light / Dark / System** themes, animation toggle, and strict separation + live preview of **Interface Font** and **Message Payload Font** using OS-installed fonts.
  - One-click **Export / Import** workspace backups (`JSON`), copyable **Support Info**, and **Developer Mode** (`F12` / `Ctrl+Shift+I` & built-in DevTools console).

## Tech Stack

| Layer | Technology | Role |
| --- | --- | --- |
| Desktop Host & Shell | Go + [MyGo](https://github.com/egoist/mygo) | Native OS window, WebView container, DevTools & context-menu integration, TypeScript RPC codegen |
| MQTT Protocol | Eclipse Paho (`paho.golang` / `paho.mqtt.golang`) | Live MQTT 5.0 and MQTT 3.1.1 sessions, subscriptions, publishing, and connection testing |
| Storage | SQLite (`modernc.org/sqlite`) + Goose | Pure-Go embedded SQLite persistence with versioned SQL migrations |
| Frontend UI | React 19 + TypeScript + Astryx UI (`@astryxdesign/core`) | Workbench layout, trees, dialogs, menus, theme tokens, and i18n |
| Editor & Icons | CodeMirror 6 + Lucide React | JSON/Plaintext payload editing with lint support and crisp iconography |
| Tooling | Bun + Vite | Fast TypeScript checking, frontend bundling, and unit test execution |

## Project Structure

```text
mqtt-pilot/
├── main.go                       # MyGo desktop window entry point, service binding & native context menus
├── mygo.config.ts                # MyGo build & binding generation config
├── internal/
│   ├── mqttclient/               # Paho MQTT 5.0 / 3.1.1 sessions, TLS builder, & connection tester
│   ├── storage/migrations/       # Embedded Goose SQLite schema migrations
│   └── workspace/                # Connections, subscriptions, live runtime, system fonts & backup services
├── src/
│   ├── components/               # UI components (ExplorerTree, MessagePane, VirtualMessageList, MessageCard, SettingsDialog, etc.)
│   ├── lib/                      # Topic matching, JSON highlighter, settings store, i18n & unit tests
│   ├── main.tsx                  # Theme, i18n, global font variables & Developer Mode shortcuts
│   ├── App.tsx                   # Workbench state & Go RPC integration
│   ├── mygo.ts                   # Auto-generated Go service bindings (`bun run generate`)
│   └── style.css                 # Workbench layout & component styles
└── docs/                         # Project roadmap & release notes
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

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Enter` | Publish message (when Publish Drawer is focused) |
| `F12` / `Ctrl+Shift+I` | Toggle Developer Tools Console (requires **Settings → Features → Developer Mode**) |

## Roadmap

Planned features (MQTT 5.0 properties, Last Will & Testament, publish templates & scheduled sending, Protobuf/script codecs, real-time telemetry charts, and cross-platform packaging) are tracked in **[docs/ROADMAP.md](./docs/ROADMAP.md)**.

## Contributing

Contributions, bug reports, and feature suggestions are welcome! Please open an issue or submit a pull request against `main`. Before submitting a PR, ensure both Go tests (`CGO_ENABLED=0 go test -count=1 ./...`) and frontend checks (`bun test && bun run build:web`) pass.

## License

Licensed under the [MIT License](./LICENSE).
