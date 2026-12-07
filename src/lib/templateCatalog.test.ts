import { describe, expect, test } from "bun:test";
import type { PublishTemplate, TemplateCatalog, TemplateFolder } from "../mygo";
import { applyLocalTreeReorder, computeTreeDrop } from "./treeOrder";
import {
  buildTemplateFolderOptions,
  collectFolderTemplateIds,
  exportTemplateBundlePreview,
  importTemplateBundlePreview,
} from "./templateCatalog";

const sampleFolders: TemplateFolder[] = [
  { id: 1, parentId: 0, name: "Line A", position: 0 },
  { id: 2, parentId: 1, name: "Telemetry", position: 0 },
  { id: 3, parentId: 0, name: "Commands", position: 1 },
];

const sampleTemplates: PublishTemplate[] = [
  {
    id: 101,
    folderId: 2,
    name: "Temperature Frame",
    topic: "line-a/temp",
    payload: `{"v":24}`,
    qos: 1,
    retained: false,
    format: "json",
    properties: { responseTopic: "line-a/ack", userProperties: [{ key: "unit", value: "C" }] },
    position: 0,
    updatedAt: 300,
  },
  {
    id: 102,
    folderId: 3,
    name: "Restart Command",
    topic: "line-a/cmd/restart",
    payload: "RESTART",
    qos: 0,
    retained: false,
    format: "plaintext",
    position: 0,
    updatedAt: 200,
  },
  {
    id: 103,
    folderId: 0,
    name: "Root Healthcheck",
    topic: "health",
    payload: "{}",
    qos: 0,
    retained: false,
    format: "json",
    position: 0,
    updatedAt: 100,
  },
];

describe("templateCatalog helpers", () => {
  test("buildTemplateFolderOptions excludes self and descendant folders", () => {
    const allOpts = buildTemplateFolderOptions(sampleFolders, 0, "Root");
    expect(allOpts.map((o) => o.label)).toEqual([
      "Root",
      "Line A",
      "Line A / Telemetry",
      "Commands",
    ]);

    const filteredOpts = buildTemplateFolderOptions(sampleFolders, 1, "Root");
    expect(filteredOpts.map((o) => o.label)).toEqual(["Root", "Commands"]);
  });

  test("collectFolderTemplateIds collects nested descendants", () => {
    expect(collectFolderTemplateIds(sampleFolders, sampleTemplates, 1)).toEqual([101]);
    expect(collectFolderTemplateIds(sampleFolders, sampleTemplates, 3)).toEqual([102]);
  });

  test("drag reorder plan works with TemplateFolder and PublishTemplate", () => {
    const plan = computeTreeDrop(
      sampleFolders,
      sampleTemplates,
      { kind: "entry", id: 103 },
      { kind: "folder", id: 3 },
      "inside",
    );
    expect(plan).not.toBeNull();
    const reordered = applyLocalTreeReorder(sampleFolders, sampleTemplates, plan!);
    const moved = reordered.entries.find((t) => t.id === 103);
    expect(moved?.folderId).toBe(3);
  });

  test("exportTemplateBundlePreview and importTemplateBundlePreview round-trip subsets and arrays", () => {
    const srcCatalog: TemplateCatalog = { folders: sampleFolders, templates: sampleTemplates };
    const subsetJson = exportTemplateBundlePreview(srcCatalog, [101]);
    const parsed = JSON.parse(subsetJson) as { folders: TemplateFolder[]; templates: PublishTemplate[] };
    expect(parsed.folders.map((f) => f.id)).toEqual([1, 2]);
    expect(parsed.templates.map((t) => t.id)).toEqual([101]);

    let seq = 500;
    const { catalog: importedCat, result } = importTemplateBundlePreview(
      { folders: [], templates: [] },
      0,
      subsetJson,
      () => ++seq,
    );
    expect(result).toEqual({ folders: 2, templates: 1 });
    expect(importedCat.folders).toHaveLength(2);
    expect(importedCat.templates[0]?.properties?.responseTopic).toBe("line-a/ack");

    const arrImport = importTemplateBundlePreview(
      importedCat,
      importedCat.folders[0]!.id,
      JSON.stringify([{ name: "Quick", topic: "q/t", payload: "hi", qos: 1, format: "plaintext" }]),
      () => ++seq,
    );
    expect(arrImport.result).toEqual({ folders: 0, templates: 1 });
    expect(arrImport.catalog.templates[1]?.folderId).toBe(importedCat.folders[0]!.id);
  });
});
