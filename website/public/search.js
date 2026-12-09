const resultLimit = 50;
const queryLimit = 240;

const messages = {
  zh: {
    prompt: "输入关键词搜索文档。",
    loading: "正在加载搜索索引…",
    empty: (q) => `未找到与「${q}」匹配的结果。试试更短的关键词。`,
    failed: "暂时无法加载搜索索引，请重试。",
    found: (total, shown) => total === shown ? `找到 ${total} 条结果。` : `找到 ${total} 条结果，显示前 ${shown} 条。`,
  },
  en: {
    prompt: "Enter a keyword to search the docs.",
    loading: "Loading the search index…",
    empty: (q) => `No results for “${q}”. Try a shorter keyword.`,
    failed: "Could not load the search index. Please try again.",
    found: (total, shown) => total === shown ? `Found ${total} ${total === 1 ? "result" : "results"}.` : `Found ${total} results. Showing the first ${shown}.`,
  },
};

export function cleanQuery(value) {
  return String(value ?? "").trim().replace(/\s+/gu, " ").slice(0, queryLimit);
}

function fold(value) {
  return value.normalize("NFKC").toLowerCase();
}

export function searchTerms(query) {
  const input = fold(cleanQuery(query));
  const matches = input.match(/[\p{L}\p{N}\p{M}]+/gu);
  return [...new Set(matches ?? (input ? [input] : []))].slice(0, 15);
}

/** Use only same-origin HTTP(S) links, even if the index unexpectedly contains HTML or arbitrary URLs. */
export function safeSearchUrl(candidate, pageUrl) {
  if (typeof candidate !== "string" || !candidate.trim()) return null;
  try {
    const base = new URL(pageUrl);
    const resolved = new URL(candidate, base);
    return resolved.origin === base.origin && /^https?:$/.test(resolved.protocol) && !resolved.username && !resolved.password
      ? resolved.href
      : null;
  } catch {
    return null;
  }
}

export function searchEntries(entries, query) {
  const phrase = fold(cleanQuery(query));
  const terms = searchTerms(query);
  if (!terms.length) return [];
  return entries.flatMap((entry, index) => {
    if (!entry || typeof entry.title !== "string" || typeof entry.href !== "string" || typeof entry.body !== "string") return [];
    const title = fold(entry.title);
    const section = typeof entry.section === "string" ? fold(entry.section) : "";
    const body = fold(entry.body);
    let score = 0;
    for (const term of terms) {
      const inTitle = title.includes(term);
      const inSection = section.includes(term);
      const inBody = body.includes(term);
      if (!inTitle && !inSection && !inBody) return [];
      // Cap rewards per field so word repetition in long text cannot eclipse a title match.
      score += (inTitle ? 32 : 0) + (inSection ? 13 : 0) + (inBody ? 4 : 0);
    }
    if (title === phrase) score += 100;
    else if (title.startsWith(phrase)) score += 52;
    else if (title.includes(phrase)) score += 42;
    if (section.includes(phrase)) score += 16;
    if (body.includes(phrase)) score += 6;
    return [{ entry, index, score }];
  }).sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ entry }) => entry);
}

export function searchSnippet(value, query, limit = 185) {
  const text = value.trim().replace(/\s+/gu, " ");
  if (text.length <= limit) return text;
  const normalized = fold(text);
  const positions = searchTerms(query).map((term) => normalized.indexOf(term)).filter((position) => position >= 0);
  // Offsets align for NFKC when there is no length change (including ordinary and full-width text).
  const firstHit = positions.length && text.length === normalized.length ? Math.min(...positions) : 0;
  const start = Math.min(Math.max(firstHit - 42, 0), text.length - limit);
  const end = Math.min(start + limit, text.length);
  return (start ? "…" : "") + text.slice(start, end).trim() + (end < text.length ? "…" : "");
}

