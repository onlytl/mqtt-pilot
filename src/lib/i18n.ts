import { createContext, createElement, use, useMemo, type ReactNode } from "react";

export type AppLocale = "zh-CN" | "en-US";

export interface LocaleDefinition {
  code: AppLocale;
  label: string;
  astryxLocale: "zh-CN" | "en";
}

/** Extensible registry of supported UI locales. Add new locales here and in `messagesByLocale`. */
export const SUPPORTED_LOCALES: LocaleDefinition[] = [
  { code: "zh-CN", label: "简体中文", astryxLocale: "zh-CN" },
  { code: "en-US", label: "English", astryxLocale: "en" },
];

const zhCNMessages = {
  "app.title": "MQTT Pilot",
  "connections.title": "连接",
  "connections.locate": "定位当前连接",
  "connections.newFolder": "新建目录",
  "connections.newConnection": "新建连接",
  "connections.collapse": "折叠连接栏",
  "connections.expand": "展开连接栏",
  "connections.search": "搜索连接或目录",
  "connections.loading": "正在读取连接…",
  "connections.error": "无法读取本地连接",
  "connections.empty": "右键或点击 + 新建连接",
  "connections.retry": "重试",
  "topics.title": "主题",
  "topics.all": "全部主题",
  "topics.newFolder": "新建主题目录",
  "topics.newSub": "新建订阅",
  "topics.collapse": "折叠主题栏",
  "topics.expand": "展开主题栏",
  "topics.search": "搜索主题、目录或别名",
  "topics.selectConn": "请先从左侧选择一个连接。",
  "topics.loading": "正在读取订阅…",
  "topics.error": "无法读取订阅",
  "topics.empty": "右键或点击 + 添加订阅",
  "settings.open": "设置",
  "settings.title": "设置",
  "settings.nav.appearance": "外观",
  "settings.nav.features": "功能",
  "settings.nav.data": "数据管理",
  "settings.nav.about": "关于我们",
  "settings.appearance.title": "外观与显示",
  "settings.appearance.subtitle": "自定义界面语言、配色主题、动态效果与字体。",
  "settings.appearance.language": "界面语言",
  "settings.appearance.languageDesc": "切换界面显示语言（已预留扩展接口）",
  "settings.appearance.theme": "外观主题",
  "settings.appearance.themeDesc": "默认跟随系统浅色或深色模式",
  "settings.appearance.theme.system": "跟随系统",
  "settings.appearance.theme.light": "亮色",
  "settings.appearance.theme.dark": "暗色",
  "settings.appearance.animations": "界面动画效果",
  "settings.appearance.animationsDesc": "开启面板切换、折叠与交互过渡动画",
  "settings.appearance.fonts": "字体设置",
  "settings.appearance.uiFont": "界面字体",
  "settings.appearance.uiFontDesc": "作用于除消息内容外的所有界面文字、列表与控件",
  "settings.appearance.messageFont": "消息内容字体",
  "settings.appearance.messageFontDesc": "仅作用于消息内容负载及发布消息编辑区",
  "settings.appearance.fontDefault": "系统默认字体",
  "settings.appearance.fontSearch": "搜索系统字体…",
  "settings.features.title": "功能与消息配置",
  "settings.features.subtitle": "控制实时消息展示方式与本地消息保留上限。",
  "settings.features.receiveGroup": "接收消息配置",
  "settings.features.displayMode": "消息展示形式",
  "settings.features.displayModeDesc": "设置消息列表的默认展开或折叠状态",
  "settings.features.displayExpanded": "默认展开",
  "settings.features.displayCollapsed": "默认折叠",
  "settings.features.maxMessages": "最大消息数量",
  "settings.features.maxMessagesDesc": "每个连接在内存中保留的最新消息上限",
  "settings.features.unlimited": "不限制",
  "settings.features.unlimitedHint": "不限制（持续保留全部消息，注意内存占用）",
  "settings.features.devGroup": "开发者选项",
  "settings.features.developerMode": "开发者模式",
  "settings.features.developerModeDesc": "开启后可打开控制台、使用 F12 快捷键及右键检查元素",
  "settings.features.openDevTools": "开发者控制台",
  "settings.features.openDevToolsDesc": "打开内置 WebView 调试控制台以查看日志与网络请求",
  "settings.features.openDevToolsBtn": "打开控制台",
  "settings.data.title": "数据管理",
  "settings.data.subtitle": "备份或迁移你的连接目录、连接配置、主题目录与订阅列表。",
  "settings.data.exportTitle": "导出工作区数据",
  "settings.data.exportDesc": "将全部连接目录、连接参数与订阅主题导出为标准 JSON 文件。",
  "settings.data.exportBtn": "导出数据",
  "settings.data.importTitle": "导入工作区数据",
  "settings.data.importDesc": "从之前导出的 JSON 备份文件导入连接与订阅配置（自动避让冲突）。",
  "settings.data.importBtn": "选择文件导入",
  "settings.about.title": "关于 MQTT Pilot",
  "settings.about.subtitle": "基于 MyGo 与 Astryx UI 构建的轻量高性能桌面 MQTT 客户端。",
  "settings.about.supportTitle": "支持信息",
  "settings.about.copySupport": "一键复制支持信息",
  "settings.about.copied": "已复制支持信息",
  "settings.about.version": "版本",
  "settings.about.os": "操作系统",
  "settings.about.arch": "系统架构",
  "settings.about.changelog": "更新日志",
  "common.close": "关闭",
} as const;

