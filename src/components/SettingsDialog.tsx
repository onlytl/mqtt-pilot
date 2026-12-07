import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@astryxdesign/core/Dialog";
import { Divider } from "@astryxdesign/core/Divider";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import {
  ArrowUpCircle,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Download,
  ExternalLink,
  Info,
  Palette,
  RefreshCw,
  SlidersHorizontal,
  Terminal,
  Upload,
} from "lucide-react";
import { isMyGo } from "mygo-runtime";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import changelogRaw from "../../CHANGELOG.md?raw";
import { APP_ICON_COLOR_OPTIONS } from "../lib/appIcon";
import {
  normalizeChangelogVersion,
  parseChangelogMarkdown,
  resolveDefaultExpandedChangelogVersion,
} from "../lib/changelog";
import { SUPPORTED_LOCALES, useI18n, type AppLocale } from "../lib/i18n";
import { saveTextFileWithPicker } from "../lib/messageExport";
import {
  FALLBACK_MESSAGE_FONTS,
  FALLBACK_UI_FONTS,
  resolveMessageFontCss,
  resolveUiFontCss,
  type Appearance,
  type AppSettings,
  type DefaultMessageDisplay,
  type NotificationLevel,
  type NotificationPosition,
  type SubscriptionDisplayMode,
} from "../lib/settings";
import { useAppToast } from "../lib/toast";
import { System, Updater, type SupportInfo, type UpdateInfo } from "../mygo";
import { AppIcon } from "./AppIcon";

export type { Appearance } from "../lib/settings";

const GITHUB_RELEASES_URL = "https://github.com/onlytl/mqtt-pilot/releases";

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code key={key++} className="settings-changelog-code">
          {token.slice(1, -1)}
        </code>,
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

type SettingsSection = "appearance" | "features" | "data" | "about";

interface SettingsDialogProps {
  settings: AppSettings;
  appVersion: string;
  updateInfo: UpdateInfo | null;
  checkingUpdate: boolean;
  onCheckUpdate: () => void;
  onOpenUpdateDialog: () => void;
  onSettingsChange: (patch: Partial<AppSettings>) => void;
  onExportPreview?: () => string;
  onImportPreview?: (rawJSON: string) => {
    folders: number;
    connections: number;
    topicFolders: number;
    subscriptions: number;
    templateFolders?: number;
    publishTemplates?: number;
  };
  onWorkspaceImported: () => void;
  onClose: () => void;
}

