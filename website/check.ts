import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "dist");
const prefix = (process.env.PAGES_BASE_PATH ?? "/mqtt-pilot").replace(/\/+$/, "");
const locales = ["zh-CN", "en"] as const;
const routes = ["", "download/", "docs/", "changelog/", "search/", "faq/", "tutorials/"];
const mandatoryFaqIds = ["install", "broker-discovery", "connection-auth-tls", "no-messages", "time-and-export", "backup-privacy"];
const examples = {
  "scheduled-publish": ["subscribe", "topic", "payloadTemplate", "intervalMs", "count"],
  "request-auto-reply": ["subscribe", "triggerTopicFilter", "matchMode", "replyTopic", "requestPayload", "replyPayload"],
  "batch-simulation": ["subscribe", "deviceCount", "clientIdPrefix", "topicTemplate", "payloadTemplate", "intervalMs", "messagesPerDevice", "rampUpMs"],
} as const;
const mandatoryTutorialIds = Object.keys(examples);
const mandatoryDocIds = ["quickstart", "connections", "messages", "publishing", "automation", "backups", "support"];
const errors: string[] = [];
const check = (condition: unknown, issue: string) => {
  if (!condition) errors.push(issue);
};
type Tag = { name: string; attrs: Map<string, string> };
type Page = { file: string; route: string; tags: Tag[]; ids: Set<string> };

const entities: Record<string, string> = {
  amp: "&", quot: '"', apos: "'", lt: "<", gt: ">",
};
function unescape(s: string) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (full, key: string) => {
    if (!key.startsWith("#")) return entities[key.toLowerCase()] ?? full;
    const num = key[1]?.toLowerCase() === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return num >= 0 && num <= 0x10ffff ? String.fromCodePoint(num) : full;
  });
}

function parseTags(html: string): Tag[] {
  // Exclude raw-text contents but keep their opening tags (particularly script src).
  const body = html.replace(/<!--[\s\S]*?-->/g, "")
    .replace(/(<(?:script|style)\b(?:"[^"]*"|'[^']*'|[^'">])*>)[\s\S]*?<\/(?:script|style)\s*>/gi, "$1");
  return [...body.matchAll(/<([a-z][\w:-]*)(\s(?:"[^"]*"|'[^']*'|[^'">])*)?\s*\/?>/gi)].map((tag) => ({
    name: tag[1].toLowerCase(),
    attrs: new Map([...(tag[2] ?? "").matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)]
      .map((attr) => [attr[1].toLowerCase(), unescape(attr[2] ?? attr[3] ?? attr[4] ?? "")])),
  }));
}

async function walk(dir = ""): Promise<string[]> {
  const entries = await readdir(join(root, dir), { withFileTypes: true });
  return (await Promise.all(entries.map((entry) => {
    const file = dir + entry.name;
    return entry.isDirectory() ? walk(file + "/") : [file];
  }))).flat();
}

const files = new Set(await walk());
for (const asset of ["site.css", "site.js", "demo.css", "demo.js", "download.js", "search.js"]) {
  const file = "assets/" + asset;
  check(files.has(file) && (await stat(join(root, file))).size > 0, "Missing or empty " + file);
}
const pages = new Map<string, Page>();
for (const file of files) {
  if (!file.endsWith(".html")) continue;
  const route = file.endsWith("index.html") ? file.slice(0, -"index.html".length) : file;
  const text = await readFile(join(root, file), "utf8");
  const tags = parseTags(text);
  const ids = new Set<string>();
  for (const tag of tags) {
    const id = tag.attrs.get("id");
    if (!id) continue;
    check(!ids.has(id), file + ": duplicate id " + id);
    ids.add(id);
  }
  pages.set(file, { file, route, tags, ids });
}

