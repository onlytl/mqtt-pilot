import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@astryxdesign/core/Dialog";
import { Divider } from "@astryxdesign/core/Divider";
import { InputGroup } from "@astryxdesign/core/InputGroup";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  ArrowUpCircle,
  Bell,
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  CloudDownload,
  CloudUpload,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  HardDrive,
  Info,
  Palette,
  PlugZap,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Terminal,
  Trash2,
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
import { formatTimestamp } from "../lib/mqttTopic";
import {
  buildGitHubIssueUrl,
  FALLBACK_MESSAGE_FONTS,
  FALLBACK_UI_FONTS,
  formatStorageBytes,
  formatSupportInfoText,
  parseRuntimeEnvironment,
  resolveMessageFontCss,
  resolveUiFontCss,
  type Appearance,
  type AppSettings,
  type DefaultMessageDisplay,
  type NotificationLevel,
  type NotificationPosition,
  type PublishShortcutMode,
  type SubscriptionDisplayMode,
  type TimestampFormat,
  type UiDensity,
} from "../lib/settings";
import { useAppToast } from "../lib/toast";
import {
  Backup,
  CloudSync,
  events,
  System,
  Updater,
  type BackupOverview,
  type BackupPolicy,
  type CloudBackupItem,
  type CloudSyncConfig,
  type Connection,
  type ProxyConfig,
  type StorageStats,
  type SupportInfo,
  type UpdateInfo,
} from "../mygo";
import { AppIcon } from "./AppIcon";

export type { Appearance } from "../lib/settings";

