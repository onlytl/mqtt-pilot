# MQTT Pilot website

The website is a static bilingual site (home, download, docs, changelog, FAQ, tutorials, and docs search). Build it from the repository root with Bun 1.4 or newer:

```sh
bun run build:site
bun run website/check.ts
bun test website/download.test.ts website/release-history.test.ts website/search.test.ts
```

Output goes to `website/dist/`. The default base path is `/mqtt-pilot`, matching GitHub Pages; use the same value for build and verification. For a server at the domain root, export `PAGES_BASE_PATH=""`. Set `PAGES_SITE_ORIGIN` to the expected origin when generating canonical links and the sitemap for a different host.

- `content.ts` contains the bilingual home page and navigation copy. The demo in `public/demo.js` is local and does not connect to a broker.
- `public/media/` contains recordings of the v0.4.1 desktop app with synthetic data. The page does not request the MP4 until playback is requested.
- `guides/{zh-CN,en}.md` contain the documentation. Preserve heading IDs so old links keep working in both languages.
- `faq/` and `tutorials/` hold bilingual learning pages; examples live in `public/examples/`. Both language indexes are rebuilt from the guide, FAQ, and tutorials. The browser searches its own index without sending queries to a search service.
- Both changelog pages combine repository release notes with the published GitHub archives, including version-specific package and checksum links.
- The package list comes from the latest stable GitHub Release and is checked against its SHA-256 manifest. Use `PAGES_OFFLINE=1` for a deterministic build from the pinned snapshot; Pull requests use that snapshot without a GitHub token. Deployment builds use `PAGES_REQUIRE_LIVE_RELEASE=1` to fail if live metadata cannot be verified.

The [Pages workflow](../.github/workflows/pages.yml) validates website pull requests without deploying them. Only trusted main builds are deployed, including refreshes triggered by a successful release workflow.
