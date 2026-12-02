# MQTT Pilot

## 技术栈

| 技术 | 项目中的用途 |
| --- | --- |
| Go | 编写桌面应用的后端服务，处理连接配置、订阅配置和本地数据。 |
| MyGo | 用系统 WebView 承载前端界面，管理桌面窗口，并生成供 TypeScript 调用的 Go 服务绑定。 |
| React、TypeScript | 构建界面和交互，为组件、数据模型与前后端调用提供类型检查。 |
| Astryx、StyleX | 使用 Astryx 的树形列表、菜单和表单等组件以及 Neutral 主题。Astryx 基于 StyleX，项目直接加载其预编译样式。 |
| Lucide React | 为目录、连接、订阅、工具栏和设置提供图标。 |
| SQLite、`modernc.org/sqlite` | 使用纯 Go 驱动访问本地 SQLite，保存连接、目录和订阅等数据。 |
| Goose | 在应用启动时应用内嵌的 SQL 迁移，创建和升级数据库结构。 |
| Eclipse Paho | 通过 `paho.golang` 和 `paho.mqtt.golang` 分别提供 MQTT 5.0 和 MQTT 3.1.1 客户端，项目为两种协议准备连接参数。 |
| CodeMirror 6、`@uiw/react-codemirror` | 提供可复用的 JSON 载荷编辑组件，支持语法高亮和语法错误提示。 |
| Bun、Vite | Bun 管理前端依赖并运行项目脚本，Vite 提供开发服务器和前端生产构建。 |
