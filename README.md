# LLM Note Graph Connector — Obsidian plugin

Read-only Obsidian plugin that projects your **llm-note knowledge graph** (entities +
relationships) into a vault as linked markdown notes, and keeps it current via the backend's
change feed. Browse your graph in Obsidian — graph view, backlinks, search, mobile — without
the backend ever depending on Obsidian.

- **Read-only:** the plugin only *reads* the backend (GETs) and writes notes into a folder it
  owns. It never modifies your graph.
- **Cross-platform:** desktop + mobile (uses Obsidian's `requestUrl`, no desktop-only APIs).
- **You run your own server.** The backend URL is a setting you fill in; nothing is hardcoded.

> Requires your own [llm-note backend](https://github.com/) with the read API + `/api/auth/login`
> and `/api/sync/changes`. This plugin is the consumer side only.

## Install

### Via BRAT (recommended — works on desktop and mobile, auto-updates)
1. Install **BRAT** (Settings → Community plugins → Browse → "BRAT") and enable it.
2. BRAT → **Add beta plugin** → enter this repo: `Liang-Chu/obsidian-llm-note-connector`.
3. Enable **LLM Note Graph Connector** in Community plugins.
4. Open its settings → enter your **Backend URL** → **Sign in** (your portal username/password).

BRAT auto-updates the plugin whenever a new release is published here.

### Manual
Download `main.js` + `manifest.json` from the [latest release](../../releases/latest) into
`<vault>/.obsidian/plugins/llm-note-obs-connector/`, then enable it in Community plugins.

## Use

- **A dedicated vault is recommended.** Leave the **Managed folder** setting *empty* to use the
  whole vault as the database (notes land at the root: `People/`, `Organizations/`, …). Only
  files the plugin generated are ever deleted — your own notes are left alone.
- Signs in with the **same username/password as your management portal**; the session is
  **revocable from the portal** (revoke → the plugin signs out, vault intact).
- Syncs on load and every 15 min (configurable; `0` = manual). Commands: **Pull now**,
  **Full re-sync (rebuild)**, **Open graph index**, **Show sync status**.

## Develop

```bash
npm install
npm run test       # vitest (pure core + fake-backed end-to-end)
npm run typecheck  # tsc --noEmit
npm run build      # esbuild → main.js
npm run dev        # esbuild watch
```

Architecture is **pure core + thin shell**: render/sync logic is pure and unit-tested; Obsidian
and HTTP sit behind two small ports (`Transport`, `VaultIO`) that tests replace with fakes.

## Releasing

Automated via [`.github/workflows/release.yml`](.github/workflows/release.yml): bump `version` in
`manifest.json` (and add it to `versions.json`), commit, and push to `main`. CI builds and
publishes a GitHub Release for the new version — which BRAT then auto-updates from.

```bash
# edit manifest.json: "version": "0.1.1"
git commit -am "Release 0.1.1" && git push
```

Pushing without changing the version is a no-op (the release for that version already exists).

## License

MIT
