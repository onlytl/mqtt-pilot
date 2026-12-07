import type { AppLocale } from "./i18n";

export interface ChangelogEntry {
  version: string;
  date: string;
  highlights: Record<AppLocale, string[]>;
}

/** Reserved structured changelog entries rendered in Settings -> About Us. */
export const CHANGELOG_ENTRIES: ChangelogEntry[] = [
  {
    version: "v0.2.0",
    date: "2026-12-07",
    highlights: {
      "zh-CN": [
        "新增应用自动更新能力：支持启动自动检查、手动检查、侧边栏版本指示与「新版本」提示弹窗及签名自更新",
        "新增 GitHub Actions 全平台构建与发布流水线（Windows 安装包/便携版、macOS `.dmg`、Linux `.AppImage`/`.deb`/`.rpm`）与一键发版脚本",
        "支持多连接并行标签与分屏工作区、Broker `$SYS/#` 监控面板与消息字段时序图",
        "支持全局跨连接共享模板库（多级分组、拖拽排序、右键菜单与导入导出）、会话/遗嘱配置及 MQTT 5.0 扩展属性",
      ],
      "en-US": [
        "Added in-app auto-update checking, sidebar version/update indicator, release notes dialog, and signed MyGo self-update support",
        "Added GitHub Actions cross-platform release pipeline (Windows installer/portable ZIP, macOS `.dmg`, Linux `.AppImage`/`.deb`/`.rpm`) and one-command release helper",
        "Added multi-connection tabs, side-by-side split workspace, Broker `$SYS/#` monitor, and numeric payload time-series visualization",
        "Added global multi-level publish templates with drag-and-drop, context menus, session/LWT configuration, and full MQTT 5.0 properties",
      ],
    },
  },
  {
    version: "v0.1.0",
    date: "2026-12-02",
    highlights: {
      "zh-CN": [
        "全新三栏紧凑工作台，支持连接栏、主题栏与底部发布区独立伸缩与折叠",
        "支持 MQTT 5.0 与 3.1.1 连接管理、连通性测试及实时订阅推送",
        "支持消息虚拟列表渲染、JSON / Plaintext / Base64 / Hex 查看与全局设置中心",
      ],
      "en-US": [
        "Compact three-column workbench with collapsible and resizable sidebars and publish drawer",
        "Full MQTT 5.0 & 3.1.1 connection management, test connect, and live pub/sub",
        "Virtualized message stream, JSON / Plaintext / Base64 / Hex formats, and full Settings center",
      ],
    },
  },
];
