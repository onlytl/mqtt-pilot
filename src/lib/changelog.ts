import type { AppLocale } from "./i18n";

export interface ChangelogEntry {
  version: string;
  date: string;
  highlights: Record<AppLocale, string[]>;
}

/** Reserved structured changelog entries rendered in Settings -> About Us. */
export const CHANGELOG_ENTRIES: ChangelogEntry[] = [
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
