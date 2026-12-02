## MQTT Pilot v0.1.0

A lightweight, high-performance desktop **MQTT 5.0 / 3.1.1** client built with **Go**, **MyGo**, **React**, and **Astryx UI**.

### Highlights

- **Compact Three-Column Workbench**: Collapsible and resizable Connections sidebar, Topics sidebar, virtualized Message Stream, and bottom Publish Drawer.
- **Full Connection & Subscription Management**: Nested folders backed by local SQLite (`modernc.org/sqlite` + Goose migrations), `mqtt://` / `mqtts://` / `ws://` / `wss://` support, Basic & TLS client certificate auth, pre-save Test Connection, and per-subscription **Enable / Disable** toggle.
- **High-Performance Message Stream**: Normal-flow flex virtualization with zero card overlap, `O(1)` inline collapsed previews, linear JSON syntax highlighting, lazy parsing for large payloads, batched ingestion, and scroll anchoring.
- **Developer-Friendly Utilities**: `JSON` / `Plaintext` / `Base64` / `Hex` views, scoped message clearing, selectable payload copying, context-aware desktop right-click menus, and a full Settings Center (EN / 简体中文, Light / Dark / System themes, UI vs. Payload font isolation with live preview, JSON workspace export/import, and Developer Mode console).

### Downloads

- `mqtt-pilot-v0.1.0-windows-amd64.zip` — Portable Windows x64 build (requires Microsoft Edge WebView2 Runtime, pre-installed on Windows 10/11).

---

### 更新摘要（简体中文）

- 全新紧促三栏桌面工作台，支持连接目录、主题目录、消息区与底部发布区独立伸缩和折叠。
- 支持 MQTT 5.0 / 3.1.1（`mqtt`、`mqtts`、`ws`、`wss`）、Basic / 客户端证书认证、连通性测试及订阅一键启用/停用。
- 高性能虚拟化消息流：支持 JSON / Plaintext / Base64 / Hex 展示、大报文按需解析、局部划选复制与按当前主题/目录清空消息。
- 完善的设置中心：支持简体中文/英文、亮色/暗色/跟随系统主题、界面与消息字体独立配置及实时预览、工作区导出/导入与开发者模式控制台。
