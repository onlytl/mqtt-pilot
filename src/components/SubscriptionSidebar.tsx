import { Button } from "@astryxdesign/core/Button";
import { ContextMenu } from "@astryxdesign/core/ContextMenu";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  FolderPlus,
  Hash,
  Layers,
  MoreHorizontal,
  Palette,
  PanelLeftClose,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Send,
  Tag,
  Trash2,
} from "lucide-react";
import { memo, useDeferredValue, useMemo } from "react";
import { useI18n } from "../lib/i18n";
import {
  collectFolderSubscriptions,
  isConcretePublishTopic,
  matchesTopicFilter,
  resolveSubscriptionDisplay,
} from "../lib/mqttTopic";
import type { SubscriptionDisplayMode } from "../lib/settings";
import { normalizeTopicColor, TOPIC_COLOR_OPTIONS, type TopicColor } from "../lib/topicColors";
import type { TreeReorderPlan } from "../lib/treeOrder";
import type { MqttMessage } from "../lib/types";
import type { Connection, Subscription, SubscriptionCatalog } from "../mygo";
import {
  ExplorerAction,
  ExplorerSearch,
  ExplorerTree,
  type ExplorerSelection,
} from "./ExplorerTree";
import type { TopicNode } from "./SubscriptionDialog";

interface SubscriptionSidebarProps {
  connection?: Connection;
  catalog: SubscriptionCatalog;
  status: "idle" | "loading" | "ready" | "error";
  selection: ExplorerSelection | null;
  search: string;
  onSearchChange: (value: string) => void;
  displayMode: SubscriptionDisplayMode;
  onDisplayModeChange: (mode: SubscriptionDisplayMode) => void;
  collapsedFolderIds: readonly number[];
  onToggleFolderExpanded: (folderId: number, expanded: boolean) => void;
  onExpandAllFolders?: () => void;
  onCollapseAllFolders?: () => void;
  onReorder: (plan: TreeReorderPlan) => void;
  messages: MqttMessage[];
  onSelectScope: (selection: ExplorerSelection | null) => void;
  onCreateFolder: (parentId?: number) => void;
  onCreateSubscription: (folderId?: number) => void;
  onToggleEnabled: (subscription: Subscription, enabled: boolean) => void;
  onSetAllEnabled: (enabled: boolean) => void;
  onChangeColor: (subscription: Subscription, color: TopicColor) => void;
  onEdit: (node: TopicNode) => void;
  onDelete: (node: TopicNode) => void;
  onFillPublishTopic: (topic: string) => void;
  onCopyTopic: (topic: string) => void;
  onRetry: () => void;
  onCollapse: () => void;
}

