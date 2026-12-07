import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseChangelogMarkdown } from "../src/lib/changelog";
import { copy, pictures, releases, repository, type Locale, type Page } from "./content";

const root = join(import.meta.dir, "..");
const output = join(import.meta.dir, "dist");
const basePath = (process.env.PAGES_BASE_PATH ?? "/mqtt-pilot").replace(/\/+$/, "");
const locales = ["zh-CN", "en"] as const;
const routes = { home: "", docs: "docs/", changelog: "changelog/" } as const;
const workflowSections = ["connections", "publishing", "automation"];
const htmlEntities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

const icons = {
  chart: '<path d="M3 3v18h18M7 15l4-5 4 3 5-7"/>',
  tree: '<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 8v4M6 16v-4h12v4"/>',
  bolt: '<path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  book: '<path d="M12 6v15M3 4h4a5 5 0 0 1 5 5 5 5 0 0 1 5-5h4v14h-4a5 5 0 0 0-5 3 5 5 0 0 0-5-3H3Z"/>',
  connect: '<path d="M9 8V3m6 5V3M7 8h10v3a5 5 0 0 1-5 5m0 0a5 5 0 0 1-5-5V8m5 8v5"/>',
  send: '<path d="m22 2-7 20-4-9-9-4 20-7ZM22 2 11 13"/>',
  windows: '<path d="M3 5.5 21 3v18L3 18.5ZM11 4.4v15.2M3 12h18"/>',
  mac: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M9 21h6m-3-4v4"/>',
  linux: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 8 4 4-4 4m6 0h4"/>',
};

function icon(name: keyof typeof icons) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (char) => htmlEntities[char] ?? char);
}

function href(locale: Locale, page: Page) {
  return `${basePath}/${locale === "en" ? "en/" : ""}${routes[page]}`;
}

function asset(name: string) {
  return `${basePath}/assets/${name}`;
}

const changelog = parseChangelogMarkdown(await readFile(join(root, "CHANGELOG.md"), "utf8"));
if (!changelog.length) throw new Error("No releases found in CHANGELOG.md");
const latestVersion = changelog[0].displayVersion;

function layout(locale: Locale, page: Page, title: string, body: string, missing = false) {
  const t = copy[locale];
  const other = locale === "en" ? "zh-CN" : "en";
  const home = page === "home" && !missing;
  return `<!doctype html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${escapeHtml(t.description)}">
  <meta name="theme-color" content="#101c18">
  ${missing ? '<meta name="robots" content="noindex">' : ""}
  <title>${home ? "MQTT Pilot · " + escapeHtml(locale === "en" ? "MQTT desktop workbench" : "开源 MQTT 桌面客户端") : escapeHtml(title) + " · MQTT Pilot"}</title>
  <link rel="icon" type="image/png" href="${asset("icon.png")}">
  <link rel="stylesheet" href="${asset("site.css")}">
  ${home ? `<script src="${asset("gallery.js")}" defer></script>` : ""}
</head>
<body class="${home ? "home-page" : "reading-page"}">
  <a class="skip" href="#main">${t.skip}</a>
  <header class="topbar">
    <div class="wrap topbar-inner">
      <a class="brand" href="${href(locale, "home")}"><img src="${asset("icon.png")}" alt="" width="34" height="34"><span>MQTT Pilot</span></a>
      <nav class="main-nav" aria-label="${t.navigation}">
        ${Object.entries(routes).map(([key]) => `<a href="${href(locale, key as Page)}"${key === page && !missing ? ' aria-current="page"' : ""}>${t.nav[key as Page]}</a>`).join("")}
      </nav>
      <div class="topbar-actions">
        <a class="language" href="${href(other, page)}" hreflang="${other}" lang="${other}">${other === "en" ? "English" : "简体中文"}</a>
        <a class="github-link" href="${repository}">GitHub</a>
      </div>
    </div>
  </header>
  <main id="main">${body}</main>
  <footer class="site-footer">
    <div class="wrap footer-inner">
      <a class="brand" href="${href(locale, "home")}"><img src="${asset("icon.png")}" alt="" width="30" height="30"><span>MQTT Pilot</span></a>
      <div class="footer-links">
        <a href="${repository}/blob/main/docs/${locale === "en" ? "ROADMAP.md" : "ROADMAP.zh-CN.md"}">${t.roadmap}</a>
        <a href="${repository}/issues">${t.issues}</a>
        <a href="${repository}/blob/main/LICENSE">MIT</a>
        <a href="${repository}">GitHub</a>
      </div>
    </div>
  </footer>
</body>
</html>`;
}

