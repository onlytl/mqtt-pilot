# MQTT Pilot website

Build the static site from the repository root with Bun 1.4 or later.

```sh
bun run build:site
```

The generated files are written to `website/dist/`. Set `PAGES_BASE_PATH` to an empty string when serving that directory at `/` for local testing. The default path is `/mqtt-pilot` to match the hosted site.

- Edit `content.ts` for home page and navigation copy.
- Edit `guides/zh-CN.md` and `guides/en.md` for the user documentation. Retain each `{#section-id}` so links continue to work in both languages.
- Edit the repository’s `CHANGELOG.md` to update both changelog pages. Released versions appear automatically on the next deployment.
- The site uses the app icon and screenshots from `resources/` and `docs/screenshots/`.

The `Project website` workflow builds and publishes the site after relevant changes reach `main`. The publishing source in repository settings is GitHub Actions. [Pages workflow](../.github/workflows/pages.yml)