export const SubscriptionSidebar = memo(function SubscriptionSidebar({
  connection,
  catalog,
  status,
  selection,
  search,
  onSearchChange,
  displayMode,
  onDisplayModeChange,
  collapsedFolderIds,
  onToggleFolderExpanded,
  onExpandAllFolders,
  onCollapseAllFolders,
  onReorder,
  messages,
  onSelectScope,
  onCreateFolder,
  onCreateSubscription,
  onToggleEnabled,
  onSetAllEnabled,
  onChangeColor,
  onEdit,
  onDelete,
  onFillPublishTopic,
  onCopyTopic,
  onRetry,
  onCollapse,
}: SubscriptionSidebarProps) {
  const { t, locale } = useI18n();
  const deferredMessages = useDeferredValue(messages);
  const ready = connection !== undefined && status === "ready";

  const { enabledCount, disabledCount } = useMemo(() => {
    let enabled = 0;
    let disabled = 0;
    for (const sub of catalog.subscriptions) {
      if (sub.enabled) enabled += 1;
      else disabled += 1;
    }
    return { enabledCount: enabled, disabledCount: disabled };
  }, [catalog.subscriptions]);

  const hasFolders = catalog.folders.length > 0;
  const allFoldersExpanded = collapsedFolderIds.length === 0;
  const allFoldersCollapsed =
    hasFolders && catalog.folders.every((folder) => collapsedFolderIds.includes(folder.id));

  const { subMatchCounts, folderMatchCounts } = useMemo(() => {
    const subCounts = new Map<number, number>();
    for (const sub of catalog.subscriptions) {
      let count = 0;
      for (const msg of deferredMessages) {
        if (matchesTopicFilter(msg.topic, sub.topicFilter)) {
          count += 1;
        }
      }
      subCounts.set(sub.id, count);
    }

    const folderCounts = new Map<number, number>();
    for (const folder of catalog.folders) {
      const subs = collectFolderSubscriptions(folder.id, catalog.folders, catalog.subscriptions);
      if (subs.length === 0) {
        folderCounts.set(folder.id, 0);
        continue;
      }
      let count = 0;
      for (const msg of deferredMessages) {
        if (subs.some((sub) => matchesTopicFilter(msg.topic, sub.topicFilter))) {
          count += 1;
        }
      }
      folderCounts.set(folder.id, count);
    }

    return { subMatchCounts: subCounts, folderMatchCounts: folderCounts };
  }, [catalog, deferredMessages]);

  return (
    <aside className="sidebar-pane sidebar-topics" aria-labelledby="topics-heading">
      <div className="sidebar-header">
        <div className="sidebar-title-group">
          <h2 id="topics-heading">{t("topics.title")}</h2>
          {ready && catalog.subscriptions.length > 0 ? (
            <span className="sidebar-count">{catalog.subscriptions.length}</span>
          ) : null}
        </div>
        <div className="pane-actions">
          <ExplorerAction label={t("topics.newFolder")} icon={FolderPlus} disabled={!ready} onClick={() => onCreateFolder()} />
          <ExplorerAction label={t("topics.newSub")} icon={Plus} disabled={!ready} onClick={() => onCreateSubscription()} />
          <span className="pane-actions-divider" aria-hidden="true" />
          <ExplorerAction label={t("topics.collapse")} icon={PanelLeftClose} onClick={onCollapse} />
        </div>
      </div>

      <ExplorerSearch
        label={t("topics.search")}
        value={search}
        onChange={onSearchChange}
        disabled={!ready}
        endAction={
          <div className="topic-search-actions">
            <Tooltip
              content={displayMode === "alias" ? t("topics.switchToTopic") : t("topics.switchToAlias")}
              placement="below"
            >
              <button
                type="button"
                className={`explorer-action-btn${displayMode === "alias" ? " is-active" : ""}`}
                aria-label={displayMode === "alias" ? t("topics.switchToTopic") : t("topics.switchToAlias")}
                aria-pressed={displayMode === "alias"}
                disabled={!ready}
                onClick={() => onDisplayModeChange(displayMode === "alias" ? "topic" : "alias")}
              >
                {displayMode === "alias" ? (
                  <Tag size={14} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Hash size={14} strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>
            </Tooltip>
            <DropdownMenu
              menuWidth={172}
              placement="below"
              alignment="end"
              hasChevron={false}
              renderTrigger={(triggerProps) => (
                <button
                  type="button"
                  className="explorer-action-btn"
                  aria-label={t("topics.moreActions")}
                  title={t("topics.moreActions")}
                  disabled={!ready}
                  {...triggerProps}
                >
                  <MoreHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
              items={[
                {
                  id: "enable-all",
                  label: t("topics.enableAll"),
                  icon: <PlayCircle size={14} aria-hidden="true" />,
                  isDisabled: catalog.subscriptions.length === 0 || disabledCount === 0,
                  onClick: () => onSetAllEnabled(true),
                },
                {
                  id: "disable-all",
                  label: t("topics.disableAll"),
                  icon: <PauseCircle size={14} aria-hidden="true" />,
                  isDisabled: catalog.subscriptions.length === 0 || enabledCount === 0,
                  onClick: () => onSetAllEnabled(false),
                },
                { type: "divider" },
                {
                  id: "expand-all-folders",
                  label: t("topics.expandAllFolders"),
                  icon: <ChevronsUpDown size={14} aria-hidden="true" />,
                  isDisabled: !hasFolders || allFoldersExpanded,
                  onClick: () => onExpandAllFolders?.(),
                },
                {
                  id: "collapse-all-folders",
                  label: t("topics.collapseAllFolders"),
                  icon: <ChevronsDownUp size={14} aria-hidden="true" />,
                  isDisabled: !hasFolders || allFoldersCollapsed,
                  onClick: () => onCollapseAllFolders?.(),
                },
                { type: "divider" },
                {
                  id: "display-topic",
                  label: t("topics.displayTopic"),
                  icon: <Hash size={14} aria-hidden="true" />,
                  endContent:
                    displayMode === "topic" ? (
                      <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                    ) : undefined,
                  onClick: () => onDisplayModeChange("topic"),
                },
                {
                  id: "display-alias",
                  label: t("topics.displayAlias"),
                  icon: <Tag size={14} aria-hidden="true" />,
                  endContent:
                    displayMode === "alias" ? (
                      <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                    ) : undefined,
                  onClick: () => onDisplayModeChange("alias"),
                },
              ]}
            />
          </div>
        }
      />

      {ready ? (
        <div className="topic-all-wrapper">
          <ContextMenu
            label={t("topics.allActions")}
            className="explorer-context-menu"
            triggerAs="div"
            size="sm"
            menuWidth={160}
            items={[
              {
                label: t("topics.viewAllMessages"),
                icon: <Layers size={14} aria-hidden="true" />,
                onClick: () => onSelectScope(null),
              },
              { type: "divider" },
              {
                label: t("topics.newSub"),
                icon: <Plus size={14} aria-hidden="true" />,
                onClick: () => onCreateSubscription(0),
              },
              {
                label: t("topics.newFolder"),
                icon: <FolderPlus size={14} aria-hidden="true" />,
                onClick: () => onCreateFolder(0),
              },
            ]}
          >
            <button
              type="button"
              className={`topic-all-row${selection === null ? " is-selected" : ""}`}
              onClick={() => onSelectScope(null)}
            >
              <Layers size={14} strokeWidth={1.6} className="explorer-row-icon" aria-hidden="true" />
              <span className="topic-all-label">{t("topics.all")}</span>
              <span className="tree-count-pill">{deferredMessages.length}</span>
            </button>
          </ContextMenu>
        </div>
      ) : null}

      <div className="sidebar-scroll">
        {!connection ? <p className="pane-note">{t("topics.selectConn")}</p> : null}
        {connection && status === "loading" ? (
          <p className="pane-note" role="status">{t("topics.loading")}</p>
        ) : null}
        {connection && status === "error" ? (
          <div className="sidebar-empty" role="alert">
            <p>{t("topics.error")}</p>
            <Button label={t("connections.retry")} size="sm" onClick={onRetry} />
          </div>
        ) : null}
        {ready ? (
          <ExplorerTree
            label={t("topics.treeLabel")}
            treeKey={`conn-${connection.id}`}
            folders={catalog.folders}
            entries={catalog.subscriptions}
            entryLabel={(subscription) =>
              resolveSubscriptionDisplay(subscription, displayMode, locale).label
            }
            entrySearch={(subscription) => `${subscription.topicFilter} ${subscription.alias}`}
            entryTooltip={(subscription) =>
              resolveSubscriptionDisplay(subscription, displayMode, locale).tooltip
            }
            entryClassName={(subscription) => {
              const classes: string[] = [];
              if (!subscription.enabled) classes.push("is-disabled-entry");
              const color = normalizeTopicColor(subscription.color);
              if (color) classes.push(`has-color-${color}`);
              return classes.length > 0 ? classes.join(" ") : undefined;
            }}
            entryStartContent={(subscription) => (
              <StatusDot
                variant={subscription.enabled ? "success" : "neutral"}
                label={subscription.enabled ? t("topics.enabled") : t("topics.disabled")}
              />
            )}
            entryMonospace={(subscription) =>
              resolveSubscriptionDisplay(subscription, displayMode, locale).useMonospace
            }
            entryEndContent={(subscription) => {
              const count = subMatchCounts.get(subscription.id) ?? 0;
              return (
                <span className="topic-row-badges">
                  {!subscription.enabled ? (
                    <span className="tree-meta-tag is-paused">{t("topics.pausedTag")}</span>
                  ) : null}
                  <span className="tree-meta-tag">Q{subscription.qos}</span>
                  {count > 0 ? <span className="tree-count-pill">{count}</span> : null}
                </span>
              );
            }}
            folderEndContent={(folder) => {
              const count = folderMatchCounts.get(folder.id) ?? 0;
              return count > 0 ? <span className="tree-count-pill">{count}</span> : null;
            }}
            search={search}
            selection={selection}
            collapsedFolderIds={collapsedFolderIds}
            onToggleFolderExpanded={onToggleFolderExpanded}
            onReorder={onReorder}
            emptyLabel={t("topics.empty")}
            onSelect={(node) => onSelectScope({ kind: node.kind, id: node.item.id })}
            emptyActions={() => [
              {
                label: t("topics.newSub"),
                icon: <Plus size={14} aria-hidden="true" />,
                onClick: () => onCreateSubscription(0),
              },
              {
                label: t("topics.newFolder"),
                icon: <FolderPlus size={14} aria-hidden="true" />,
                onClick: () => onCreateFolder(0),
              },
            ]}
            actions={(node) => {
              if (node.kind === "folder") {
                return [
                  {
                    label: t("topics.newSub"),
                    icon: <Plus size={14} aria-hidden="true" />,
                    onClick: () => onCreateSubscription(node.item.id),
                  },
                  {
                    label: t("topics.newSubfolder"),
                    icon: <FolderPlus size={14} aria-hidden="true" />,
                    onClick: () => onCreateFolder(node.item.id),
                  },
                  { type: "divider" as const },
                  {
                    label: t("topics.editFolder"),
                    icon: <Pencil size={14} aria-hidden="true" />,
                    onClick: () => onEdit(node),
                  },
                  {
                    label: t("topics.deleteFolder"),
                    icon: <Trash2 size={14} aria-hidden="true" />,
                    variant: "destructive",
                    onClick: () => onDelete(node),
                  },
                ];
              }
              const filter = node.item.topicFilter;
              const isEnabled = node.item.enabled;
              const currentColor = normalizeTopicColor(node.item.color);
              const publishTopic = isConcretePublishTopic(filter)
                ? filter
                : filter.replace(/\/#$/, "/test").replace(/\+/g, "item");
              return [
                {
                  label: isEnabled ? t("topics.disableSub") : t("topics.enableSub"),
                  icon: isEnabled ? (
                    <PauseCircle size={14} aria-hidden="true" />
                  ) : (
                    <PlayCircle size={14} aria-hidden="true" />
                  ),
                  onClick: () => onToggleEnabled(node.item, !isEnabled),
                },
                {
                  label: t("topics.tagColor"),
                  icon: <Palette size={14} aria-hidden="true" />,
                  items: TOPIC_COLOR_OPTIONS.map((opt) => ({
                    id: opt.value || "none",
                    label: locale === "en-US" ? opt.enLabel : opt.label,
                    icon: (
                      <span
                        className={`topic-color-swatch${opt.value ? ` is-${opt.value}` : " is-none"}`}
                        aria-hidden="true"
                      />
                    ),
                    endContent:
                      currentColor === opt.value ? (
                        <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                      ) : undefined,
                    onClick: () => onChangeColor(node.item, opt.value),
                  })),
                },
                { type: "divider" as const },
                {
                  label: t("topics.fillPublishTopic"),
                  icon: <Send size={14} aria-hidden="true" />,
                  onClick: () => onFillPublishTopic(publishTopic),
                },
                {
                  label: t("topics.copyTopic"),
                  icon: <Copy size={14} aria-hidden="true" />,
                  onClick: () => onCopyTopic(filter),
                },
                { type: "divider" as const },
                {
                  label: t("topics.editSub"),
                  icon: <Pencil size={14} aria-hidden="true" />,
                  onClick: () => onEdit(node),
                },
                {
                  label: t("topics.deleteSub"),
                  icon: <Trash2 size={14} aria-hidden="true" />,
                  variant: "destructive",
                  onClick: () => onDelete(node),
                },
              ];
            }}
          />
        ) : null}
      </div>
    </aside>
  );
});
