import type {
  PublishTemplate,
  TemplateCatalog,
  TemplateFolder,
  TemplateImportResult,
} from "../mygo";
import { normalizeMqtt5Properties } from "./mqtt5Props";
import type { MqttMessageProperties } from "./types";

export const EMPTY_TEMPLATE_CATALOG: TemplateCatalog = {
  folders: [],
  templates: [],
};

export interface TemplateFolderOption {
  value: string;
  label: string;
}

export function collectDescendantTemplateFolderIds(
  folders: TemplateFolder[],
  rootFolderId: number,
): Set<number> {
  const result = new Set<number>();
  if (rootFolderId <= 0) return result;
  const childrenByParent = new Map<number, number[]>();
  for (const folder of folders) {
    const list = childrenByParent.get(folder.parentId) ?? [];
    list.push(folder.id);
    childrenByParent.set(folder.parentId, list);
  }
  const stack = [rootFolderId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (result.has(id)) continue;
    result.add(id);
    for (const childId of childrenByParent.get(id) ?? []) {
      if (!result.has(childId)) {
        stack.push(childId);
      }
    }
  }
  return result;
}

export function collectFolderTemplateIds(
  folders: TemplateFolder[],
  templates: PublishTemplate[],
  folderId: number,
): number[] {
  const allowed = collectDescendantTemplateFolderIds(folders, folderId);
  if (allowed.size === 0) return [];
  return templates.filter((tpl) => allowed.has(tpl.folderId)).map((tpl) => tpl.id);
}

export function buildTemplateFolderOptions(
  folders: TemplateFolder[],
  excludeFolderId: number,
  rootLabel: string,
): TemplateFolderOption[] {
  const excluded = excludeFolderId > 0
    ? collectDescendantTemplateFolderIds(folders, excludeFolderId)
    : new Set<number>();

  const byParent = new Map<number, TemplateFolder[]>();
  for (const folder of folders) {
    if (excluded.has(folder.id)) continue;
    const parentId = excluded.has(folder.parentId) ? 0 : folder.parentId;
    const list = byParent.get(parentId) ?? [];
    list.push(folder);
    byParent.set(parentId, list);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name) || a.id - b.id);
  }

  const options: TemplateFolderOption[] = [{ value: "0", label: rootLabel }];
  const visited = new Set<number>();

  function walk(parentId: number, prefix: string) {
    const children = byParent.get(parentId) ?? [];
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      const label = prefix ? `${prefix} / ${child.name}` : child.name;
      options.push({ value: String(child.id), label });
      walk(child.id, label);
    }
  }

  walk(0, "");
  return options;
}

export function exportTemplateBundlePreview(
  catalog: TemplateCatalog,
  templateIDs: number[],
): string {
  const filterSet = new Set(templateIDs.filter((id) => id > 0));
  let exportedFolders = catalog.folders;
  let exportedTemplates = catalog.templates;

  if (filterSet.size > 0) {
    const folderById = new Map(catalog.folders.map((f) => [f.id, f]));
    const neededFolderIds = new Set<number>();
    exportedTemplates = [];
    for (const tpl of catalog.templates) {
      if (!filterSet.has(tpl.id)) continue;
      exportedTemplates.push(tpl);
      let curr = tpl.folderId;
      while (curr > 0 && !neededFolderIds.has(curr)) {
        neededFolderIds.add(curr);
        const parent = folderById.get(curr);
        if (!parent) break;
        curr = parent.parentId;
      }
    }
    exportedFolders = catalog.folders.filter((f) => neededFolderIds.has(f.id));
  }

  return JSON.stringify(
    {
      kind: "mqtt-pilot-templates",
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      folders: exportedFolders,
      templates: exportedTemplates,
    },
    null,
    2,
  );
}

function findOrCreateFolderSegmentPreview(
  folders: TemplateFolder[],
  parentId: number,
  name: string,
  nextId: () => number,
): { folderId: number; created: number } {
  const trimmed = name.trim();
  const existing = folders.find(
    (f) => f.parentId === parentId && f.name.trim().toLowerCase() === trimmed.toLowerCase(),
  );
  if (existing) {
    return { folderId: existing.id, created: 0 };
  }
  const siblings = folders.filter((f) => f.parentId === parentId);
  const maxPos = siblings.reduce((max, item) => Math.max(max, item.position), -1);
  const createdFolder: TemplateFolder = {
    id: nextId(),
    parentId,
    name: trimmed,
    position: maxPos + 1,
  };
  folders.push(createdFolder);
  return { folderId: createdFolder.id, created: 1 };
}

