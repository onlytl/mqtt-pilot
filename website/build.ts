import { cp, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseChangelogMarkdown } from "../src/lib/changelog";
import { copy, featureSections, photos, repository, type Locale, type Page } from "./content";
import { loadReleaseCatalog, renderDownloadPage } from "./downloads";
import { loadReleaseHistory, renderReleaseDownloads } from "./release-history";
import { learningCopy, loadReading, readingKinds, searchEntries, type ReadingKind, type ReadingSection } from "./learn";

const root = join(import.meta.dir, "..");
const output = join(import.meta.dir, "dist");
const basePath = (process.env.PAGES_BASE_PATH ?? "/mqtt-pilot").replace(/\/+$/, "");
if (!/^(?:\/[A-Za-z0-9_.-]+)*$/.test(basePath) || basePath.split("/").some((segment) => segment === "." || segment === "..")) {
  throw new Error("PAGES_BASE_PATH must be a site path");
}
const origin = new URL(process.env.PAGES_SITE_ORIGIN ?? "https://onlytl.github.io").origin;
const locales = ["zh-CN", "en"] as const;
const routes: Record<Page, string> = { home: "", download: "download/", docs: "docs/", changelog: "changelog/", faq: "faq/", tutorials: "tutorials/", search: "search/" };
const pages = Object.keys(routes) as Page[];
const primaryPages = ["home", "download", "docs", "changelog"] as const;
const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const e = (value: string) => value.replace(/[&<>"']/g, (c) => entities[c]);
const href = (locale: Locale, page: Page) => [basePath, "/", locale === "en" ? "en/" : "", routes[page]].join("");
const asset = (name: string) => basePath + "/assets/" + name;
const [release, changelog, history] = await Promise.all([
  loadReleaseCatalog(),
  readFile(join(root, "CHANGELOG.md"), "utf8").then(parseChangelogMarkdown),
  loadReleaseHistory(),
]);
if (!changelog.length) throw new Error("No releases found in CHANGELOG.md");

function layout(locale: Locale, page: Page, body: string, missing = false) {
  const t = copy[locale];
  const other = locale === "en" ? "zh-CN" : "en";
  const home = page === "home" && !missing;
  const label = page === "search" || page === "faq" || page === "tutorials" ? learningCopy[locale][page] : t.nav[page];
  const title = (missing ? t.notFound : home ? t.title : label) + " · MQTT Pilot";
  const canonical = origin + href(locale, page);
  const cover = origin + asset("media/share.jpg");
  const seo = missing ? '<meta name="robots" content="noindex">' : [
    '<link rel="canonical" href="' + e(canonical) + '">',
    ...locales.map((lang) => '<link rel="alternate" hreflang="' + lang + '" href="' + e(origin + href(lang, page)) + '">'),
    '<link rel="alternate" hreflang="x-default" href="' + e(origin + href("zh-CN", page)) + '">',
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="MQTT Pilot">',
    '<meta property="og:title" content="' + e(title) + '">',
    '<meta property="og:description" content="' + e(t.description) + '">',
    '<meta property="og:url" content="' + e(canonical) + '">',
    '<meta property="og:image" content="' + e(cover) + '">',
    '<meta property="og:image:alt" content="' + e(t.recordingAlt) + '">',
    '<meta name="twitter:card" content="summary_large_image">',
  ].join("\n");
  return [
    '<!doctype html>', '<html lang="' + locale + '"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="description" content="' + e(t.description) + '"><meta name="theme-color" content="#091911"><title>' + e(title) + '</title>',
    seo, '<link rel="icon" type="image/png" href="' + asset("icon.png") + '">',
    '<link rel="stylesheet" href="' + asset("site.css") + '">',
    home ? '<link rel="stylesheet" href="' + asset("demo.css") + '"><script src="' + asset("demo.js") + '" defer></script>' : '',
    page === "download" ? '<script src="' + asset("download.js") + '" defer></script>' : '',
    page === "search" ? '<script src="' + asset("search.js") + '" type="module"></script>' : '',
    '<script src="' + asset("site.js") + '" defer></script></head>',
    '<body class="' + (home ? "home-page" : "reading-page") + '">',
    '<a class="skip" href="#main">' + t.skip + '</a>',
    '<header class="site-header"><div class="wrap header-inner"><a class="brand" href="' + href(locale, "home") + '"><span class="mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M2 13h5l3-8 4 15 3-9h5"/></svg></span>MQTT Pilot</a>',
    '<nav class="main-nav" aria-label="' + t.navigation + '">' + primaryPages.map((key) => '<a href="' + href(locale, key) + '"' + (key === page && !missing ? ' aria-current="page"' : '') + '>' + t.nav[key] + '</a>').join("") + '</nav>',
    '<div class="header-actions"><a class="search-link" href="' + href(locale, "search") + '"' + (page === "search" ? ' aria-current="page"' : '') + ' aria-label="' + learningCopy[locale].search + '"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/></svg><span>' + learningCopy[locale].searchAction + '</span></a><a class="locale" data-language-switch href="' + href(other, page) + '" hreflang="' + other + '" lang="' + other + '">' + (other === "en" ? "English" : "简体中文") + '</a><a class="top-github" href="' + repository + '">GitHub</a></div></div></header>',
    '<main id="main">' + body + '</main>',
    '<footer class="site-footer"><div class="wrap footer-inner"><a class="brand" href="' + href(locale, "home") + '">MQTT Pilot</a><nav class="footer-links" aria-label="' + (locale === "en" ? "Project resources" : "项目资源") + '">',
    '<a href="' + repository + '/blob/main/docs/' + (locale === "en" ? "ROADMAP.md" : "ROADMAP.zh-CN.md") + '">' + t.roadmap + '</a>',
    '<a href="' + href(locale, "faq") + '">' + learningCopy[locale].faq + '</a><a href="' + href(locale, "tutorials") + '">' + learningCopy[locale].tutorials + '</a>',
    '<a href="' + repository + '/issues">' + t.issues + '</a>',
    '<a href="' + repository + '/blob/main/' + (locale === "en" ? "README.md#contributing" : "README.zh-CN.md#参与贡献") + '">' + t.contribute + '</a>',
    '<a href="' + repository + '/blob/main/LICENSE">MIT</a><a href="' + repository + '">GitHub</a></nav></div></footer>',
    '</body></html>',
  ].join("\n");
}

function homePage(locale: Locale) {
  const t = copy[locale];
  const docs = href(locale, "docs");
  const download = href(locale, "download");
  const version = e(release.version);
  const video = asset("media/desktop-demo.mp4");
  const poster = asset("media/02-telemetry-chart.webp");
  const media = (name: string) => asset("media/" + name + ".webp");
  const signals = ["M3 14h5l3-7 4 12 3-7h3", "M4 18h16M7 14l4-5 4 3 4-6", "M4 5h16v14H4zM7 9l3 3-3 3m6 0h4", "M6 7h12l-3-3m3 13H6l3 3M18 7l-3 3M6 17l3-3", "M4 5h6v5H4zm10 0h6v5h-6zM9 15h6v5H9z", "M4 7h16v12H4zM4 7l3-3h10l3 3m-11 4h6"];
  const timing = ["0:00", "0:04", "0:12", "0:20"];
  return [
    '<section class="hero-shell"><div class="wrap hero">',
    '<div class="hero-copy"><p class="eyebrow">' + t.eyebrow + '</p><h1>' + t.headline[0] + '<br><span class="gradient">' + t.headline[1] + '</span></h1><p class="hero-summary">' + t.intro + '</p>',
    '<div class="hero-actions"><a class="button button-primary" href="' + download + '">' + t.download + '</a><a class="button button-secondary" href="' + docs + '#quickstart">' + t.quickstart + '</a></div><div class="hero-meta"><a href="' + href(locale, "changelog") + '#' + version + '">' + version + '</a><span>MQTT 5.0 / 3.1.1</span></div></div>',
    '<figure class="studio" id="demo" role="img" aria-label="' + e(t.demoLabel) + '">',
    '<div class="stage" aria-hidden="true"><div class="stagetop"><span>' + t.demoName + '</span><span class="status"><i class="dot"></i><span id="stageStatus">' + t.demoStatus + '</span></span></div><div id="scene" class="scene"><p class="demo-fallback">' + e(t.demoLabel) + '</p></div></div>',
    '<div class="studio-strip" aria-hidden="true"><div class="phase-list">' + t.phases.map((name, i) => '<span class="phase' + (i === 0 ? ' active' : '') + '" data-phase="' + ["topology", "stream", "sim"][i] + '"><b>0' + (i + 1) + '</b> ' + name + '</span>').join("") + '</div><div class="phase-track"><i id="phaseFill"></i></div></div>',
    '<div class="telemetry" aria-hidden="true"><code id="trace">demo/device-01/status</code><span id="count"></span></div></figure></div>',
    '<div class="wrap compat"><span>MQTT 5.0 / 3.1.1</span><span>Windows · macOS · Linux</span><span>MIT · ' + (locale === "en" ? "Open source" : "开源桌面应用") + '</span></div></section>',
    '<section class="features-band" id="features"><div class="wrap"><h2>' + t.workflowTitle + '</h2><div class="feature-grid">',
    t.features.map(([heading, details], i) => '<article class="feature-card reveal" style="--order:' + (i % 3) + '"><div class="feature-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="' + signals[i] + '"/></svg></div><h3>' + heading + '</h3><p>' + details + '</p><a href="' + docs + '#' + featureSections[i] + '" aria-label="' + e(heading + " · " + t.featureLink) + '">' + t.featureLink + '</a></article>').join(""),
    '</div></div></section>',
    '<section class="recording-band" id="recording"><div class="wrap recording-grid"><div class="recording-copy reveal"><p class="eyebrow">MQTT Pilot · v0.4.1</p><h2>' + t.recordingTitle + '</h2><p>' + t.recordingIntro + '</p><details><summary>' + t.transcriptTitle + '</summary><ol>' + t.transcript.map((step, i) => '<li><span>' + timing[i] + '</span> ' + step + '</li>').join("") + '</ol></details><a class="text-link" data-video-fallback href="' + video + '">' + t.recordingLink + '</a></div>',
    '<div class="recording-media reveal"><div data-poster><img src="' + poster + '" loading="lazy" width="1600" height="900" alt="' + e(t.recordingAlt) + '"><button class="recording-play button button-primary" type="button" data-play hidden><span aria-hidden="true">▶</span> ' + t.play + '</button></div>',
    '<video controls playsinline preload="none" hidden data-recording data-src="' + video + '" poster="' + poster + '" width="1600" height="900" aria-label="' + t.recordingTitle + '">',
    locales.map((lang) => '<track kind="captions" src="' + asset("media/desktop-" + lang + ".vtt") + '" srclang="' + lang + '" label="' + (lang === "en" ? "English" : "简体中文") + '"' + (lang === locale ? " default" : "") + '>').join(""),
    '</video></div></div></section>',
    '<section class="gallery-band"><div class="wrap"><h2>' + t.shotsTitle + '</h2><div class="shots">',
    photos.map((name, i) => '<figure class="shot reveal"><a href="' + media(name) + '" aria-label="' + e(t.original + ": " + t.shots[i]) + '"><img loading="lazy" width="1600" height="900" src="' + media(name) + '" alt="' + e(t.shots[i]) + '"></a><figcaption>' + t.shots[i] + '</figcaption></figure>').join(""),
    '</div></div></section>',
    '<section class="resources-band"><div class="wrap"><h2>' + learningCopy[locale].readMore + '</h2><div class="resource-grid">' +
      learningCopy[locale].resources.map(([key, blurb]) => '<article><h3><a href="' + href(locale, key) + '">' + learningCopy[locale][key] + '</a></h3><p>' + blurb + '</p></article>').join("") +
    '</div></div></section>',
    '<section class="download-band" id="download"><div class="wrap download-band-inner reveal"><div><p class="eyebrow">' + t.stableVersion + ' · ' + version + '</p><h2>' + t.installTitle + '</h2><p>' + t.installIntro + '</p></div><a class="button button-primary" href="' + download + '">' + t.allPackages + '</a></div></section>',
  ].join("\n");
}

function readingPage(indexLabel: string, links: { id: string; title: string }[], title: string, intro: string, body: string, attributes = "") {
  return '<div class="reading-hero"><div class="wrap"><p class="eyebrow">MQTT Pilot</p><h1>' + e(title) + '</h1><p>' + e(intro) + '</p></div></div><div class="wrap reading-grid" ' + attributes +
    '><nav class="reading-index" aria-label="' + e(indexLabel) + '"><p>' + e(indexLabel) + '</p><ul>' + links.map(({ id, title }) => '<li><a href="#' + e(id) + '">' + e(title) + '</a></li>').join("") + '</ul></nav><div class="reading-content">' + body + '</div></div>';
}

function learningNav(locale: Locale, current: ReadingKind | "search") {
  const t = learningCopy[locale];
  return '<nav class="learning-nav" aria-label="' + e(t.onsite) + '">' + [...readingKinds, "search" as const].map(
    (key) => '<a href="' + href(locale, key) + '"' + (key === current ? ' aria-current="page"' : '') + '>' + t[key] + '</a>',
  ).join("") + '</nav>';
}

function guidePage(locale: Locale, kind: ReadingKind, sections: ReadingSection[]) {
  const t = copy[locale], learn = learningCopy[locale];
  const title = kind === "docs" ? t.docsTitle : learn[kind];
  const intro = kind === "docs" ? t.docsIntro : kind === "faq" ? learn.faqIntro : learn.tutorialsIntro;
  const body = sections.map(({ title, id, markdown }) => {
    // Example URLs are written relative to the Chinese page in source Markdown. Emit one
    // base-path-aware URL for both languages because downloaded files are shared.
    const rendered = Bun.markdown.html(markdown).replace(/href="\.\.\/assets\/examples\/([\w./-]+)"/g, (_, file: string) =>
      'href="' + asset("examples/" + file) + '" download');
    return '<section class="guide" id="' + id + '"><h2>' + e(title) + '</h2><div class="prose">' + rendered + '</div></section>';
  }).join("");
  return readingPage(t.docsIndex, sections, title, intro, learningNav(locale, kind) + body,
    'data-guide data-copy="' + e(t.copyCode) + '" data-copied="' + e(t.didCopy) + '" data-copy-error="' + e(t.copyFailed) + '"');
}

function searchPage(locale: Locale) {
  const t = learningCopy[locale];
  return '<div class="reading-hero"><div class="wrap"><p class="eyebrow">MQTT Pilot</p><h1>' + t.search + '</h1><p>' + t.searchIntro + '</p></div></div>' +
    '<div class="wrap search-page">' + learningNav(locale, "search") +
    '<form action="' + href(locale, "search") + '" method="get" data-search data-index="' + asset("search-" + locale + ".json") + '" role="search" aria-label="' + t.search + '">' +
    '<label for="docs-query">' + t.search + '</label><div class="search-controls"><input id="docs-query" name="q" type="search" placeholder="' + e(t.searchHint) +
    '" autocomplete="off" maxlength="120"><button type="submit" class="button button-primary">' + t.searchAction + '</button></div></form>' +
    '<p class="search-status" data-search-status role="status" aria-atomic="true">' + t.searchEmpty + '</p>' +
    '<ol class="search-results" data-search-results></ol><noscript><p>' + t.noScript + '</p></noscript></div>';
}

function changelogPage(locale: Locale) {
  const t = copy[locale];
  const en = locale === "en";
  const zh = !en;
  const changeByVersion = new Map(changelog.map((entry) => [entry.displayVersion, entry]));
  const versions = [...new Set([...changelog.map((entry) => entry.displayVersion), ...history.keys()])]
    .map((id) => ({
      id,
      title: id,
      date: history.get(id)?.publishedAt?.slice(0, 10) ?? changeByVersion.get(id)?.date ?? "",
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id, "en", { numeric: true }));
  const upgrade = '<section id="upgrade" class="guide"><h2>' + (zh ? "升级前检查" : "Before upgrading") +
    '</h2><p>' + (zh
      ? "先备份工作区，核对该版本的发布说明和安装包支持的系统与架构，再校验下载文件。历史版本只列出该版本实际发布的安装包；降级前另存备份，不要假定新版工作区可以直接由旧版打开。"
      : "Back up your workspace first. Check the release notes and available platforms and architectures, then verify the download. Historical versions list only assets that were actually published. Keep a separate backup before downgrading; do not assume an older app can open a newer workspace.") +
    '</p><a href="' + href(locale, "docs") + '#backups">' + (zh ? "备份与恢复指南" : "Backup and restore guide") + '</a></section>';
  const entries = versions.map(({ id, date }) => {
    const entry = changeByVersion.get(id);
    const published = history.get(id);
    const version = e(id);
    const time = date ? '<time datetime="' + e(date) + '">' + e(date) + '</time>' : "";
    const status = published?.prerelease ? t.preview : id === release.version ? t.latest : published ? t.stableVersion :
      (zh ? "未核实发布状态" : "Release status unverified");
    const body = entry?.sections.map(({ title, items }) => [
      title ? "### " + title + "\n" : "",
      ...items.flatMap(({ text, children }) => ["- " + text, ...children.map((child) => "  - " + child)]),
    ].join("\n")).join("\n\n");
    const links = published ? '<a href="' + e(published.releaseUrl) + '">' + t.releaseDetails + '</a>' : "";
    const notes = body ? '<div class="prose" lang="en">' + Bun.markdown.html(body) + '</div>' :
      (published ? '<p>' + (zh ? "此版本的详细变更请查看 GitHub 发布页。" : "See the GitHub release for the detailed notes.") + '</p>' : "");
    return '<article class="release" data-release-version="' + version + '" id="' + version + '"><header class="release-head"><div><h2>' + version + '</h2><span class="latest">' + status + '</span>' +
      time + '</div>' + links + '</header>' + renderReleaseDownloads(locale, published) + notes + '</article>';
  }).join("");
  return readingPage(t.versionIndex, [{ id: "upgrade", title: zh ? "升级前检查" : "Before upgrading" }, ...versions],
    t.nav.changelog, t.updatesIntro, upgrade + entries);
}

async function emit(file: string, text: string) {
  const dest = join(output, file);
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, text);
}

await mkdir(join(output, "assets"), { recursive: true });
await Promise.all([
  copyFile(join(root, "resources", "icon.png"), join(output, "assets", "icon.png")),
  ...["site.css", "site.js", "demo.css", "demo.js", "download.js", "search.js"].map((file) => copyFile(join(import.meta.dir, "public", file), join(output, "assets", file))),
  cp(join(import.meta.dir, "public", "media"), join(output, "assets", "media"), { recursive: true }),
  cp(join(import.meta.dir, "public", "examples"), join(output, "assets", "examples"), { recursive: true }),
]);
for (const locale of locales) {
  const prefix = locale === "en" ? "en/" : "";
  const [docs, faq, tutorials] = await Promise.all(readingKinds.map((kind) => loadReading(kind, locale)));
  await emit("assets/search-" + locale + ".json", JSON.stringify(searchEntries({docs, faq, tutorials}, locale, (page) => href(locale, page))));
  const bodies = {
    home: homePage(locale),
    download: renderDownloadPage(locale, release, { docs: href(locale, "docs"), changelog: href(locale, "changelog") }),
    docs: guidePage(locale, "docs", docs),
    faq: guidePage(locale, "faq", faq),
    tutorials: guidePage(locale, "tutorials", tutorials),
    search: searchPage(locale),
    changelog: changelogPage(locale),
  };
  for (const page of pages) await emit(prefix + routes[page] + "index.html", layout(locale, page, bodies[page]));
}
await emit("404.html", layout("zh-CN", "home", '<div class="wrap missing"><h1>' + copy["zh-CN"].notFound + '</h1><a class="button button-primary" href="' + href("zh-CN", "home") + '">返回首页</a><a lang="en" href="' + href("en", "home") + '">English home</a></div>', true));
const map = locales.flatMap((locale) => pages.map((page) => '<url><loc>' + e(origin + href(locale, page)) + '</loc>' + locales.map((lang) => '<xhtml:link rel="alternate" hreflang="' + lang + '" href="' + e(origin + href(lang, page)) + '"/>').join("") + '</url>'));
await emit("sitemap.xml", '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' + map.join("\n") + '\n</urlset>\n');
await emit("robots.txt", "User-agent: *\nAllow: /\nSitemap: " + origin + basePath + "/sitemap.xml\n");
await emit(".nojekyll", "");
console.log("MQTT Pilot site built for " + (basePath || "/") + " · " + release.version);