function homePage(locale: Locale) {
  const t = copy[locale];
  const docs = href(locale, "docs");
  return `<section class="hero">
    <div class="wrap hero-grid">
      <div class="hero-copy">
        <div class="hero-meta"><span>MQTT 5.0 / 3.1.1</span><a href="${href(locale, "changelog")}#${escapeHtml(latestVersion)}">${escapeHtml(latestVersion)}</a></div>
        <h1>${t.headline[0]}<span>${t.headline[1]}</span></h1>
        <p>${t.intro}</p>
        <div class="hero-actions">
          <a class="button button-primary" href="#download">${icon("download")}${t.download}</a>
          <a class="button button-secondary" href="${docs}#quickstart">${icon("book")}${t.quickstart}</a>
        </div>
        <p class="platform-note">Windows <span>·</span> macOS <span>·</span> Linux</p>
      </div>
      <section class="showcase" aria-label="${t.preview}" data-gallery>
        <div class="showcase-rail"><span>${icon("connect")} MQTT Pilot</span><a href="${asset(`${locale}/${pictures[0].file}.png`)}" data-original>${t.original}</a></div>
        <div class="showcase-stage">
          ${pictures.map((picture, index) => {
            const image = asset(`${locale}/${picture.file}.png`);
            return `<a class="showcase-image" href="${image}" data-slide${index ? ' hidden' : ""}><img src="${image}" width="${picture.width[locale]}" height="${picture.height[locale]}" alt="${t.screenshotAlts[index]}"${index ? ' loading="lazy"' : ' fetchpriority="high"'}></a>`;
          }).join("")}
        </div>
        <div class="showcase-options" role="group" aria-label="${t.preview}" hidden>
          ${pictures.map((picture, index) => `<button type="button" data-select-slide aria-pressed="${index === 0}">${icon(picture.icon)}${t.screenshots[index]}</button>`).join("")}
        </div>
      </section>
    </div>
  </section>
  <section class="wrap workflow">
    <h2>${t.workflowTitle}</h2>
    <div class="feature-grid">
      ${t.features.map(([heading, description, link], index) => `<article class="feature">
        <span class="feature-icon">${icon((["chart", "send", "bolt"] as const)[index])}</span>
        <h3>${heading}</h3><p>${description}</p>
        <a href="${docs}#${workflowSections[index]}">${link}</a>
      </article>`).join("")}
    </div>
  </section>
  <section class="downloads" id="download">
    <div class="wrap download-grid">
      <div><h2>${t.installTitle}</h2><p>${t.installIntro}</p></div>
      <div class="packages">
        ${["Windows", "macOS", "Linux"].map((platform, index) => `<div class="package">${icon((["windows", "mac", "linux"] as const)[index])}<div><h3>${platform}</h3><p>${t.packages[index]}</p></div></div>`).join("")}
        <a class="button button-primary" href="${releases}">${icon("download")}${t.releaseLink}</a>
      </div>
    </div>
  </section>`;
}

function readingPage(indexLabel: string, links: { id: string; title: string }[], title: string, introduction: string, body: string) {
  return `<div class="reading-hero"><div class="wrap"><h1>${title}</h1><p>${introduction}</p></div></div>
  <div class="wrap reading-grid">
    <nav class="reading-index" aria-label="${indexLabel}">
      <p>${indexLabel}</p><ul>${links.map(({ id, title }) => `<li><a href="#${escapeHtml(id)}">${escapeHtml(title)}</a></li>`).join("")}</ul>
    </nav>
    <div class="reading-content">${body}</div>
  </div>`;
}