const mainCanonical = pages.get("index.html")?.tags.find((t) => t.attrs.get("rel") === "canonical")?.attrs.get("href");
let origin = "https://onlytl.github.io";
try {
  const canonical = new URL(mainCanonical ?? "");
  check(canonical.protocol === "https:", "Home canonical must use HTTPS");
  origin = canonical.origin;
} catch {
  check(false, "Home page needs an absolute canonical URL");
}
const publicURLs = new Set<string>();
const github = "https://github.com/onlytl/mqtt-pilot";
const assetLinks = new Map<string, string>();
const localeAssets = new Map<string, Set<string>>();

function siteURL(route: string) {
  return origin + prefix + "/" + route;
}

for (const locale of locales) {
  const languageRoute = locale === "en" ? "en/" : "";
  const oppositeLocale = locale === "en" ? "zh-CN" : "en";
  const oppositeRoute = locale === "en" ? "" : "en/";
  for (const route of routes) {
    const file = languageRoute + route + "index.html";
    const page = pages.get(file);
    check(page, "Missing " + file);
    if (!page) continue;
    const canonical = siteURL(languageRoute + route);
    const attr = (name: string, key: string, value: string, out: string) =>
      page.tags.find((t) => t.name === name && t.attrs.get(key) === value)?.attrs.get(out);
    publicURLs.add(canonical);
    check(page.tags.find((t) => t.name === "html")?.attrs.get("lang") === locale, file + ": incorrect document language");
    check(attr("link", "rel", "canonical", "href") === canonical, file + ": incorrect canonical URL");
    for (const [lang, at] of [[locale, languageRoute], [oppositeLocale, oppositeRoute]]) {
      check(page.tags.some((t) => t.name === "link" && t.attrs.get("rel") === "alternate" &&
        t.attrs.get("hreflang") === lang && t.attrs.get("href") === siteURL(at + route)), file + ": missing alternate " + lang);
    }
    check(page.tags.some((t) => t.name === "a" && t.attrs.get("hreflang") === oppositeLocale &&
      t.attrs.get("href") === prefix + "/" + oppositeRoute + route), file + ": language switch doesn't link to the matching page");
    check(attr("meta", "property", "og:url", "content") === canonical, file + ": incorrect social preview URL");
    for (const property of ["og:title", "og:description"]) {
      check(attr("meta", "property", property, "content"), file + ": missing " + property);
    }
    check(attr("meta", "name", "description", "content"), file + ": missing meta description");
    if (route === "") {
      check(page.ids.has("download"), file + ": missing legacy #download anchor");
      const video = page.tags.find((t) => t.name === "video");
      check(video?.attrs.has("controls") && video.attrs.get("preload") === "none" && !video.attrs.has("autoplay"),
        file + ": recording must use controls, preload=none, and no autoplay");
      check(video?.attrs.get("poster"), file + ": recording needs a poster");
      const media = video?.attrs.get("data-src");
      check(media?.endsWith(".mp4") && !video?.attrs.has("src") && !page.tags.some((t) => t.name === "source" && t.attrs.get("src")?.endsWith(".mp4")),
        file + ": load the recording only after activation");
      check(media && page.tags.some((t) => t.name === "a" && t.attrs.get("href") === media), file + ": recording needs a link fallback");
      check(page.tags.some((t) => t.name === "button" && t.attrs.has("data-play")), file + ": missing explicit recording play control");
      for (const locale of locales) {
        check(page.tags.some((t) => t.name === "track" && t.attrs.get("kind") === "captions" &&
          t.attrs.get("srclang") === locale && t.attrs.get("src")?.endsWith(".vtt")), file + ": missing " + locale + " recording captions");
      }
    }
    if (route === "docs/") {
      for (const id of mandatoryDocIds) check(page.ids.has(id), file + ": missing #" + id);
    }
    const searchPath = prefix + "/" + languageRoute + "search/";
    check(page.tags.some((t) => t.name === "a" && t.attrs.get("href") === searchPath),
      file + ": missing local search navigation");
    if (route === "" || route === "docs/") {
      for (const pageRoute of ["faq/", "tutorials/"])
        check(page.tags.some((t) => t.name === "a" && t.attrs.get("href") === prefix + "/" + languageRoute + pageRoute),
          file + ": missing local resource link " + pageRoute);
    }
    if (route === "search/") {
      const form = page.tags.find((t) => t.name === "form" && t.attrs.has("data-search"));
      check(form?.attrs.get("data-index") === prefix + "/assets/search-" + locale + ".json",
        file + ": search form points to the wrong locale or asset");
      check(form?.attrs.get("action") === searchPath && form.attrs.get("method")?.toLowerCase() === "get",
        file + ": expected a bookmarkable local search form");
      check(page.tags.some((t) => t.name === "input" && t.attrs.get("name") === "q" && t.attrs.get("type") === "search"),
        file + ": missing query field");
      check(page.tags.some((t) => t.name === "script" && t.attrs.get("src") === prefix + "/assets/search.js" && t.attrs.get("type") === "module"),
        file + ": missing local search module");
      check(page.tags.some((t) => t.attrs.has("data-search-status") && t.attrs.get("role") === "status"),
        file + ": missing accessible search status");
    }
    if (route === "faq/") {
      for (const id of mandatoryFaqIds) check(page.ids.has(id), file + ": missing FAQ #" + id);
    }
    if (route === "tutorials/") {
      for (const id of mandatoryTutorialIds) {
        check(page.ids.has(id), file + ": missing tutorial #" + id);
        const url = prefix + "/assets/examples/" + id + ".json";
        check(page.tags.some((t) => t.name === "a" && t.attrs.get("href") === url && t.attrs.has("download")),
          file + ": missing example download " + url);
      }
    }
    if (route === "download/") {
      const bundle = page.tags.filter((t) => t.name === "a" && t.attrs.has("data-release-asset"));
      check(bundle.length > 0, file + ": no installer links");
      const localeBundle = new Set<string>();
      localeAssets.set(locale, localeBundle);
      const matrix = new Set(page.tags.filter((t) => t.attrs.has("data-download-asset")).map((t) => t.attrs.get("data-os") + "/" + t.attrs.get("data-arch")));
      for (const os of ["windows", "macos", "linux"]) {
        for (const arch of ["x64", "arm64"]) check(matrix.has(os + "/" + arch), file + ": missing " + os + "/" + arch);
      }
      const primary = page.tags.filter((t) => t.attrs.has("data-download-primary"));
      for (const os of ["windows", "macos", "linux"]) {
        for (const arch of ["x64", "arm64"]) {
          const matches = primary.filter((t) => t.attrs.get("data-os") === os && t.attrs.get("data-arch") === arch);
          check(matches.length === 1, file + ": expected one default package for " + os + "/" + arch);
        }
      }
      const alternatives = page.tags.filter((t) => t.attrs.has("data-download-alternatives"));
      check(alternatives.every((t) => t.name === "details" && !t.attrs.has("open") && !t.attrs.has("hidden")),
        file + ": alternatives must be collapsed but discoverable without JavaScript");
      check(page.ids.has("compatibility"), file + ": missing compatibility section");
      check(page.tags.some((t) => t.name === "a" && t.attrs.get("href") === "#compatibility"),
        file + ": missing jump link to compatibility section");
      check(page.tags.some((t) => t.name === "a" && t.attrs.get("href")?.endsWith("/docs/#quickstart")),
        file + ": missing path from downloads to first message");
      const checksums = page.tags.find((t) => t.name === "a" && t.attrs.get("class")?.split(/\s+/).includes("download-checksums"))?.attrs.get("href");
      check(checksums?.startsWith(github + "/releases/download/") && checksums.endsWith("/SHA256SUMS.txt"), file + ": missing official checksum link");
      for (const a of bundle) {
        const dest = a.attrs.get("href") ?? "";
        const name = a.attrs.get("data-release-asset") ?? "";
        const digest = a.attrs.get("data-sha256") ?? "";
        check(!!name && dest.startsWith(github + "/releases/download/") && dest.endsWith("/" + encodeURIComponent(name)), file + ": invalid release download " + name);
        check(/^[0-9a-f]{64}$/.test(digest), file + ": missing SHA-256 for " + name);
        check(!localeBundle.has(dest), file + ": duplicate package " + name);
        localeBundle.add(dest);
        const earlier = assetLinks.get(dest);
        check(!earlier || digest === earlier, file + ": inconsistent SHA-256 for " + name);
        assetLinks.set(dest, digest);
      }
    }
  }
}
const zhs = localeAssets.get("zh-CN");
const ens = localeAssets.get("en");
check(zhs && ens && zhs.size === ens.size && [...zhs].every((a) => ens.has(a)),
  "Download catalogs must offer the same packages in both languages");