export type I18nKey = keyof typeof zhCNMessages;

const enUSMessages: Record<I18nKey, string> = {
  "app.title": "MQTT Pilot",
  "connections.title": "Connections",
  "connections.locate": "Locate active connection",
  "connections.newFolder": "New Folder",
  "connections.newConnection": "New Connection",
  "connections.collapse": "Collapse connections",
  "connections.expand": "Expand connections",
  "connections.search": "Search connections or folders",
  "connections.loading": "Loading connections…",
  "connections.error": "Failed to load connections",
  "connections.empty": "Right-click or press + to add a connection",
  "connections.retry": "Retry",
  "topics.title": "Topics",
  "topics.all": "All Topics",
  "topics.newFolder": "New Topic Folder",
  "topics.newSub": "New Subscription",
  "topics.collapse": "Collapse topics",
  "topics.expand": "Expand topics",
  "topics.search": "Search topics, folders or aliases",
  "topics.selectConn": "Select a connection on the left first.",
  "topics.loading": "Loading subscriptions…",
  "topics.error": "Failed to load subscriptions",
  "topics.empty": "Right-click or press + to add a subscription",
  "settings.open": "Settings",
  "settings.title": "Settings",
  "settings.nav.appearance": "Appearance",
  "settings.nav.features": "Features",
  "settings.nav.data": "Data",
  "settings.nav.about": "About",
  "settings.appearance.title": "Appearance",
  "settings.appearance.subtitle": "Customize language, theme mode, animations, and system fonts.",
  "settings.appearance.language": "Language",
  "settings.appearance.languageDesc": "Choose display language (extensible for future locales)",
  "settings.appearance.theme": "Theme",
  "settings.appearance.themeDesc": "Follows system appearance by default",
  "settings.appearance.theme.system": "System",
  "settings.appearance.theme.light": "Light",
  "settings.appearance.theme.dark": "Dark",
  "settings.appearance.animations": "Interface Animations",
  "settings.appearance.animationsDesc": "Enable smooth transitions and panel micro-animations",
  "settings.appearance.fonts": "Fonts",
  "settings.appearance.uiFont": "Interface Font",
  "settings.appearance.uiFontDesc": "Used for all UI text, trees, and controls except message payloads",
  "settings.appearance.messageFont": "Message Payload Font",
  "settings.appearance.messageFontDesc": "Used exclusively for message payloads and the publish editor",
  "settings.appearance.fontDefault": "System Default",
  "settings.appearance.fontSearch": "Search system fonts…",
  "settings.features.title": "Features & Messages",
  "settings.features.subtitle": "Configure incoming message rendering and retention limits.",
  "settings.features.receiveGroup": "Incoming Messages",
  "settings.features.displayMode": "Default Display",
  "settings.features.displayModeDesc": "Initial expanded or collapsed state for messages",
  "settings.features.displayExpanded": "Expanded",
  "settings.features.displayCollapsed": "Collapsed",
  "settings.features.maxMessages": "Max Retained Messages",
  "settings.features.maxMessagesDesc": "Maximum messages kept in memory per connection",
  "settings.features.unlimited": "Unlimited",
  "settings.features.unlimitedHint": "Unlimited (keeps all incoming messages in memory)",
  "settings.features.devGroup": "Developer",
  "settings.features.developerMode": "Developer Mode",
  "settings.features.developerModeDesc": "Allow opening DevTools console, F12 shortcut, and Inspect Element",
  "settings.features.openDevTools": "Developer Console",
  "settings.features.openDevToolsDesc": "Open the built-in WebView inspector to view logs and inspect elements",
  "settings.features.openDevToolsBtn": "Open Console",
  "settings.data.title": "Data Management",
  "settings.data.subtitle": "Export or import your connection folders, brokers, and subscriptions.",
  "settings.data.exportTitle": "Export Workspace",
  "settings.data.exportDesc": "Save all connection folders, broker profiles, and subscriptions as JSON.",
  "settings.data.exportBtn": "Export Data",
  "settings.data.importTitle": "Import Workspace",
  "settings.data.importDesc": "Import connections and subscriptions from a previously exported JSON file.",
  "settings.data.importBtn": "Choose File to Import",
  "settings.about.title": "About MQTT Pilot",
  "settings.about.subtitle": "Lightweight desktop MQTT client built with MyGo & Astryx UI.",
  "settings.about.supportTitle": "Support Info",
  "settings.about.copySupport": "Copy Support Info",
  "settings.about.copied": "Support info copied",
  "settings.about.version": "Version",
  "settings.about.os": "OS",
  "settings.about.arch": "Architecture",
  "settings.about.changelog": "Changelog",
  "common.close": "Close",
};

const messagesByLocale: Record<AppLocale, Record<I18nKey, string>> = {
  "zh-CN": zhCNMessages,
  "en-US": enUSMessages,
};

interface I18nContextValue {
  locale: AppLocale;
  t: (key: I18nKey) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: "zh-CN",
  t: (key) => zhCNMessages[key],
});

export function I18nProvider({
  locale,
  children,
}: {
  locale: AppLocale;
  children: ReactNode;
}) {
  const value = useMemo<I18nContextValue>(() => {
    const dict = messagesByLocale[locale] ?? zhCNMessages;
    return {
      locale,
      t: (key) => dict[key] ?? zhCNMessages[key],
    };
  }, [locale]);

  return createElement(I18nContext.Provider, { value }, children);
}

export function useI18n(): I18nContextValue {
  return use(I18nContext);
}
