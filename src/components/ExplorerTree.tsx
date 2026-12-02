import { Button } from "@astryxdesign/core/Button";
import { ContextMenu, type ContextMenuOption } from "@astryxdesign/core/ContextMenu";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { TreeList, type TreeListItemData } from "@astryxdesign/core/TreeList";
import { Folder, FolderOpen, Search, type LucideIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

interface FolderItem {
  id: number;
  parentId: number;
  name: string;
}

interface LeafItem {
  id: number;
  folderId: number;
}

export type ExplorerNode<F, E> = { kind: "folder"; item: F } | { kind: "entry"; item: E };
export type ExplorerSelection = { kind: "folder" | "entry"; id: number };

type MenuTarget<F, E> = { kind: "node"; node: ExplorerNode<F, E> } | { kind: "empty" } | null;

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

export function folderOptions(folders: FolderItem[], excludedId = 0) {
  const groups = groupByParent(folders, (folder) => folder.parentId);
  const options = [{ value: "0", label: "根目录" }];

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
      <Button
        label={label}
        icon={<Icon size={14} strokeWidth={1.75} aria-hidden="true" />}
        variant="ghost"
        size="sm"
        isIconOnly
        isDisabled={disabled}
        onClick={onClick}
      />
    </Tooltip>
  );
}

export function ExplorerSearch({
  label,
  value,
  disabled = false,
  onChange,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="explorer-search">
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
  );
}

interface ExplorerTreeProps<F extends FolderItem, E extends LeafItem> {
  label: string;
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
  entryMonospace?: boolean;
  search: string;
  selection: ExplorerSelection | null;
  emptyLabel: string;
  isDisabled?: boolean;
  onSelect: (node: ExplorerNode<F, E>) => void;
  actions: (node: ExplorerNode<F, E>) => ContextMenuOption[];
  emptyActions?: () => ContextMenuOption[];
}

export function ExplorerTree<F extends FolderItem, E extends LeafItem>({
  label,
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
  entryMonospace = false,
  search,
  selection,
  emptyLabel,
  isDisabled = false,
  onSelect,
  actions,
  emptyActions,
}: ExplorerTreeProps<F, E>) {
  const [menuTarget, setMenuTarget] = useState<MenuTarget<F, E>>(null);
  const query = search.trim().toLowerCase();
  const folderGroups = groupByParent(folders, (folder) => folder.parentId);
  const entryGroups = groupByParent(entries, (entry) => entry.folderId);
  const nodesById = new Map<string, ExplorerNode<F, E>>();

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
    const textNode = (
      <Text maxLines={1} className={kind === "entry" && entryMonospace ? "explorer-mono-label" : undefined}>
        {name}
      </Text>
    );

    const extraClass = kind === "entry" ? entryClassName?.(item) : undefined;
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
      className: extraClass ? `explorer-row ${extraClass}` : "explorer-row",
      isSelected: selection?.kind === kind && selection.id === item.id,
      onClick: () => onSelect(node),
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
          isExpanded: true,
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

  function nodeAt(target: EventTarget) {
    const rowElement = target instanceof Element ? target.closest<HTMLElement>("[data-tree-id]") : null;
    return { rowElement, node: nodesById.get(rowElement?.dataset.treeId ?? "") };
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
      label={`${label}操作`}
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
      <div className="explorer-context-canvas">
        {items.length === 0 ? (
          <div className="sidebar-empty" role="status">
            {query ? <Search size={16} aria-hidden="true" /> : <FolderOpen size={16} aria-hidden="true" />}
            <p>{query ? "未找到匹配项" : emptyLabel}</p>
          </div>
        ) : (
          <TreeList key={query} aria-label={label} items={items} density="compact" variant="lineGuides" />
        )}
      </div>
    </ContextMenu>
  );
}
