<div align="center">

# MQTT Pilot

**A desktop MQTT 5.0 and 3.1.1 client for inspecting messages, troubleshooting brokers, and simulating devices.**

**English** | [简体中文](./README.zh-CN.md)

[Project website](https://onlytl.github.io/mqtt-pilot/) · [User guide](https://onlytl.github.io/mqtt-pilot/en/docs/) · [Demo](#screenshots)

[![Version](https://img.shields.io/badge/version-v0.4.1-blue.svg)](./CHANGELOG.md)
[![Go](https://img.shields.io/badge/Go-1.27+-00ADD8?logo=go&logoColor=white)](https://go.dev/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![MQTT](https://img.shields.io/badge/MQTT-5.0%20%7C%203.1.1-660066)](https://mqtt.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

</div>

---

## Download

Choose a package for your operating system and CPU architecture. Builds are available for `amd64` (x86-64) and `arm64`. [Latest GitHub release](https://github.com/onlytl/mqtt-pilot/releases/latest)

| Platform | Packages |
| --- | --- |
| Windows | NSIS installer (`.exe`), portable `.zip` |
| macOS | `.dmg` for Apple Silicon and Intel |
| Linux | `.AppImage`, `.deb`, `.rpm`, `.tar.gz` |

The release includes `SHA256SUMS.txt`. On first launch, create a connection, use **Test Connection** to verify the endpoint and credentials, then connect and add a topic subscription.

## Key Features

### Connections and subscriptions

- Connect using MQTT 5.0 or 3.1.1 over `mqtt://`, `mqtts://`, `ws://`, or `wss://`. Use anonymous access, username/password authentication, or TLS client certificates with optional custom CA configuration.
- Test connections before saving and view latency. Configure Keep Alive, connection timeout, the reconnect interval, Clean Session (3.1.1), and Clean Start and Session Expiry Interval (5.0). Set a Last Will and Testament (LWT) with a Will Delay Interval on MQTT 5.0.
- Organize connections and subscriptions in nested folders with drag-and-drop sorting. Search connections, filter the message stream by subscription or folder, and enable or disable subscriptions individually or in bulk. Add color tags and switch between topic names and aliases in the sidebar.
- Work with multiple connections in tabs or a resizable split view. Each connection remembers its message filters, payload format, and panel state.

### Message inspection and broker metrics

- Browse a virtualized message stream in JSON with syntax highlighting, plain text, Base64, or hex. Filter by direction, time range, text, regular expression, or JSONPath. Pause or resume receiving, expand or collapse messages, clear messages by scope, and export filtered results to JSON or CSV.
- Compare structured payload fields with the previous message on the same topic or a pinned baseline, including numeric changes. Plot numeric JSON fields over time to inspect telemetry trends.
- Browse the live **Topic Tree** built from messages seen by the client. Filter by topic path, latest payload, or retained status. Inspect MQTT 5.0 properties and recent history, reuse a payload in the publisher, or clear a broker's retained message when connected.
- Subscribe to `$SYS/#` in a dedicated panel to monitor broker metrics. The panel provides structured views for Mosquitto and EMQX, including node selection for EMQX.

### Publishing and shared templates

- Edit, validate, and format JSON payloads or send plain text with QoS 0, 1, or 2 and optional Retain. Load a previous message into the publisher for resending.
- Inspect and set MQTT 5.0 publish properties, including Message Expiry Interval, Response Topic, Correlation Data, User Properties, and Topic Alias. Prefill a reply from a received message that includes a Response Topic.
- Share publish templates across connections. Organize them in nested folders, search and duplicate templates, move or delete them in bulk, and import or export JSON bundles.
- Use dynamic placeholders such as `{{seq}}`, `{{isoTime}}`, `{{randomInt(min,max)}}`, and `{{uuid}}` in topics and payloads. Schedule publishing per connection at a fixed interval for a set number of messages or a continuous run.

### Automation and device simulation

- Trigger automatic replies or alerts based on a topic filter and optional text, regular expression, or JSONPath conditions. Scope rules to a connection or apply them globally, set cooldowns, and review results in the activity log. Replies can use MQTT 5.0 Response Topic and Correlation Data.
- Run multiple simulated MQTT clients against a broker. Configure client ID prefixes, topic and payload templates, publish intervals, per-device message limits, QoS, Retain, and startup ramp-up. Monitor connection, publish, and error counts during a run.

### Workspace data and backups

- Import or export workspace configuration as JSON, including connections, subscriptions, publish templates, and their folders. Create local snapshots manually or on a schedule and set retention limits by count and total size. Manual snapshots can also include preferences and automation rules.
- Restore snapshots by merging or replacing workspace data. Replacing the workspace clears the current local message history. Workspace exports and snapshots can contain connection credentials.
- Upload snapshots manually or automatically to WebDAV or S3-compatible storage, with remote retention controls and options to download or restore snapshots on another device.

### Appearance and updates

- Use English or Simplified Chinese and a light, dark, or system theme. Customize the app icon color, animations, interface and payload fonts, notifications, and the in-memory message limit per connection.
- Check for updates on launch or manually, review the bundled changelog in **Settings → About**, and install signed releases in the app when available. Settings also provide copyable support information and Developer Mode.

## Screenshots

### Desktop walkthrough

A 28-second silent walkthrough of live messages, the topic tree, automatic replies, and scheduled publishing from three simulated clients. Recorded with the Simplified Chinese UI, a test broker, and sample data.

[![Play the walkthrough: MQTT Pilot live messages and grouped subscriptions](./website/public/media/01-live-messages.webp)](https://onlytl.github.io/mqtt-pilot/en/#recording)

[Watch on the project website](https://onlytl.github.io/mqtt-pilot/en/#recording) · [Open MP4](https://onlytl.github.io/mqtt-pilot/assets/media/desktop-demo.mp4)

### Telemetry chart

![Telemetry chart showing temperature and humidity above the message stream](./website/public/media/02-telemetry-chart.webp)

### Topic tree

![Topic tree with the latest payload and message history for the selected topic](./website/public/media/03-topic-tree.webp)

### Automatic replies

![Automatic reply rule showing its topic filter and match count](./website/public/media/04-auto-reply.webp)

### Device simulation

![Device simulation panel showing three clients and their publish counts](./website/public/media/05-device-simulation.webp)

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
│   └── workspace/                # MQTT services, simulator, backups, cloud sync, and updates
├── src/
│   ├── components/               # UI components (ExplorerTree, MessagePane, VirtualMessageList, MessageCard, PublishTemplateDialog, SettingsDialog, etc.)
│   ├── lib/                      # Topic matching, query engine, field diff, export, publish variables, settings & i18n
│   ├── main.tsx                  # Theme, i18n, global font variables, toast viewport & Developer Mode shortcuts
│   ├── App.tsx                   # Workbench state, per-connection background schedulers & Go RPC integration
│   ├── mygo.ts                   # Auto-generated Go service bindings (`bun run generate`)
│   └── style.css                 # Workbench layout & component styles
└── docs/                         # Release notes and related documentation
```

## Development

### Prerequisites

- **Go** `1.27.3` or newer. [go.mod](./go.mod)
- **Bun** `1.x+`
- Windows uses Microsoft Edge WebView2, macOS uses WebKit, and Linux uses WebKitGTK.

### Install & Run in Development

```bash
# 1. Install frontend dependencies
bun install --frozen-lockfile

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
CGO_ENABLED=0 go vet ./...

# Run frontend unit tests & TypeScript + Vite build check
bun test
bun run build:web
```

### Releasing a new version

The release script bumps the version, runs checks, and creates a release commit and annotated tag. Pushing the tag triggers builds for Windows, macOS, and Linux, generates `SHA256SUMS.txt`, and publishes the GitHub release with notes from the changelog. [Release workflow](./.github/workflows/release.yml) · [Changelog](./CHANGELOG.md)

```bash
# Run from a clean main branch. Choose patch, minor, major, or X.Y.Z.
bun run release minor --push
```

To enable signed in-app updates, generate a key pair with `bunx mygo keygen`. Configure the GitHub repository variable `MYGO_UPDATER_PUBLIC_KEY` with `mygo-update.pub` and the repository secret `MYGO_UPDATER_PRIVATE_KEY` with `mygo-update.key`.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Enter` / `Cmd+Enter` | Publish from the payload editor |
| `F12` / `Ctrl+Shift+I` / `Cmd+Shift+I` | Toggle developer tools when **Settings → Features → Developer Mode** is enabled |

## Roadmap

See the [roadmap](./docs/ROADMAP.md) for proposed improvements to protocol diagnostics, payload codecs, message replay, device testing, and workspace backups.

## Contributing

Contributions, bug reports, and feature suggestions are welcome! Please open an issue or submit a pull request against `main`. Before submitting a PR, ensure both Go tests (`CGO_ENABLED=0 go test -count=1 ./...`) and frontend checks (`bun test && bun run build:web`) pass.

## License

Licensed under the [MIT License](./LICENSE).