export function importTemplateBundlePreview(
  catalog: TemplateCatalog,
  targetFolderId: number,
  rawJSON: string,
  nextId: () => number,
): { catalog: TemplateCatalog; result: TemplateImportResult } {
  const trimmed = rawJSON.trim();
  if (!trimmed) {
    throw new Error("导入文件内容为空");
  }

  let rawFolders: Partial<TemplateFolder>[] = [];
  let rawTemplates: Partial<PublishTemplate>[] = [];

  if (trimmed.startsWith("[")) {
    rawTemplates = JSON.parse(trimmed) as Partial<PublishTemplate>[];
  } else {
    const parsed = JSON.parse(trimmed) as {
      schemaVersion?: number;
      folders?: Partial<TemplateFolder>[];
      templates?: Partial<PublishTemplate>[];
      templateFolders?: Partial<TemplateFolder>[];
      publishTemplates?: Partial<PublishTemplate>[];
    };
    if (parsed.schemaVersion && parsed.schemaVersion !== 1) {
      throw new Error(`Unsupported schemaVersion: ${parsed.schemaVersion}`);
    }
    rawFolders = parsed.folders?.length
      ? parsed.folders
      : (parsed.templateFolders ?? []);
    rawTemplates = parsed.templates?.length
      ? parsed.templates
      : (parsed.publishTemplates ?? []);
  }

  const nextFolders = [...catalog.folders];
  const folderMap = new Map<number, number>();
  let createdFolders = 0;

  let pending = [...rawFolders];
  while (pending.length > 0) {
    let progressed = false;
    const deferred: Partial<TemplateFolder>[] = [];
    for (const f of pending) {
      const name = (f.name ?? "").trim();
      if (!name) continue;
      let destParentId = targetFolderId;
      if (f.parentId && f.parentId > 0) {
        const mapped = folderMap.get(f.parentId);
        if (mapped === undefined) {
          deferred.push(f);
          continue;
        }
        destParentId = mapped;
      }
      const { folderId, created } = findOrCreateFolderSegmentPreview(
        nextFolders,
        destParentId,
        name,
        nextId,
      );
      if (f.id && f.id > 0) {
        folderMap.set(f.id, folderId);
      }
      createdFolders += created;
      progressed = true;
    }
    if (!progressed) {
      for (const f of deferred) {
        const name = (f.name ?? "").trim();
        if (!name) continue;
        const { folderId, created } = findOrCreateFolderSegmentPreview(
          nextFolders,
          targetFolderId,
          name,
          nextId,
        );
        if (f.id && f.id > 0) {
          folderMap.set(f.id, folderId);
        }
        createdFolders += created;
      }
      break;
    }
    pending = deferred;
  }

  const nextTemplates = [...catalog.templates];
  let importedTemplates = 0;
  const now = Date.now();
  for (const tpl of rawTemplates) {
    const name = (tpl.name ?? "").trim();
    const topic = (tpl.topic ?? "").trim();
    if (!name || !topic) continue;
    const destFolderId =
      tpl.folderId && tpl.folderId > 0
        ? (folderMap.get(tpl.folderId) ?? targetFolderId)
        : targetFolderId;
    const siblings = nextTemplates.filter((item) => item.folderId === destFolderId);
    const maxPos = siblings.reduce((max, item) => Math.max(max, item.position), -1);
    nextTemplates.push({
      id: nextId(),
      folderId: destFolderId,
      name,
      topic,
      payload: tpl.payload ?? "",
      qos: tpl.qos === 1 || tpl.qos === 2 ? tpl.qos : 0,
      retained: Boolean(tpl.retained),
      format: tpl.format === "plaintext" ? "plaintext" : "json",
      properties: normalizeMqtt5Properties(tpl.properties as MqttMessageProperties | undefined),
      position: maxPos + 1,
      updatedAt: tpl.updatedAt && tpl.updatedAt > 0 ? tpl.updatedAt : now,
    });
    importedTemplates += 1;
  }

  return {
    catalog: { folders: nextFolders, templates: nextTemplates },
    result: { folders: createdFolders, templates: importedTemplates },
  };
}
