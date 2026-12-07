import { ContextMenu, type ContextMenuOption } from "@astryxdesign/core/ContextMenu";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { TreeList, type TreeListItemData } from "@astryxdesign/core/TreeList";
import { Folder, FolderOpen, Search, type LucideIcon } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../lib/i18n";
import {
  computeTreeDrop,
  type TreeDropPosition,
  type TreeDropTarget,
  type TreeReorderPlan,
} from "../lib/treeOrder";

interface FolderItem {
  id: number;
  parentId: number;
  name: string;
  position: number;
}

interface LeafItem {
  id: number;
  folderId: number;
  position: number;
}

export type ExplorerNode<F, E> = { kind: "folder"; item: F } | { kind: "entry"; item: E };
export type ExplorerSelection = { kind: "folder" | "entry"; id: number };

type MenuTarget<F, E> = { kind: "node"; node: ExplorerNode<F, E> } | { kind: "empty" } | null;

interface ActiveDragState {
  dragKind: "folder" | "entry";
  dragId: number;
  dragTreeId: string;
  label: string;
  clientX: number;
  clientY: number;
  dropTreeId: string | null;
  dropPosition: TreeDropPosition | null;
  dropRoot: boolean;
  plan: TreeReorderPlan | null;
}

function groupByParent<T>(items: T[], parent: (item: T) => number) {
  const groups = new Map<number, T[]>();
  for (const item of items) {
    const id = parent(item);
    const siblings = groups.get(id);
    if (siblings) siblings.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

export function folderOptions(folders: FolderItem[], excludedId = 0, rootLabel = "Root") {
  const groups = groupByParent(folders, (folder) => folder.parentId);
  const options = [{ value: "0", label: rootLabel }];

  function visit(parent: number, path: string) {
    for (const folder of groups.get(parent) ?? []) {
      if (folder.id === excludedId) continue;
      const label = path ? `${path} / ${folder.name}` : folder.name;
      options.push({ value: String(folder.id), label });
      visit(folder.id, label);
    }
  }

  visit(0, "");
  return options;
}

export function ExplorerAction({
  label,
  icon: Icon,
  disabled = false,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip content={label} placement="below">
      <button
        type="button"
        className="explorer-action-btn"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
      >
        <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </Tooltip>
  );
}

export function ExplorerSearch({
  label,
  value,
  disabled = false,
  onChange,
  endAction,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  endAction?: ReactNode;
}) {
  return (
    <div className={endAction ? "explorer-search explorer-search-with-action" : "explorer-search"}>
      <div className="explorer-search-input">
        <TextInput
          label={label}
          isLabelHidden
          placeholder={label}
          size="sm"
          hasClear
          autoComplete="off"
          startIcon={<Search size={13} strokeWidth={1.6} aria-hidden="true" />}
          value={value}
          onChange={onChange}
          isDisabled={disabled}
        />
      </div>
      {endAction}
    </div>
  );
}

interface ExplorerTreeProps<F extends FolderItem, E extends LeafItem> {
  label: string;
  treeKey?: string;
  folders: F[];
  entries: E[];
  entryLabel: (entry: E) => string;
  entrySearch?: (entry: E) => string;
  entryIcon?: LucideIcon;
  entryTooltip?: (entry: E) => string | undefined;
  entryClassName?: (entry: E) => string | undefined;
  entryStartContent?: (entry: E) => ReactNode;
  entryEndContent?: (entry: E) => ReactNode;
  folderEndContent?: (folder: F) => ReactNode;
  folderClickMode?: "select" | "toggle";
  entryMonospace?: boolean | ((entry: E) => boolean);
  search: string;
  selection: ExplorerSelection | null;
  revealTarget?: { treeId: string; nonce: number } | null;
  collapsedFolderIds?: readonly number[];
  onToggleFolderExpanded?: (folderId: number, expanded: boolean) => void;
  onReorder?: (plan: TreeReorderPlan) => void;
  emptyLabel: string;
  isDisabled?: boolean;
  onSelect: (node: ExplorerNode<F, E>) => void;
  onDoubleClickEntry?: (entry: E) => void;
  actions: (node: ExplorerNode<F, E>) => ContextMenuOption[];
  emptyActions?: () => ContextMenuOption[];
}

export function ExplorerTree<F extends FolderItem, E extends LeafItem>({
  label,
  treeKey,
  folders,
  entries,
  entryLabel,
  entrySearch = entryLabel,
  entryIcon: EntryIcon,
  entryTooltip,
  entryClassName,
  entryStartContent,
  entryEndContent,
  folderEndContent,
  folderClickMode = "select",
  entryMonospace = false,
  search,
  selection,
  revealTarget,
  collapsedFolderIds = [],
  onToggleFolderExpanded,
  onReorder,
  emptyLabel,
  isDisabled = false,
  onSelect,
  onDoubleClickEntry,
  actions,
  emptyActions,
}: ExplorerTreeProps<F, E>) {
  const { t } = useI18n();
  const [menuTarget, setMenuTarget] = useState<MenuTarget<F, E>>(null);
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const suppressNextClickRef = useRef(false);
  const foldersRef = useRef(folders);
  const entriesRef = useRef(entries);
  const onReorderRef = useRef(onReorder);
  foldersRef.current = folders;
  entriesRef.current = entries;
  onReorderRef.current = onReorder;

  const query = search.trim().toLowerCase();
  const canDrag = Boolean(onReorder) && query === "" && !isDisabled;

  const collapsedSet = useMemo(() => new Set(collapsedFolderIds), [collapsedFolderIds]);

  const folderGroups = groupByParent(folders, (folder) => folder.parentId);
  const entryGroups = groupByParent(entries, (entry) => entry.folderId);
  const nodesById = new Map<string, ExplorerNode<F, E>>();

  useEffect(() => {
    if (!dragState) {
      document.body.classList.remove("is-tree-dragging");
      return;
    }
    document.body.classList.add("is-tree-dragging");
    return () => {
      document.body.classList.remove("is-tree-dragging");
    };
  }, [dragState]);

  useEffect(() => {
    if (!revealTarget) return;
    let flashTimer: number | undefined;
    let flashedRow: HTMLElement | null = null;
    const rafId = window.requestAnimationFrame(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const itemEl = Array.from(canvas.querySelectorAll<HTMLElement>("[data-tree-id]")).find(
        (el) => el.dataset.treeId === revealTarget.treeId,
      );
      if (!itemEl) return;
      const rowEl = itemEl.querySelector<HTMLElement>(".explorer-row") ?? itemEl;
      rowEl.scrollIntoView({ behavior: "smooth", block: "center" });
      itemEl.focus({ preventScroll: true });
      rowEl.classList.remove("is-locate-flash");
      void rowEl.offsetWidth;
      rowEl.classList.add("is-locate-flash");
      flashedRow = rowEl;
      flashTimer = window.setTimeout(() => {
        rowEl.classList.remove("is-locate-flash");
      }, 950);
    });
    return () => {
      window.cancelAnimationFrame(rafId);
      if (flashTimer !== undefined) window.clearTimeout(flashTimer);
      flashedRow?.classList.remove("is-locate-flash");
    };
  }, [revealTarget?.nonce, revealTarget?.treeId]);

  function row(node: ExplorerNode<F, E>, name: string): TreeListItemData {
    const { kind, item } = node;
    const id = `${kind}-${item.id}`;
    nodesById.set(id, node);

    const startContent =
      kind === "folder" ? (
        <Folder size={14} strokeWidth={1.6} className="explorer-row-icon" aria-hidden="true" />
      ) : entryStartContent ? (
        entryStartContent(item)
      ) : EntryIcon ? (
        <EntryIcon size={14} strokeWidth={1.6} className="explorer-row-icon" aria-hidden="true" />
      ) : null;

    const endContent =
      kind === "folder" ? folderEndContent?.(item) : entryEndContent?.(item);

    const tooltipText = kind === "entry" ? entryTooltip?.(item)?.trim() : undefined;
    const isMonospace =
      kind === "entry" &&
      (typeof entryMonospace === "function" ? entryMonospace(item) : entryMonospace);
    const textNode = (
      <Text maxLines={1} className={isMonospace ? "explorer-mono-label" : undefined}>
        {name}
      </Text>
    );

    const classes = ["explorer-row"];
    if (kind === "entry") {
      const custom = entryClassName?.(item);
      if (custom) classes.push(custom);
    }
    if (dragState?.dragTreeId === id) {
      classes.push("is-drag-source");
    }
    if (dragState?.dropTreeId === id && dragState.dropPosition) {
      classes.push(`is-drop-${dragState.dropPosition}`);
    }

    const isToggleFolder = kind === "folder" && folderClickMode === "toggle";

    return {
      id,
      label: tooltipText ? (
        <Tooltip content={tooltipText} placement="end">
          <span className="explorer-tooltip-label">{textNode}</span>
        </Tooltip>
      ) : (
        textNode
      ),
      startContent,
      endContent,
      className: classes.join(" "),
      isSelected: isToggleFolder ? false : selection?.kind === kind && selection.id === item.id,
      onClick: isToggleFolder
        ? undefined
        : () => {
            if (suppressNextClickRef.current) return;
            onSelect(node);
          },
    };
  }

  // Matching entries keep their full ancestor path in the filtered tree.
  function children(parent: number, includeAll: boolean): TreeListItemData[] {
    const result: TreeListItemData[] = [];
    for (const folder of folderGroups.get(parent) ?? []) {
      const matches = includeAll || folder.name.toLowerCase().includes(query);
      const nested = children(folder.id, matches);
      if (matches || nested.length > 0) {
        result.push({
          ...row({ kind: "folder", item: folder }, folder.name),
          children: nested,
          isExpanded: query !== "" ? true : !collapsedSet.has(folder.id),
        });
      }
    }
    for (const entry of entryGroups.get(parent) ?? []) {
      if (includeAll || entrySearch(entry).toLowerCase().includes(query)) {
        result.push(row({ kind: "entry", item: entry }, entryLabel(entry)));
      }
    }
    return result;
  }

  function nodeAt(target: EventTarget | null) {
    const rowElement = target instanceof Element ? target.closest<HTMLElement>("[data-tree-id]") : null;
    return { rowElement, node: nodesById.get(rowElement?.dataset.treeId ?? "") };
  }

  function handlePointerDownCapture(event: React.PointerEvent<HTMLDivElement>) {
    if (!canDrag || event.button !== 0) return;
    const targetEl = event.target instanceof Element ? event.target : null;
    if (!targetEl || targetEl.closest("button[aria-expanded]")) return;

    const { node } = nodeAt(event.target);
    if (!node) return;

    const dragKind = node.kind;
    const dragId = node.item.id;
    const dragTreeId = `${dragKind}-${dragId}`;
    const nodeLabel = dragKind === "folder" ? node.item.name : entryLabel(node.item);
    const startX = event.clientX;
    const startY = event.clientY;
    let started = false;
    let latestState: ActiveDragState | null = null;

    const updateHit = (clientX: number, clientY: number) => {
      const hitEl = document.elementFromPoint(clientX, clientY);
      const canvas = canvasRef.current;

      let target: TreeDropTarget | null = null;
      let position: TreeDropPosition = "inside";
      let dropTreeId: string | null = null;
      let dropRoot = false;

      if (hitEl && canvas?.contains(hitEl)) {
        const rowWrapper = hitEl.closest<HTMLElement>(".explorer-row");
        const treeItemEl = (rowWrapper ?? hitEl).closest<HTMLElement>("[data-tree-id]");
        const hitTreeId = treeItemEl?.dataset.treeId ?? "";

        if (rowWrapper && hitTreeId && (hitTreeId.startsWith("folder-") || hitTreeId.startsWith("entry-"))) {
          const isFolderTarget = hitTreeId.startsWith("folder-");
          const hitId = Number(hitTreeId.slice(hitTreeId.indexOf("-") + 1));
          const rect = rowWrapper.getBoundingClientRect();
          const relY = rect.height > 0 ? (clientY - rect.top) / rect.height : 0.5;

          if (isFolderTarget) {
            if (relY < 0.28) position = "before";
            else if (relY > 0.72) position = "after";
            else position = "inside";
          } else {
            position = relY < 0.5 ? "before" : "after";
          }

          target = { kind: isFolderTarget ? "folder" : "entry", id: hitId };
          dropTreeId = hitTreeId;
        } else {
          target = { kind: "root" };
          position = "inside";
          dropRoot = true;
        }
      }

      const plan =
        target !== null
          ? computeTreeDrop(
              foldersRef.current,
              entriesRef.current,
              { kind: dragKind, id: dragId },
              target,
              position,
            )
          : null;

      latestState = {
        dragKind,
        dragId,
        dragTreeId,
        label: nodeLabel,
        clientX,
        clientY,
        dropTreeId: plan && dropTreeId ? dropTreeId : null,
        dropPosition: plan && dropTreeId ? position : null,
        dropRoot: Boolean(plan && dropRoot),
        plan,
      };
      setDragState(latestState);
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
    };

    const onMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!started) {
        if (Math.hypot(dx, dy) < 5) return;
        started = true;
      }
      updateHit(moveEvent.clientX, moveEvent.clientY);
    };

    const finishDrag = (commit: boolean) => {
      cleanup();
      if (started) {
        suppressNextClickRef.current = true;
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 0);
      }
      const finalPlan = commit ? latestState?.plan : null;
      latestState = null;
      setDragState(null);
      if (finalPlan) {
        onReorderRef.current?.(finalPlan);
      }
    };

    const onUp = () => finishDrag(true);
    const onCancel = () => finishDrag(false);
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === "Escape") {
        keyEvent.preventDefault();
        finishDrag(false);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown);
  }

  function handleClickCapture(event: React.MouseEvent<HTMLDivElement>) {
    if (suppressNextClickRef.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (query === "" && onToggleFolderExpanded) {
      const targetEl = event.target instanceof Element ? event.target : null;
      const toggleBtn = targetEl?.closest<HTMLButtonElement>("button[aria-expanded]");
      if (toggleBtn) {
        const treeItem = toggleBtn.closest<HTMLElement>("[data-tree-id]");
        const treeId = treeItem?.dataset.treeId ?? "";
        if (treeId.startsWith("folder-")) {
          const folderId = Number(treeId.slice("folder-".length));
          if (Number.isFinite(folderId) && folderId > 0) {
            const wasExpanded = toggleBtn.getAttribute("aria-expanded") === "true";
            onToggleFolderExpanded(folderId, !wasExpanded);
          }
        }
        return;
      }

      if (folderClickMode === "toggle" && targetEl && !targetEl.closest("button, a, input, select, textarea")) {
        const rowWrapper = targetEl.closest<HTMLElement>(".explorer-row");
        const treeItem = rowWrapper?.closest<HTMLElement>("[data-tree-id]");
        const treeId = treeItem?.dataset.treeId ?? "";
        if (treeItem && treeId.startsWith("folder-") && treeItem.hasAttribute("aria-expanded")) {
          const folderId = Number(treeId.slice("folder-".length));
          if (Number.isFinite(folderId) && folderId > 0) {
            const wasExpanded = treeItem.getAttribute("aria-expanded") === "true";
            onToggleFolderExpanded(folderId, !wasExpanded);
          }
        }
      }
    }
  }

  const items = children(0, query === "");
  const fallbackEmptyItems = emptyActions ? emptyActions() : [];
  const menuItems =
    menuTarget?.kind === "node"
      ? actions(menuTarget.node)
      : menuTarget?.kind === "empty"
        ? fallbackEmptyItems
        : fallbackEmptyItems;

  return (
    <ContextMenu
      label={t("common.actionsSuffix", { label })}
      className="explorer-context-menu"
      triggerAs="div"
      size="sm"
      menuWidth={168}
      isDisabled={isDisabled}
      items={menuItems}
      onContextMenuCapture={(event) => {
        if (isDisabled) return;
        const { rowElement, node } = nodeAt(event.target);
        if (node) {
          rowElement?.focus({ preventScroll: true });
          setMenuTarget({ kind: "node", node });
          return;
        }
        const emptyList = emptyActions ? emptyActions() : [];
        if (emptyList.length > 0) {
          setMenuTarget({ kind: "empty" });
          return;
        }
        event.preventDefault();
        event.stopPropagation();
      }}
      onTouchStartCapture={(event) => {
        if (isDisabled) return;
        const { node } = nodeAt(event.target);
        if (node) setMenuTarget({ kind: "node", node });
        else if (emptyActions) setMenuTarget({ kind: "empty" });
        else setMenuTarget(null);
      }}
    >
        <div
        ref={canvasRef}
        className={`explorer-context-canvas${dragState?.dropRoot ? " is-drop-root" : ""}`}
        onPointerDownCapture={handlePointerDownCapture}
        onClickCapture={handleClickCapture}
        onDoubleClick={(event) => {
          if (isDisabled || !onDoubleClickEntry) return;
          const targetEl = event.target instanceof Element ? event.target : null;
          if (targetEl?.closest("button[aria-expanded]")) return;
          const { node } = nodeAt(event.target);
          if (node?.kind === "entry") {
            onDoubleClickEntry(node.item);
          }
        }}
      >
        {items.length === 0 ? (
          <div className="sidebar-empty" role="status">
            {query ? <Search size={16} aria-hidden="true" /> : <FolderOpen size={16} aria-hidden="true" />}
            <p>{query ? t("common.noMatches") : emptyLabel}</p>
          </div>
        ) : (
          <TreeList
            key={`${treeKey ?? "tree"}:${query}`}
            aria-label={label}
            items={items}
            density="compact"
            variant="lineGuides"
          />
        )}
      </div>

      {dragState ? (
        <div
          className="tree-drag-ghost"
          style={{ left: dragState.clientX + 12, top: dragState.clientY + 12 }}
          aria-hidden="true"
        >
          <span>{dragState.label}</span>
        </div>
      ) : null}
    </ContextMenu>
  );
}