const historicalLinks = new Map<string, Set<string>>();
for (const [locale, file] of [["zh-CN", "changelog/index.html"], ["en", "en/changelog/index.html"]] as const) {
  const page = pages.get(file);
  if (!page) continue; // Required pages are checked separately.
  check(page.ids.has("upgrade"), file + ": missing upgrade checklist");
  const prefix = github + "/releases/download/";
  const links = new Set(page.tags.flatMap((tag) => {
    const href = tag.attrs.get("href");
    return tag.name === "a" && href?.startsWith(prefix) ? [href.slice(prefix.length)] : [];
  }));
  historicalLinks.set(locale, links);
  for (const asset of page.tags.filter((t) => t.attrs.has("data-history-asset"))) {
    const tag = asset.attrs.get("data-history-version") ?? "";
    const href = asset.attrs.get("href") ?? "";
    const hash = asset.attrs.get("data-sha256");
    check(!!tag && page.ids.has(tag) && href.startsWith(prefix + encodeURIComponent(tag) + "/"), file + ": invalid historical asset for " + tag);
    if (/^v0\.[1-4]\.[0-9]$/.test(tag) || hash) {
      check(!!hash && /^[a-f0-9]{64}$/.test(hash), file + ": missing or invalid historical SHA-256 for " + href);
    }
  }
  for (const tag of ["v0.2.0", "v0.2.1", "v0.3.0", "v0.3.1", "v0.4.0", "v0.4.1"]) {
    check(page.ids.has(tag), file + ": missing release anchor #" + tag);
    check(links.has(tag + "/SHA256SUMS.txt"), file + ": missing verified checksum link for " + tag);
    check([...links].some((url) => url.startsWith(tag + "/") && !url.endsWith("/SHA256SUMS.txt")),
      file + ": missing direct package links for " + tag);
  }
  check(page.ids.has("v0.1.0") && [...links].some((url) => /^v0\.1\.0\/.+\.zip$/i.test(url)),
    file + ": missing original v0.1.0 ZIP");
}
const [zhHistory, enHistory] = [historicalLinks.get("zh-CN"), historicalLinks.get("en")];
check(zhHistory && enHistory && zhHistory.size === enHistory.size && [...zhHistory].every((url) => enHistory.has(url)),
  "Release archives must offer the same downloads and checksum links in both languages");