const GITHUB_REPO_URL = "https://github.com/onlytl/mqtt-pilot";
const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`;

const DEFAULT_BACKUP_POLICY: BackupPolicy = {
  autoEnabled: true,
  intervalMinutes: 1440,
  maxCount: 20,
  maxTotalSizeMB: 50,
  encryptionEnabled: false,
  encryptionPassword: "",
};

const DEFAULT_CLOUD_CONFIG: CloudSyncConfig = {
  enabled: false,
  autoUpload: false,
  provider: "webdav",
  remoteMaxCount: 30,
  webdavEndpoint: "",
  webdavUsername: "",
  webdavPassword: "",
  webdavPath: "/mqtt-pilot-backups",
  s3Endpoint: "",
  s3Region: "us-east-1",
  s3Bucket: "",
  s3Prefix: "mqtt-pilot-backups",
  s3AccessKey: "",
  s3SecretKey: "",
  s3PathStyle: true,
};

function formatBackupSizeShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatBackupSizeMB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0.00";
  return (bytes / (1024 * 1024)).toFixed(2);
}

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

type SettingsSection = "appearance" | "features" | "data" | "cloud" | "network" | "about";

interface SettingsDialogProps {
  settings: AppSettings;
  appVersion: string;
  updateInfo: UpdateInfo | null;
  checkingUpdate: boolean;
  connections?: Connection[];
  onCheckUpdate: () => void;
  onOpenUpdateDialog: () => void;
  onResetSettings?: () => void;
  onSettingsChange: (patch: Partial<AppSettings>) => void;
  onExportPreview?: (sanitizeSecrets?: boolean) => string;
  onImportPreview?: (rawJSON: string) => {
    folders: number;
    connections: number;
    topicFolders: number;
    subscriptions: number;
    templateFolders?: number;
    publishTemplates?: number;
  };
  onWorkspaceImported: () => void;
  onMessagesPruned?: (connectionId: number) => void;
  getClientBackupData?: () => string;
  onRestoreClientData?: (rawClientJSON: string | undefined, mode: "replace" | "merge") => void;
  onClose: () => void;
}

export default function SettingsDialog({
  settings,
  appVersion,
  updateInfo,
  checkingUpdate,
  connections = [],
  onCheckUpdate,
  onOpenUpdateDialog,
  onResetSettings,
  onSettingsChange,
  onExportPreview,
  onImportPreview,
  onWorkspaceImported,
  onMessagesPruned,
  getClientBackupData,
  onRestoreClientData,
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
    goVersion: "",
    dbSizeBytes: 0,
    schemaVersion: 0,
    connectionCount: connections.length,
    subscriptionCount: 0,
    messageCount: 0,
    templateCount: 0,
  });
  const runtimeEnv = useMemo(() => parseRuntimeEnvironment(), []);
  const [copiedSupport, setCopiedSupport] = useState(false);
  const [dataBusy, setDataBusy] = useState(false);
  const [sanitizeExport, setSanitizeExport] = useState(false);
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
  const [pruneConnId, setPruneConnId] = useState<number>(0);
  const [pruneAgeDays, setPruneAgeDays] = useState<number>(30);
  const [pruneBusy, setPruneBusy] = useState(false);
  const [backupOverview, setBackupOverview] = useState<BackupOverview>(() => ({
    backupDir: "~/.mqtt-pilot/backups",
    policy: DEFAULT_BACKUP_POLICY,
    records: [],
    totalCount: 0,
    totalBytes: 0,
    lastBackupMs: 0,
  }));
  const [backupBusy, setBackupBusy] = useState(false);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [backupPwdDraft, setBackupPwdDraft] = useState("");
  const [showBackupPwd, setShowBackupPwd] = useState(false);
  const [localDecryptPwd, setLocalDecryptPwd] = useState("");
  const [remoteDecryptPwd, setRemoteDecryptPwd] = useState("");
  const [proxyConfig, setProxyConfig] = useState<ProxyConfig>({
    mode: "system",
    proxyUrl: "",
    noProxy: "",
  });
  const [proxyBusy, setProxyBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const previewPayloadsRef = useRef<Record<string, string>>({});

  const [cloudConfig, setCloudConfig] = useState<CloudSyncConfig>(DEFAULT_CLOUD_CONFIG);
  const [cloudSavedEnabled, setCloudSavedEnabled] = useState(false);
  const [cloudRemoteItems, setCloudRemoteItems] = useState<CloudBackupItem[]>([]);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudTesting, setCloudTesting] = useState(false);
  const [cloudListing, setCloudListing] = useState(false);
  const [showCloudSecret, setShowCloudSecret] = useState(false);
  const [confirmCloudRestoreKey, setConfirmCloudRestoreKey] = useState<string | null>(null);
  const [uploadingBackupId, setUploadingBackupId] = useState<string | null>(null);
  const interactiveCloudOpRef = useRef(false);
  const cloudSavedEnabledRef = useRef(false);
  cloudSavedEnabledRef.current = cloudSavedEnabled;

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

  const handleOpenExternalLink = (targetUrl: string) => {
    if (hasRuntime) {
      void System.openExternalURL(targetUrl).catch(() => {
        void Updater.openURL(targetUrl);
      });
    } else {
      window.open(targetUrl, "_blank", "noopener,noreferrer");
    }
  };

  const handleOpenGitHubReleases = () => handleOpenExternalLink(GITHUB_RELEASES_URL);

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
    void System.getStorageStats().then(
      (st) => {
        if (active) setStorageStats(st);
      },
      () => {},
    );
    void System.getProxyConfig().then(
      (cfg) => {
        if (active) setProxyConfig(cfg);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [hasRuntime]);

  useEffect(() => {
    if (!hasRuntime) return;
    let active = true;
    void Backup.overview().then(
      (ov) => {
        if (active) {
          setBackupOverview(ov);
          setBackupPwdDraft(ov.policy.encryptionPassword ?? "");
        }
      },
      () => {},
    );
    const off = events.backupUpdated.on((ov) => {
      if (active) setBackupOverview(ov);
    });
    return () => {
      active = false;
      off();
    };
  }, [hasRuntime]);

  useEffect(() => {
    if (!hasRuntime) return;
    let active = true;

    void CloudSync.getConfig().then(
      (cfg) => {
        if (!active) return;
        setCloudConfig(cfg);
        cloudSavedEnabledRef.current = cfg.enabled;
        setCloudSavedEnabled(cfg.enabled);
        if (cfg.enabled) {
          void CloudSync.listRemote().then(
            (items) => {
              if (active) setCloudRemoteItems(items);
            },
            () => {},
          );
        }
      },
      () => {},
    );

    const offCloud = events.cloudSync.on((ev) => {
      if (!active) return;
      if (ev.status === "success") {
        if ((ev.action === "upload" || ev.action === "delete") && cloudSavedEnabledRef.current) {
          void CloudSync.listRemote().then(
            (items) => {
              if (active) setCloudRemoteItems(items);
            },
            () => {},
          );
        }
        if (ev.action === "download") {
          void Backup.overview().then(
            (ov) => {
              if (active) setBackupOverview(ov);
            },
            () => {},
          );
        }
      } else if (
        ev.status === "error" &&
        ev.action === "upload" &&
        !interactiveCloudOpRef.current &&
        ev.message
      ) {
        showToast({
          body: t("settings.cloud.autoUploadFailed", { error: ev.message }),
          type: "error",
          uniqueID: "cloud-auto-upload-err",
        });
      }
    });

    return () => {
      active = false;
      offCloud();
    };
  }, [hasRuntime, showToast, t]);

  const backupIntervalOptions = useMemo(() => {
    const base = [
      { value: "15", label: t("settings.backup.interval15m") },
      { value: "30", label: t("settings.backup.interval30m") },
      { value: "60", label: t("settings.backup.interval1h") },
      { value: "360", label: t("settings.backup.interval6h") },
      { value: "720", label: t("settings.backup.interval12h") },
      { value: "1440", label: t("settings.backup.interval24h") },
      { value: "10080", label: t("settings.backup.interval7d") },
    ];
    const curVal = String(backupOverview.policy.intervalMinutes);
    if (!base.some((item) => item.value === curVal)) {
      base.push({ value: curVal, label: `${curVal} min` });
    }
    return base;
  }, [backupOverview.policy.intervalMinutes, t]);

  async function handleRefreshBackups() {
    if (!hasRuntime) return;
    setBackupBusy(true);
    try {
      const ov = await Backup.overview();
      setBackupOverview(ov);
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleUpdateBackupPolicy(patch: Partial<BackupPolicy>) {
    const nextPolicy: BackupPolicy = {
      ...backupOverview.policy,
      ...patch,
    };
    setBackupOverview((prev) => ({ ...prev, policy: nextPolicy }));
    if (!hasRuntime) {
      showToast({ body: t("settings.backup.policySavedToast"), uniqueID: "backup-policy-ok" });
      return;
    }
    try {
      const ov = await Backup.savePolicy(nextPolicy);
      setBackupOverview(ov);
      showToast({ body: t("settings.backup.policySavedToast"), uniqueID: "backup-policy-ok" });
    } catch (err) {
      showToast({
        body: t("settings.backup.policySaveFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "backup-policy-err",
      });
    }
  }

  async function handleCreateBackupNow() {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      const clientData = getClientBackupData?.() ?? "";
      if (!hasRuntime) {
        const previewJson = onExportPreview?.() ?? "{}";
        const nowMs = Date.now();
        const id = `preview-backup-${nowMs}`;
        previewPayloadsRef.current[id] = previewJson;
        let parsed: Record<string, unknown[]> = {};
        try {
          parsed = JSON.parse(previewJson) as Record<string, unknown[]>;
        } catch {
          parsed = {};
        }
        const newRec = {
          id,
          fileName: `${id}.json`,
          filePath: id,
          createdAt: new Date(nowMs).toISOString(),
          createdAtMs: nowMs,
          trigger: "manual",
          appVersion,
          sizeBytes: new Blob([previewJson]).size,
          folders: Array.isArray(parsed.connectionFolders) ? parsed.connectionFolders.length : 0,
          connections: Array.isArray(parsed.connections) ? parsed.connections.length : 0,
          subscriptions: Array.isArray(parsed.subscriptions) ? parsed.subscriptions.length : 0,
          publishTemplates: Array.isArray(parsed.publishTemplates) ? parsed.publishTemplates.length : 0,
          hasClientData: Boolean(clientData),
          contentHash: String(nowMs),
        };
        setBackupOverview((prev) => {
          const merged = [newRec, ...prev.records].slice(0, prev.policy.maxCount);
          return {
            ...prev,
            records: merged,
            totalCount: merged.length,
            totalBytes: merged.reduce((sum, item) => sum + item.sizeBytes, 0),
            lastBackupMs: nowMs,
          };
        });
        showToast({
          body: t("settings.backup.createdToast", {
            connections: newRec.connections,
            subscriptions: newRec.subscriptions,
            templates: newRec.publishTemplates,
          }),
          uniqueID: "backup-now-ok",
        });
        return;
      }

      const rec = await Backup.createNow(clientData);
      const ov = await Backup.overview();
      setBackupOverview(ov);
      showToast({
        body: t("settings.backup.createdToast", {
          connections: rec.connections,
          subscriptions: rec.subscriptions,
          templates: rec.publishTemplates,
        }),
        uniqueID: "backup-now-ok",
      });
    } catch (err) {
      showToast({
        body: t("settings.backup.createFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "backup-now-err",
      });
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleRestoreBackup(backupId: string, mode: "replace" | "merge") {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      if (!hasRuntime) {
        const raw = previewPayloadsRef.current[backupId];
        const res = raw ? (onImportPreview?.(raw) ?? { connections: 0, subscriptions: 0, publishTemplates: 0 }) : { connections: 0, subscriptions: 0, publishTemplates: 0 };
        setConfirmRestoreId(null);
        showToast({
          body: t(
            mode === "replace"
              ? "settings.backup.restoreSuccessReplaceNoSnapshot"
              : "settings.backup.restoreSuccessMerge",
            {
              connections: res.connections,
              subscriptions: res.subscriptions,
              templates: res.publishTemplates ?? 0,
            },
          ),
          uniqueID: "backup-restore-ok",
        });
        return;
      }

      const res = await Backup.restoreWithPassword(backupId, mode, localDecryptPwd);
      onRestoreClientData?.(res.clientDataJson, mode);
      onWorkspaceImported();
      setConfirmRestoreId(null);
      setLocalDecryptPwd("");
      const ov = await Backup.overview();
      setBackupOverview(ov);
      void System.getStorageStats().then(setStorageStats, () => {});
      showToast({
        body: t(
          mode === "replace"
            ? (res.preRestoreBackupId
              ? "settings.backup.restoreSuccessReplace"
              : "settings.backup.restoreSuccessReplaceNoSnapshot")
            : "settings.backup.restoreSuccessMerge",
          {
            connections: res.connections,
            subscriptions: res.subscriptions,
            templates: res.publishTemplates,
          },
        ),
        uniqueID: "backup-restore-ok",
      });
    } catch (err) {
      showToast({
        body: t("settings.backup.restoreFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "backup-restore-err",
      });
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleDeleteBackup(backupId: string) {
    if (backupBusy) return;
    if (confirmRestoreId === backupId) setConfirmRestoreId(null);
    setBackupBusy(true);
    try {
      if (!hasRuntime) {
        delete previewPayloadsRef.current[backupId];
        setBackupOverview((prev) => {
          const next = prev.records.filter((r) => r.id !== backupId);
          return {
            ...prev,
            records: next,
            totalCount: next.length,
            totalBytes: next.reduce((sum, r) => sum + r.sizeBytes, 0),
          };
        });
        showToast({ body: t("settings.backup.deletedToast"), uniqueID: "backup-del-ok" });
        return;
      }

      const ov = await Backup.delete(backupId);
      setBackupOverview(ov);
      showToast({ body: t("settings.backup.deletedToast"), uniqueID: "backup-del-ok" });
    } catch (err) {
      showToast({
        body: t("settings.backup.deleteFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "backup-del-err",
      });
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleOpenBackupDir() {
    if (!hasRuntime) return;
    try {
      await Backup.openBackupDir();
    } catch (err) {
      showToast({
        body: t("settings.backup.openDirFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "backup-dir-err",
      });
    }
  }

  async function refreshRemoteListQuiet() {
    if (!hasRuntime) return;
    setCloudListing(true);
    try {
      const items = await CloudSync.listRemote();
      setCloudRemoteItems(items);
    } catch (err) {
      showToast({
        body: t("settings.cloud.listFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "cloud-list-err",
      });
    } finally {
      setCloudListing(false);
    }
  }

  async function handleTestCloudConnection() {
    if (!hasRuntime || cloudTesting || cloudBusy) return;
    setCloudTesting(true);
    interactiveCloudOpRef.current = true;
    try {
      const res = await CloudSync.testConnection(cloudConfig);
      showToast({
        body: t("settings.cloud.testSuccess", { count: res.remoteCount }),
        uniqueID: "cloud-test-ok",
      });
    } catch (err) {
      showToast({
        body: t("settings.cloud.testFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "cloud-test-err",
      });
    } finally {
      interactiveCloudOpRef.current = false;
      setCloudTesting(false);
    }
  }

  async function handleSaveCloudConfig() {
    if (cloudBusy) return;
    setCloudBusy(true);
    interactiveCloudOpRef.current = true;
    try {
      if (!hasRuntime) {
        setCloudSavedEnabled(cloudConfig.enabled);
        showToast({ body: t("settings.cloud.configSavedToast"), uniqueID: "cloud-save-ok" });
        return;
      }
      const saved = await CloudSync.saveConfig(cloudConfig);
      setCloudConfig(saved);
      setCloudSavedEnabled(saved.enabled);
      showToast({ body: t("settings.cloud.configSavedToast"), uniqueID: "cloud-save-ok" });
      if (saved.enabled) {
        await refreshRemoteListQuiet();
      } else {
        setCloudRemoteItems([]);
      }
    } catch (err) {
      showToast({
        body: t("settings.cloud.configSaveFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "cloud-save-err",
      });
    } finally {
      interactiveCloudOpRef.current = false;
      setCloudBusy(false);
    }
  }

  async function handleUploadSnapshotNow() {
    if (!hasRuntime || cloudBusy) return;
    setCloudBusy(true);
    interactiveCloudOpRef.current = true;
    try {
      const clientDataJson = getClientBackupData?.() ?? "";
      const item = await CloudSync.uploadNow(clientDataJson);
      showToast({
        body: t("settings.cloud.uploadSuccess", { name: item.fileName }),
        uniqueID: "cloud-upload-ok",
      });
      const [ov, items] = await Promise.all([Backup.overview(), CloudSync.listRemote()]);
      setBackupOverview(ov);
      setCloudRemoteItems(items);
    } catch (err) {
      showToast({
        body: t("settings.cloud.uploadFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "cloud-upload-err",
      });
    } finally {
      interactiveCloudOpRef.current = false;
      setCloudBusy(false);
    }
  }

  async function handleUploadLocalBackup(backupId: string) {
    if (!hasRuntime || uploadingBackupId) return;
    setUploadingBackupId(backupId);
    interactiveCloudOpRef.current = true;
    try {
      const item = await CloudSync.uploadBackup(backupId);
      showToast({
        body: t("settings.cloud.uploadSuccess", { name: item.fileName }),
        uniqueID: "cloud-upload-ok",
      });
      if (cloudSavedEnabled) {
        const items = await CloudSync.listRemote();
        setCloudRemoteItems(items);
      }
    } catch (err) {
      showToast({
        body: t("settings.cloud.uploadFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "cloud-upload-err",
      });
    } finally {
      interactiveCloudOpRef.current = false;
      setUploadingBackupId(null);
    }
  }

  async function handleDownloadRemoteSnapshot(item: CloudBackupItem) {
    if (!hasRuntime || cloudBusy) return;
    setCloudBusy(true);
    interactiveCloudOpRef.current = true;
    try {
      const rec = await CloudSync.downloadToLocal(item.key);
      showToast({
        body: t("settings.cloud.downloadSuccess", { name: rec.fileName }),
        uniqueID: "cloud-dl-ok",
      });
      const [ov, items] = await Promise.all([Backup.overview(), CloudSync.listRemote()]);
      setBackupOverview(ov);
      setCloudRemoteItems(items);
    } catch (err) {
      showToast({
        body: t("settings.cloud.downloadFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "cloud-dl-err",
      });
    } finally {
      interactiveCloudOpRef.current = false;
      setCloudBusy(false);
    }
  }

  async function handleRestoreRemoteSnapshot(item: CloudBackupItem, mode: "replace" | "merge") {
    if (!hasRuntime || cloudBusy) return;
    setCloudBusy(true);
    interactiveCloudOpRef.current = true;
    try {
      const res = await CloudSync.restoreRemoteWithPassword(item.key, mode, remoteDecryptPwd);
      onRestoreClientData?.(res.clientDataJson, mode);
      onWorkspaceImported();
      setConfirmCloudRestoreKey(null);
      setRemoteDecryptPwd("");
      const [ov, items] = await Promise.all([Backup.overview(), CloudSync.listRemote()]);
      setBackupOverview(ov);
      setCloudRemoteItems(items);
      showToast({
        body: t(
          mode === "replace"
            ? (res.preRestoreBackupId
              ? "settings.backup.restoreSuccessReplace"
              : "settings.backup.restoreSuccessReplaceNoSnapshot")
            : "settings.backup.restoreSuccessMerge",
          {
            connections: res.connections,
            subscriptions: res.subscriptions,
            templates: res.publishTemplates,
          },
        ),
        uniqueID: "cloud-restore-ok",
      });
    } catch (err) {
      showToast({
        body: t("settings.backup.restoreFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "cloud-restore-err",
      });
    } finally {
      interactiveCloudOpRef.current = false;
      setCloudBusy(false);
    }
  }

  async function handleDeleteRemoteSnapshot(item: CloudBackupItem) {
    if (!hasRuntime || cloudBusy) return;
    if (confirmCloudRestoreKey === item.key) setConfirmCloudRestoreKey(null);
    setCloudBusy(true);
    interactiveCloudOpRef.current = true;
    try {
      await CloudSync.deleteRemote(item.key);
      showToast({
        body: t("settings.cloud.deletedToast", { name: item.fileName }),
        uniqueID: "cloud-del-ok",
      });
      setCloudRemoteItems((prev) => prev.filter((x) => x.key !== item.key));
    } catch (err) {
      showToast({
        body: t("settings.cloud.deleteFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "cloud-del-err",
      });
    } finally {
      interactiveCloudOpRef.current = false;
      setCloudBusy(false);
    }
  }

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
    { id: "cloud", label: t("settings.nav.cloudSync"), icon: Cloud },
    { id: "network", label: t("settings.nav.network"), icon: Globe },
    { id: "about", label: t("settings.nav.about"), icon: Info },
  ];

  async function handleExportData() {
    if (dataBusy) return;
    setDataBusy(true);
    try {
      const jsonContent = hasRuntime
        ? await System.exportWorkspaceWithOptions(sanitizeExport)
        : (onExportPreview?.(sanitizeExport) ?? "{}");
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
    const text = formatSupportInfoText(supportInfo, settings, runtimeEnv);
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

  function handleOpenGitHubIssue() {
    const text = formatSupportInfoText(supportInfo, settings, runtimeEnv);
    handleOpenExternalLink(buildGitHubIssueUrl(GITHUB_REPO_URL, text));
  }

  async function handlePruneMessages() {
    if (!hasRuntime || pruneBusy) return;
    setPruneBusy(true);
    try {
      const res = await System.pruneMessages({
        connectionId: pruneConnId,
        olderThanDays: pruneAgeDays,
        vacuum: true,
      });
      const st = await System.getStorageStats();
      setStorageStats(st);
      setSupportInfo((prev) => ({
        ...prev,
        dbSizeBytes: st.dbSizeBytes,
        messageCount: st.messageCount,
      }));
      onMessagesPruned?.(pruneConnId);
      showToast({
        body: t("settings.data.pruneSuccess", {
          count: res.deletedCount,
          before: formatStorageBytes(res.beforeBytes),
          after: formatStorageBytes(res.afterBytes),
        }),
        uniqueID: "storage-prune-ok",
      });
    } catch (err) {
      showToast({
        body: t("settings.data.pruneFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "storage-prune-err",
      });
    } finally {
      setPruneBusy(false);
    }
  }

  async function handleVacuumDatabase() {
    if (!hasRuntime || pruneBusy) return;
    setPruneBusy(true);
    try {
      const res = await System.vacuumDatabase();
      const st = await System.getStorageStats();
      setStorageStats(st);
      setSupportInfo((prev) => ({ ...prev, dbSizeBytes: st.dbSizeBytes }));
      showToast({
        body: t("settings.data.vacuumSuccess", {
          before: formatStorageBytes(res.beforeBytes),
          after: formatStorageBytes(res.afterBytes),
        }),
        uniqueID: "storage-vacuum-ok",
      });
    } catch (err) {
      showToast({
        body: t("settings.data.vacuumFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "storage-vacuum-err",
      });
    } finally {
      setPruneBusy(false);
    }
  }

  async function handleSaveProxyConfig() {
    if (proxyBusy) return;
    setProxyBusy(true);
    try {
      if (hasRuntime) {
        const saved = await System.saveProxyConfig(proxyConfig);
        setProxyConfig(saved);
      }
      showToast({ body: t("settings.network.savedToast"), uniqueID: "proxy-saved-ok" });
    } catch (err) {
      showToast({
        body: t("settings.network.saveFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "proxy-saved-err",
      });
    } finally {
      setProxyBusy(false);
    }
  }

  function handleConfirmResetSettings() {
    onResetSettings?.();
    setConfirmReset(false);
    showToast({ body: t("settings.resetToast"), uniqueID: "settings-reset-ok" });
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

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.appearance.messageFontSize")}</span>
                      <span className="settings-row-desc">{t("settings.appearance.messageFontSizeDesc")}</span>
                    </div>
                    <NumberInput
                      label={t("settings.appearance.messageFontSize")}
                      isLabelHidden
                      size="sm"
                      width={96}
                      min={11}
                      max={16}
                      step={1}
                      isIntegerOnly
                      units="px"
                      value={settings.messageFontSize}
                      onChange={(val) => {
                        if (typeof val === "number" && Number.isFinite(val)) {
                          onSettingsChange({
                            messageFontSize: Math.min(16, Math.max(11, Math.round(val))),
                          });
                        }
                      }}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.appearance.density")}</span>
                      <span className="settings-row-desc">{t("settings.appearance.densityDesc")}</span>
                    </div>
                    <SegmentedControl
                      label={t("settings.appearance.density")}
                      size="sm"
                      value={settings.uiDensity}
                      onChange={(value) => {
                        if (value === "compact" || value === "standard" || value === "comfortable") {
                          onSettingsChange({ uiDensity: value as UiDensity });
                        }
                      }}
                    >
                      <SegmentedControlItem
                        value="compact"
                        label={t("settings.appearance.densityCompact")}
                      />
                      <SegmentedControlItem
                        value="standard"
                        label={t("settings.appearance.densityStandard")}
                      />
                      <SegmentedControlItem
                        value="comfortable"
                        label={t("settings.appearance.densityComfortable")}
                      />
                    </SegmentedControl>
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

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.timestampFormat")}</span>
                      <span className="settings-row-desc">{t("settings.features.timestampFormatDesc")}</span>
                    </div>
                    <Selector
                      label={t("settings.features.timestampFormat")}
                      isLabelHidden
                      size="sm"
                      width={210}
                      options={[
                        { value: "full", label: t("settings.features.tsFull") },
                        { value: "timeMs", label: t("settings.features.tsTimeMs") },
                        { value: "relative", label: t("settings.features.tsRelative") },
                      ]}
                      value={settings.timestampFormat}
                      onChange={(val) => {
                        if (val === "full" || val === "timeMs" || val === "relative") {
                          onSettingsChange({ timestampFormat: val as TimestampFormat });
                        }
                      }}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.longPayloadThreshold")}</span>
                      <span className="settings-row-desc">{t("settings.features.longPayloadThresholdDesc")}</span>
                    </div>
                    <NumberInput
                      label={t("settings.features.longPayloadThreshold")}
                      isLabelHidden
                      size="sm"
                      width={116}
                      min={1000}
                      max={100000}
                      step={1000}
                      isIntegerOnly
                      value={settings.longPayloadThreshold}
                      onChange={(val) => {
                        if (typeof val === "number" && Number.isFinite(val)) {
                          onSettingsChange({
                            longPayloadThreshold: Math.min(100000, Math.max(1000, Math.round(val))),
                          });
                        }
                      }}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.jsonIndent")}</span>
                      <span className="settings-row-desc">{t("settings.features.jsonIndentDesc")}</span>
                    </div>
                    <SegmentedControl
                      label={t("settings.features.jsonIndent")}
                      size="sm"
                      value={String(settings.jsonIndent)}
                      onChange={(value) => {
                        onSettingsChange({ jsonIndent: value === "4" ? 4 : 2 });
                      }}
                    >
                      <SegmentedControlItem value="2" label={t("settings.features.jsonIndent2")} />
                      <SegmentedControlItem value="4" label={t("settings.features.jsonIndent4")} />
                    </SegmentedControl>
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

                <div className="settings-group-heading">{t("settings.features.connDefaultsGroup")}</div>
                <div className="settings-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.defaultProtocol")}</span>
                      <span className="settings-row-desc">{t("settings.features.defaultProtocolDesc")}</span>
                    </div>
                    <SegmentedControl
                      label={t("settings.features.defaultProtocol")}
                      size="sm"
                      value={settings.defaultProtocolVersion}
                      onChange={(value) => {
                        if (value === "5.0" || value === "3.1.1") {
                          onSettingsChange({ defaultProtocolVersion: value });
                        }
                      }}
                    >
                      <SegmentedControlItem value="5.0" label="MQTT 5.0" />
                      <SegmentedControlItem value="3.1.1" label="MQTT 3.1.1" />
                    </SegmentedControl>
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.defaultKeepAlive")}</span>
                      <span className="settings-row-desc">{t("settings.features.defaultKeepAliveDesc")}</span>
                    </div>
                    <NumberInput
                      label={t("settings.features.defaultKeepAlive")}
                      isLabelHidden
                      size="sm"
                      width={108}
                      min={0}
                      max={65535}
                      isIntegerOnly
                      value={settings.defaultKeepAlive}
                      onChange={(val) => {
                        if (typeof val === "number" && Number.isFinite(val)) {
                          onSettingsChange({
                            defaultKeepAlive: Math.min(65535, Math.max(0, Math.round(val))),
                          });
                        }
                      }}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.defaultConnectTimeout")}</span>
                      <span className="settings-row-desc">{t("settings.features.defaultConnectTimeoutDesc")}</span>
                    </div>
                    <NumberInput
                      label={t("settings.features.defaultConnectTimeout")}
                      isLabelHidden
                      size="sm"
                      width={108}
                      min={1}
                      max={300}
                      isIntegerOnly
                      value={settings.defaultConnectTimeout}
                      onChange={(val) => {
                        if (typeof val === "number" && Number.isFinite(val)) {
                          onSettingsChange({
                            defaultConnectTimeout: Math.min(300, Math.max(1, Math.round(val))),
                          });
                        }
                      }}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.defaultClientIdPrefix")}</span>
                      <span className="settings-row-desc">{t("settings.features.defaultClientIdPrefixDesc")}</span>
                    </div>
                    <TextInput
                      label={t("settings.features.defaultClientIdPrefix")}
                      isLabelHidden
                      size="sm"
                      width={168}
                      autoComplete="off"
                      value={settings.defaultClientIdPrefix}
                      onChange={(defaultClientIdPrefix) =>
                        onSettingsChange({ defaultClientIdPrefix })
                      }
                    />
                  </div>
                </div>

                <div className="settings-group-heading">{t("settings.features.publishStartupGroup")}</div>
                <div className="settings-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.publishShortcut")}</span>
                      <span className="settings-row-desc">{t("settings.features.publishShortcutDesc")}</span>
                    </div>
                    <Selector
                      label={t("settings.features.publishShortcut")}
                      isLabelHidden
                      size="sm"
                      width={216}
                      options={[
                        { value: "ctrlEnter", label: t("settings.features.shortcutCtrlEnter") },
                        { value: "enter", label: t("settings.features.shortcutEnter") },
                      ]}
                      value={settings.publishShortcutMode}
                      onChange={(value) => {
                        if (value === "ctrlEnter" || value === "enter") {
                          onSettingsChange({ publishShortcutMode: value as PublishShortcutMode });
                        }
                      }}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.clearPayloadAfterPublish")}</span>
                      <span className="settings-row-desc">{t("settings.features.clearPayloadAfterPublishDesc")}</span>
                    </div>
                    <Switch
                      label={t("settings.features.clearPayloadAfterPublish")}
                      isLabelHidden
                      size="sm"
                      value={settings.clearPayloadAfterPublish}
                      onChange={(clearPayloadAfterPublish) =>
                        onSettingsChange({ clearPayloadAfterPublish })
                      }
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.defaultPublishQos")}</span>
                      <span className="settings-row-desc">{t("settings.features.defaultPublishQosDesc")}</span>
                    </div>
                    <SegmentedControl
                      label={t("settings.features.defaultPublishQos")}
                      size="sm"
                      value={String(settings.defaultPublishQos)}
                      onChange={(value) => {
                        const q = Number(value);
                        if (q === 0 || q === 1 || q === 2) {
                          onSettingsChange({ defaultPublishQos: q });
                        }
                      }}
                    >
                      <SegmentedControlItem value="0" label="QoS 0" />
                      <SegmentedControlItem value="1" label="QoS 1" />
                      <SegmentedControlItem value="2" label="QoS 2" />
                    </SegmentedControl>
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.restoreTabsOnStartup")}</span>
                      <span className="settings-row-desc">{t("settings.features.restoreTabsOnStartupDesc")}</span>
                    </div>
                    <Switch
                      label={t("settings.features.restoreTabsOnStartup")}
                      isLabelHidden
                      size="sm"
                      value={settings.restoreTabsOnStartup}
                      onChange={(restoreTabsOnStartup) => onSettingsChange({ restoreTabsOnStartup })}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.features.autoReconnectLastActive")}</span>
                      <span className="settings-row-desc">{t("settings.features.autoReconnectLastActiveDesc")}</span>
                    </div>
                    <Switch
                      label={t("settings.features.autoReconnectLastActive")}
                      isLabelHidden
                      size="sm"
                      isDisabled={!settings.restoreTabsOnStartup}
                      value={settings.autoReconnectLastActive}
                      onChange={(autoReconnectLastActive) =>
                        onSettingsChange({ autoReconnectLastActive })
                      }
                    />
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

                {/* SQLite Storage Maintenance */}
                <div className="settings-group-heading">{t("settings.data.storageGroup")}</div>
                <div className="settings-card">
                  <div className="settings-storage-grid">
                    <div className="settings-storage-stat">
                      <span className="settings-storage-stat-label">{t("settings.data.dbSizeLabel")}</span>
                      <span className="settings-storage-stat-val">
                        {formatStorageBytes(storageStats?.dbSizeBytes ?? supportInfo.dbSizeBytes ?? 0)}
                      </span>
                    </div>
                    <div className="settings-storage-stat">
                      <span className="settings-storage-stat-label">{t("settings.data.messageCountLabel")}</span>
                      <span className="settings-storage-stat-val">
                        {(storageStats?.messageCount ?? supportInfo.messageCount ?? 0).toLocaleString()}
                      </span>
                    </div>
                    <div className="settings-storage-stat is-wide">
                      <span className="settings-storage-stat-meta">
                        {t("settings.data.storageSummary", {
                          schema: storageStats?.schemaVersion ?? supportInfo.schemaVersion ?? 0,
                          connections: storageStats?.connectionCount ?? supportInfo.connectionCount ?? 0,
                          subscriptions: storageStats?.subscriptionCount ?? supportInfo.subscriptionCount ?? 0,
                          templates: storageStats?.templateCount ?? supportInfo.templateCount ?? 0,
                        })}
                      </span>
                    </div>
                  </div>

                  <Divider />

                  <div className="settings-storage-actions-row">
                    <Selector
                      label={t("settings.data.pruneScope")}
                      size="sm"
                      width={168}
                      isDisabled={!hasRuntime || pruneBusy}
                      options={[
                        { value: "0", label: t("settings.data.pruneScopeAll") },
                        ...connections.map((c) => ({
                          value: String(c.id),
                          label: c.name,
                        })),
                      ]}
                      value={String(pruneConnId)}
                      onChange={(val) => setPruneConnId(Number(val) || 0)}
                    />
                    <Selector
                      label={t("settings.data.pruneRange")}
                      size="sm"
                      width={176}
                      isDisabled={!hasRuntime || pruneBusy}
                      options={[
                        { value: "7", label: t("settings.data.prune7d") },
                        { value: "30", label: t("settings.data.prune30d") },
                        { value: "90", label: t("settings.data.prune90d") },
                        { value: "0", label: t("settings.data.pruneAll") },
                      ]}
                      value={String(pruneAgeDays)}
                      onChange={(val) => setPruneAgeDays(Number(val) || 0)}
                    />
                    <div className="settings-storage-btns">
                      <Button
                        label={t("settings.data.pruneBtn")}
                        icon={<Trash2 size={13} strokeWidth={1.7} aria-hidden="true" />}
                        variant="secondary"
                        size="sm"
                        isLoading={pruneBusy}
                        isDisabled={!hasRuntime}
                        onClick={() => void handlePruneMessages()}
                      />
                      <Button
                        label={t("settings.data.vacuumBtn")}
                        icon={<HardDrive size={13} strokeWidth={1.7} aria-hidden="true" />}
                        variant="secondary"
                        size="sm"
                        isLoading={pruneBusy}
                        isDisabled={!hasRuntime}
                        onClick={() => void handleVacuumDatabase()}
                      />
                    </div>
                  </div>
                </div>

                {/* Auto-Backup & Retention Policy */}
                <div className="settings-group-header-row">
                  <span className="settings-group-heading">{t("settings.backup.policyHeading")}</span>
                  <Button
                    label={t("settings.backup.backupNowBtn")}
                    icon={<HardDrive size={13} strokeWidth={1.75} aria-hidden="true" />}
                    variant="primary"
                    size="sm"
                    isLoading={backupBusy}
                    onClick={() => void handleCreateBackupNow()}
                  />
                </div>

                <div className="settings-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.backup.autoEnabled")}</span>
                      <span className="settings-row-desc">{t("settings.backup.autoEnabledDesc")}</span>
                    </div>
                    <Switch
                      label={t("settings.backup.autoEnabled")}
                      isLabelHidden
                      size="sm"
                      value={backupOverview.policy.autoEnabled}
                      onChange={(autoEnabled) => void handleUpdateBackupPolicy({ autoEnabled })}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.backup.interval")}</span>
                      <span className="settings-row-desc">{t("settings.backup.intervalDesc")}</span>
                    </div>
                    <Selector
                      label={t("settings.backup.interval")}
                      isLabelHidden
                      size="sm"
                      width={148}
                      isDisabled={!backupOverview.policy.autoEnabled}
                      options={backupIntervalOptions}
                      value={String(backupOverview.policy.intervalMinutes)}
                      onChange={(val) => {
                        const mins = Number(val);
                        if (Number.isFinite(mins) && mins >= 5) {
                          void handleUpdateBackupPolicy({ intervalMinutes: mins });
                        }
                      }}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.backup.maxCount")}</span>
                      <span className="settings-row-desc">{t("settings.backup.maxCountDesc")}</span>
                    </div>
                    <NumberInput
                      label={t("settings.backup.maxCount")}
                      isLabelHidden
                      size="sm"
                      width={108}
                      min={1}
                      max={500}
                      step={1}
                      isIntegerOnly
                      value={backupOverview.policy.maxCount}
                      onChange={(val) => {
                        if (typeof val === "number" && Number.isFinite(val)) {
                          void handleUpdateBackupPolicy({ maxCount: Math.max(1, Math.round(val)) });
                        }
                      }}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.backup.maxSizeMB")}</span>
                      <span className="settings-row-desc">{t("settings.backup.maxSizeMBDesc")}</span>
                    </div>
                    <NumberInput
                      label={t("settings.backup.maxSizeMB")}
                      isLabelHidden
                      size="sm"
                      width={108}
                      min={1}
                      max={2048}
                      step={5}
                      isIntegerOnly
                      value={backupOverview.policy.maxTotalSizeMB}
                      onChange={(val) => {
                        if (typeof val === "number" && Number.isFinite(val)) {
                          void handleUpdateBackupPolicy({
                            maxTotalSizeMB: Math.max(1, Math.round(val)),
                          });
                        }
                      }}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.backup.storageDir")}</span>
                      <code className="settings-backup-path" title={backupOverview.backupDir}>
                        {backupOverview.backupDir}
                      </code>
                    </div>
                    <Button
                      label={t("settings.backup.openDirBtn")}
                      icon={<FolderOpen size={13} strokeWidth={1.7} aria-hidden="true" />}
                      variant="secondary"
                      size="sm"
                      isDisabled={!hasRuntime}
                      onClick={() => void handleOpenBackupDir()}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.backup.encryptionEnable")}</span>
                      <span className="settings-row-desc">{t("settings.backup.encryptionEnableDesc")}</span>
                    </div>
                    <Switch
                      label={t("settings.backup.encryptionEnable")}
                      isLabelHidden
                      size="sm"
                      value={Boolean(backupOverview.policy.encryptionEnabled)}
                      onChange={(encryptionEnabled) => {
                        void handleUpdateBackupPolicy({
                          encryptionEnabled,
                          encryptionPassword: backupPwdDraft,
                        });
                      }}
                    />
                  </div>

                  {backupOverview.policy.encryptionEnabled ? (
                    <>
                      <Divider />
                      <div className="settings-row">
                        <div className="settings-row-info">
                          <span className="settings-row-label">{t("settings.backup.encryptionPassword")}</span>
                          <span className="settings-row-desc">
                            {t("settings.backup.encryptionPasswordPlaceholder")}
                          </span>
                        </div>
                        <div className="settings-backup-pwd-group">
                          <InputGroup label={t("settings.backup.encryptionPassword")} size="sm">
                            <TextInput
                              type={showBackupPwd ? "text" : "password"}
                              label={t("settings.backup.encryptionPassword")}
                              isLabelHidden
                              size="sm"
                              width={168}
                              placeholder={t("settings.backup.encryptionPasswordPlaceholder")}
                              autoComplete="new-password"
                              value={backupPwdDraft}
                              onChange={setBackupPwdDraft}
                            />
                            <Button
                              label={showBackupPwd ? t("settings.cloud.hideSecret") : t("settings.cloud.showSecret")}
                              icon={
                                showBackupPwd ? (
                                  <EyeOff size={13} strokeWidth={1.7} aria-hidden="true" />
                                ) : (
                                  <Eye size={13} strokeWidth={1.7} aria-hidden="true" />
                                )
                              }
                              variant="secondary"
                              size="sm"
                              isIconOnly
                              onClick={() => setShowBackupPwd((v) => !v)}
                            />
                          </InputGroup>
                          <Button
                            label={t("settings.cloud.saveBtn")}
                            icon={<Save size={13} strokeWidth={1.7} aria-hidden="true" />}
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              void handleUpdateBackupPolicy({
                                encryptionEnabled: true,
                                encryptionPassword: backupPwdDraft,
                              })
                            }
                          />
                        </div>
                      </div>
                    </>
                  ) : null}
                </div>

                {/* Backup History & Restore */}
                <div className="settings-group-header-row">
                  <span className="settings-group-heading">{t("settings.backup.historyHeading")}</span>
                  <div className="settings-backup-history-actions">
                    <span className="settings-backup-usage">
                      {t("settings.backup.historySummary", {
                        count: backupOverview.totalCount,
                        usedMB: formatBackupSizeMB(backupOverview.totalBytes),
                        limitMB: backupOverview.policy.maxTotalSizeMB,
                      })}
                    </span>
                    <Button
                      label={t("settings.backup.refreshTooltip")}
                      icon={<RefreshCw size={12} strokeWidth={1.75} aria-hidden="true" />}
                      variant="ghost"
                      size="sm"
                      isIconOnly
                      isDisabled={!hasRuntime || backupBusy}
                      onClick={() => void handleRefreshBackups()}
                    />
                  </div>
                </div>

                <div className="settings-card settings-backup-history-card">
                  {backupOverview.records.length === 0 ? (
                    <div className="settings-backup-empty">
                      <strong>{t("settings.backup.emptyTitle")}</strong>
                      <span>{t("settings.backup.emptyDesc")}</span>
                    </div>
                  ) : (
                    <div className="settings-backup-list">
                      {backupOverview.records.map((rec) => {
                        const triggerVariant =
                          rec.trigger === "auto"
                            ? "info"
                            : rec.trigger === "pre-restore"
                              ? "warning"
                              : "neutral";
                        const triggerLabel =
                          rec.trigger === "auto"
                            ? t("settings.backup.triggerAuto")
                            : rec.trigger === "pre-restore"
                              ? t("settings.backup.triggerPreRestore")
                              : t("settings.backup.triggerManual");
                        const isConfirming = confirmRestoreId === rec.id;

                        return (
                          <div key={rec.id} className="settings-backup-item">
                            <div className="settings-backup-item-top">
                              <div className="settings-backup-item-main">
                                <div className="settings-backup-item-badges">
                                  <Badge variant={triggerVariant} label={triggerLabel} />
                                  <span className="settings-backup-item-time">
                                    {formatTimestamp(rec.createdAtMs)}
                                  </span>
                                  <span className="settings-backup-item-size">
                                    {formatBackupSizeShort(rec.sizeBytes)}
                                  </span>
                                  {rec.encrypted ? (
                                    <Badge variant="info" label={t("settings.backup.encryptedBadge")} />
                                  ) : null}
                                  {rec.hasClientData ? (
                                    <Badge variant="success" label={t("settings.backup.clientDataBadge")} />
                                  ) : null}
                                </div>
                                <div className="settings-backup-item-counts">
                                  {t("settings.backup.recordCounts", {
                                    connections: rec.connections,
                                    subscriptions: rec.subscriptions,
                                    templates: rec.publishTemplates,
                                  })}
                                </div>
                              </div>

                              <div className="settings-backup-item-actions">
                                {cloudSavedEnabled ? (
                                  <Button
                                    label={t("settings.backup.uploadBtn")}
                                    tooltip={t("settings.backup.uploadBtn")}
                                    icon={<CloudUpload size={12} strokeWidth={1.75} aria-hidden="true" />}
                                    variant="ghost"
                                    size="sm"
                                    isIconOnly
                                    isLoading={uploadingBackupId === rec.id}
                                    isDisabled={backupBusy || Boolean(uploadingBackupId)}
                                    onClick={() => void handleUploadLocalBackup(rec.id)}
                                  />
                                ) : null}
                                <Button
                                  label={t("settings.backup.restoreBtn")}
                                  icon={<RotateCcw size={12} strokeWidth={1.75} aria-hidden="true" />}
                                  variant="secondary"
                                  size="sm"
                                  isDisabled={backupBusy}
                                  onClick={() =>
                                    setConfirmRestoreId((cur) => (cur === rec.id ? null : rec.id))
                                  }
                                />
                                <Button
                                  label={t("settings.backup.deleteTooltip")}
                                  icon={<Trash2 size={12} strokeWidth={1.75} aria-hidden="true" />}
                                  variant="ghost"
                                  size="sm"
                                  isIconOnly
                                  isDisabled={backupBusy}
                                  onClick={() => void handleDeleteBackup(rec.id)}
                                />
                              </div>
                            </div>

                            {isConfirming ? (
                              <div className="settings-backup-restore-bar">
                                <span className="settings-backup-restore-hint">
                                  {t("settings.backup.restoreConfirmPrompt")}
                                </span>
                                {rec.encrypted ? (
                                  <TextInput
                                    type="password"
                                    label={t("settings.backup.decryptPasswordLabel")}
                                    size="sm"
                                    width={220}
                                    placeholder={t("settings.backup.decryptPasswordPlaceholder")}
                                    autoComplete="off"
                                    value={localDecryptPwd}
                                    onChange={setLocalDecryptPwd}
                                  />
                                ) : null}
                                <div className="settings-backup-restore-btns">
                                  <Button
                                    label={t("settings.backup.cancelBtn")}
                                    variant="ghost"
                                    size="sm"
                                    isDisabled={backupBusy}
                                    onClick={() => setConfirmRestoreId(null)}
                                  />
                                  <Button
                                    label={t("settings.backup.restoreMergeBtn")}
                                    variant="secondary"
                                    size="sm"
                                    isLoading={backupBusy}
                                    onClick={() => void handleRestoreBackup(rec.id, "merge")}
                                  />
                                  <Button
                                    label={t("settings.backup.restoreReplaceBtn")}
                                    variant="primary"
                                    size="sm"
                                    isLoading={backupBusy}
                                    onClick={() => void handleRestoreBackup(rec.id, "replace")}
                                  />
                                </div>
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Manual File Export & Import */}
                <div className="settings-group-heading">{t("settings.backup.manualHeading")}</div>
                <div className="settings-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.data.sanitizeExport")}</span>
                      <span className="settings-row-desc">{t("settings.data.sanitizeExportDesc")}</span>
                    </div>
                    <Switch
                      label={t("settings.data.sanitizeExport")}
                      isLabelHidden
                      size="sm"
                      value={sanitizeExport}
                      onChange={setSanitizeExport}
                    />
                  </div>

                  <Divider />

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

            {section === "cloud" ? (
              <div className="settings-section-panel">
                <div className="settings-section-intro">
                  <h3>{t("settings.cloud.title")}</h3>
                  <p>{t("settings.cloud.subtitle")}</p>
                </div>

                <div className="settings-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.cloud.enable")}</span>
                      <span className="settings-row-desc">{t("settings.cloud.enableDesc")}</span>
                    </div>
                    <Switch
                      label={t("settings.cloud.enable")}
                      size="sm"
                      value={cloudConfig.enabled}
                      onChange={(enabled) => setCloudConfig((prev) => ({ ...prev, enabled }))}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.cloud.autoUpload")}</span>
                      <span className="settings-row-desc">{t("settings.cloud.autoUploadDesc")}</span>
                    </div>
                    <Switch
                      label={t("settings.cloud.autoUpload")}
                      size="sm"
                      isDisabled={!cloudConfig.enabled}
                      value={cloudConfig.autoUpload}
                      onChange={(autoUpload) => setCloudConfig((prev) => ({ ...prev, autoUpload }))}
                    />
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.cloud.provider")}</span>
                    </div>
                    <SegmentedControl
                      label={t("settings.cloud.provider")}
                      size="sm"
                      value={cloudConfig.provider === "s3" ? "s3" : "webdav"}
                      onChange={(provider) => {
                        if (provider === "webdav" || provider === "s3") {
                          setCloudConfig((prev) => ({ ...prev, provider }));
                        }
                      }}
                    >
                      <SegmentedControlItem
                        value="webdav"
                        label={t("settings.cloud.providerWebdav")}
                      />
                      <SegmentedControlItem value="s3" label={t("settings.cloud.providerS3")} />
                    </SegmentedControl>
                  </div>

                  <Divider />

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">
                        {t("settings.cloud.remoteMaxCount")}
                      </span>
                    </div>
                    <NumberInput
                      label={t("settings.cloud.remoteMaxCount")}
                      isLabelHidden
                      size="sm"
                      width={120}
                      min={0}
                      max={500}
                      step={5}
                      isIntegerOnly
                      value={cloudConfig.remoteMaxCount}
                      onChange={(remoteMaxCount) =>
                        setCloudConfig((prev) => ({ ...prev, remoteMaxCount }))
                      }
                    />
                  </div>

                  <Divider />

                  {cloudConfig.provider === "s3" ? (
                    <div className="settings-cloud-form">
                      <div className="settings-cloud-grid">
                        <TextInput
                          label={t("settings.cloud.s3Endpoint")}
                          size="sm"
                          width="100%"
                          placeholder={t("settings.cloud.s3EndpointPlaceholder")}
                          value={cloudConfig.s3Endpoint}
                          onChange={(s3Endpoint) =>
                            setCloudConfig((prev) => ({ ...prev, s3Endpoint }))
                          }
                        />
                        <TextInput
                          label={t("settings.cloud.s3Region")}
                          size="sm"
                          width="100%"
                          placeholder="us-east-1"
                          value={cloudConfig.s3Region}
                          onChange={(s3Region) =>
                            setCloudConfig((prev) => ({ ...prev, s3Region }))
                          }
                        />
                        <TextInput
                          label={t("settings.cloud.s3Bucket")}
                          size="sm"
                          width="100%"
                          value={cloudConfig.s3Bucket}
                          onChange={(s3Bucket) =>
                            setCloudConfig((prev) => ({ ...prev, s3Bucket }))
                          }
                        />
                        <TextInput
                          label={t("settings.cloud.s3Prefix")}
                          size="sm"
                          width="100%"
                          placeholder="mqtt-pilot-backups"
                          value={cloudConfig.s3Prefix}
                          onChange={(s3Prefix) =>
                            setCloudConfig((prev) => ({ ...prev, s3Prefix }))
                          }
                        />
                        <TextInput
                          label={t("settings.cloud.s3AccessKey")}
                          size="sm"
                          width="100%"
                          autoComplete="off"
                          value={cloudConfig.s3AccessKey}
                          onChange={(s3AccessKey) =>
                            setCloudConfig((prev) => ({ ...prev, s3AccessKey }))
                          }
                        />
                        <InputGroup label={t("settings.cloud.s3SecretKey")} size="sm">
                          <TextInput
                            type={showCloudSecret ? "text" : "password"}
                            label={t("settings.cloud.s3SecretKey")}
                            isLabelHidden
                            size="sm"
                            width="100%"
                            autoComplete="off"
                            value={cloudConfig.s3SecretKey}
                            onChange={(s3SecretKey) =>
                              setCloudConfig((prev) => ({ ...prev, s3SecretKey }))
                            }
                          />
                          <Button
                            label={
                              showCloudSecret
                                ? t("settings.cloud.hideSecret")
                                : t("settings.cloud.showSecret")
                            }
                            tooltip={
                              showCloudSecret
                                ? t("settings.cloud.hideSecret")
                                : t("settings.cloud.showSecret")
                            }
                            icon={
                              showCloudSecret ? (
                                <EyeOff size={13} strokeWidth={1.75} aria-hidden="true" />
                              ) : (
                                <Eye size={13} strokeWidth={1.75} aria-hidden="true" />
                              )
                            }
                            variant="secondary"
                            size="sm"
                            isIconOnly
                            onClick={() => setShowCloudSecret((prev) => !prev)}
                          />
                        </InputGroup>
                      </div>

                      <div className="settings-cloud-switch-row">
                        <div className="settings-row-info">
                          <span className="settings-row-label">
                            {t("settings.cloud.s3PathStyle")}
                          </span>
                          <span className="settings-row-desc">
                            {t("settings.cloud.s3PathStyleDesc")}
                          </span>
                        </div>
                        <Switch
                          label={t("settings.cloud.s3PathStyle")}
                          size="sm"
                          value={cloudConfig.s3PathStyle}
                          onChange={(s3PathStyle) =>
                            setCloudConfig((prev) => ({ ...prev, s3PathStyle }))
                          }
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="settings-cloud-form">
                      <div className="settings-cloud-grid">
                        <TextInput
                          label={t("settings.cloud.webdavEndpoint")}
                          size="sm"
                          width="100%"
                          placeholder={t("settings.cloud.webdavEndpointPlaceholder")}
                          value={cloudConfig.webdavEndpoint}
                          onChange={(webdavEndpoint) =>
                            setCloudConfig((prev) => ({ ...prev, webdavEndpoint }))
                          }
                        />
                        <TextInput
                          label={t("settings.cloud.webdavPath")}
                          size="sm"
                          width="100%"
                          placeholder="/mqtt-pilot-backups"
                          value={cloudConfig.webdavPath}
                          onChange={(webdavPath) =>
                            setCloudConfig((prev) => ({ ...prev, webdavPath }))
                          }
                        />
                        <TextInput
                          label={t("settings.cloud.webdavUsername")}
                          size="sm"
                          width="100%"
                          placeholder={t("settings.cloud.webdavUsernamePlaceholder")}
                          autoComplete="off"
                          value={cloudConfig.webdavUsername}
                          onChange={(webdavUsername) =>
                            setCloudConfig((prev) => ({ ...prev, webdavUsername }))
                          }
                        />
                        <InputGroup label={t("settings.cloud.webdavPassword")} size="sm">
                          <TextInput
                            type={showCloudSecret ? "text" : "password"}
                            label={t("settings.cloud.webdavPassword")}
                            isLabelHidden
                            size="sm"
                            width="100%"
                            autoComplete="off"
                            value={cloudConfig.webdavPassword}
                            onChange={(webdavPassword) =>
                              setCloudConfig((prev) => ({ ...prev, webdavPassword }))
                            }
                          />
                          <Button
                            label={
                              showCloudSecret
                                ? t("settings.cloud.hideSecret")
                                : t("settings.cloud.showSecret")
                            }
                            tooltip={
                              showCloudSecret
                                ? t("settings.cloud.hideSecret")
                                : t("settings.cloud.showSecret")
                            }
                            icon={
                              showCloudSecret ? (
                                <EyeOff size={13} strokeWidth={1.75} aria-hidden="true" />
                              ) : (
                                <Eye size={13} strokeWidth={1.75} aria-hidden="true" />
                              )
                            }
                            variant="secondary"
                            size="sm"
                            isIconOnly
                            onClick={() => setShowCloudSecret((prev) => !prev)}
                          />
                        </InputGroup>
                      </div>
                    </div>
                  )}

                  <Divider />

                  <div className="settings-cloud-actions">
                    <div className="settings-cloud-actions-left">
                      <Button
                        label={
                          cloudTesting
                            ? t("settings.cloud.testingBtn")
                            : t("settings.cloud.testBtn")
                        }
                        icon={<PlugZap size={13} strokeWidth={1.75} aria-hidden="true" />}
                        variant="secondary"
                        size="sm"
                        isLoading={cloudTesting}
                        isDisabled={cloudBusy}
                        onClick={() => void handleTestCloudConnection()}
                      />
                      <Button
                        label={
                          cloudBusy ? t("settings.cloud.savingBtn") : t("settings.cloud.saveBtn")
                        }
                        icon={<Save size={13} strokeWidth={1.75} aria-hidden="true" />}
                        variant="primary"
                        size="sm"
                        isLoading={cloudBusy}
                        isDisabled={cloudTesting}
                        onClick={() => void handleSaveCloudConfig()}
                      />
                    </div>
                    <Button
                      label={
                        cloudBusy
                          ? t("settings.cloud.uploadingBtn")
                          : t("settings.cloud.uploadNowBtn")
                      }
                      icon={<CloudUpload size={13} strokeWidth={1.75} aria-hidden="true" />}
                      variant="secondary"
                      size="sm"
                      isDisabled={!cloudSavedEnabled || cloudBusy || cloudTesting}
                      onClick={() => void handleUploadSnapshotNow()}
                    />
                  </div>
                </div>

                <div className="settings-backup-list-header">
                  <span className="settings-group-heading">
                    {t("settings.cloud.remoteListHeading")}
                  </span>
                  <div className="settings-backup-list-stats">
                    <span>
                      {t("settings.cloud.remoteStats", { count: cloudRemoteItems.length })}
                    </span>
                    <Button
                      label={t("settings.cloud.refreshBtn")}
                      tooltip={t("settings.cloud.refreshBtn")}
                      icon={<RefreshCw size={12} strokeWidth={1.75} aria-hidden="true" />}
                      variant="ghost"
                      size="sm"
                      isIconOnly
                      isLoading={cloudListing}
                      isDisabled={!cloudSavedEnabled || cloudBusy}
                      onClick={() => void refreshRemoteListQuiet()}
                    />
                  </div>
                </div>

                <div className="settings-card settings-backup-list-card">
                  {!cloudSavedEnabled ? (
                    <div className="settings-backup-empty">{t("settings.cloud.disabledHint")}</div>
                  ) : cloudRemoteItems.length === 0 ? (
                    <div className="settings-backup-empty">{t("settings.cloud.emptyHint")}</div>
                  ) : (
                    <div className="settings-backup-list">
                      {cloudRemoteItems.map((item) => {
                        const isConfirming = confirmCloudRestoreKey === item.key;
                        return (
                          <div key={item.key} className="settings-backup-item">
                            <div className="settings-backup-item-top">
                              <div className="settings-backup-item-main">
                                <div className="settings-backup-item-badges">
                                  <Badge
                                    variant={item.syncedLocal ? "success" : "neutral"}
                                    label={
                                      item.syncedLocal
                                        ? t("settings.cloud.syncedLocalBadge")
                                        : t("settings.cloud.remoteOnlyBadge")
                                    }
                                  />
                                  {item.lastModifiedMs > 0 ? (
                                    <span className="settings-backup-item-time">
                                      {formatTimestamp(item.lastModifiedMs)}
                                    </span>
                                  ) : null}
                                  <span className="settings-backup-item-size">
                                    {formatBackupSizeShort(item.sizeBytes)}
                                  </span>
                                </div>
                                <div className="settings-cloud-item-name" title={item.key}>
                                  {item.fileName}
                                </div>
                              </div>

                              <div className="settings-backup-item-actions">
                                <Button
                                  label={t("settings.cloud.downloadBtn")}
                                  tooltip={t("settings.cloud.downloadBtn")}
                                  icon={
                                    <CloudDownload size={12} strokeWidth={1.75} aria-hidden="true" />
                                  }
                                  variant="ghost"
                                  size="sm"
                                  isIconOnly
                                  isDisabled={cloudBusy}
                                  onClick={() => void handleDownloadRemoteSnapshot(item)}
                                />
                                <Button
                                  label={t("settings.cloud.restoreBtn")}
                                  icon={<RotateCcw size={12} strokeWidth={1.75} aria-hidden="true" />}
                                  variant="secondary"
                                  size="sm"
                                  isDisabled={cloudBusy}
                                  onClick={() =>
                                    setConfirmCloudRestoreKey((cur) =>
                                      cur === item.key ? null : item.key,
                                    )
                                  }
                                />
                                <Button
                                  label={t("settings.cloud.deleteBtn")}
                                  tooltip={t("settings.cloud.deleteBtn")}
                                  icon={<Trash2 size={12} strokeWidth={1.75} aria-hidden="true" />}
                                  variant="ghost"
                                  size="sm"
                                  isIconOnly
                                  isDisabled={cloudBusy}
                                  onClick={() => void handleDeleteRemoteSnapshot(item)}
                                />
                              </div>
                            </div>

                            {isConfirming ? (
                              <div className="settings-backup-restore-bar">
                                <span className="settings-backup-restore-hint">
                                  {t("settings.cloud.restoreConfirmHint", { name: item.fileName })}
                                </span>
                                <TextInput
                                  type="password"
                                  label={t("settings.backup.decryptPasswordLabel")}
                                  size="sm"
                                  width={220}
                                  placeholder={t("settings.backup.decryptPasswordPlaceholder")}
                                  autoComplete="off"
                                  value={remoteDecryptPwd}
                                  onChange={setRemoteDecryptPwd}
                                />
                                <div className="settings-backup-restore-btns">
                                  <Button
                                    label={t("settings.backup.cancelBtn")}
                                    variant="ghost"
                                    size="sm"
                                    isDisabled={cloudBusy}
                                    onClick={() => setConfirmCloudRestoreKey(null)}
                                  />
                                  <Button
                                    label={t("settings.backup.restoreMergeBtn")}
                                    variant="secondary"
                                    size="sm"
                                    isLoading={cloudBusy}
                                    onClick={() => void handleRestoreRemoteSnapshot(item, "merge")}
                                  />
                                  <Button
                                    label={t("settings.backup.restoreReplaceBtn")}
                                    variant="primary"
                                    size="sm"
                                    isLoading={cloudBusy}
                                    onClick={() => void handleRestoreRemoteSnapshot(item, "replace")}
                                  />
                                </div>
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            ) : null}

            {section === "network" ? (
              <div className="settings-section-panel">
                <div className="settings-section-intro">
                  <h3>{t("settings.network.title")}</h3>
                  <p>{t("settings.network.subtitle")}</p>
                </div>

                <div className="settings-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-label">{t("settings.network.proxyMode")}</span>
                      <span className="settings-row-desc">{t("settings.network.scopeHint")}</span>
                    </div>
                    <SegmentedControl
                      label={t("settings.network.proxyMode")}
                      size="sm"
                      value={proxyConfig.mode}
                      onChange={(value) => {
                        if (value === "system" || value === "direct" || value === "custom") {
                          setProxyConfig((prev) => ({ ...prev, mode: value }));
                        }
                      }}
                    >
                      <SegmentedControlItem value="system" label={t("settings.network.modeSystem")} />
                      <SegmentedControlItem value="direct" label={t("settings.network.modeDirect")} />
                      <SegmentedControlItem value="custom" label={t("settings.network.modeCustom")} />
                    </SegmentedControl>
                  </div>

                  {proxyConfig.mode === "custom" ? (
                    <>
                      <Divider />
                      <div className="settings-row settings-row-stack">
                        <TextInput
                          label={t("settings.network.proxyUrl")}
                          size="sm"
                          width="100%"
                          placeholder={t("settings.network.proxyUrlPlaceholder")}
                          autoComplete="off"
                          value={proxyConfig.proxyUrl}
                          onChange={(proxyUrl) =>
                            setProxyConfig((prev) => ({ ...prev, proxyUrl }))
                          }
                        />
                        <TextInput
                          label={t("settings.network.noProxy")}
                          size="sm"
                          width="100%"
                          placeholder={t("settings.network.noProxyPlaceholder")}
                          autoComplete="off"
                          value={proxyConfig.noProxy}
                          onChange={(noProxy) =>
                            setProxyConfig((prev) => ({ ...prev, noProxy }))
                          }
                        />
                      </div>
                    </>
                  ) : null}

                  <Divider />

                  <div className="settings-cloud-actions">
                    <div className="settings-cloud-actions-left" />
                    <Button
                      label={t("settings.network.saveBtn")}
                      icon={<Save size={13} strokeWidth={1.75} aria-hidden="true" />}
                      variant="primary"
                      size="sm"
                      isLoading={proxyBusy}
                      onClick={() => void handleSaveProxyConfig()}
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
                  <div className="settings-about-actions">
                    <Button
                      label={t("settings.about.reportIssue")}
                      icon={<Bug size={13} strokeWidth={1.7} aria-hidden="true" />}
                      variant="ghost"
                      size="sm"
                      onClick={handleOpenGitHubIssue}
                    />
                    <Button
                      label={t("settings.about.projectHome")}
                      icon={<ExternalLink size={13} strokeWidth={1.7} aria-hidden="true" />}
                      variant="ghost"
                      size="sm"
                      onClick={() => handleOpenExternalLink(GITHUB_REPO_URL)}
                    />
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
                </div>

                <div className="settings-card settings-support-card">
                  <MetadataList>
                    <MetadataListItem label={t("settings.about.version")}>
                      v{supportInfo.version}
                    </MetadataListItem>
                    <MetadataListItem label={t("settings.about.os")}>
                      {supportInfo.os} ({supportInfo.arch})
                    </MetadataListItem>
                    {supportInfo.goVersion ? (
                      <MetadataListItem label={t("settings.about.goVersion")}>
                        {supportInfo.goVersion}
                      </MetadataListItem>
                    ) : null}
                    {supportInfo.mygoVersion ? (
                      <MetadataListItem label={t("settings.about.mygoVersion")}>
                        {supportInfo.mygoVersion}
                      </MetadataListItem>
                    ) : null}
                    {supportInfo.gitCommit || supportInfo.buildTime ? (
                      <MetadataListItem label={t("settings.about.buildInfo")}>
                        {[supportInfo.gitCommit, supportInfo.buildTime].filter(Boolean).join(" · ")}
                      </MetadataListItem>
                    ) : null}
                    <MetadataListItem label={t("settings.about.runtimeEnv")}>
                      {runtimeEnv.webViewSummary}
                    </MetadataListItem>
                    <MetadataListItem label={t("settings.about.screenInfo")}>
                      {runtimeEnv.screenInfo}
                    </MetadataListItem>
                    <MetadataListItem label={t("settings.about.localeTheme")}>
                      {settings.language} · {settings.appearance} ({settings.uiDensity})
                    </MetadataListItem>
                    <MetadataListItem label={t("settings.about.license")}>
                      {t("settings.about.licenseMit")}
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
            <div className="settings-footer-left">
              {onResetSettings ? (
                confirmReset ? (
                  <div className="settings-footer-reset-confirm">
                    <span className="settings-footer-reset-text">
                      {t("settings.resetConfirmShort")}
                    </span>
                    <Button
                      label={t("settings.backup.cancelBtn")}
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirmReset(false)}
                    />
                    <Button
                      label={t("settings.resetConfirmBtn")}
                      variant="primary"
                      size="sm"
                      onClick={handleConfirmResetSettings}
                    />
                  </div>
                ) : (
                  <Button
                    label={t("settings.resetDefaults")}
                    icon={<RotateCcw size={13} strokeWidth={1.7} aria-hidden="true" />}
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmReset(true)}
                  />
                )
              ) : null}
            </div>
            <Button label={t("common.close")} variant="secondary" size="sm" onClick={onClose} />
          </div>
        </div>
      </div>
    </Dialog>
  );
}