async function docsPage(locale: Locale) {
  const t = copy[locale];
  const markdown = (await readFile(join(import.meta.dir, "guides", `${locale}.md`), "utf8")).replace(/\r\n/g, "\n");
  const headings = [...markdown.matchAll(/^## (.+) \{#([a-z-]+)\}[ \t]*$/gm)];
  if (!headings.length) throw new Error(`No guide sections for ${locale}`);

  const sections = headings.map((heading, index) => ({
    title: heading[1], id: heading[2],
    body: Bun.markdown.html(markdown.slice(heading.index + heading[0].length, headings[index + 1]?.index).trim()),
  }));

  return readingPage(t.docsIndex, sections, t.docsTitle, t.docsIntro, sections.map(({ title, id, body }) =>
    `<section class="guide" id="${id}"><h2>${escapeHtml(title)}</h2><div class="prose">${body}</div></section>`).join(""));
}

function changelogPage(locale: Locale) {
  const t = copy[locale];
  const versions = changelog.map((entry) => ({ id: entry.displayVersion, title: entry.displayVersion }));
  const sections = changelog.map((entry, index) => {
    const id = escapeHtml(entry.displayVersion);
    const time = entry.date ? `<time datetime="${escapeHtml(entry.date)}">${escapeHtml(entry.date)}</time>` : "";
    const body = entry.sections.map(({ title, items }) => [
      title ? `### ${title}\n` : "",
      ...items.flatMap(({ text, children }) => [`- ${text}`, ...children.map((child) => `  - ${child}`)]),
    ].join("\n")).join("\n\n");
    return `<article class="release" id="${id}">
      <header class="release-head"><div><h2>${id}</h2>${index === 0 ? `<span class="latest">${t.latest}</span>` : ""}${time}</div>
      <a href="${repository}/releases/tag/${encodeURIComponent(entry.displayVersion)}">${t.releaseDetails}</a></header>
      <div class="prose" lang="en">${Bun.markdown.html(body)}</div>
    </article>`;
  }).join("");
  return readingPage(t.versionIndex, versions, t.nav.changelog, t.updatesIntro, sections);
}

async function emit(file: string, html: string) {
  const destination = join(output, file);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, html);
}

await mkdir(join(output, "assets"), { recursive: true });
await Promise.all([
  copyFile(join(root, "resources", "icon.png"), join(output, "assets", "icon.png")),
  ...["site.css", "gallery.js"].map((file) => copyFile(join(import.meta.dir, "public", file), join(output, "assets", file))),
]);

for (const locale of locales) {
  const prefix = locale === "en" ? "en/" : "";
  const t = copy[locale];
  const screenshots = join(output, "assets", locale);
  await mkdir(screenshots, { recursive: true });
  await Promise.all(pictures.map(({ file }) => copyFile(
    join(root, "docs", "screenshots", locale === "en" ? "en-US" : locale, `${file}.png`),
    join(screenshots, `${file}.png`),
  )));
  await emit(`${prefix}index.html`, layout(locale, "home", "MQTT Pilot", homePage(locale)));
  await emit(`${prefix}docs/index.html`, layout(locale, "docs", t.nav.docs, await docsPage(locale)));
  await emit(`${prefix}changelog/index.html`, layout(locale, "changelog", t.nav.changelog, changelogPage(locale)));
}

const t = copy["zh-CN"];
await emit("404.html", layout("zh-CN", "home", t.notFound,
  `<div class="wrap missing"><h1>${t.notFound}</h1><a class="button button-primary" href="${href("zh-CN", "home")}">${t.homeLink}</a><a lang="en" href="${href("en", "home")}">English home</a></div>`, true));
console.log(`MQTT Pilot website generated in ${output} for ${basePath || "/"}`);