const missing = pages.get("404.html");
check(missing?.tags.some((t) => t.name === "meta" && t.attrs.get("name") === "robots" && t.attrs.get("content")?.includes("noindex")),
  "404.html must exist and declare noindex");

function resolveLocal(page: Page, url: URL) {
  const path = decodeURIComponent(url.pathname);
  if (!path.startsWith(prefix + "/")) {
    check(false, page.file + ": URL escapes the Pages base path: " + url.href);
    return;
  }
  const relative = path.slice(prefix.length + 1);
  const file = files.has(relative) ? relative : relative.replace(/\/?$/, "/index.html").replace(/^\//, "");
  check(files.has(file), page.file + ": missing local target " + url.pathname);
  if (!url.hash || !pages.has(file)) return;
  const id = decodeURIComponent(url.hash.slice(1));
  check(pages.get(file)?.ids.has(id), page.file + ": missing local fragment " + url.pathname + url.hash);
}

async function readJSON(file: string): Promise<unknown> {
  if (!files.has(file)) {
    check(false, "Missing " + file);
    return undefined;
  }
  try {
    return JSON.parse(await readFile(join(root, file), "utf8"));
  } catch (error) {
    check(false, file + ": invalid JSON: " + (error instanceof Error ? error.message : String(error)));
  }
}

function jsonRecord(input: unknown): Record<string, unknown> | undefined {
  return input !== null && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown> : undefined;
}

const readingRoutes = ["docs/", "faq/", "tutorials/"] as const;
const guideIds = (file: string) => new Set(pages.get(file)?.tags.flatMap((tag) => {
  const id = tag.attrs.get("id");
  return tag.name === "section" && tag.attrs.get("class")?.split(/\s+/).includes("guide") && id ? [id] : [];
}));
for (const route of readingRoutes) {
  const zh = guideIds(route + "index.html"), en = guideIds("en/" + route + "index.html");
  check(zh.size > 0 && zh.size === en.size && [...zh].every((id) => en.has(id)),
    route + ": guide section IDs must match in both languages");
}

let searchCount = 0;
for (const locale of locales) {
  const languageRoute = locale === "en" ? "en/" : "";
  const file = "assets/search-" + locale + ".json";
  const index = await readJSON(file);
  if (!Array.isArray(index) || !index.length) {
    check(false, file + ": expected a nonempty array of search records");
    continue;
  }
  searchCount += index.length;
  const indexedFragments = new Set<string>();
  const expectedRoutes = new Set(readingRoutes.map((route) => prefix + "/" + languageRoute + route));
  const seen = new Set<string>();
  for (const [i, entry] of index.entries()) {
    const row = jsonRecord(entry);
    if (!row) {
      check(false, file + ": invalid search record at position " + i);
      continue;
    }
    const href = row.href;
    const position = file + ": record " + i;
    for (const key of ["title", "section", "body"]) {
      const v = row[key];
      check(typeof v === "string" && !!v.trim(), position + " needs a non-empty " + key);
    }
    if (typeof href !== "string" || !href.startsWith(prefix + "/" + languageRoute) || href.startsWith("//")) {
      check(false, position + " must link to a site-relative URL in " + locale);
      continue;
    }
    try {
      const url = new URL(href, siteURL(languageRoute + "search/"));
      const clean = url.pathname + url.hash;
      const fragment = decodeURIComponent(url.hash.slice(1));
      check(url.origin === origin && !url.search && !!fragment && expectedRoutes.has(url.pathname),
        position + " must link to an indexed docs, FAQ or tutorial section: " + href);
      check(!seen.has(clean), position + " duplicates " + href);
      seen.add(clean);
      const fileName = url.pathname.slice(prefix.length + 1) + "index.html";
      check(guideIds(fileName).has(fragment), position + " links to a missing guide section: " + href);
      indexedFragments.add(url.pathname + "#" + fragment);
    } catch {
      check(false, position + " has an invalid URL: " + href);
    }
  }
  for (const route of readingRoutes) {
    const path = prefix + "/" + languageRoute + route;
    for (const id of guideIds(languageRoute + route + "index.html"))
      check(indexedFragments.has(path + "#" + id), file + ": not indexed " + path + "#" + id);
  }
}

for (const [id, keys] of Object.entries(examples)) {
  const file = "assets/examples/" + id + ".json";
  const recipe = jsonRecord(await readJSON(file));
  check(recipe?.example === id, file + ": missing or incorrect example identifier");
  if (!recipe) continue;
  for (const key of keys) check(Object.hasOwn(recipe, key), file + ": missing recipe field " + key);
  check(Number.isInteger(recipe.qos) && Number(recipe.qos) >= 0 && Number(recipe.qos) <= 2, file + ": QoS must be 0, 1 or 2");
  check(recipe.retained === false, file + ": reference recipes must not publish retained messages");
  const privateKeys = /^(?:broker|host|hostname|url|username|password|credentials|token|clientSecret|privateKey)$/i;
  const inspect = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      check(!privateKeys.test(key), file + ": reference recipe must not contain connection settings or secrets");
      inspect(child);
    }
  };
  inspect(recipe);
  for (const key of keys) {
    const v = recipe[key];
    if (typeof v === "number") {
      check(Number.isSafeInteger(v) && v > 0, file + ": expected a positive integer for " + key);
    } else if (typeof v === "string") {
      check(!!v.trim(), file + ": empty value for " + key);
    }
  }
  if (id === "request-auto-reply")
    check(recipe.triggerTopicFilter !== recipe.replyTopic, file + ": reply topic must differ from request topic");
}