function escapeRegex(term) {
  return term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function appendMarked(el, value, query) {
  const terms = searchTerms(query).sort((a, b) => b.length - a.length);
  if (!terms.length) {
    el.textContent = value;
    return;
  }
  const pattern = new RegExp(terms.map(escapeRegex).join("|"), "giu");
  let cursor = 0;
  for (const match of value.matchAll(pattern)) {
    el.append(value.slice(cursor, match.index));
    const mark = el.ownerDocument.createElement("mark");
    mark.textContent = match[0];
    el.append(mark);
    cursor = match.index + match[0].length;
  }
  el.append(value.slice(cursor));
}

function createResult(doc, entry, href, query) {
  const result = doc.createElement("li");
  result.className = "search-result";

  const heading = doc.createElement("h2");
  const link = doc.createElement("a");
  link.className = "search-result-title";
  link.href = href;
  appendMarked(link, entry.title, query);
  heading.append(link);
  result.append(heading);

  if (typeof entry.section === "string" && entry.section.trim() && fold(entry.section) !== fold(entry.title)) {
    const section = doc.createElement("p");
    section.className = "search-result-section";
    section.textContent = entry.section;
    result.append(section);
  }

  const excerpt = searchSnippet(entry.body, query);
  if (excerpt) {
    const snippet = doc.createElement("p");
    snippet.className = "search-result-snippet";
    appendMarked(snippet, excerpt, query);
    result.append(snippet);
  }
  return result;
}

export function initSearch(doc = document, view = window) {
  const form = doc.querySelector("form[data-search][data-index]");
  if (!form) return;
  const input = form.querySelector('input[name="q"]');
  const status = doc.querySelector("[data-search-status]");
  const container = doc.querySelector("[data-search-results]");
  if (!input || !status || !container) return;
  const t = doc.documentElement.lang.toLowerCase().startsWith("zh") ? messages.zh : messages.en;
  let running = 0;
  let indexTask = null;

  function loadIndex() {
    if (!indexTask) {
      const indexUrl = safeSearchUrl(form.dataset.index, view.location.href);
      if (!indexUrl) return Promise.reject(new Error("Invalid local search index URL"));
      indexTask = view.fetch(indexUrl, { mode: "same-origin", redirect: "error", credentials: "same-origin" })
        .then((response) => {
          if (!response.ok) throw new Error("Could not download the search index");
          return response.json();
        })
        .then((entries) => {
          if (!Array.isArray(entries)) throw new Error("Expected a search index array");
          return entries;
        })
        .catch((error) => {
          indexTask = null;
          throw error;
        });
    }
    return indexTask;
  }

  async function show(query) {
    const request = ++running;
    const value = cleanQuery(query);
    container.replaceChildren();
    if (!value) {
      status.textContent = t.prompt;
      return;
    }
    status.textContent = t.loading;
    try {
      const entries = await loadIndex();
      if (request !== running) return;
      const matches = searchEntries(entries, value).flatMap((entry) => {
        const href = safeSearchUrl(entry.href, view.location.href);
        return href ? [{ entry, href }] : [];
      });
      const visible = matches.slice(0, resultLimit);
      for (const { entry, href } of visible) container.append(createResult(doc, entry, href, value));
      status.textContent = matches.length ? t.found(matches.length, visible.length) : t.empty(value);
    } catch {
      if (request === running) status.textContent = t.failed;
    }
  }

  function fromLocation() {
    input.value = cleanQuery(new URL(view.location.href).searchParams.get("q"));
    show(input.value);
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = cleanQuery(input.value);
    const url = new URL(view.location.href);
    if (query) url.searchParams.set("q", query);
    else url.searchParams.delete("q");
    if (url.href !== view.location.href) view.history.pushState(null, "", url.href);
    input.value = query;
    show(query);
  });
  view.addEventListener("popstate", fromLocation);
  fromLocation();
}

if (typeof document !== "undefined") initSearch();