export default function SettingsDialog({
  settings,
  appVersion,
  updateInfo,
  checkingUpdate,
  onCheckUpdate,
  onOpenUpdateDialog,
  onSettingsChange,
  onExportPreview,
  onImportPreview,
  onWorkspaceImported,
  onClose,
}: SettingsDialogProps) {
  const { t, locale } = useI18n();
  const showToast = useAppToast();
  const hasRuntime = isMyGo();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [section, setSection] = useState<SettingsSection>("appearance");
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  const [supportInfo, setSupportInfo] = useState<SupportInfo>({
    version: appVersion,
    os: typeof navigator !== "undefined" ? navigator.platform || "Web" : "Web",
    arch: "x64",
  });
  const [copiedSupport, setCopiedSupport] = useState(false);
  const [dataBusy, setDataBusy] = useState(false);

  const changelogEntries = useMemo(() => parseChangelogMarkdown(changelogRaw), []);
  const normalizedCurrentVersion = useMemo(
    () => normalizeChangelogVersion(supportInfo.version || appVersion),
    [appVersion, supportInfo.version],
  );
  const [expandedChangelogVersions, setExpandedChangelogVersions] = useState<string[]>(() => {
    const initial = resolveDefaultExpandedChangelogVersion(changelogEntries, appVersion);
    return initial ? [initial] : [];
  });
  const userToggledChangelogRef = useRef(false);

  useEffect(() => {
    if (userToggledChangelogRef.current) return;
    const defaultVersion = resolveDefaultExpandedChangelogVersion(
      changelogEntries,
      supportInfo.version || appVersion,
    );
    setExpandedChangelogVersions(defaultVersion ? [defaultVersion] : []);
  }, [appVersion, changelogEntries, supportInfo.version]);

  const handleToggleChangelogVersion = (version: string) => {
    userToggledChangelogRef.current = true;
    setExpandedChangelogVersions((prev) =>
      prev.includes(version) ? prev.filter((item) => item !== version) : [...prev, version],
    );
  };

  const handleOpenGitHubReleases = () => {
    if (hasRuntime) {
      void Updater.openURL(GITHUB_RELEASES_URL);
    } else {
      window.open(GITHUB_RELEASES_URL, "_blank", "noopener,noreferrer");
    }
  };

  useEffect(() => {
    if (!hasRuntime) return;
    let active = true;
    void System.listSystemFonts().then(
      (fonts) => {
        if (active && fonts.length > 0) setSystemFonts(fonts);
      },
      () => {},
    );
    void System.supportInfo().then(
      (info) => {
        if (active) setSupportInfo(info);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [hasRuntime]);

  const uiFontOptions = useMemo(() => {
    const merged = Array.from(new Set([...systemFonts, ...FALLBACK_UI_FONTS])).sort((a, b) =>
      a.localeCompare(b),
    );
    return [
      { value: "", label: t("settings.appearance.fontDefault") },
      ...merged.map((name) => ({ value: name, label: name })),
    ];
  }, [systemFonts, t]);

  const messageFontOptions = useMemo(() => {
    const prioritized = Array.from(
      new Set([...FALLBACK_MESSAGE_FONTS, ...systemFonts]),
    );
    return [
      { value: "", label: t("settings.appearance.fontDefault") },
      ...prioritized.map((name) => ({ value: name, label: name })),
    ];
  }, [systemFonts, t]);

  const localeOptions = useMemo(
    () => SUPPORTED_LOCALES.map((item) => ({ value: item.code, label: item.label })),
    [],
  );

  const notifyPosOptions = useMemo(
    () => [
      { value: "bottomEnd", label: t("settings.features.notifyPosBottomEnd") },
      { value: "bottomStart", label: t("settings.features.notifyPosBottomStart") },
      { value: "topEnd", label: t("settings.features.notifyPosTopEnd") },
      { value: "topStart", label: t("settings.features.notifyPosTopStart") },
    ],
    [t],
  );

  const notifyDurationOptions = useMemo(
    () => [
      { value: "2000", label: t("settings.features.notifyDuration2s") },
      { value: "3000", label: t("settings.features.notifyDuration3s") },
      { value: "5000", label: t("settings.features.notifyDuration5s") },
      { value: "8000", label: t("settings.features.notifyDuration8s") },
    ],
    [t],
  );

  const navItems: { id: SettingsSection; label: string; icon: typeof Palette }[] = [
    { id: "appearance", label: t("settings.nav.appearance"), icon: Palette },
    { id: "features", label: t("settings.nav.features"), icon: SlidersHorizontal },
    { id: "data", label: t("settings.nav.data"), icon: Database },
    { id: "about", label: t("settings.nav.about"), icon: Info },
  ];

  async function handleExportData() {
    if (dataBusy) return;
    setDataBusy(true);
    try {
      const jsonContent = hasRuntime
        ? await System.exportWorkspace()
        : (onExportPreview?.() ?? "{}");
      const dateStr = new Date().toISOString().slice(0, 10);
      const result = await saveTextFileWithPicker({
        title: t("settings.data.exportDialogTitle"),
        defaultName: `mqtt-pilot-backup-${dateStr}.json`,
        extension: "json",
        content: jsonContent,
        mimeType: "application/json;charset=utf-8",
        fileDescription: t("common.fileDescription", { ext: "JSON" }),
      });
      if (!result.saved) return;
      showToast({
        body: result.path
          ? t("settings.data.exportSuccessPath", { path: result.path })
          : t("settings.data.exportSuccess"),
        uniqueID: "export-ok",
      });
    } catch (err) {
      showToast({
        body: err instanceof Error ? err.message : t("settings.data.exportFailed"),
        type: "error",
        uniqueID: "export-err",
      });
    } finally {
      setDataBusy(false);
    }
  }

  async function handleImportFile(file: File) {
    if (dataBusy) return;
    setDataBusy(true);
    try {
      const rawJSON = await file.text();
      const res = hasRuntime
        ? await System.importWorkspace(rawJSON)
        : (onImportPreview?.(rawJSON) ?? {
            folders: 0,
            connections: 0,
            topicFolders: 0,
            subscriptions: 0,
          });
      onWorkspaceImported();
      showToast({
        body: t("settings.data.importSuccess", {
          connections: res.connections,
          subscriptions: res.subscriptions,
          folders: res.folders + res.topicFolders,
        }),
        uniqueID: "import-ok",
      });
    } catch (err) {
      showToast({
        body: err instanceof Error ? err.message : t("settings.data.importFailed"),
        type: "error",
        uniqueID: "import-err",
      });
    } finally {
      setDataBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function handleCopySupportInfo() {
    const text = [
      `MQTT Pilot v${supportInfo.version}`,
      `OS: ${supportInfo.os}`,
      `Arch: ${supportInfo.arch}`,
      `Locale: ${settings.language}`,
    ].join("\n");
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text).then(
        () => {
          setCopiedSupport(true);
          showToast({ body: t("settings.about.copied"), uniqueID: "support-copied" });
          window.setTimeout(() => setCopiedSupport(false), 1600);
        },
        () => {
          showToast({ body: t("common.clipboardError"), type: "error", uniqueID: "support-copy-err" });
        },
      );
    }
  }

  return (
    <Dialog
      isOpen
      aria-label={t("settings.title")}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="workspace-dialog settings-dialog-root"
      width={700}
      maxHeight="84dvh"
      padding={0}
    >
      <div className="settings-shell">
        {/* Left Navigation Rail */}
        <aside className="settings-sidebar" aria-label={t("settings.title")}>
          <div className="settings-sidebar-header">
            <h2 className="settings-sidebar-title">{t("settings.title")}</h2>
          </div>
          <nav className="settings-nav" aria-label={t("settings.navAria")}>
            {navItems.map((item) => {
              const IconComp = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`settings-nav-item${active ? " is-active" : ""}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setSection(item.id)}
                >
                  <IconComp size={13} strokeWidth={1.7} aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Right Scrollable Content Pane */}
        <div className="settings-main">
          <div key={section} className="settings-content">
            {section === "appearance" ? (
              <div className="settings-section-panel">
                <div className="settings-section-intro">
                  <h3>{t("settings.appearance.title")}</h3>
                  <p>{t("settings.appearance.subtitle")}</p>
                </div>

                <div className="settings-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.appearance.language")}</span>
                      <span className="settings-row-desc">{t("settings.appearance.languageDesc")}</span>
                    </div>
                    <Selector
                      label={t("settings.appearance.language")}
                      isLabelHidden
                      size="sm"
                      width={176}
                      options={localeOptions}
                      value={settings.language}
                      onChange={(value) => onSettingsChange({ language: value as AppLocale })}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.appearance.theme")}</span>
                      <span className="settings-row-desc">{t("settings.appearance.themeDesc")}</span>
                    </div>
                    <SegmentedControl
                      label={t("settings.appearance.theme")}
                      size="sm"
                      value={settings.appearance}
                      onChange={(value) => {
                        if (value === "system" || value === "light" || value === "dark") {
                          onSettingsChange({ appearance: value as Appearance });
                        }
                      }}
                    >
                      <SegmentedControlItem value="light" label={t("settings.appearance.theme.light")} />
                      <SegmentedControlItem value="dark" label={t("settings.appearance.theme.dark")} />
                      <SegmentedControlItem value="system" label={t("settings.appearance.theme.system")} />
                    </SegmentedControl>
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.appearance.appIconColor")}</span>
                      <span className="settings-row-desc">{t("settings.appearance.appIconColorDesc")}</span>
                    </div>
                    <div className="app-icon-color-control">
                      <AppIcon color={settings.appIconColor} size="md" />
                      <div
                        className="app-icon-color-picker"
                        role="radiogroup"
                        aria-label={t("settings.appearance.appIconColorAria")}
                      >
                        {APP_ICON_COLOR_OPTIONS.map((opt) => {
                          const selected = settings.appIconColor === opt.value;
                          const label = locale === "en-US" ? opt.enLabel : opt.label;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              aria-label={label}
                              title={label}
                              className={`app-icon-swatch${selected ? " is-selected" : ""}`}
                              style={{
                                backgroundColor: opt.bg,
                                borderColor: opt.border,
                                color: opt.fg,
                              }}
                              onClick={() => onSettingsChange({ appIconColor: opt.value })}
                            >
                              {selected ? <Check size={11} strokeWidth={2.6} aria-hidden="true" /> : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.appearance.animations")}</span>
                      <span className="settings-row-desc">{t("settings.appearance.animationsDesc")}</span>
                    </div>
                    <Switch
                      label={t("settings.appearance.animations")}
                      isLabelHidden
                      size="sm"
                      value={settings.animationsEnabled}
                      onChange={(animationsEnabled) => onSettingsChange({ animationsEnabled })}
                    />
                  </div>
                </div>

                <div className="settings-group-heading">{t("settings.appearance.fonts")}</div>
                <div className="settings-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.appearance.uiFont")}</span>
                      <span className="settings-row-desc">{t("settings.appearance.uiFontDesc")}</span>
                    </div>
                    <Selector
                      label={t("settings.appearance.uiFont")}
                      isLabelHidden
                      size="sm"
                      width={220}
                      hasSearch
                      searchPlaceholder={t("settings.appearance.fontSearch")}
                      options={uiFontOptions}
                      value={settings.uiFont}
                      renderOption={(option) => (
                        <span
                          className="font-option-preview"
                          style={option.value ? { fontFamily: resolveUiFontCss(option.value) } : undefined}
                        >
                          {option.label ?? option.value}
                        </span>
                      )}
                      renderValue={(option) => (
                        <span
                          className="font-option-preview"
                          style={option.value ? { fontFamily: resolveUiFontCss(option.value) } : undefined}
                        >
                          {option.label ?? option.value}
                        </span>
                      )}
                      onChange={(uiFont) => onSettingsChange({ uiFont })}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.appearance.messageFont")}</span>
                      <span className="settings-row-desc">{t("settings.appearance.messageFontDesc")}</span>
                    </div>
                    <Selector
                      label={t("settings.appearance.messageFont")}
                      isLabelHidden
                      size="sm"
                      width={220}
                      hasSearch
                      searchPlaceholder={t("settings.appearance.fontSearch")}
                      options={messageFontOptions}
                      value={settings.messageFont}
                      renderOption={(option) => (
                        <span
                          className="font-option-preview"
                          style={
                            option.value ? { fontFamily: resolveMessageFontCss(option.value) } : undefined
                          }
                        >
                          {option.label ?? option.value}
                        </span>
                      )}
                      renderValue={(option) => (
                        <span
                          className="font-option-preview"
                          style={
                            option.value ? { fontFamily: resolveMessageFontCss(option.value) } : undefined
                          }
                        >
                          {option.label ?? option.value}
                        </span>
                      )}
                      onChange={(messageFont) => onSettingsChange({ messageFont })}
                    />
                  </div>
                </div>
              </div>
            ) : null}

            {section === "features" ? (
              <div className="settings-section-panel">
                <div className="settings-section-intro">
                  <h3>{t("settings.features.title")}</h3>
                  <p>{t("settings.features.subtitle")}</p>
                </div>

                <div className="settings-group-heading">{t("settings.features.receiveGroup")}</div>
                <div className="settings-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.displayMode")}</span>
                      <span className="settings-row-desc">{t("settings.features.displayModeDesc")}</span>
                    </div>
                    <SegmentedControl
                      label={t("settings.features.displayMode")}
                      size="sm"
                      value={settings.defaultMessageDisplay}
                      onChange={(value) => {
                        if (value === "expanded" || value === "collapsed") {
                          onSettingsChange({
                            defaultMessageDisplay: value as DefaultMessageDisplay,
                          });
                        }
                      }}
                    >
                      <SegmentedControlItem
                        value="expanded"
                        label={t("settings.features.displayExpanded")}
                      />
                      <SegmentedControlItem
                        value="collapsed"
                        label={t("settings.features.displayCollapsed")}
                      />
                    </SegmentedControl>
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.maxMessages")}</span>
                      <span className="settings-row-desc">
                        {settings.unlimitedMessages
                          ? t("settings.features.unlimitedHint")
                          : t("settings.features.maxMessagesDesc")}
                      </span>
                    </div>
                    <div className="settings-max-messages-control">
                      <NumberInput
                        label={t("settings.features.maxMessages")}
                        isLabelHidden
                        size="sm"
                        width={116}
                        min={10}
                        max={100000}
                        step={50}
                        isIntegerOnly
                        isDisabled={settings.unlimitedMessages}
                        value={settings.maxMessages}
                        onChange={(maxMessages) => onSettingsChange({ maxMessages })}
                      />
                      <Switch
                        label={t("settings.features.unlimited")}
                        size="sm"
                        value={settings.unlimitedMessages}
                        onChange={(unlimitedMessages) => onSettingsChange({ unlimitedMessages })}
                      />
                    </div>
                  </div>
                </div>

                <div className="settings-group-heading">{t("settings.features.subscriptionGroup")}</div>
                <div className="settings-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">
                        {t("settings.features.subscriptionDisplay")}
                      </span>
                      <span className="settings-row-desc">
                        {t("settings.features.subscriptionDisplayDesc")}
                      </span>
                    </div>
                    <SegmentedControl
                      label={t("settings.features.subscriptionDisplay")}
                      size="sm"
                      value={settings.defaultSubscriptionDisplay}
                      onChange={(value) => {
                        if (value === "topic" || value === "alias") {
                          onSettingsChange({
                            defaultSubscriptionDisplay: value as SubscriptionDisplayMode,
                          });
                        }
                      }}
                    >
                      <SegmentedControlItem
                        value="topic"
                        label={t("settings.features.subscriptionDisplayTopic")}
                      />
                      <SegmentedControlItem
                        value="alias"
                        label={t("settings.features.subscriptionDisplayAlias")}
                      />
                    </SegmentedControl>
                  </div>
                </div>

                <div className="settings-group-heading">{t("settings.features.notifyGroup")}</div>
                <div className="settings-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.notifyLevel")}</span>
                      <span className="settings-row-desc">{t("settings.features.notifyLevelDesc")}</span>
                    </div>
                    <SegmentedControl
                      label={t("settings.features.notifyLevel")}
                      size="sm"
                      value={settings.notificationLevel}
                      onChange={(value) => {
                        if (value === "all" || value === "errors" || value === "off") {
                          onSettingsChange({ notificationLevel: value as NotificationLevel });
                        }
                      }}
                    >
                      <SegmentedControlItem value="all" label={t("settings.features.notifyLevelAll")} />
                      <SegmentedControlItem
                        value="errors"
                        label={t("settings.features.notifyLevelErrors")}
                      />
                      <SegmentedControlItem value="off" label={t("settings.features.notifyLevelOff")} />
                    </SegmentedControl>
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.notifyPosition")}</span>
                      <span className="settings-row-desc">
                        {t("settings.features.notifyPositionDesc")}
                      </span>
                    </div>
                    <Selector
                      label={t("settings.features.notifyPosition")}
                      isLabelHidden
                      size="sm"
                      width={132}
                      isDisabled={settings.notificationLevel === "off"}
                      options={notifyPosOptions}
                      value={settings.notificationPosition}
                      onChange={(value) => {
                        if (
                          value === "bottomEnd" ||
                          value === "bottomStart" ||
                          value === "topEnd" ||
                          value === "topStart"
                        ) {
                          onSettingsChange({
                            notificationPosition: value as NotificationPosition,
                          });
                        }
                      }}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.notifyDuration")}</span>
                      <span className="settings-row-desc">
                        {t("settings.features.notifyDurationDesc")}
                      </span>
                    </div>
                    <Selector
                      label={t("settings.features.notifyDuration")}
                      isLabelHidden
                      size="sm"
                      width={132}
                      isDisabled={settings.notificationLevel === "off"}
                      options={notifyDurationOptions}
                      value={String(settings.notificationDurationMs)}
                      onChange={(value) => {
                        const parsed = Number(value);
                        if (Number.isFinite(parsed) && parsed >= 1000) {
                          onSettingsChange({ notificationDurationMs: parsed });
                        }
                      }}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">
                        {t("settings.features.notifyMaxVisible")}
                      </span>
                      <span className="settings-row-desc">
                        {t("settings.features.notifyMaxVisibleDesc")}
                      </span>
                    </div>
                    <NumberInput
                      label={t("settings.features.notifyMaxVisible")}
                      isLabelHidden
                      size="sm"
                      width={96}
                      min={1}
                      max={5}
                      step={1}
                      isIntegerOnly
                      isDisabled={settings.notificationLevel === "off"}
                      value={settings.notificationMaxVisible}
                      onChange={(val) => {
                        if (typeof val === "number" && Number.isFinite(val)) {
                          onSettingsChange({
                            notificationMaxVisible: Math.min(5, Math.max(1, Math.round(val))),
                          });
                        }
                      }}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.notifyTest")}</span>
                      <span className="settings-row-desc">{t("settings.features.notifyTestDesc")}</span>
                    </div>
                    <Button
                      label={t("settings.features.notifyTestBtn")}
                      icon={<Bell size={13} strokeWidth={1.7} aria-hidden="true" />}
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        showToast({
                          body: t("settings.features.notifyTestBody"),
                          force: true,
                          uniqueID: "notify-preview-test",
                        });
                      }}
                    />
                  </div>
                </div>

                <div className="settings-group-heading">{t("settings.features.devGroup")}</div>
                <div className="settings-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.developerMode")}</span>
                      <span className="settings-row-desc">
                        {t("settings.features.developerModeDesc")}
                      </span>
                    </div>
                    <Switch
                      label={t("settings.features.developerMode")}
                      isLabelHidden
                      size="sm"
                      value={settings.developerMode}
                      onChange={(developerMode) => onSettingsChange({ developerMode })}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.openDevTools")}</span>
                      <span className="settings-row-desc">
                        {t("settings.features.openDevToolsDesc")}
                      </span>
                    </div>
                    <Button
                      label={t("settings.features.openDevToolsBtn")}
                      icon={<Terminal size={13} strokeWidth={1.7} aria-hidden="true" />}
                      variant="secondary"
                      size="sm"
                      isDisabled={!settings.developerMode}
                      onClick={() => {
                        if (!hasRuntime) {
                          showToast({
                            body: t("settings.features.devToolsDesktopOnly"),
                            uniqueID: "devtools-preview",
                          });
                          return;
                        }
                        void System.openDevTools().catch((err) => {
                          showToast({
                            body:
                              err instanceof Error ? err.message : t("settings.features.devToolsOpenFailed"),
                            type: "error",
                            uniqueID: "devtools-err",
                          });
                        });
                      }}
                    />
                  </div>
                </div>

                <div className="settings-group-heading">{t("settings.features.updateGroup")}</div>
                <div className="settings-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">
                        {t("settings.features.autoCheckUpdates")}
                      </span>
                      <span className="settings-row-desc">
                        {t("settings.features.autoCheckUpdatesDesc")}
                      </span>
                    </div>
                    <Switch
                      label={t("settings.features.autoCheckUpdates")}
                      isLabelHidden
                      size="sm"
                      value={settings.autoCheckUpdates}
                      onChange={(autoCheckUpdates) => onSettingsChange({ autoCheckUpdates })}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.checkUpdates")}</span>
                      <span className="settings-row-desc">
                        {t("settings.features.checkUpdatesDesc", { version: appVersion })}
                      </span>
                    </div>
                    <div className="settings-update-action-wrap">
                      {updateInfo?.available ? (
                        <Button
                          label={t("settings.features.newVersionFound", {
                            version: updateInfo.latestVersion,
                          })}
                          icon={<ArrowUpCircle size={13} strokeWidth={1.85} aria-hidden="true" />}
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            onClose();
                            onOpenUpdateDialog();
                          }}
                        />
                      ) : (
                        <Button
                          label={
                            checkingUpdate
                              ? t("settings.features.checkingUpdates")
                              : t("settings.features.checkUpdatesBtn")
                          }
                          icon={<RefreshCw size={13} strokeWidth={1.75} aria-hidden="true" />}
                          variant="secondary"
                          size="sm"
                          isLoading={checkingUpdate}
                          onClick={onCheckUpdate}
                        />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {section === "data" ? (
              <div className="settings-section-panel">
                <div className="settings-section-intro">
                  <h3>{t("settings.data.title")}</h3>
                  <p>{t("settings.data.subtitle")}</p>
                </div>

                <div className="settings-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.data.exportTitle")}</span>
                      <span className="settings-row-desc">{t("settings.data.exportDesc")}</span>
                    </div>
                    <Button
                      label={t("settings.data.exportBtn")}
                      icon={<Download size={14} strokeWidth={1.7} aria-hidden="true" />}
                      variant="secondary"
                      size="sm"
                      isLoading={dataBusy}
                      onClick={() => void handleExportData()}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.data.importTitle")}</span>
                      <span className="settings-row-desc">{t("settings.data.importDesc")}</span>
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".json,application/json"
                      className="visually-hidden-file-input"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void handleImportFile(file);
                      }}
                    />
                    <Button
                      label={t("settings.data.importBtn")}
                      icon={<Upload size={14} strokeWidth={1.7} aria-hidden="true" />}
                      variant="secondary"
                      size="sm"
                      isLoading={dataBusy}
                      onClick={() => fileInputRef.current?.click()}
                    />
                  </div>
                </div>
              </div>
            ) : null}

            {section === "about" ? (
              <div className="settings-section-panel">
                <div className="settings-about-hero">
                  <AppIcon color={settings.appIconColor} size="lg" />
                  <div className="settings-about-meta">
                    <div className="settings-about-title-row">
                      <h3>{t("settings.about.title")}</h3>
                      <Badge variant="neutral" label={`v${supportInfo.version}`} />
                      {updateInfo?.available ? (
                        <Button
                          label={t("settings.features.newVersionFound", {
                            version: updateInfo.latestVersion,
                          })}
                          icon={<ArrowUpCircle size={12} strokeWidth={1.85} aria-hidden="true" />}
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            onClose();
                            onOpenUpdateDialog();
                          }}
                        />
                      ) : (
                        <Button
                          label={
                            checkingUpdate
                              ? t("settings.features.checkingUpdates")
                              : t("settings.features.checkUpdatesBtn")
                          }
                          icon={<RefreshCw size={12} strokeWidth={1.75} aria-hidden="true" />}
                          variant="ghost"
                          size="sm"
                          isLoading={checkingUpdate}
                          onClick={onCheckUpdate}
                        />
                      )}
                    </div>
                    <p>{t("settings.about.subtitle")}</p>
                  </div>
                </div>

                <div className="settings-group-header-row">
                  <span className="settings-group-heading">{t("settings.about.supportTitle")}</span>
                  <Button
                    label={copiedSupport ? t("settings.about.copied") : t("settings.about.copySupport")}
                    icon={
                      copiedSupport ? (
                        <Check size={13} strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <Copy size={13} strokeWidth={1.7} aria-hidden="true" />
                      )
                    }
                    variant="secondary"
                    size="sm"
                    onClick={handleCopySupportInfo}
                  />
                </div>

                <div className="settings-card settings-support-card">
                  <MetadataList>
                    <MetadataListItem label={t("settings.about.version")}>
                      {supportInfo.version}
                    </MetadataListItem>
                    <MetadataListItem label={t("settings.about.os")}>
                      {supportInfo.os}
                    </MetadataListItem>
                    <MetadataListItem label={t("settings.about.arch")}>
                      {supportInfo.arch}
                    </MetadataListItem>
                  </MetadataList>
                </div>

                <div className="settings-group-header-row">
                  <span className="settings-group-heading">{t("settings.about.changelog")}</span>
                  <Button
                    label={t("settings.about.viewGitHubReleases")}
                    icon={<ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" />}
                    variant="ghost"
                    size="sm"
                    onClick={handleOpenGitHubReleases}
                  />
                </div>
                <div className="settings-changelog-list">
                  {changelogEntries.length > 0 ? (
                    changelogEntries.map((entry) => {
                      const isExpanded = expandedChangelogVersions.includes(entry.version);
                      const isCurrent = entry.version === normalizedCurrentVersion;
                      return (
                        <div
                          key={entry.version}
                          className={`settings-card settings-changelog-item${isExpanded ? " is-expanded" : ""}`}
                        >
                          <button
                            type="button"
                            className="settings-changelog-trigger"
                            aria-expanded={isExpanded}
                            onClick={() => handleToggleChangelogVersion(entry.version)}
                          >
                            <span className="settings-changelog-header-left">
                              <span className="settings-changelog-chevron" aria-hidden="true">
                                {isExpanded ? (
                                  <ChevronDown size={13} strokeWidth={1.9} />
                                ) : (
                                  <ChevronRight size={13} strokeWidth={1.9} />
                                )}
                              </span>
                              <Badge variant={isCurrent ? "info" : "neutral"} label={entry.displayVersion} />
                              {isCurrent ? (
                                <span className="settings-changelog-current-tag">
                                  {t("settings.about.currentVersionBadge")}
                                </span>
                              ) : null}
                            </span>
                            {entry.date ? (
                              <span className="settings-changelog-date">{entry.date}</span>
                            ) : null}
                          </button>

                          {isExpanded ? (
                            <div className="settings-changelog-body">
                              {entry.sections.map((sec, idx) => (
                                <div key={`${sec.title}-${idx}`} className="settings-changelog-section">
                                  {sec.title ? (
                                    <div className="settings-changelog-section-title">{sec.title}</div>
                                  ) : null}
                                  <ul className="settings-changelog-notes">
                                    {sec.items.map((item, itemIdx) => (
                                      <li key={`${item.text}-${itemIdx}`}>
                                        <span>{renderInlineMarkdown(item.text)}</span>
                                        {item.children.length > 0 ? (
                                          <ul className="settings-changelog-subnotes">
                                            {item.children.map((child, childIdx) => (
                                              <li key={`${child}-${childIdx}`}>
                                                {renderInlineMarkdown(child)}
                                              </li>
                                            ))}
                                          </ul>
                                        ) : null}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })
                  ) : (
                    <div className="settings-card settings-changelog-empty">
                      {t("settings.about.changelogEmpty")}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>

          <div className="settings-footer">
            <Button label={t("common.close")} variant="secondary" size="sm" onClick={onClose} />
          </div>
        </div>
      </div>
    </Dialog>
  );
}