for (const page of pages.values()) {
  for (const t of page.tags) {
    for (const key of ["href", "src", "poster", "data-src", "srcset", "action", "data-index"]) {
      if (!t.attrs.has(key)) continue;
      const attr = t.attrs.get(key) ?? "";
      const values = key === "srcset" ? attr.split(/,\s*/).map((value) => value.trim().split(/\s/)[0]) : [attr];
      for (const value of values) {
        if (!value || /^(mailto:|tel:|data:)/i.test(value)) continue;
        try {
          const url = new URL(value, siteURL(page.route));
          if (url.origin === origin) resolveLocal(page, url);
          else check(url.protocol === "https:", page.file + ": unsupported or insecure external URL " + value);
        } catch {
          check(false, page.file + ": invalid URL " + value);
        }
      }
    }
  }
}

for (const file of files) {
  if (!file.endsWith(".css")) continue;
  const css = (await readFile(join(root, file), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]+))\s*\)/gi)) {
    const value = match[1] ?? match[2] ?? match[3] ?? "";
    if (!value || value.startsWith("#") || value.startsWith("data:")) continue;
    try {
      const url = new URL(value, siteURL(file));
      if (url.origin === origin) {
        const path = decodeURIComponent(url.pathname);
        check(path.startsWith(prefix + "/") && files.has(path.slice(prefix.length + 1)), file + ": missing CSS asset " + value);
      } else {
        check(url.protocol === "https:", file + ": unsupported or insecure stylesheet asset " + value);
      }
    } catch {
      check(false, file + ": invalid stylesheet URL " + value);
    }
  }
}

check(files.has("sitemap.xml"), "Missing sitemap.xml");
if (files.has("sitemap.xml")) {
  const sitemap = await readFile(join(root, "sitemap.xml"), "utf8");
  const locations = [...sitemap.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => unescape(m[1]));
  check(locations.length === new Set(locations).size, "sitemap.xml contains duplicate URLs");
  for (const url of publicURLs) check(locations.includes(url), "sitemap.xml missing " + url);
  for (const url of locations) check(publicURLs.has(url), "sitemap.xml includes unknown page " + url);
}
check(files.has("robots.txt"), "Missing robots.txt");
if (files.has("robots.txt")) {
  const robots = await readFile(join(root, "robots.txt"), "utf8");
  check(robots.split(/\r?\n/).some((line) => line.trim() === "Sitemap: " + siteURL("sitemap.xml")), "robots.txt has no correct sitemap entry");
}

if (errors.length) {
  console.error(errors.map((error) => "- " + error).join("\n"));
  process.exitCode = 1;
} else {
  console.log("Verified " + pages.size + " pages, local assets and anchors, and " + assetLinks.size + " release downloads, " + searchCount + " search records and " + Object.keys(examples).length + " example downloads for " + (prefix || "/"));
}
