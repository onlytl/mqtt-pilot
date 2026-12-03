export interface OrderableFolder {
  id: number;
  parentId: number;
  position: number;
}

export interface OrderableEntry {
  id: number;
  folderId: number;
  position: number;
}

export type TreeDropPosition = "before" | "after" | "inside";

export type TreeDropTarget =
  | { kind: "folder" | "entry"; id: number }
  | { kind: "root" };

export interface TreeReorderPlan {
  kind: "folder" | "entry";
  id: number;
  targetParentId: number;
  orderedIds: number[];
}

/**
 * Checks whether `candidateId` is `ancestorId` itself or a nested descendant of `ancestorId`.
 */
export function isDescendantFolder<F extends { id: number; parentId: number }>(
  folders: readonly F[],
  ancestorId: number,
  candidateId: number,
): boolean {
  if (ancestorId <= 0 || candidateId <= 0) return false;
  if (ancestorId === candidateId) return true;

  const byId = new Map<number, F>();
  for (const folder of folders) {
    byId.set(folder.id, folder);
  }

  const visited = new Set<number>();
  let cursor = candidateId;
  while (cursor > 0 && !visited.has(cursor)) {
    visited.add(cursor);
    const node = byId.get(cursor);
    if (!node) break;
    if (node.parentId === ancestorId) return true;
    cursor = node.parentId;
  }
  return false;
}

/**
 * Computes a validated move + sibling ordering plan for a tree drag-and-drop gesture.
 * Returns `null` if the drop is invalid (cycle/self-drop) or produces no state change.
 */
export function computeTreeDrop<F extends OrderableFolder, E extends OrderableEntry>(
  folders: readonly F[],
  entries: readonly E[],
  dragNode: { kind: "folder" | "entry"; id: number },
  target: TreeDropTarget,
  position: TreeDropPosition,
): TreeReorderPlan | null {
  if (target.kind !== "root" && target.kind === dragNode.kind && target.id === dragNode.id) {
    return null;
  }

  let currentParentId = 0;
  if (dragNode.kind === "folder") {
    const dragged = folders.find((f) => f.id === dragNode.id);
    if (!dragged) return null;
    currentParentId = dragged.parentId;
  } else {
    const dragged = entries.find((e) => e.id === dragNode.id);
    if (!dragged) return null;
    currentParentId = dragged.folderId;
  }

  let targetParentId = 0;
  let anchorSiblingId: number | null = null;
  let insertAfterAnchor = false;
  let insertAtStart = false;

  if (target.kind === "root") {
    targetParentId = 0;
  } else if (target.kind === "folder") {
    const targetFolder = folders.find((f) => f.id === target.id);
    if (!targetFolder) return null;

    if (position === "inside") {
      targetParentId = targetFolder.id;
    } else if (dragNode.kind === "folder") {
      targetParentId = targetFolder.parentId;
      anchorSiblingId = targetFolder.id;
      insertAfterAnchor = position === "after";
    } else {
      // Entry dropped before/after a folder enters that folder's parent at start of entries.
      targetParentId = targetFolder.parentId;
      insertAtStart = true;
    }
  } else {
    const targetEntry = entries.find((e) => e.id === target.id);
    if (!targetEntry) return null;

    if (dragNode.kind === "entry") {
      targetParentId = targetEntry.folderId;
      anchorSiblingId = targetEntry.id;
      insertAfterAnchor = position === "after";
    } else {
      // Folder dropped onto an entry is placed at the end of folders inside that entry's parent.
      targetParentId = targetEntry.folderId;
    }
  }

  if (
    dragNode.kind === "folder" &&
    (targetParentId === dragNode.id || isDescendantFolder(folders, dragNode.id, targetParentId))
  ) {
    return null;
  }

  const existingOrderedIds =
    dragNode.kind === "folder"
      ? folders.filter((f) => f.parentId === targetParentId).map((f) => f.id)
      : entries.filter((e) => e.folderId === targetParentId).map((e) => e.id);

  const siblingsWithoutDragged = existingOrderedIds.filter((id) => id !== dragNode.id);
  let insertIndex = siblingsWithoutDragged.length;

  if (insertAtStart) {
    insertIndex = 0;
  } else if (anchorSiblingId !== null) {
    const anchorIndex = siblingsWithoutDragged.indexOf(anchorSiblingId);
    if (anchorIndex !== -1) {
      insertIndex = insertAfterAnchor ? anchorIndex + 1 : anchorIndex;
    }
  }

  const orderedIds = [
    ...siblingsWithoutDragged.slice(0, insertIndex),
    dragNode.id,
    ...siblingsWithoutDragged.slice(insertIndex),
  ];

  const isNoop =
    targetParentId === currentParentId &&
    orderedIds.length === existingOrderedIds.length &&
    orderedIds.every((id, index) => id === existingOrderedIds[index]);

  if (isNoop) {
    return null;
  }

  return {
    kind: dragNode.kind,
    id: dragNode.id,
    targetParentId,
    orderedIds,
  };
}

/**
 * Optimistically applies a validated `TreeReorderPlan` to in-memory folder and entry slices.
 */
export function applyLocalTreeReorder<F extends OrderableFolder, E extends OrderableEntry>(
  folders: readonly F[],
  entries: readonly E[],
  plan: TreeReorderPlan,
): { folders: F[]; entries: E[] } {
  const rankMap = new Map<number, number>();
  plan.orderedIds.forEach((id, idx) => rankMap.set(id, idx));

  if (plan.kind === "folder") {
    const updated = folders.map((item) => {
      if (item.id === plan.id) {
        return {
          ...item,
          parentId: plan.targetParentId,
          position: rankMap.get(item.id) ?? item.position,
        };
      }
      if (item.parentId === plan.targetParentId && rankMap.has(item.id)) {
        return { ...item, position: rankMap.get(item.id)! };
      }
      return item;
    });
    updated.sort((a, b) => a.position - b.position);
    return { folders: updated, entries: [...entries] };
  }

  const updated = entries.map((item) => {
    if (item.id === plan.id) {
      return {
        ...item,
        folderId: plan.targetParentId,
        position: rankMap.get(item.id) ?? item.position,
      };
    }
    if (item.folderId === plan.targetParentId && rankMap.has(item.id)) {
      return { ...item, position: rankMap.get(item.id)! };
    }
    return item;
  });
  updated.sort((a, b) => a.position - b.position);
  return { folders: [...folders], entries: updated };
}
