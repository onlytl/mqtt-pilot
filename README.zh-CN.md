<div align="center">

# MQTT Pilot

**基于 Go、MyGo、React 与 Astryx UI 构建的轻量高性能桌面 MQTT 5.0 / 3.1.1 客户端。**

[English](./README.md) | **简体中文**

[![Version](https://img.shields.io/badge/version-v0.1.0-blue.svg)](./docs/RELEASE_NOTES_v0.1.0.md)
[![Go](https://img.shields.io/badge/Go-1.27+-00ADD8?logo=go&logoColor=white)](https://go.dev/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![MQTT](https://img.shields.io/badge/MQTT-5.0%20%7C%203.1.1-660066)](https://mqtt.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

</div>

---

## 项目简介

**MQTT Pilot** 是一款界面紧促、响应迅速的桌面端 MQTT 调试工作台，专为物联网与工业遥测场景设计。项目采用纯 Go 后端与轻量桌面容器 [MyGo](https://github.com/egoist/mygo)，结合 [Astryx UI](https://astryx.atmeta.com/) 与 React 19 前端，在保持极低资源占用的同时，能够丝滑承载高频多千字节 JSON 报文的实时收发与检索。

## 核心特性

- **紧促三栏桌面工作台**
  - 支持**连接目录**、**主题订阅目录**、**实时消息流**以及集成 `CodeMirror 6` 的底部**消息发布区**，所有面板均可自由拖拽调宽/调高并一键折叠。
- **完整的 MQTT 5.0 与 3.1.1 连接能力**
  - 支持 `mqtt://`、`mqtts://`、`ws://`、`wss://` 协议，支持无认证、Basic 用户名密码及 TLS 客户端证书（CA / 客户端证书 / 客户端私钥）认证。
  - 支持保存前**测试连接**连通性与耗时诊断；支持 Keep Alive、连接超时、自动重连及重连周期配置。
- **层级目录管理与订阅独立启停**
  - 连接与订阅主题均支持多级目录树管理，通过本地 SQLite 持久化。
  - 悬浮订阅主题可显示备注别名；支持右键快捷**启用 / 停用订阅**，停用后立即向 Broker 发送取消订阅，断线重连也不会重新订阅。
- **高性能虚拟化消息列表**
  - 基于自然流防重叠虚拟滚动，支持大消息量与长 JSON 负载流畅浏览。
  - 支持 `JSON`（内置轻量线性语法高亮）、`Plaintext`、`Base64`、`Hex` 四种格式切换，支持全部/接收/发布条数实时统计、暂停/继续接收、状态记忆全局展开/折叠、消息正文自由划选局部复制，以及按**当前选中主题/目录作用域清空消息**。
- **原生桌面体验与可定制设置中心**
  - 收敛且符合习惯的桌面原生右键菜单与消息区委托右键菜单。
  - 支持**简体中文 / English**、**亮色 / 暗色 / 跟随系统**主题、界面微动画开关、**界面字体与消息内容字体**独立隔离与实时预览。
  - 支持工作区一键 `JSON` 导出/导入备份、支持信息一键复制以及内置**开发者模式**（`F12` / `Ctrl+Shift+I` 与控制台开关）。

## 技术栈

| 分层 | 技术选型 | 项目中的作用 |
| --- | --- | --- |
| 桌面容器与壳层 | Go + [MyGo](https://github.com/egoist/mygo) | 原生窗口管理、系统 WebView 承载、原生右键菜单/控制台控制及 TypeScript 服务绑定生成 |
| MQTT 协议栈 | Eclipse Paho (`paho.golang` / `paho.mqtt.golang`) | 提供 MQTT 5.0 与 3.1.1 实时会话、订阅同步、消息发布与连通性测试 |
| 本地存储 | SQLite (`modernc.org/sqlite`) + Goose | 纯 Go 嵌入式数据库持久化与版本化 SQL 迁移管理 |
| 前端界面 | React 19 + TypeScript + Astryx UI (`@astryxdesign/core`) | 三栏工作台、树形目录、弹窗表单、右键菜单、主题系统与多语言支持 |
| 编辑器与图标 | CodeMirror 6 + Lucide React | 底部发布区 JSON 语法高亮/校验编辑器与统一线性图标 |
| 构建与工具链 | Bun + Vite | 依赖管理、TypeScript 检查、前端热更新开发与生产打包 |

## 目录结构

```text
mqtt-pilot/
├── main.go                       # MyGo 桌面窗口入口、服务注册绑定与原生右键菜单过滤
├── mygo.config.ts                # MyGo 构建与前端绑定生成配置
├── internal/
│   ├── mqttclient/               # Paho MQTT 5.0 / 3.1.1 会话封装、TLS 配置与连通性测试
│   ├── storage/migrations/       # Goose 嵌入式 SQLite 数据库迁移脚本
│   └── workspace/                # 连接管理、订阅启停、消息运行时、系统字体与导入导出服务
├── src/
│   ├── components/               # 界面组件（目录树、虚拟消息列表、消息卡片、连接/订阅/设置弹窗等）
│   ├── lib/                      # 主题匹配算法、轻量 JSON 高亮、设置持久化、i18n 与单元测试
│   ├── main.tsx                  # 主题、语言、全局字体变量与开发者模式快捷键接入
│   ├── App.tsx                   # 主工作台状态调度与 Go RPC 集成
│   ├── mygo.ts                   # 自动生成的 Go 服务前端绑定（`bun run generate`）
│   └── style.css                 # 桌面工作台布局与紧凑样式定制
└── docs/                         # 后续功能规划路线图与版本发布说明
```

## 快速开始

### 环境要求

- **Go** `1.27+`
- **Bun** `1.x+`
- **系统 WebView**：Windows 需 Microsoft Edge WebView2（Windows 10/11 已内置），macOS 使用 WebKit，Linux 使用 WebKitGTK。

### 本地开发

```bash
# 1. 安装前端依赖
bun install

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
go vet ./...

# 运行前端单元测试与 TypeScript + Vite 构建校验
bun test
bun run build:web
```

## 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+Enter` | 发送当前发布区消息 |
| `F12` / `Ctrl+Shift+I` | 打开或关闭开发者控制台（需先在**设置 → 功能 → 开发者模式**开启） |

## 规划路线图

后续计划功能（MQTT 5.0 属性扩展、遗嘱消息 LWT、发布模板与定时发送、Protobuf/脚本编解码、实时测点折线图与多平台安装包等）详见 **[docs/ROADMAP.zh-CN.md](./docs/ROADMAP.zh-CN.md)**。

## 参与贡献

欢迎提交 Issue 或 Pull Request 参与改进！提交 PR 前，请确保 Go 测试（`CGO_ENABLED=0 go test -count=1 ./...`）与前端校验（`bun test && bun run build:web`）全部通过。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
