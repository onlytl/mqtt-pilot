<div align="center">

# MQTT Pilot

**基于 Go、MyGo、React 与 Astryx UI 构建的跨平台桌面端 MQTT 5.0 / 3.1.1 客户端。**

[English](./README.md) | **简体中文**

[![Version](https://img.shields.io/badge/version-v0.1.0-blue.svg)](./docs/RELEASE_NOTES_v0.1.0.md)
[![Go](https://img.shields.io/badge/Go-1.27+-00ADD8?logo=go&logoColor=white)](https://go.dev/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![MQTT](https://img.shields.io/badge/MQTT-5.0%20%7C%203.1.1-660066)](https://mqtt.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

</div>

---

## 项目简介

**MQTT Pilot** 是一款基于 Go 后端与系统原生 WebView 容器构建的桌面端 MQTT 客户端。应用使用 [MyGo](https://github.com/egoist/mygo) 作为桌面壳层，结合 Eclipse Paho 协议栈、嵌入式 SQLite 本地存储以及 React 19 + [Astryx UI](https://astryx.atmeta.com/) 前端界面，提供 MQTT 会话管理、主题订阅筛选、报文检索对比、模板化及定时发送等核心能力。

## 核心特性

- **连接与会话管理**
  - 支持 MQTT `5.0` 与 `3.1.1` 协议，支持 `mqtt://`、`mqtts://`、`ws://`、`wss://` 传输方式。
  - 支持无认证、Basic 用户名密码及 TLS 客户端证书（CA 证书、客户端证书与私钥）认证。
  - 支持保存前连通性测试与延迟反馈，支持配置 Keep Alive、连接超时、自动重连与重连周期。
  - 支持连接多级目录树管理、拖拽排序、名称/地址检索及当前连接一键定位，配置持久化至本地 SQLite。
- **订阅管理**
  - 支持多级主题目录树与拖拽排序，支持按单个主题、目录或全部主题筛选消息流。
  - 支持单条订阅独立启用/停用，以及一键启用全部/停用全部订阅，状态实时同步至在线 Broker 并持久记忆。
  - 支持订阅别名与标签颜色标记；支持在侧边栏一键切换「显示主题 / 显示别名」（鼠标悬浮自动展示另一项），并可在设置中配置默认显示方式。
- **消息检索、对比与导出**
  - 采用虚拟化消息列表渲染，支持 `JSON`（内置语法高亮）、`Plaintext`、`Base64`、`Hex` 四种载荷视图及局部划选复制。
  - 支持消息方向统计筛选（全部 / 接收 / 发布）、预设及自定义时间范围过滤，以及 `文本 / 正则表达式 / JSONPath`（含条件比较与递归查询）检索。
  - 支持消息字段 Diff 对比（可与同主题上一帧或手动固定的基准帧比对，并计算数值字段增减差值）。
  - 支持接收暂停/继续、全局展开/折叠、按当前主题/目录作用域清空消息，以及通过系统文件保存对话框将筛选结果导出为 `JSON` 或 `CSV`。
- **消息发布、模板管理与定时发送**
  - 集成 `CodeMirror 6` 编辑器，支持 `JSON` 语法校验/格式化与 `Plaintext` 模式，支持 QoS（0/1/2）、Retain 开关及历史报文一键填入重发。
  - 按连接保存发布模板，支持一键存为模板及分栏式模板管理弹窗（支持搜索、新建、编辑、复制、删除与双击填入）。
  - 支持动态变量占位符渲染：`{{seq}}`、`{{timestamp}}`、`{{timestampMs}}`、`{{isoTime}}`、`{{randomInt(min,max)}}`、`{{randomFloat(min,max[,decimals])}}` 与 `{{uuid}}`。
  - 支持按连接独立运行后台定时发送任务，可自定义发送间隔与总次数（支持持续循环），切换连接不中断并在连接列表及工具栏展示运行状态。
- **工作区配置与数据管理**
  - 支持完整的中英文双语切换（简体中文 / English）、亮色 / 暗色 / 跟随系统主题、界面动画开关，以及独立的界面字体与消息内容字体配置。
  - 支持各连接视图状态记忆（选中的主题筛选、检索条件、消息展示格式及折叠状态）。
  - 支持通知显示级别（全部 / 仅错误 / 关闭）、显示角落位置、停留时长与最大堆叠条数配置。
  - 支持工作区数据一键 `JSON` 导出/导入备份（含连接目录、连接配置、主题目录、订阅列表及发布模板）、支持信息复制与开发者模式（`F12` / `Ctrl+Shift+I`）。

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
│   └── workspace/                # 连接、订阅、发布模板、消息运行时、系统字体与导入导出服务
├── src/
│   ├── components/               # 界面组件（目录树、虚拟消息列表、消息卡片、模板管理器、弹窗等）
│   ├── lib/                      # 主题匹配、查询解析、字段 Diff、导出、动态变量、设置与 i18n
│   ├── main.tsx                  # 主题、多语言、全局字体、通知容器与开发者模式接入
│   ├── App.tsx                   # 工作台状态管理、后台定时发送调度与 Go RPC 集成
│   ├── mygo.ts                   # 自动生成的 Go 服务前端绑定（`bun run generate`）
│   └── style.css                 # 工作台布局、编辑器与弹窗样式
└── docs/                         # 版本发布说明及相关文档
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

### 发布新版本（GitHub Actions 全平台构建）

推送语义化版本标签（`v*`）会自动触发 [`.github/workflows/release.yml`](.github/workflows/release.yml) 构建 Windows（NSIS 安装包与便携版 `.zip`）、macOS（`arm64` / `amd64` `.dmg`）与 Linux（`.AppImage`、`.deb`、`.rpm`、`PKGBUILD`、`.tar.gz`），生成 `SHA256SUMS.txt` 并从 [`CHANGELOG.md`](./CHANGELOG.md) 提取更新说明自动发布 Release：

```bash
# 一键升级版本号（patch | minor | major | X.Y.Z）、更新 CHANGELOG.md、执行测试并提交打标
bun run release minor

# 推送提交与标签触发全平台流水线（也可直接在上面命令追加 --push）
git push origin HEAD --follow-tags
```

> **应用内签名自更新（可选配置）：** 执行一次 `go tool mygo keygen` 生成签名密钥对，将公钥 `mygo-update.pub` 写入 GitHub Repository Variable `MYGO_UPDATER_PUBLIC_KEY`，将私钥 `mygo-update.key` 写入 Repository Secret `MYGO_UPDATER_PRIVATE_KEY` 即可启用应用内一键签名更新与重启；未配置密钥时，桌面端仍会自动检测新版本并引导浏览器直接下载对应平台安装包。

## 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+Enter` | 发送当前发布区消息 |
| `F12` / `Ctrl+Shift+I` | 打开或关闭开发者控制台（需先在**设置 → 功能 → 开发者模式**开启） |

## 规划路线图

- [x] **MQTT 5.0 扩展属性支持**：支持消息过期间隔（Message Expiry Interval）、响应主题（Response Topic）、关联数据（Correlation Data）、用户属性（User Properties）与主题别名（Topic Alias）
- [x] **会话与遗嘱配置扩展**：支持连接配置中的遗嘱消息（LWT）、Clean Session / Clean Start 与 Session Expiry Interval
- [ ] **自定义编解码器**：支持基于 Protobuf / Avro Schema 解析载荷及自定义脚本预处理转换
- [x] **消息字段数值时序可视化**：针对同一主题下的结构化数值字段提供实时变化曲线视图
- [x] **多连接并行标签与分屏工作区**：支持同时打开多个连接会话标签并列查看消息流与发布面板
- [x] **Broker 系统主题面板**：对 `$SYS/#` 系统运行指标提供结构化解析与状态展示
- [x] **模板与配置批量管理**：支持跨连接共享全局发布模板库、多级分组目录、拖拽排序、右键菜单、批量操作与 JSON 导入/导出
- [x] **跨平台发布产物与自动更新**：完善 Windows 安装包/便携版、macOS `.dmg` 与 Linux `.AppImage` / `.deb` / `.rpm` 构建流水线及内置自动更新

## 参与贡献

欢迎提交 Issue 或 Pull Request 参与改进！提交 PR 前，请确保 Go 测试（`CGO_ENABLED=0 go test -count=1 ./...`）与前端校验（`bun test && bun run build:web`）全部通过。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
