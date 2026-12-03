import { Button } from "@astryxdesign/core/Button";
import { ContextMenu } from "@astryxdesign/core/ContextMenu";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  ArrowLeftRight,
  Columns2,
  PanelRightClose,
  Rows2,
  Timer,
  X,
} from "lucide-react";
import { memo, useMemo } from "react";
import { useI18n } from "../lib/i18n";
import type { ConnectionStatus } from "../lib/types";
import type { PaneSlot, SplitOrientation } from "../lib/workspaceTabs";
import type { Connection } from "../mygo";

interface SessionTabBarProps {
  connections: readonly Connection[];
  openTabIds: readonly number[];
  primaryTabId: number | null;
  secondaryTabId: number | null;
  splitOpen: boolean;
  splitOrientation: SplitOrientation;
  focusedPane: PaneSlot;
  connectionStates: Record<number, ConnectionStatus>;
  scheduledConnIds: ReadonlySet<number>;
  onSelectTab: (connId: number) => void;
  onCloseTab: (connId: number) => void;
  onCloseOtherTabs: (connId: number) => void;
  onCloseAllTabs: () => void;
  onOpenInSplit: (connId: number) => void;
  onToggleSplit: () => void;
  onToggleSplitOrientation: () => void;
  onSwapPanes: () => void;
}

export const SessionTabBar = memo(function SessionTabBar({
  connections,
  openTabIds,
  primaryTabId,
  secondaryTabId,
  splitOpen,
  splitOrientation,
  focusedPane,
  connectionStates,
  scheduledConnIds,
  onSelectTab,
  onCloseTab,
  onCloseOtherTabs,
  onCloseAllTabs,
  onOpenInSplit,
  onToggleSplit,
  onToggleSplitOrientation,
  onSwapPanes,
}: SessionTabBarProps) {
  const { t } = useI18n();

  const connectionMap = useMemo(() => {
    const map = new Map<number, Connection>();
    for (const c of connections) {
      map.set(c.id, c);
    }
    return map;
  }, [connections]);

  const focusedId =
    splitOpen && focusedPane === "secondary" ? (secondaryTabId ?? primaryTabId) : primaryTabId;

  return (
    <div className="session-tabbar" role="region" aria-label={t("tabs.barAria")}>
      <div className="session-tabbar-list" role="tablist">
        {openTabIds.length === 0 ? (
          <span className="session-tabbar-empty">{t("tabs.emptyPrompt")}</span>
        ) : (
          openTabIds.map((connId) => {
            const conn = connectionMap.get(connId);
            if (!conn) return null;
            const status = connectionStates[connId] ?? "disconnected";
            const dotVariant =
              status === "connected" ? "success" : status === "connecting" ? "warning" : "neutral";
            const isFocused = focusedId === connId;
            const inPrimary = primaryTabId === connId;
            const inSecondary = splitOpen && secondaryTabId === connId;
            const isSplitVisible = splitOpen && (inPrimary || inSecondary) && !isFocused;
            const paneBadge = splitOpen
              ? inPrimary && inSecondary
                ? "1·2"
                : inPrimary
                  ? "1"
                  : inSecondary
                    ? "2"
                    : null
              : null;

            return (
              <ContextMenu
                key={connId}
                label={conn.name}
                triggerAs="div"
                size="sm"
                menuWidth={172}
                items={[
                  {
                    label: t("tabs.openInSplit"),
                    icon: <Columns2 size={14} aria-hidden="true" />,
                    onClick: () => onOpenInSplit(connId),
                  },
                  { type: "divider" },
                  {
                    label: t("tabs.closeTab"),
                    icon: <X size={14} aria-hidden="true" />,
                    onClick: () => onCloseTab(connId),
                  },
                  {
                    label: t("tabs.closeOtherTabs"),
                    isDisabled: openTabIds.length <= 1,
                    onClick: () => onCloseOtherTabs(connId),
                  },
                  {
                    label: t("tabs.closeAllTabs"),
                    variant: "destructive",
                    onClick: onCloseAllTabs,
                  },
                ]}
              >
                <div
                  role="tab"
                  aria-selected={isFocused}
                  className={`session-tab${isFocused ? " is-active" : ""}${isSplitVisible ? " is-split-visible" : ""}`}
                  onAuxClick={(event) => {
                    if (event.button === 1) {
                      event.preventDefault();
                      onCloseTab(connId);
                    }
                  }}
                >
                  <button
                    type="button"
                    className="session-tab-trigger"
                    title={`${conn.name} (${conn.brokerUrl}:${conn.port})`}
                    onClick={() => onSelectTab(connId)}
                  >
                    <StatusDot
                      variant={dotVariant}
                      label={conn.name}
                      isPulsing={status === "connecting"}
                    />
                    <span className="session-tab-name">{conn.name}</span>
                    {scheduledConnIds.has(connId) ? (
                      <Timer size={10} strokeWidth={2} className="session-tab-timer" aria-hidden="true" />
                    ) : null}
                    {paneBadge ? <span className="session-tab-pane-badge">{paneBadge}</span> : null}
                  </button>
                  <button
                    type="button"
                    className="session-tab-close"
                    aria-label={t("tabs.closeTab")}
                    title={t("tabs.closeTab")}
                    onClick={(event) => {
                      event.stopPropagation();
                      onCloseTab(connId);
                    }}
                  >
                    <X size={11} strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>
              </ContextMenu>
            );
          })
        )}
      </div>

      <div className="session-tabbar-actions">
        {splitOpen ? (
          <>
            <Tooltip
              content={
                splitOrientation === "horizontal"
                  ? t("tabs.splitVertical")
                  : t("tabs.splitHorizontal")
              }
              placement="below"
            >
              <Button
                label={
                  splitOrientation === "horizontal"
                    ? t("tabs.splitVertical")
                    : t("tabs.splitHorizontal")
                }
                icon={
                  splitOrientation === "horizontal" ? (
                    <Rows2 size={14} strokeWidth={1.7} aria-hidden="true" />
                  ) : (
                    <Columns2 size={14} strokeWidth={1.7} aria-hidden="true" />
                  )
                }
                variant="ghost"
                size="sm"
                isIconOnly
                onClick={onToggleSplitOrientation}
              />
            </Tooltip>

            <Tooltip content={t("tabs.swapPanes")} placement="below">
              <Button
                label={t("tabs.swapPanes")}
                icon={<ArrowLeftRight size={13} strokeWidth={1.75} aria-hidden="true" />}
                variant="ghost"
                size="sm"
                isIconOnly
                onClick={onSwapPanes}
              />
            </Tooltip>

            <Tooltip content={t("tabs.closeSplit")} placement="below">
              <Button
                label={t("tabs.closeSplit")}
                icon={<PanelRightClose size={14} strokeWidth={1.7} aria-hidden="true" />}
                variant="ghost"
                size="sm"
                isIconOnly
                onClick={onToggleSplit}
              />
            </Tooltip>
          </>
        ) : (
          <Tooltip content={t("tabs.openSplit")} placement="below">
            <Button
              label={t("tabs.openSplit")}
              icon={<Columns2 size={14} strokeWidth={1.7} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              isIconOnly
              isDisabled={openTabIds.length === 0}
              onClick={onToggleSplit}
            />
          </Tooltip>
        )}
      </div>
    </div>
  );
});
