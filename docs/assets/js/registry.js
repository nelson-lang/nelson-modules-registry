/* Nelson module registry — dynamic listing (client-side, hash-routed).
   Reads registry.json and renders a sortable/searchable index plus a per-package
   view at #<name>, so the site always reflects the live registry — no build. */
(function () {
  "use strict";

  var RAW_BASE = "https://raw.githubusercontent.com/nelson-lang/nelson-modules-registry/master/";
  var SOURCES = {
    registry: ["../registry.json", RAW_BASE + "registry.json"],
    sig: ["../registry.json.sig", RAW_BASE + "registry.json.sig"],
    pubkey: ["../pubkey.ed25519", RAW_BASE + "pubkey.ed25519"]
  };

  var app = document.getElementById("app");
  var GROUPS = [];
  var STARS = {};        // repo "owner/name" -> star count (or null)
  var registryText = null, trustState = undefined; // undefined = unknown yet
  var ui = { q: "", platform: "", type: "", sortKey: "name", sortDir: 1 };

  // ---------- helpers ----------
  function asText(v) { return (typeof v === "string") ? v.trim() : ""; }
  function asList(v) { return Array.isArray(v) ? v.filter(function (x) { return x; }) : []; }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function repoUrl(p) { var r = asText(p.repository); return r ? r.replace(/\.git$/, "") : ""; }
  function repoSlug(p) {
    var m = repoUrl(p).match(/github\.com\/([^\/]+\/[^\/]+)/i);
    return m ? m[1] : "";
  }
  function artifactsOf(p) {
    var out = [];
    if (p.artifacts && typeof p.artifacts === "object" && !Array.isArray(p.artifacts)) {
      Object.keys(p.artifacts).forEach(function (plat) {
        var a = p.artifacts[plat] || {};
        out.push({ platform: plat, url: asText(a.source), checksum: asText(a.checksum) });
      });
    }
    var topSrc = asText(p.source);
    if (!out.length && topSrc) {
      out.push({ platform: asList(p.platforms).join(", ") || "all", url: topSrc, checksum: asText(p.checksum) });
    }
    return out;
  }
  function cmpVer(a, b) {
    var pa = String(a).split("."), pb = String(b).split(".");
    for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
      var na = parseInt(pa[i] || "0", 10), nb = parseInt(pb[i] || "0", 10);
      if (na !== nb) return na - nb;
    }
    return 0;
  }
  function typeTag(typ) { return typ ? '<span class="tag tag-' + esc(typ) + '">' + esc(typ) + "</span>" : ""; }

  function nameCellHtml(g) {
    var p = g.latest;
    var title = p.title || g.name;
    var id = (title !== g.name) ? '<span class="pkgid">' + esc(g.name) + "</span>" : "";
    var vmark = g.versions.length > 1 ? '<span class="vmark">' + g.versions.length + " versions</span>" : "";
    return '<a href="#' + encodeURIComponent(g.name) + '">' + esc(title) + "</a>" + vmark + id;
  }
  function rowHtml(g) {
    var p = g.latest;
    var plats = asList(p.platforms).map(function (pl) { return '<span class="tag">' + esc(pl) + "</span>"; }).join("");
    return '<tr data-name="' + esc(g.name) + '">' +
      '<td class="cell-name">' + nameCellHtml(g) + "</td>" +
      '<td class="cell-desc"><span>' + esc(p.summary || p.description || "") + "</span></td>" +
      '<td class="cell-plat">' + typeTag(asText(p.package_type)) + " " + plats + "</td>" +
      '<td class="cell-ver"><span class="pill pill-ver">v' + esc(p.version) + "</span></td></tr>";
  }

  // ---------- fetching ----------
  function fetchFirst(urls) {
    var i = 0;
    function attempt() {
      if (i >= urls.length) return Promise.reject(new Error("all sources failed"));
      return fetch(urls[i], { cache: "no-store" }).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.text();
      }).catch(function () { i++; return attempt(); });
    }
    return attempt();
  }

  // ---------- signature (best effort) ----------
  function hexToBytes(hex) {
    hex = (hex || "").replace(/[^0-9a-f]/gi, "");
    var out = new Uint8Array(hex.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }
  function verifySignature(regText, sigText, pubkeyText) {
    try {
      if (!window.crypto || !crypto.subtle) return Promise.resolve(null);
      var sig = JSON.parse(sigText);
      var entry = (sig.signatures || [])[0] || {};
      var pub = (pubkeyText || entry.public_key || "").replace(/[^0-9a-f]/gi, "");
      if (entry.public_key && pub && entry.public_key.toLowerCase() !== pub.toLowerCase()) return Promise.resolve(false);
      return crypto.subtle.importKey("raw", hexToBytes(pub), { name: "Ed25519" }, false, ["verify"])
        .then(function (key) {
          return crypto.subtle.verify({ name: "Ed25519" }, key, hexToBytes(entry.signature), new TextEncoder().encode(regText));
        }).catch(function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }
  function trustHtml() {
    if (trustState === undefined || trustState === null) return "";
    if (trustState) {
      return '<span class="trust ok"><svg viewBox="0 0 24 24"><path d="M12 2l8 3v6c0 5-3.4 8.6-8 11-4.6-2.4-8-6-8-11V5l8-3zm-1.2 13.2l5-5-1.4-1.4-3.6 3.6-1.6-1.6L7.8 12l3 3.2z"/></svg> Registry signature verified</span>';
    }
    return '<span class="trust warn">Signature could not be verified</span>';
  }

  // ---------- GitHub stars (best effort, cached) ----------
  function ensureStars(slug) {
    if (!slug || (slug in STARS)) return Promise.resolve();
    try {
      var cached = JSON.parse(sessionStorage.getItem("nmm_stars") || "{}");
      if (slug in cached) { STARS[slug] = cached[slug]; return Promise.resolve(); }
    } catch (e) { /* ignore */ }
    return fetch("https://api.github.com/repos/" + slug, { headers: { Accept: "application/vnd.github+json" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { STARS[slug] = (j && typeof j.stargazers_count === "number") ? j.stargazers_count : null; })
      .catch(function () { STARS[slug] = null; })
      .then(function () {
        try { var c = JSON.parse(sessionStorage.getItem("nmm_stars") || "{}"); c[slug] = STARS[slug]; sessionStorage.setItem("nmm_stars", JSON.stringify(c)); } catch (e) { /* ignore */ }
      });
  }
  function starsOf(g) { var s = repoSlug(g.latest); return (s in STARS) ? STARS[s] : undefined; }

  // ---------- GitHub release download counts (best effort, cached) ----------
  var DOWNLOADS = {}; // slug -> { assetFileName: count }
  function fileOf(url) { return (url || "").split("/").pop(); }
  function fetchReleases(slug) {
    if (DOWNLOADS[slug]) return Promise.resolve(DOWNLOADS[slug]);
    try {
      var cached = JSON.parse(sessionStorage.getItem("nmm_dl_" + slug) || "null");
      if (cached) { DOWNLOADS[slug] = cached; return Promise.resolve(cached); }
    } catch (e) { /* ignore */ }
    return fetch("https://api.github.com/repos/" + slug + "/releases?per_page=100", { headers: { Accept: "application/vnd.github+json" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (rels) {
        var map = {};
        if (Array.isArray(rels)) rels.forEach(function (rel) {
          (rel.assets || []).forEach(function (a) {
            if (a && a.name && typeof a.download_count === "number") map[a.name] = a.download_count;
          });
        });
        DOWNLOADS[slug] = map;
        try { sessionStorage.setItem("nmm_dl_" + slug, JSON.stringify(map)); } catch (e) { /* ignore */ }
        return map;
      })
      .catch(function () { DOWNLOADS[slug] = {}; return {}; });
  }
  function annotateDownloads(g) {
    var slug = repoSlug(g.latest);
    if (!slug) return;
    fetchReleases(slug).then(function (map) {
      var total = 0, any = false;
      app.querySelectorAll(".dlcount[data-file]").forEach(function (span) {
        var c = map[span.getAttribute("data-file")];
        if (typeof c === "number") { span.textContent = " · " + c.toLocaleString() + " download" + (c === 1 ? "" : "s"); any = true; }
      });
      // total across the toolbox's own artifacts (latest + history)
      var seen = {};
      g.versions.forEach(function (v) {
        artifactsOf(v).forEach(function (a) {
          var f = fileOf(a.url);
          if (f && !(f in seen) && typeof map[f] === "number") { seen[f] = 1; total += map[f]; any = true; }
        });
      });
      if (any) { g._dlTotal = total; renderDetailStats(g); }
    });
  }
  function renderDetailStats(g) {
    var slot = app.querySelector("#d-stats");
    if (!slot) return;
    var parts = [];
    var s = starsOf(g);
    if (typeof s === "number") {
      parts.push('<a class="stat" href="' + esc(repoUrl(g.latest)) + '">★ ' + s.toLocaleString() + " star" + (s === 1 ? "" : "s") + "</a>");
    }
    if (typeof g._dlTotal === "number") {
      parts.push('<span class="stat">↓ ' + g._dlTotal.toLocaleString() + " downloads total</span>");
    }
    slot.innerHTML = parts.join("");
  }
  function fillDetailStars(g) {
    ensureStars(repoSlug(g.latest)).then(function () { renderDetailStats(g); });
  }

  // ---------- grouping ----------
  function buildGroups(packages) {
    var byName = {};
    packages.forEach(function (p) {
      var name = asText(p.name) || asText(p.title) || "(unnamed)";
      (byName[name] = byName[name] || []).push(p);
    });
    return Object.keys(byName).map(function (name) {
      var versions = byName[name].sort(function (a, b) { return cmpVer(b.version, a.version); });
      return { name: name, latest: versions[0], versions: versions };
    });
  }

  // ---------- index view ----------
  function filtered() {
    var q = ui.q.toLowerCase();
    var rows = GROUPS.filter(function (g) {
      var p = g.latest;
      if (ui.platform && asList(p.platforms).indexOf(ui.platform) === -1) return false;
      if (ui.type && asText(p.package_type) !== ui.type) return false;
      if (q) {
        var hay = [p.name, p.title, p.summary, p.description].map(asText).join(" ").toLowerCase() +
          " " + asList(p.keywords).join(" ").toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    var dir = ui.sortDir;
    rows.sort(function (a, b) {
      var r;
      if (ui.sortKey === "version") r = cmpVer(a.latest.version, b.latest.version);
      else if (ui.sortKey === "stars") {
        var sa = starsOf(a), sb = starsOf(b);
        sa = (typeof sa === "number") ? sa : -1; sb = (typeof sb === "number") ? sb : -1;
        r = sa - sb;
      } else r = a.name.localeCompare(b.name);
      return r * dir || a.name.localeCompare(b.name);
    });
    return rows;
  }

  function platformOptions() {
    var set = {};
    GROUPS.forEach(function (g) { asList(g.latest.platforms).forEach(function (p) { set[p] = 1; }); });
    return '<option value="">All platforms</option>' + Object.keys(set).sort().map(function (p) {
      return '<option value="' + esc(p) + '"' + (ui.platform === p ? " selected" : "") + ">" + esc(p) + "</option>";
    }).join("");
  }
  function th(key, label) {
    var cls = "sortable" + (ui.sortKey === key ? (ui.sortDir === 1 ? " sort-asc" : " sort-desc") : "");
    return '<th class="' + cls + '" data-key="' + key + '">' + label + "</th>";
  }
  function renderIndex() {
    var rows = filtered();
    var body = rows.map(rowHtml).join("");

    var total = GROUPS.length;
    var countTxt = rows.length === total
      ? total + " toolbox" + (total === 1 ? "" : "es")
      : rows.length + " of " + total + " toolboxes";

    app.innerHTML =
      '<section class="hero"><div class="container">' +
      "<h1>Module registry</h1>" +
      '<p class="lede">Browse, search and install toolboxes for Nelson with the Nelson Module Manager <code>nmm</code>.</p>' +
      '<div class="controls">' +
      '<div class="search"><svg viewBox="0 0 24 24"><path d="M21 21l-4.3-4.3M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14z"/></svg>' +
      '<input id="q" type="search" placeholder="Search toolboxes by name, summary or keyword…" autocomplete="off" aria-label="Search toolboxes" value="' + esc(ui.q) + '" /></div>' +
      '<select id="platform" aria-label="Filter by platform">' + platformOptions() + "</select>" +
      '<select id="type" aria-label="Filter by type"><option value="">All types</option>' +
      '<option value="source"' + (ui.type === "source" ? " selected" : "") + ">source</option>" +
      '<option value="binary"' + (ui.type === "binary" ? " selected" : "") + ">binary</option></select>" +
      "</div></div></section>" +
      '<div class="container"><div class="resultbar"><span class="count">' + countTxt + "</span>" + trustHtml() + "</div>" +
      '<div class="table-wrap"><table class="pkgs"><thead><tr>' +
      th("name", "Name") + "<th>Description</th><th>Platforms</th>" + th("version", "Version") +
      "</tr></thead><tbody>" + body + "</tbody></table></div>" +
      (rows.length ? "" : '<div class="empty">No toolbox matches your search.</div>') +
      "</div>";

    var q = document.getElementById("q");
    q.addEventListener("input", function () { ui.q = q.value; syncUrl(); updateTableOnly(); });
    document.getElementById("platform").addEventListener("change", function (e) { ui.platform = e.target.value; syncUrl(); updateTableOnly(); });
    document.getElementById("type").addEventListener("change", function (e) { ui.type = e.target.value; syncUrl(); updateTableOnly(); });
    wireTable();
  }

  // Re-render only the table body + count + header sort marks (keeps input focus).
  function updateTableOnly() {
    var rows = filtered();
    var tbody = app.querySelector("table.pkgs tbody");
    if (!tbody) { renderIndex(); return; }
    tbody.innerHTML = rows.map(rowHtml).join("");
    var total = GROUPS.length;
    app.querySelector(".count").textContent = rows.length === total
      ? total + " toolbox" + (total === 1 ? "" : "es")
      : rows.length + " of " + total + " toolboxes";
    app.querySelectorAll("thead th[data-key]").forEach(function (h) {
      h.className = "sortable" + (ui.sortKey === h.getAttribute("data-key") ? (ui.sortDir === 1 ? " sort-asc" : " sort-desc") : "");
    });
    wireRows();
  }

  function wireTable() {
    app.querySelectorAll("thead th[data-key]").forEach(function (h) {
      h.addEventListener("click", function () {
        var key = h.getAttribute("data-key");
        if (ui.sortKey === key) ui.sortDir *= -1; else { ui.sortKey = key; ui.sortDir = 1; }
        syncUrl(); updateTableOnly();
      });
    });
    wireRows();
  }
  function wireRows() {
    app.querySelectorAll("table.pkgs tbody tr").forEach(function (tr) {
      tr.addEventListener("click", function (e) {
        if (e.target.closest("a")) return;
        location.hash = "#" + encodeURIComponent(tr.getAttribute("data-name"));
      });
    });
  }

  // ---------- detail view ----------
  function versionBlock(p, primary) {
    var arts = artifactsOf(p);
    var deps = (p.dependencies && typeof p.dependencies === "object") ? Object.keys(p.dependencies) : [];
    var lines = "";
    arts.forEach(function (a) {
      if (a.checksum) lines += '<div class="row">SHA-256 (' + esc(a.platform) + '): <code>' + esc(a.checksum) + "</code></div>";
    });
    if (deps.length) {
      lines += '<div class="row">Dependencies: ' + deps.map(function (d) {
        return '<a href="#' + encodeURIComponent(d) + '">' + esc(d) + "</a> " + esc(p.dependencies[d] || "");
      }).join(", ") + "</div>";
    }
    lines += '<div class="row">Requires Nelson ' + esc(p.nelson || "") + "</div>";
    var dl = arts.filter(function (a) { return a.url; }).map(function (a) {
      return '<span class="dlwrap"><a class="btn btn-ghost" href="' + esc(a.url) + '">Download ' + esc(a.platform) + " .nmz</a>" +
        '<span class="dlcount" data-file="' + esc(fileOf(a.url)) + '"></span></span>';
    }).join("");
    return { lines: lines, dl: dl };
  }

  function renderDetail(name) {
    var g = GROUPS.filter(function (x) { return x.name === name; })[0];
    if (!g) { location.hash = ""; return; }
    var p = g.latest;
    var repo = repoUrl(p);
    var vb = versionBlock(p, true);

    var meta = "";
    function row(label, val) { if (val) meta += "<tr><th>" + esc(label) + "</th><td>" + val + "</td></tr>"; }
    row("Version", esc(p.version));
    row("Type", esc(p.package_type));
    row("Platforms", esc(asList(p.platforms).join(", ")));
    row("Requires Nelson", esc(p.nelson));
    row("License", esc(p.license));
    row("Authors", esc(asList(p.authors).join(", ")));
    if (repo) row("Repository", '<a href="' + esc(repo) + '">' + esc(repo) + "</a>");
    var kw = asList(p.keywords);
    if (kw.length) row("Keywords", '<div class="keywords">' + kw.map(function (k) { return '<a class="tag kw" href="#" data-kw="' + esc(k) + '">' + esc(k) + "</a>"; }).join("") + "</div>");

    var history = "";
    if (g.versions.length > 1) {
      history = '<div class="history"><h2>Version history</h2>' + g.versions.slice(1).map(function (v) {
        var b = versionBlock(v, false);
        return '<div class="ver"><div class="ver-head"><span class="ver-title">v' + esc(v.version) + "</span>" + b.dl + "</div>" +
          '<div class="ver-meta">' + b.lines + "</div></div>";
      }).join("") + "</div>";
    }

    var cmd = "nmm('install', '" + g.name + "')";
    app.innerHTML =
      '<div class="container detail">' +
      '<div class="crumbs"><a class="back" href="#">← Back to index</a></div>' +
      '<div class="d-head"><h1 class="d-name">' + esc(p.title || g.name) + "</h1>" +
      '<span class="pill pill-ver">v' + esc(p.version) + "</span>" +
      (p.title && p.title !== g.name ? '<span class="pkgid">' + esc(g.name) + "</span>" : "") + "</div>" +
      '<p class="d-sum">' + esc(p.summary || "") + "</p>" +
      '<p class="d-stats" id="d-stats"></p>' +
      '<div class="install"><div class="install-text"><p class="install-label">Install from Nelson</p>' +
      "<code>" + esc(cmd) + "</code></div>" +
      '<button class="copy" data-cmd="' + esc(cmd) + '">⧉ Copy</button></div>' +
      (asText(p.description) && p.description !== p.summary ? '<p class="d-desc">' + esc(p.description) + "</p>" : "") +
      '<table class="d-meta"><tbody>' + meta + "</tbody></table>" +
      '<div class="d-actions">' + (repo ? '<a class="btn btn-solid" href="' + esc(repo) + '">View repository</a>' : "") + vb.dl + "</div>" +
      history +
      "</div>";

    var btn = app.querySelector(".copy");
    btn.addEventListener("click", function () {
      var txt = btn.getAttribute("data-cmd");
      var done = function () { btn.classList.add("done"); btn.textContent = "✓ Copied"; setTimeout(function () { btn.classList.remove("done"); btn.innerHTML = "⧉ Copy"; }, 1500); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, done);
      else done();
    });
    app.querySelectorAll("a.kw[data-kw]").forEach(function (a) {
      a.addEventListener("click", function (e) { e.preventDefault(); gotoSearch(a.getAttribute("data-kw")); });
    });
    window.scrollTo(0, 0);
    renderDetailStats(g);
    fillDetailStars(g);
    annotateDownloads(g);
  }

  // ---------- url state (shareable filters) ----------
  function buildQuery() {
    var pr = new URLSearchParams();
    if (ui.q) pr.set("q", ui.q);
    if (ui.platform) pr.set("platform", ui.platform);
    if (ui.type) pr.set("type", ui.type);
    if (ui.sortKey && ui.sortKey !== "name") pr.set("sort", ui.sortKey);
    if (ui.sortDir === -1) pr.set("dir", "desc");
    return pr.toString();
  }
  function parseQuery() {
    var pr = new URLSearchParams(location.search);
    ui.q = pr.get("q") || "";
    ui.platform = pr.get("platform") || "";
    ui.type = pr.get("type") || "";
    ui.sortKey = pr.get("sort") || "name";
    ui.sortDir = pr.get("dir") === "desc" ? -1 : 1;
  }
  function syncUrl() {
    var qs = buildQuery();
    history.replaceState({}, "", location.pathname + (qs ? "?" + qs : "") + (location.hash || ""));
  }
  function gotoSearch(kw) {
    ui = { q: kw, platform: "", type: "", sortKey: "name", sortDir: 1 };
    var qs = buildQuery();
    history.pushState({}, "", location.pathname + (qs ? "?" + qs : ""));
    renderIndex();
    window.scrollTo(0, 0);
  }

  // ---------- router ----------
  function route() {
    if (!GROUPS.length) return;
    var name = decodeURIComponent((location.hash || "").replace(/^#/, ""));
    if (name) { renderDetail(name); } else { parseQuery(); renderIndex(); }
  }

  function fail(msg) {
    app.innerHTML = '<div class="container"><div class="error">Could not load the registry. ' + esc(msg) + "</div></div>";
  }

  function skeletonHtml() {
    var rows = "";
    for (var i = 0; i < 6; i++) rows += '<tr><td><span class="sk sk-name"></span></td><td><span class="sk sk-desc"></span></td><td><span class="sk sk-plat"></span></td><td><span class="sk sk-ver"></span></td></tr>';
    return '<section class="hero"><div class="container"><h1>Module registry</h1>' +
      '<p class="lede">Browse, search and install toolboxes for Nelson with the Nelson Module Manager <code>nmm</code>.</p>' +
      '<div class="controls"><div class="search"><svg viewBox="0 0 24 24"><path d="M21 21l-4.3-4.3M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14z"/></svg>' +
      '<input type="search" placeholder="Search toolboxes…" disabled aria-hidden="true" /></div></div></div></section>' +
      '<div class="container"><div class="resultbar"><span class="count">Loading the registry…</span></div>' +
      '<div class="table-wrap"><table class="pkgs"><thead><tr><th>Name</th><th>Description</th><th>Platforms</th><th>Version</th></tr></thead><tbody>' + rows + "</tbody></table></div></div>";
  }

  // ---------- boot ----------
  window.addEventListener("hashchange", route);
  window.addEventListener("popstate", route);
  document.addEventListener("keydown", function (e) {
    if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey &&
        !/^(input|textarea|select)$/i.test((e.target && e.target.tagName) || "")) {
      var box = document.getElementById("q");
      if (box) { e.preventDefault(); box.focus(); box.select(); }
    }
  });
  app.innerHTML = skeletonHtml();

  fetchFirst(SOURCES.registry).then(function (text) {
    registryText = text;
    var data = JSON.parse(text);
    GROUPS = buildGroups(Array.isArray(data.packages) ? data.packages : []);
    route();
    // non-blocking enrichments: signature badge + GitHub stars
    Promise.all([
      fetchFirst(SOURCES.sig).catch(function () { return null; }),
      fetchFirst(SOURCES.pubkey).catch(function () { return null; })
    ]).then(function (res) {
      if (!res[0]) { trustState = null; return; }
      return verifySignature(registryText, res[0], res[1]).then(function (st) {
        trustState = st;
        var bar = app.querySelector(".resultbar");
        if (bar && !location.hash.replace(/^#/, "")) {
          var old = bar.querySelector(".trust"); if (old) old.remove();
          bar.insertAdjacentHTML("beforeend", trustHtml());
        }
      });
    });
  }).catch(function (e) { fail(e.message || String(e)); });
})();
