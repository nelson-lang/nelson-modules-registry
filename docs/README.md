# Registry website (`docs/`)

A static site that lists the toolboxes published in `registry.json`, in the
style of the [Nelson website](https://github.com/nelson-lang/nelson-website) and
with a browsing experience modelled on the
[Octave packages site](https://gnu-octave.github.io/packages/).

It is **fully dynamic**: the page reads `registry.json` at load time and renders
everything in the browser, so it always reflects the live registry — no build
step and no extra CI.

## What it does

- **Index**: a sortable, searchable table (Name · Description · Platforms · Stars
  · Version). Click a column header to sort; type to filter; filter by platform
  and type.
- **Per-package view** at `#<name>` (client-side hash route): summary, install
  command with a copy button, metadata (version, platforms, required Nelson
  version, license, authors, repository, keywords), SHA-256 checksum, download
  links, and a **Version history** section listing every published version.
- **GitHub stars**: fetched best-effort from the GitHub API per repository and
  cached for the session; missing or rate-limited repos simply show no count.
- **Download counts**: per-asset `download_count` from the repository's GitHub
  releases, shown next to each download button (latest and every past version)
  plus a per-toolbox total; best-effort and session-cached.
- **Signature badge**: best-effort Ed25519 verification of `registry.json`
  against `registry.json.sig` / `pubkey.ed25519` (via WebCrypto). Shown only when
  it verifies.
- **Shareable views**: the search box, platform and type filters, and sort are
  reflected in the URL query string (e.g. `?q=ecg&platform=all`), so a filtered
  view can be bookmarked or shared. Per-package views live at `#<name>`.
- **Keyboard**: press `/` to focus the search box.
- **Clickable keywords**: a keyword on a package page re-runs the search on the
  index.
- **Dark mode**: follows `prefers-color-scheme`; the deep-blue nav and hero stay
  constant, the body flips.
- **Favicon + logo**: the Nelson golden-spiral mark (`favicon.svg`), plus
  OpenGraph / Twitter meta for link previews.
- **Loading skeleton** while the registry is being fetched.

## Files

- `index.html` — shell (nav, footer, `#app` mount point).
- `assets/css/registry.css` — styling, mirroring the Nelson design tokens.
- `assets/js/registry.js` — fetch, router, table, detail view, stars, copy,
  signature.

## Where the data comes from

`registry.js` fetches, in order:

1. `../registry.json` — a same-origin copy (works when the registry sits one
   level above `docs/`, e.g. when serving the repo root locally).
2. `https://raw.githubusercontent.com/nelson-lang/nelson-modules-registry/master/registry.json`
   — the canonical raw file, the same URL Nelson uses. This is the fallback and
   the normal path for a `docs/`-based GitHub Pages deployment.

The same two-step lookup is used for `registry.json.sig` and `pubkey.ed25519`.

## Deploy with GitHub Pages

Settings → Pages → Build and deployment:

- Source: **Deploy from a branch**
- Branch: **master**, folder: **/docs**

Published at `https://nelson-lang.github.io/nelson-modules-registry/`. Nothing
here touches `registry.json` or the signing workflow.

## Local preview

Serve the **repository root** (so `../registry.json` resolves locally) and open
`/docs/`:

```sh
python -m http.server 8080
# then open http://localhost:8080/docs/
```
