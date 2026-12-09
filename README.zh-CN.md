<div align="center">

# MQTT Pilot

**面向消息分析、Broker 排障与设备模拟的桌面 MQTT 5.0 和 3.1.1 客户端。**

[English](./README.md) | **简体中文**

[项目网站](https://onlytl.github.io/mqtt-pilot/) · [使用文档](https://onlytl.github.io/mqtt-pilot/docs/) · [界面演示](#界面截图)

[![Version](https://img.shields.io/badge/version-v0.4.1-blue.svg)](./CHANGELOG.md)
[![Go](https://img.shields.io/badge/Go-1.27+-00ADD8?logo=go&logoColor=white)](https://go.dev/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![MQTT](https://img.shields.io/badge/MQTT-5.0%20%7C%203.1.1-660066)](https://mqtt.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

</div>

---

## 下载与安装

按操作系统和处理器架构选择安装包，支持 `amd64`（x86-64）和 `arm64`。[GitHub 最新版本](https://github.com/onlytl/mqtt-pilot/releases/latest)

| 平台 | 发布产物 |
| --- | --- |
| Windows | NSIS 安装包（`.exe`）、便携版（`.zip`） |
| macOS | 适用于 Apple 芯片及 Intel 芯片的 `.dmg` |
| Linux | `.AppImage`、`.deb`、`.rpm`、`.tar.gz` |

发布页附带 `SHA256SUMS.txt` 校验文件。首次使用时，先新建连接并通过**测试连接**验证 Broker 地址和认证配置，再连接并添加主题订阅。

## 核心特性

### 连接与订阅

- 支持 MQTT 5.0 和 3.1.1，可通过 `mqtt://`、`mqtts://`、`ws://` 或 `wss://` 连接。支持匿名访问、用户名与密码认证，以及可配置自定义 CA 的 TLS 客户端证书认证。
- 保存前可测试连接并查看延迟。支持配置保活时间、连接超时、自动重连间隔、Clean Session（3.1.1）、Clean Start 和会话过期间隔（5.0）。可配置遗嘱消息（LWT），MQTT 5.0 还支持设置遗嘱延迟间隔。
- 通过多级目录和拖拽排序管理连接与订阅。支持搜索连接、按订阅或目录筛选消息、单条或批量启停订阅，以及在侧边栏使用颜色标签并切换主题与别名显示。
- 在多个连接标签页之间切换，或通过可调节的分屏同时查看连接。各连接独立记忆消息筛选条件、载荷格式和面板状态。

### 消息分析与 Broker 监控

- 在虚拟化消息列表中查看带语法高亮的 JSON、纯文本、Base64 或十六进制载荷。支持按方向、时间范围、文本、正则表达式或 JSONPath 筛选，暂停或恢复接收、展开或折叠消息、按范围清空记录，以及将筛选结果导出为 JSON 或 CSV。
- 将结构化载荷与同主题的上一条消息或固定基准进行字段对比，并查看数值差值。可将 JSON 数值字段绘制成时序曲线，观察遥测数据的变化。
- **主题拓扑树**根据客户端已收发的消息按主题聚合。可按主题路径、最新载荷或保留状态筛选，查看 MQTT 5.0 属性与近期历史，将载荷填入发布区，或在连接后清除 Broker 上对应主题的保留消息。
- 通过独立面板订阅 `$SYS/#` 并查看 Broker 指标。支持 Mosquitto 和 EMQX 指标的结构化展示，以及 EMQX 节点切换。

### 消息发布与共享模板

- 编辑、校验和格式化 JSON 载荷，也可发送纯文本。支持 QoS 0、1、2 和保留消息（Retain），可从历史记录填入消息后重发。
- 查看和配置 MQTT 5.0 发布属性，包括消息过期间隔、响应主题、关联数据、用户属性和主题别名。收到带响应主题的消息后，可一键填入回复。
- 发布模板在连接间共享。支持多级分组、搜索、复制、批量移动或删除，以及 JSON 导入导出。
- 在主题和载荷中使用 `{{seq}}`、`{{isoTime}}`、`{{randomInt(min,max)}}` 和 `{{uuid}}` 等动态变量。各连接可独立按固定间隔定时发送，支持限定总次数或持续发送。

### 自动化与设备模拟

- 按主题过滤器及可选的文本、正则表达式或 JSONPath 条件触发自动回复或告警。规则可用于单个连接或全局，支持配置触发冷却时间并查看执行日志。回复可使用 MQTT 5.0 的响应主题和关联数据。
- 模拟多个 MQTT 客户端并发连接 Broker。可配置客户端 ID 前缀、主题和载荷模板、发送间隔、单设备发送次数、QoS、Retain 和错峰启动时长，并查看运行中的连接、发送和错误计数。

### 工作区数据与备份

- 将连接、订阅、发布模板及各自的分组目录导入或导出为 JSON。支持手动与定时创建本地快照，并按数量和总大小设置保留策略。手动快照还可包含应用偏好与自动化规则。
- 从快照合并或覆盖恢复工作区。覆盖恢复会清除当前本地消息历史。工作区导出文件和快照可能包含连接凭据。
- 向 WebDAV 或 S3 兼容存储手动或自动上传快照，并配置远端保留数量。可下载远端快照，也可在另一台设备上恢复。

### 外观与应用更新

- 提供简体中文和英文界面，以及亮色、暗色和跟随系统主题。支持自定义应用图标颜色、动画、界面字体、载荷字体、通知行为与单连接内存消息上限。
- 支持启动时自动检查和手动检查更新，可在**设置 → 关于我们**查看内置更新日志。有签名的更新可在应用内安装。设置中还提供支持信息复制和开发者模式。

## 界面截图

### 桌面演示

28 秒，无声。用测试 Broker 和模拟数据演示实时消息、主题树、自动回复，以及三个模拟客户端定时上报。

[![播放演示：MQTT Pilot 实时消息列表与分组订阅](./website/public/media/01-live-messages.webp)](https://onlytl.github.io/mqtt-pilot/#recording)

[在官网播放](https://onlytl.github.io/mqtt-pilot/#recording) · [打开 MP4](https://onlytl.github.io/mqtt-pilot/assets/media/desktop-demo.mp4)

### 遥测时序曲线

![消息列表上方的温度和湿度时序曲线](./website/public/media/02-telemetry-chart.webp)

### 主题树

![主题树及所选主题的最新载荷和消息历史](./website/public/media/03-topic-tree.webp)

### 自动回复

![自动回复规则的主题筛选条件及命中次数](./website/public/media/04-auto-reply.webp)

### 设备模拟

![设备模拟面板中的三个客户端及其发布计数](./website/public/media/05-device-simulation.webp)

## 技术栈

| 分层 | 技术选型 | 项目中的作用 |
| --- | --- | --- |
| 桌面容器与壳层 | Go + [MyGo](https://github.com/egoist/mygo) | 原生窗口管理、系统 WebView 承载、原生对话框/菜单集成及 TypeScript 服务绑定生成 |
| MQTT 协议栈 | Eclipse Paho (`paho.golang` / `paho.mqtt.golang`) | MQTT 5.0 与 3.1.1 实时会话管理、订阅同步、消息发布与连通性测试 |
| 本地存储 | SQLite (`modernc.org/sqlite`) + Goose | 纯 Go 嵌入式数据库持久化与版本化 SQL 迁移管理 |
| 前端界面 | React 19 + TypeScript + Astryx UI (`@astryxdesign/core`) | 工作台布局、树形目录、弹窗表单、右键菜单、主题系统、通知与多语言支持 |
| 编辑器与图标 | CodeMirror 6 + Lucide React | 发布区与模板编辑器的 JSON 语法高亮/校验编辑器及矢量图标 |
| 构建与工具链 | Bun + Vite | 依赖管理、TypeScript 类型检查、前端单元测试与生产打包 |

## 目录结构

```text
mqtt-pilot/
├── main.go                       # MyGo 桌面窗口入口、服务注册绑定与原生上下文菜单
├── mygo.config.ts                # MyGo 构建与前端绑定生成配置
├── internal/
│   ├── mqttclient/               # Paho MQTT 5.0 / 3.1.1 会话封装、TLS 构建与连通性测试
│   ├── storage/migrations/       # Goose 嵌入式 SQLite 数据库迁移脚本
│   └── workspace/                # MQTT 服务、设备模拟、备份、云同步与更新服务
├── src/
│   ├── components/               # 界面组件（目录树、虚拟消息列表、消息卡片、模板管理器、弹窗等）
│   ├── lib/                      # 主题匹配、查询解析、字段 Diff、导出、动态变量、设置与 i18n
│   ├── main.tsx                  # 主题、多语言、全局字体、通知容器与开发者模式接入
│   ├── App.tsx                   # 工作台状态管理、后台定时发送调度与 Go RPC 集成
│   ├── mygo.ts                   # 自动生成的 Go 服务前端绑定（`bun run generate`）
│   └── style.css                 # 工作台布局、编辑器与弹窗样式
└── docs/                         # 版本发布说明及相关文档
```

## 开发指南

### 环境要求

- **Go** `1.27.3` 或更高版本。[go.mod](./go.mod)
- **Bun** `1.x+`
- Windows 需使用 Microsoft Edge WebView2，macOS 使用 WebKit，Linux 使用 WebKitGTK。

### 本地开发

```bash
# 1. 安装前端依赖
bun install --frozen-lockfile

# 2. 启动桌面应用开发模式（Vite 热更新 + Go 后端）
bun run dev

# 如需仅在浏览器中预览纯前端界面
bun run dev:web
```

### 构建桌面可执行文件

```bash
# 构建前端产物并打包本地桌面端应用至 build/ 目录
bun run build
```

### 代码生成与测试

```bash
# 修改 Go 导出服务结构体或方法后，重新生成 src/mygo.ts
bun run generate

# 运行 Go 单元测试、数据库迁移测试与静态检查
CGO_ENABLED=0 go test -count=1 ./...
CGO_ENABLED=0 go vet ./...

# 运行前端单元测试与 TypeScript + Vite 构建校验
bun test
bun run build:web
```

### 发布新版本

发布脚本会升级版本号、运行检查，并创建发布提交和带注释的标签。推送标签后，GitHub Actions 会构建 Windows、macOS 和 Linux 安装包，生成 `SHA256SUMS.txt`，并使用更新日志发布 GitHub Release。[发布工作流](./.github/workflows/release.yml) · [更新日志](./CHANGELOG.md)

```bash
# 从工作区干净的 main 分支执行。可选择 patch、minor、major 或具体版本号。
bun run release minor --push
```

启用应用内签名更新时，使用 `bunx mygo keygen` 生成密钥对。将公钥 `mygo-update.pub` 写入 GitHub 仓库变量 `MYGO_UPDATER_PUBLIC_KEY`，将私钥 `mygo-update.key` 写入仓库密钥 `MYGO_UPDATER_PRIVATE_KEY`。

## 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+Enter` / `Cmd+Enter` | 在载荷编辑器中发送消息 |
| `F12` / `Ctrl+Shift+I` / `Cmd+Shift+I` | 打开或关闭开发者工具，需启用**设置 → 功能 → 开发者模式** |

## 规划路线图

后续计划包括协议诊断、载荷编解码、消息回放、设备联调与工作区备份增强。[查看路线图](./docs/ROADMAP.zh-CN.md)

## 参与贡献

欢迎提交 Issue 或 Pull Request 参与改进！提交 PR 前，请确保 Go 测试（`CGO_ENABLED=0 go test -count=1 ./...`）与前端校验（`bun test && bun run build:web`）全部通过。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
