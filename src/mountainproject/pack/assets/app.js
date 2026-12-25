function start(P, BASE, packNames, currentPack, packMeta) {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // MP text uses single newlines as paragraph breaks and also inside sentences (around links and bold text).
  // Join lines that continue a sentence, keep the rest as short paragraphs; the words themselves are untouched.
  function prose(t) {
    const out = []; let blank = true;
    String(t ?? "").replace(/\r/g, "").split("\n").forEach((raw) => {
      const l = raw.trim(); if (!l) { blank = true; return; }
      const prev = out[out.length - 1];
      if (!blank && prev !== undefined) {
        if (/\($/.test(prev) || /^[,.;:)\]]/.test(l)) { out[out.length - 1] = prev + l; blank = false; return; }
        if ((!/[.!?:;"\u201d)\]]$/.test(prev) && /^[a-z(\[]/.test(l)) || /[,\u2013\u2014/-]$/.test(prev)) { out[out.length - 1] = prev + " " + l; return; }
      }
      out.push(l); blank = false;
    });
    return out.map((p) => `<p>${esc(p).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')}</p>`).join("");
  }
  const AVC = ["#3e63dd", "#30a46c", "#e5484d", "#8e4ec6", "#d98b1b", "#0e9aa7"];
  const avatarColor = (n) => { let h = 0; for (const ch of String(n || "?")) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return AVC[h % AVC.length]; };
  const commentsHtml = (list) => `<div class="comments">${list.map((c, i) => `<div class="cm${i >= 8 ? " late" : ""}"><span class="av" style="background:${avatarColor(c.by)}">${esc((String(c.by || "?").trim().charAt(0) || "?").toUpperCase())}</span><div class="cm-main"><div class="cm-head"><b>${esc(c.by)}</b><small>${esc(c.at)}</small></div><div class="cm-body prose clamp">${prose(c.body)}</div></div></div>`).join("")}${list.length > 8 ? `<button type="button" class="more" data-allcm>Show all ${list.length} comments</button>` : ""}</div>`;
  function wireComments(el) {
    el.querySelectorAll(".cm-body.clamp:not(.over)").forEach((b) => { if (b.offsetParent && b.scrollHeight > b.clientHeight + 4) { b.classList.add("over"); const m = document.createElement("button"); m.type = "button"; m.className = "cm-more"; m.textContent = "Read more"; m.onclick = () => { b.classList.remove("clamp", "over"); m.remove(); }; b.after(m); } });
    el.querySelectorAll("[data-allcm]").forEach((b) => (b.onclick = () => { const box = b.parentElement; box.classList.add("all"); b.remove(); wireComments(box); }));
  }
  // Route-type colours. "pastel" is also what the list pills use; the others are tinted down for the pills.
  const PALETTES = {
    pastel: { name: "Pastel", f: { Sport: "#fbd9d6", Trad: "#d6e3fb", TR: "#d3efdd", Boulder: "#e6dbf7", Aid: "#fde8c8", Mixed: "#d9eef0", Other: "#e3e3df" }, s: { Sport: "#d9726b", Trad: "#5b83d6", TR: "#4aa874", Boulder: "#8a63c4", Aid: "#d9962e", Mixed: "#4aa3ab", Other: "#9a9a94" } },
    bold: { name: "Bold", f: { Sport: "#e5484d", Trad: "#3e63dd", TR: "#30a46c", Boulder: "#8e4ec6", Aid: "#e08a1e", Mixed: "#2a9fa8", Other: "#889096" } },
    safe: { name: "Colour-blind safe", f: { Sport: "#E69F00", Trad: "#0072B2", TR: "#009E73", Boulder: "#CC79A7", Aid: "#8a8a8a", Mixed: "#56B4E9", Other: "#9a9a9a" } },
    desert: { name: "Desert", f: { Sport: "#c8553d", Trad: "#2f6f73", TR: "#8a9a3a", Boulder: "#7b4b94", Aid: "#a08a6a", Mixed: "#5a8a9a", Other: "#9a9488" } }
  };
  let COLORS = PALETTES.pastel.f, STROKES = PALETTES.pastel.s;
  const mixWhite = (hex, k) => { const n = parseInt(hex.slice(1), 16), m = (x) => Math.round(x + (255 - x) * k); return `rgb(${m(n >> 16)},${m((n >> 8) & 255)},${m(n & 255)})`; };
  const ACCENTS = { green: null, purple: { l: "#5b3f9e", d: "#b9a0ee" }, blue: { l: "#1f5f99", d: "#7fb4ee" }, teal: { l: "#136b6b", d: "#6cc6c6" }, orange: { l: "#b5541a", d: "#f0a070" }, rose: { l: "#a8325a", d: "#ec8fb0" } };
  const TYPE_LABEL = { Sport: "Sport", Trad: "Trad", TR: "TR", Boulder: "Boulder", Aid: "Aid", Mixed: "Mixed" };
  const typeTag = (r) => { const t = (r.types || []).find((x) => TYPE_LABEL[x]); return t ? `<span class="tt t-${t}">${TYPE_LABEL[t]}</span>` : ""; };
  const typeOf = (r) => (r.types || []).find((t) => COLORS[t] && t !== "Other") || "Other";
  const color = (r) => COLORS[typeOf(r)];
  const ringOf = (r) => (STROKES ? STROKES[typeOf(r)] : "#fff");
  const short = (n) => String(n).replace(/ (Rock |Boulder(ing|s)? )?Climbing$/, "");

  // ---------- indexes
  const areaById = Object.fromEntries(P.areas.map((a) => [a.id, a]));
  const routeById = Object.fromEntries(P.routes.map((r) => [r.id, r]));
  const childrenOf = {}, routesByArea = {}, photosBy = {}, commentsBy = {};
  P.areas.forEach((a) => (childrenOf[a.parent] ||= []).push(a));
  Object.values(childrenOf).forEach((l) => l.sort((a, b) => (a.ord ?? 0) - (b.ord ?? 0)));
  P.routes.forEach((r) => (routesByArea[r.area] ||= []).push(r));
  Object.values(routesByArea).forEach((l) => l.sort((a, b) => (a.ord ?? 0) - (b.ord ?? 0)));
  P.photos.forEach((p) => (photosBy[p.pt + ":" + p.pid] ||= []).push(p));
  P.comments.forEach((c) => (commentsBy[c.pt + ":" + c.pid] ||= []).push(c));
  const photoSrc = (p, big) => `${BASE}photos/${big && p.medium ? "medium" : p.thumb ? "thumb" : "medium"}/${p.id}.jpg`;
  const hasImg = (p) => p.thumb || p.medium;

  const subtreeCache = {};
  function subtree(id) { // area ids of id and everything below it
    if (subtreeCache[id]) return subtreeCache[id];
    const out = [id]; (childrenOf[id] || []).forEach((c) => out.push(...subtree(c.id)));
    return (subtreeCache[id] = out);
  }
  const routesIn = (id) => subtree(id).flatMap((a) => routesByArea[a] || []);
  const hasRoutes = (id) => subtree(id).some((a) => (routesByArea[a] || []).length);
  const isWall = (a) => (routesByArea[a.id] || []).length > 0;
  function areaPath(id, stopAtRoot = true) {
    const out = [];
    for (let a = areaById[id]; a && !(stopAtRoot && a.id === P.root.id); a = areaById[a.parent]) out.unshift(short(a.n));
    return out.join(" › ");
  }
  const inArea = (areaId, rootId) => { for (let a = areaById[areaId]; a; a = areaById[a.parent]) if (a.id === rootId) return true; return false; };
  const photoOwner = (p) => (p.pt === "route" ? routeById[p.pid] : areaById[p.pid]);
  function photosIn(id) { // every distinct photo of an area, its routes, and everything below
    const seen = new Set(), out = [];
    subtree(id).forEach((aid) => {
      [...(photosBy["area:" + aid] || []), ...(routesByArea[aid] || []).flatMap((r) => photosBy["route:" + r.id] || [])]
        .forEach((p) => { if (hasImg(p) && !seen.has(p.id)) { seen.add(p.id); out.push(p); } });
    });
    return out;
  }
  const wallPos = {}; // map position of each wall: its own coordinate, else the middle of its routes
  P.areas.forEach((a) => {
    if (a.lat != null) { wallPos[a.id] = [a.lat, a.lon]; return; }
    const rs = (routesByArea[a.id] || []).filter((r) => r.lat != null);
    if (rs.length) wallPos[a.id] = [rs.reduce((s, r) => s + r.lat, 0) / rs.length, rs.reduce((s, r) => s + r.lon, 0) / rs.length];
  });

  // ---------- stars (saved on the phone, per pack): "r:<id>" for routes, "a:<id>" for walls and areas
  // ---------- settings (typical app preferences, saved on the phone)
  let SET = { theme: "system", units: "imperial", bounds: "on", terrain: 1.0, palette: "pastel", accent: "green" };
  try { Object.assign(SET, JSON.parse(localStorage.getItem("settings") || "{}")); } catch (e) { /* keep defaults */ }
  function applySettings() {
    const root = document.documentElement;
    if (SET.theme === "system") delete root.dataset.theme; else root.dataset.theme = SET.theme;
    const dark = SET.theme === "dark" || (SET.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches), ac = ACCENTS[SET.accent || "green"];
    if (ac) { root.style.setProperty("--accent", dark ? ac.d : ac.l); root.style.setProperty("--accent-ink", dark ? "#14110f" : "#ffffff"); } else { root.style.removeProperty("--accent"); root.style.removeProperty("--accent-ink"); }
    const pal = PALETTES[SET.palette] || PALETTES.pastel; COLORS = pal.f; STROKES = pal.s || null;
    Object.keys(pal.f).forEach((t) => root.style.setProperty("--t-" + t, pal.s ? pal.f[t] : mixWhite(pal.f[t], 0.72)));
  }
  applySettings();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applySettings());
  const st1 = (x) => +(+x).toFixed(1);
  const fmtLen = (ft) => SET.units === "metric" ? `${Math.round(ft * 0.3048)} m` : `${ft} ft`;
  const starKey = "stars:" + (currentPack || P.root.name);
  let saved = []; try { saved = JSON.parse(localStorage.getItem(starKey) || "[]"); } catch (e) { /* ignore */ }
  const starred = new Set(saved);
  const hotArea = (id) => { for (let a = areaById[id]; a; a = areaById[a.parent]) if (starred.has("a:" + a.id)) return true; return false; };
  const starBtn = (k) => `<button type="button" class="star${starred.has(k) ? " on" : ""}" data-star="${k}" aria-label="Star">${starred.has(k) ? "\u2605" : "\u2606"}</button>`;
  function toggleStar(k) {
    starred.has(k) ? starred.delete(k) : starred.add(k);
    localStorage.setItem(starKey, JSON.stringify([...starred]));
    const on = starred.has(k); queueStar(k, on);
    document.querySelectorAll(`[data-star="${k}"]`).forEach((b) => { b.classList.toggle("on", on); b.textContent = on ? "\u2605" : "\u2606"; const row = b.closest(".row"); if (row) row.classList.toggle("starred", on); });
    redraw();
  }

  // ---------- ticks: who is logging
  const PEOPLE = ["Peter", "Celina"];
  let LOG = []; try { LOG = JSON.parse(localStorage.getItem("log") || "[]"); } catch (e) { /* ignore */ }
  let logPerson = localStorage.getItem("logPerson"); if (!PEOPLE.includes(logPerson)) logPerson = "Peter";
  let logViewPerson = logPerson;
  const tickState = (rid) => { const es = LOG.filter((e) => e.route === rid && e.person === logPerson); return es.some((e) => e.sent) ? "sent" : es.length ? "tried" : ""; };
  const tickBtn = (rid) => `<button type="button" class="tick${tickState(rid) ? " " + tickState(rid) : ""}" data-tick="${rid}" aria-label="Log">\u2713</button>`;

  // ---------- terminology: Area (a canyon or sector holding many walls) > Wall (a crag, cliff or boulder with routes) > Route.
  // The area level is the shallowest level of the tree that splits the walls into at least 6 groups.
  const pathOf = (id) => { const p = []; for (let a = areaById[id]; a; a = areaById[a.parent]) p.unshift(a); return p; };
  const wallsAll = P.areas.filter(isWall);
  let AREA_DEPTH = 1;
  for (let d = 1; d <= 6; d++) { const s = new Set(wallsAll.map((w) => (pathOf(w.id)[d] || {}).id).filter(Boolean)); if (s.size >= 6) { AREA_DEPTH = d; break; } }
  const areaOf = {}, wallsOfArea = {};
  wallsAll.forEach((w) => { const p = pathOf(w.id); areaOf[w.id] = (p[AREA_DEPTH] || p[p.length - 1]).id; (wallsOfArea[areaOf[w.id]] ||= []).push(w); });
  const areaIds = Object.keys(wallsOfArea);
  let scope = [], routeScope = new Set(), routeAreas = []; // areas (and single routes) the Browse tabs are limited to; empty means everywhere
  const hasScope = () => scope.length > 0 || routeScope.size > 0;
  const inScope = (id) => !hasScope() || scope.some((s) => inArea(id, s)) || routeAreas.some((a) => inArea(a, id) || inArea(id, a));
  const inScopeR = (r) => !hasScope() || scope.some((s) => inArea(r.area, s)) || routeScope.has(r.id);

  // ---------- filter controls
  const gradeLabels = (sys) => {
    const m = new Map();
    P.routes.filter((r) => r.gs === sys && r.gk != null).forEach((r) => m.set(r.gk, r.g));
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  };
  function fillRange(minId, maxId, sys) {
    const g = gradeLabels(sys);
    $(minId).innerHTML = g.map(([k, l], i) => `<option value="${k}"${i === 0 ? " selected" : ""}>${esc(l)}</option>`).join("");
    $(maxId).innerHTML = g.map(([k, l], i) => `<option value="${k}"${i === g.length - 1 ? " selected" : ""}>${esc(l)}</option>`).join("");
  }
  fillRange("ymin", "ymax", "yds"); fillRange("vmin", "vmax", "v");
  const typeSet = [...new Set(P.routes.flatMap((r) => r.types || []))].filter((t) => !/^Grade /.test(t)).sort();
  const typeOn = new Set(typeSet);
  $("types").innerHTML = typeSet.map((t) => `<button type="button" class="chip on" data-t="${esc(t)}"><i class="dot" style="background:${COLORS[t] || COLORS.Other};${STROKES ? "box-shadow:0 0 0 1.5px " + (STROKES[t] || STROKES.Other) : ""}"></i>${esc(t)}</button>`).join("");
  $("types").onclick = (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    b.classList.toggle("on"); b.classList.contains("on") ? typeOn.add(b.dataset.t) : typeOn.delete(b.dataset.t); refresh(false);
  };
  // style tags from the LLM pass (window.ENRICH, optional); the raw text is always still shown
  const EN = window.ENRICH || { routes: {}, areas: {} };
  const tagCount = {};
  Object.values(EN.routes).forEach((e) => (e.t || []).forEach(([t]) => (tagCount[t] = (tagCount[t] || 0) + 1)));
  const styleList = Object.keys(tagCount).sort((a, b) => tagCount[b] - tagCount[a]);
  const styleOn = new Set();
  if (styleList.length) {
    $("styleField").hidden = false;
    $("styles").innerHTML = styleList.map((t) => `<button type="button" class="chip" data-st="${esc(t)}">${esc(t)} <small>${tagCount[t]}</small></button>`).join("");
    $("styles").onclick = (e) => {
      const b = e.target.closest(".chip"); if (!b) return;
      b.classList.toggle("on"); b.classList.contains("on") ? styleOn.add(b.dataset.st) : styleOn.delete(b.dataset.st); refresh(false);
    };
  }
  // photo order: drawn topos, then labelled walls, then plain walls, then other, climber shots last. Nothing is hidden.
  const RANK = { topo: 0, topo_photo: 0, topo_page: 0.1, topo_sketch: 0.2, wall_map: 0.3, labelled_wall: 1, wall: 2, climber_wall: 2.5, other: 3, climber: 4 };
  const photoLabel = (p) => (EN.photos || {})[p.id];
  const photoRank = (p) => { const l = photoLabel(p); return p.kind === "topo" ? (l === "topo_page" || l === "topo_sketch" || l === "wall_map" ? RANK[l] : 0) : l in RANK ? RANK[l] : 2.5; };
  // topos and maps: anything that shows where routes or walls are (drawn lines, guidebook page, sketch, map, route names added)
  const TOPOISH = new Set(["topo", "topo_photo", "topo_page", "topo_sketch", "wall_map", "labelled_wall"]);
  const isTopoish = (p) => p.kind === "topo" || TOPOISH.has(photoLabel(p));
  const PHOTO_BADGE = { topo: "TOPO", topo_photo: "TOPO", topo_page: "GUIDEBOOK", topo_sketch: "SKETCH", wall_map: "MAP", labelled_wall: "LABELLED" };
  const photoBadge = (p) => PHOTO_BADGE[photoLabel(p)] || (p.kind === "topo" ? "TOPO" : "");
  const ranked = (items) => items.map((p, i) => [p, i]).sort((a, b) => photoRank(a[0]) - photoRank(b[0]) || a[1] - b[1]).map((x) => x[0]);
  const routeTags = (r) => ((EN.routes[r.id] || {}).t || []).map((x) => x[0]);
  let minStars = 0;
  $("stars").innerHTML = [[0, "Any"], [2, "2+"], [3, "3+"], [3.5, "3.5+"], [4, "4+"]].map(([v, l]) => `<button type="button" class="chip${v === 0 ? " on" : ""}" data-s="${v}">${l}${v ? " ★" : ""}</button>`).join("");
  $("stars").onclick = (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    minStars = +b.dataset.s; [...$("stars").children].forEach((x) => x.classList.toggle("on", x === b)); refresh(false);
  };
  const depth = (a) => { let d = 0; for (let x = a; x && x.id !== P.root.id; x = areaById[x.parent]) d++; return d; };
  $("area").innerHTML = `<option value="${esc(P.root.id)}">Everywhere</option>` +
    P.areas.filter((a) => hasRoutes(a.id) && a.id !== P.root.id).sort((a, b) => areaPath(a.id).localeCompare(areaPath(b.id)))
      .map((a) => `<option value="${esc(a.id)}">${"\u2003".repeat(Math.max(depth(a) - 1, 0))}${esc(short(a.n))}</option>`).join("");

  function filters() {
    return { q: $("q").value.trim().toLowerCase(), area: $("area").value, types: typeOn, ymin: +$("ymin").value, ymax: +$("ymax").value,
      vmin: +$("vmin").value, vmax: +$("vmax").value, stars: minStars, votes: +$("votes").value || 0, styles: styleOn };
  }
  function passes(r, f) {
    if (f.q && !r.n.toLowerCase().includes(f.q)) return false;
    if (f.area !== P.root.id && !inArea(r.area, f.area)) return false;
    if ((r.types || []).length && !r.types.some((t) => f.types.has(t))) return false;
    if (r.gs === "yds" && (r.gk < f.ymin || r.gk > f.ymax)) return false;
    if (r.gs === "v" && (r.gk < f.vmin || r.gk > f.vmax)) return false;
    if ((r.stars || 0) < f.stars) return false;
    if ((r.votes || 0) < f.votes) return false;
    if (f.styles.size) { const t = routeTags(r); for (const x of f.styles) if (!t.includes(x)) return false; }
    return true;
  }
  function activeFilters(f) {
    let n = 0;
    if (f.area !== P.root.id) n++;
    if (f.types.size !== typeSet.length) n++;
    if ($("ymin").selectedIndex !== 0 || $("ymax").selectedIndex !== $("ymax").options.length - 1) n++;
    if ($("vmin").selectedIndex !== 0 || $("vmax").selectedIndex !== $("vmax").options.length - 1) n++;
    if (f.stars) n++; if (f.votes) n++; if (f.styles.size) n++;
    return n;
  }

  // ---------- map
  const map = L.map("map", { minZoom: 5, rotate: true, touchRotate: true, rotateControl: false, bearing: 0, preferCanvas: true, zoomControl: false, attributionControl: true, maxZoom: 21, zoomSnap: 0.5 });
  const NATIVE = P.tileMaxNative || 16, NAIP = P.naipMaxZoom || 18;
  const blank = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
  const tiles = (name, o) => L.tileLayer(`${BASE}tiles/${name}/{z}/{x}/{y}.jpg`, { minZoom: 8, maxNativeZoom: NATIVE, maxZoom: 21, errorTileUrl: blank, attribution: "USGS The National Map", ...o });
  const has = (n) => (P.tiles || []).includes(n);
  const base = {};
  if (has("topo")) base["Topo"] = tiles("topo");
  if (has("imagery")) base["Satellite"] = L.layerGroup([tiles("imagery"), ...(has("naip") ? [tiles("naip", { minZoom: 17, maxNativeZoom: NAIP })] : [])]);
  base["Plain"] = L.tileLayer("", { maxZoom: 21 });
  $("basemap").innerHTML = Object.keys(base).map((k) => `<option>${esc(k)}</option>`).join("");
  let current = null;
  const setBase = (name) => { if (current) map.removeLayer(current); current = base[name]; current.addTo(map); };
  $("basemap").onchange = (e) => setBase(e.target.value);
  setBase(Object.keys(base)[0]);
  map.attributionControl.setPrefix(false);
  if (P.hasTrails) map.attributionControl.addAttribution("Trails © OpenStreetMap contributors");
  map.on("click", () => { if (!$("detail").hidden) closeDetail(); closePeek(); });

  // ---------- back gesture: every overlay (3D, list tab, wall page, route sheet, filters, photo) is a layer.
  // In the Android app (Capacitor App plugin) the system back gesture closes the topmost layer and only exits when
  // none is open. In a plain browser, one history entry is kept while any layer is open instead.
  const layers = []; let guard = false, selfBack = false;
  const BackApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  function pushLayer(name, close) {
    const i = layers.findIndex((l) => l.name === name); if (i >= 0) layers.splice(i, 1);
    layers.push({ name, close });
    if (!BackApp && !guard) { history.pushState({ g: 1 }, ""); guard = true; }
  }
  function dropLayer(name) {
    const i = layers.findIndex((l) => l.name === name); if (i < 0) return;
    layers.splice(i, 1);
    if (!BackApp && !layers.length && guard && !selfBack) { selfBack = true; history.back(); }
  }
  if (BackApp) BackApp.addListener("backButton", () => { const l = layers.pop(); if (l) l.close(); else BackApp.exitApp(); });
  else window.addEventListener("popstate", () => {
    guard = false;
    if (selfBack) selfBack = false; else { const l = layers.pop(); if (l) l.close(); }
    if (layers.length && !guard) { history.pushState({ g: 1 }, ""); guard = true; }
  });

  const GOLD = "#f5b301";
  const bndLayer = L.layerGroup().addTo(map), bndLabels = L.layerGroup().addTo(map), trailLayer = L.layerGroup().addTo(map), routeLayer = L.layerGroup().addTo(map), labelLayer = L.layerGroup().addTo(map), meLayer = L.layerGroup().addTo(map);
  let m3 = null, selected = null, view = "map", lastVisible = [], lastPos = new Map(), clusterList = [];
  const SPREAD_ZOOM = 19; // closer than this, routes that share a spot are shown as one numbered circle

  // Level of detail: groups of walls -> walls -> individual climbs, chosen from the zoom.
  // two-finger twist rotates the flat map; the compass shows when it is turned and snaps back to north
  const compass = $("compass"), needle = $("needle");
  const onRotate = () => { const b = m3 ? m3.getBearing() : map.getBearing ? map.getBearing() : 0, d = ((b % 360) + 360) % 360; compass.hidden = false; needle.style.transformOrigin = "12px 12px"; needle.style.transform = `rotate(${-b}deg)`; };
  map.on("rotate", onRotate); compass.onclick = () => { if (m3) m3.easeTo({ bearing: 0, duration: 250 }); else map.setBearing(0); onRotate(); }; onRotate();
  const LEVEL_ZOOM = { walls: 15, routes: 17 };
  // Overview: zoomed far out, each loaded pack is one pill on the map. Tap one to go to that pack.
  const PACK_ZOOM = 10;
  const PM = (() => {
    const list = (packMeta || []).filter(Boolean);
    if (!list.some((m) => m.name === currentPack)) { // the open pack describes itself
      const pts = P.routes.filter((r) => r.lat != null).map((r) => [r.lat, r.lon]);
      if (pts.length) { const la = pts.map((p) => p[0]), lo = pts.map((p) => p[1]); list.push({ name: currentPack || "", label: short(P.root.name).replace(/ NCA$/, ""), bounds: [Math.min(...la), Math.min(...lo), Math.max(...la), Math.max(...lo)], center: [(Math.min(...la) + Math.max(...la)) / 2, (Math.min(...lo) + Math.max(...lo)) / 2], routes: P.routes.length }); }
    }
    return list;
  })();
  const packChip = $("packChip");
  const updateChip = () => {
    const me = (m) => m.name === (currentPack || ""), cur = PM.find(me), inB = (m, p) => p.lat >= m.bounds[0] - 0.03 && p.lat <= m.bounds[2] + 0.03 && p.lng >= m.bounds[1] - 0.03 && p.lng <= m.bounds[3] + 0.03;
    let other = null;
    if (!m3 && view === "map" && PM.length > 1 && map.getZoom() >= PACK_ZOOM) { const c = map.getCenter(); if (!cur || !inB(cur, c)) other = PM.find((m) => !me(m) && inB(m, c)) || null; }
    packChip.hidden = !other; if (other) { packChip.textContent = "Open " + (other.label || other.name); packChip.dataset.pack = other.name; }
  };
  packChip.onclick = () => { localStorage.setItem("pack", packChip.dataset.pack); location.reload(); };
  const level = (zoom) => { if (zoom === undefined && !m3 && PM.length && map.getZoom() < PACK_ZOOM) return "packs"; const z = zoom ?? (m3 ? m3.getZoom() + 1 : map.getZoom()); return z >= LEVEL_ZOOM.routes ? "routes" : z >= LEVEL_ZOOM.walls ? "walls" : "groups"; };
  const groupMap = {}; // sector id -> its walls
  P.areas.filter((a) => isWall(a) && wallPos[a.id]).forEach((w) => { const g = w.parent && areaById[w.parent] ? w.parent : w.id; (groupMap[g] ||= []).push(w); });
  const groups = Object.entries(groupMap).map(([id, walls]) => {
    const pts = walls.map((w) => wallPos[w.id]);
    return { id, walls, n: short(areaById[id].n), pos: [pts.reduce((s, q) => s + q[0], 0) / pts.length, pts.reduce((s, q) => s + q[1], 0) / pts.length], routes: walls.reduce((s, w) => s + routesByArea[w.id].length, 0) };
  });
  // ---------- land boundaries (USGS PAD-US): parks, conservation areas, wilderness, forests, and restricted land
  const BSTYLE = (t) => /^(MIL|TRIBL)$/.test(t) ? { color: "#b3261e", fill: 0.08, dash: null, w: 2 }
    : /^(WA|WSA)$/.test(t) ? { color: "#2d6a2d", fill: 0, dash: "8 5", w: 2.5 }
    : /^(NF|NG)$/.test(t) ? { color: "#7a8f2a", fill: 0, dash: "2 7", w: 2.5 }
    : /^(ACEC|RNA)$/.test(t) ? { color: "#a07a2c", fill: 0, dash: "1 6", w: 2.5 }
    : { color: "#0f7b5f", fill: 0.05, dash: null, w: 2.5 };
  const BKIND = { NP: "National park", NM: "National monument", NCA: "National conservation area", NRA: "National recreation area", NF: "National forest", NG: "National grassland", WA: "Wilderness", WSA: "Wilderness study area", ACEC: "Area of critical environmental concern", NWR: "Wildlife refuge", RNA: "Research natural area", SP: "State park", SRA: "State recreation area", SCA: "State conservation area", SW: "State wildlife area", MIL: "Military land", TRIBL: "Tribal land" };
  function drawBoundaries() {
    bndLayer.clearLayers(); bndLabels.clearLayers();
    const B = window.BOUNDARIES; if (!B || SET.bounds !== "on") return;
    B.forEach((f) => {
      const s = BSTYLE(f.t);
      L.polygon(f.p, { color: s.color, weight: s.w, opacity: 0.85, dashArray: s.dash, fillColor: s.color, fillOpacity: s.fill, interactive: false, smoothFactor: 1.5 }).addTo(bndLayer);
      let best = f.p[0]; f.p.forEach((r) => { if (r.length > best.length) best = r; });
      const la = best.map((q) => q[0]), lo = best.map((q) => q[1]);
      L.marker([(Math.min(...la) + Math.max(...la)) / 2, (Math.min(...lo) + Math.max(...lo)) / 2], { icon: L.divIcon({ className: "", html: `<div class="bnd-lbl" style="color:${s.color}">${esc(f.n)}<small>${esc(BKIND[f.t] || "")}</small></div>`, iconSize: [0, 0] }), interactive: false, zIndexOffset: -1000 }).addTo(bndLabels);
    });
    bndLabelsVisible();
  }
  const bndLabelsVisible = () => { const z = map.getZoom(); (z >= 9 && z <= 15 ? map.addLayer : map.removeLayer).call(map, bndLabels); };
  map.on("zoomend", bndLabelsVisible);
  if (P.hasBoundaries) { const s = document.createElement("script"); s.src = BASE + "boundaries.js"; s.onload = drawBoundaries; document.head.appendChild(s); }

  // Red Rock has ~136,000 trail/road lines and 2,500 trail points. Drawing them all on every pan or zoom is what made the
  // zoomed-out map lag, so only lines inside the view are drawn, and zoomed out only the longer ones (capped).
  let trailIdx = null;
  function prepTrails() {
    const T = window.TRAILS; if (!T || trailIdx) return;
    trailIdx = T.lines.map((l) => {
      let a = 90, b = 180, c = -90, d = -180, len = 0;
      for (let i = 0; i < l.c.length; i++) { const p = l.c[i]; if (p[0] < a) a = p[0]; if (p[0] > c) c = p[0]; if (p[1] < b) b = p[1]; if (p[1] > d) d = p[1]; if (i) len += Math.abs(p[0] - l.c[i - 1][0]) + Math.abs(p[1] - l.c[i - 1][1]); }
      return { l, a, b, c, d, len: len * 100000 }; // metres, roughly
    }).sort((x, y) => y.len - x.len);
  }
  function drawTrails() {
    trailLayer.clearLayers();
    const T = window.TRAILS; if (!T || level() === "packs") return; prepTrails();
    const approach = level() !== "routes", z = map.getZoom(), bb = map.getBounds().pad(0.25);
    const s = bb.getSouth(), w = bb.getWest(), n = bb.getNorth(), e = bb.getEast();
    const minLen = z >= 16 ? 0 : z >= 15 ? 60 : z >= 14 ? 200 : z >= 13 ? 500 : 1500, cap = z >= 15 ? 6000 : 2500;
    let drawn = 0;
    for (const t of trailIdx) {
      if (t.len < minLen) break; // sorted longest first
      if (t.c < s || t.a > n || t.d < w || t.b > e) continue;
      const l = t.l;
      L.polyline(l.c, l.k === "road"
        ? { color: "#9aa0a6", weight: approach ? 3 : 2, opacity: 0.8, interactive: false, smoothFactor: 2 }
        : { color: approach ? "#c2570c" : "#b9711f", weight: approach ? 3 : 2, opacity: 0.9, dashArray: "6 4", interactive: false, smoothFactor: 2 }).addTo(trailLayer);
      if (++drawn >= cap) break;
    }
    if (z >= 13) { let k = 0; for (const p of T.points) { if (p.lat < s || p.lat > n || p.lon < w || p.lon > e) continue;
      L.marker([p.lat, p.lon], { icon: L.divIcon({ className: "", html: `<div class="poi ${p.k}">${p.k === "parking" ? "P" : "TH"}</div>`, iconSize: [0, 0] }), interactive: false }).addTo(trailLayer); if (++k >= 250) break; } }
  }
  let trailTimer = 0; const scheduleTrails = () => { clearTimeout(trailTimer); trailTimer = setTimeout(() => { if (showTrails && window.TRAILS) drawTrails(); }, 120); };
  let showTrails = localStorage.getItem("showTrails") !== "0", showLabels = localStorage.getItem("showLabels") !== "0";
  function applyToggles() {
    document.body.classList.toggle("no-labels", !showLabels);
    $("btnTrails").classList.toggle("on", showTrails); $("btnLabels").classList.toggle("on", showLabels);
    $("btnTrails").hidden = !P.hasTrails;
    if (showTrails) { trailLayer.addTo(map); if (window.TRAILS) drawTrails(); } else map.removeLayer(trailLayer);
    if (typeof m3 !== "undefined" && m3 && m3.getLayer("trails")) m3.setLayoutProperty("trails", "visibility", showTrails ? "visible" : "none");
  }
  $("btnTrails").onclick = () => { showTrails = !showTrails; localStorage.setItem("showTrails", showTrails ? "1" : "0"); applyToggles(); };
  $("btnLabels").onclick = () => { showLabels = !showLabels; localStorage.setItem("showLabels", showLabels ? "1" : "0"); applyToggles(); };
  if (P.hasTrails) {
    const s = document.createElement("script"); s.src = BASE + "trails.js";
    s.onload = drawTrails; document.head.appendChild(s);
  }

  function layoutStacks(visible) {
    const spacing = (map.getZoom() >= 18 ? 8 : map.getZoom() >= 16 ? 6.5 : 5) * 2 + 3; // neighbours at least a dot-width apart
    const groups = new Map();
    visible.forEach((r) => { const k = r.lat + "," + r.lon; (groups.get(k) || groups.set(k, []).get(k)).push(r); });
    const pos = new Map();
    groups.forEach((g) => {
      const c = map.latLngToLayerPoint([g[0].lat, g[0].lon]);
      g.forEach((r, i) => {
        if (g.length === 1) return pos.set(r.id, map.layerPointToLatLng(c));
        const ang = i * 2.4, rad = spacing * Math.sqrt(i + 0.6);
        pos.set(r.id, map.layerPointToLatLng(L.point(c.x + rad * Math.cos(ang), c.y + rad * Math.sin(ang))));
      });
    });
    return pos;
  }
  function drawRoutes() {
    routeLayer.clearLayers();
    const lv = level();
    if (lv !== "routes") { // wall or group level: no individual climbs
      lastPos = new Map();
      if (lv === "packs") return; // pack pills are drawn with the labels
      const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#1f5c43";
      if (lv === "walls") P.areas.filter((a) => isWall(a) && wallPos[a.id]).forEach((a) =>
        L.circleMarker(wallPos[a.id], hotArea(a.id) ? { radius: 9, color: "#fff", weight: 2, fillColor: GOLD, fillOpacity: 1, bubblingMouseEvents: false } : { radius: 7, color: "#fff", weight: 2, fillColor: accent, fillOpacity: 1, bubblingMouseEvents: false }).on("click", () => peekWall(a.id)).addTo(routeLayer));
      else groups.forEach((g) => L.circleMarker(g.pos, { radius: 6 + Math.min(10, Math.sqrt(g.routes)), color: g.walls.some((w) => hotArea(w.id)) ? GOLD : "#fff", weight: g.walls.some((w) => hotArea(w.id)) ? 4 : 2, fillColor: accent, fillOpacity: 0.9, bubblingMouseEvents: false })
        .on("click", () => map.fitBounds(L.latLngBounds(g.walls.map((w) => wallPos[w.id])).pad(0.5), { maxZoom: 18 })).addTo(routeLayer));
      return;
    }
    const z = map.getZoom(), radius = z >= 18 ? 8 : z >= 16 ? 6.5 : 5, spread = z >= SPREAD_ZOOM;
    const byPos = new Map(), vb = map.getBounds().pad(0.3); lastVisible.forEach((r) => { if (!vb.contains([r.lat, r.lon]) && r.id !== selected) return; const k = r.lat + "," + r.lon; (byPos.get(k) || byPos.set(k, []).get(k)).push(r); });
    const dots = [], clusters = [];
    byPos.forEach((g) => { if (g.length === 1 || spread || g.some((r) => r.id === selected)) dots.push(...g); else clusters.push(g); });
    lastPos = layoutStacks(dots); clusterList = clusters;
    clusters.forEach((g) => {
      const n = g.length, sz = n < 10 ? 28 : n < 100 ? 34 : 40, hot = g.some((r) => starred.has("r:" + r.id)), pos = [g[0].lat, g[0].lon];
      L.marker(pos, { icon: L.divIcon({ className: "", html: `<div class="clu${hot ? " hot" : ""}" style="width:${sz}px;height:${sz}px">${n}</div>`, iconSize: [0, 0] }), keyboard: false, bubblingMouseEvents: false })
        .on("click", () => map.setView(pos, Math.min(map.getMaxZoom(), SPREAD_ZOOM), { animate: true })).addTo(routeLayer);
    });
    dots.forEach((r) => {
      const sel = r.id === selected, hot = starred.has("r:" + r.id);
      L.circleMarker(lastPos.get(r.id), { radius: sel ? radius + 3 : hot ? radius + 2 : radius, color: sel ? "#111" : hot ? GOLD : ringOf(r), weight: sel ? 3 : hot ? 4 : 1.5, fillColor: color(r), fillOpacity: 1, bubblingMouseEvents: false })
        .on("click", () => peekRoute(r.id)).addTo(routeLayer);
    });
  }
  function drawLabels() { // greedy and collision-free: most routes first; anything that would overlap is skipped
    labelLayer.clearLayers();
    const size = map.getSize(), z = map.getZoom(), boxes = [];
    const free = (x, y, w) => {
      const b = [x - w / 2, y - 22, x + w / 2, y - 4];
      if (b[2] < 0 || b[0] > size.x || b[3] < 0 || b[1] > size.y) return false;
      if (boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) return false;
      boxes.push(b); return true;
    };
    const wallLabel = (a, cls, minZoomOk) => {
      const pos = wallPos[a.id]; if (!pos) return;
      const text = short(a.n), w = text.length * 6.3 + 20, p = map.latLngToContainerPoint(pos);
      if (!free(p.x, p.y + 22, w)) return;
      L.marker(pos, { icon: L.divIcon({ className: "", html: `<div class="${cls}${hotArea(a.id) ? " hot" : ""}">${hotArea(a.id) ? "\u2605 " : ""}${esc(text)}</div>`, iconSize: [0, 0] }), keyboard: false, bubblingMouseEvents: false })
        .on("click", () => peekWall(a.id)).addTo(labelLayer);
    };
    const lv = level();
    if (lv === "packs") {
      PM.forEach((pk) => {
        const cur = pk.name === currentPack;
        L.marker(pk.center, { icon: L.divIcon({ className: "", html: `<div class="pack-pill${cur ? " cur" : ""}">${esc(pk.label || pk.name)}<small>${(pk.routes || 0).toLocaleString()} routes</small></div>`, iconSize: [0, 0] }), keyboard: false, bubblingMouseEvents: false })
          .on("click", () => { if (cur) map.fitBounds([[pk.bounds[0], pk.bounds[1]], [pk.bounds[2], pk.bounds[3]]], { padding: [20, 20] }); else { localStorage.setItem("pack", pk.name); location.reload(); } }).addTo(labelLayer);
      });
      return;
    }
    if (lv === "groups") {
      groups.sort((a, b) => b.routes - a.routes).forEach((g) => {
        const w = g.n.length * 7 + 50, p = map.latLngToContainerPoint(g.pos);
        if (!free(p.x, p.y + 11, w)) return;
        const m = L.marker(g.pos, { icon: L.divIcon({ className: "", html: `<div class="grp-lbl">${esc(g.n)}<small>${g.walls.length}</small></div>`, iconSize: [0, 0] }), keyboard: false, bubblingMouseEvents: false });
        m.on("click", () => map.fitBounds(L.latLngBounds(g.walls.map((x) => wallPos[x.id])).pad(0.5), { maxZoom: 18 })).addTo(labelLayer);
      });
      return;
    }
    if (lv === "walls") {
      P.areas.filter((a) => isWall(a) && wallPos[a.id]).sort((a, b) => routesByArea[b.id].length - routesByArea[a.id].length).forEach((a) => wallLabel(a, "pin-lbl"));
      return;
    }
    {
      clusterList.forEach((g) => { const a = areaById[g[0].area]; if (a) wallLabel(a, "pin-lbl"); }); // wall names above the numbered circles
      lastVisible.filter((r) => lastPos.has(r.id)).sort((a, b) => (b.votes || 0) - (a.votes || 0)).forEach((r) => {
        const p = map.latLngToContainerPoint(lastPos.get(r.id)), text = r.n + (r.g ? "  " + r.g : ""), w = text.length * 6.3 + 16;
        if (free(p.x + w / 2 + 10, p.y + 12, w)) L.marker(lastPos.get(r.id), { icon: L.divIcon({ className: "", html: `<div class="lbl route${starred.has("r:" + r.id) ? " hot" : ""}">${starred.has("r:" + r.id) ? "\u2605 " : ""}${esc(text)}</div>`, iconSize: [0, 0] }), keyboard: false, bubblingMouseEvents: false }).on("click", () => peekRoute(r.id)).addTo(labelLayer);
      });
    }
  }
  function keyHtml() { return ["Sport", "Trad", "TR", "Boulder", "Aid"].filter((t) => typeSet.includes(t)).map((t) => `<div><i style="background:${COLORS[t]};${STROKES ? "box-shadow:0 0 0 1.5px " + STROKES[t] : ""}"></i>${t === "TR" ? "Top rope" : t}</div>`).join(""); }
  $("keyBtn").onclick = () => { const b = $("keyBox"); b.innerHTML = keyHtml(); b.hidden = !b.hidden; $("keyBtn").textContent = b.hidden ? "Key" : "Close"; };
  const redraw = () => { if (m3) return render3D(); drawRoutes(); drawLabels(); };
  map.on("zoomend", redraw); map.on("moveend", drawLabels); map.on("moveend", scheduleTrails); map.on("moveend", updateChip); updateChip();

  // ---------- 3D view: MapLibre with offline elevation tiles, same data and levels as the flat map
  const have3D = has("dem") && window.maplibregl;
  if (!have3D) $("btn3d").hidden = true;
  let m3Markers = [], m3Ready = false, m3Me = null;
  function m3Style() {
    const src = (name, o) => ({ type: "raster", tiles: [`${BASE}tiles/${name}/{z}/{x}/{y}.jpg`], tileSize: 256, attribution: "USGS The National Map", ...o });
    const sources = {
      dem: { type: "raster-dem", tiles: [`${BASE}tiles/dem/{z}/{x}/{y}.png`], tileSize: 256, encoding: "terrarium", minzoom: 8, maxzoom: P.demMaxZoom || 14, attribution: "Elevation: USGS 3DEP (1 m lidar where available) via AWS Terrain Tiles" },
      pts: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
    };
    if (has("topo")) sources.topo = src("topo", { minzoom: 8, maxzoom: NATIVE });
    if (has("imagery")) sources.imagery = src("imagery", { minzoom: 8, maxzoom: NATIVE });
    if (has("naip")) sources.naip = src("naip", { minzoom: 17, maxzoom: NAIP });
    return { version: 8, sources, layers: [
      { id: "bg", type: "background", paint: { "background-color": "#cfd8cf" } },
      ...(has("topo") ? [{ id: "topo", type: "raster", source: "topo", layout: { visibility: "visible" } }] : []),
      ...(has("imagery") ? [{ id: "imagery", type: "raster", source: "imagery", layout: { visibility: "none" } }] : []),
      ...(has("naip") ? [{ id: "naip", type: "raster", source: "naip", layout: { visibility: "none" } }] : []),
      { id: "dots", type: "circle", source: "pts", paint: { "circle-radius": ["get", "r"], "circle-color": ["get", "c"], "circle-stroke-color": ["case", ["==", ["get", "s"], 1], "#f5b301", ["get", "k"]], "circle-stroke-width": ["case", ["==", ["get", "s"], 1], 3.5, 1.5], "circle-pitch-alignment": "viewport" } },
    ] };
  }
  function m3Basemap() {
    if (!m3 || !m3Ready) return;
    const b = $("basemap").value, vis = (id, on) => m3.getLayer(id) && m3.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    vis("topo", b === "Topo"); vis("imagery", b === "Satellite"); vis("naip", b === "Satellite");
  }
  let _wc = null;
  const wallCount = () => { if (!_wc) { _wc = {}; P.routes.forEach((r) => { _wc[r.area] = (_wc[r.area] || 0) + 1; }); } return _wc; };
  function placeLabels(cand, posOf, textOf, cap, place, dot) { // greedy, screen-space de-overlap
    const box = m3.getContainer().getBoundingClientRect(), taken = [], shown = [];
    cand.sort((p, q) => (q.hot - p.hot) || (q.n - p.n));
    for (const x of cand) {
      const pos = posOf(x), pt = m3.project([pos[1], pos[0]]);
      if (pt.x < -20 || pt.y < -20 || pt.x > box.width + 20 || pt.y > box.height + 20) continue;
      const text = textOf(x), w = Math.min(text.length, 22) * 6.6 + 22, r = { x0: pt.x - w / 2, x1: pt.x + w / 2, y0: pt.y - 34, y1: pt.y + 2 };
      if (pt.y > box.height * 0.2 && shown.length < cap && !taken.some((t) => r.x0 < t.x1 && r.x1 > t.x0 && r.y0 < t.y1 && r.y1 > t.y0)) { taken.push(r); shown.push(x); place(x, pos, text); }
      else if (dot) dot(x, pos);
    }
  }
  function render3D() {
    if (!m3 || !m3Ready) return;
    m3Markers.forEach((m) => m.remove()); m3Markers = [];
    const lv = level(), feats = [], mark = (pos, html, cls, onclick) => {
      const el = document.createElement("div"); el.className = cls; el.innerHTML = html; el.onclick = (e) => { e.stopPropagation(); onclick(); };
      m3Markers.push(new maplibregl.Marker({ element: el, anchor: "bottom", opacityWhenCovered: "0.7" }).setLngLat([pos[1], pos[0]]).addTo(m3));
    };
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#1f5c43";
    if (lv === "routes") {
      // routes that share one spot: a numbered circle when zoomed out, spread into separate dots when close (same rule as the flat map)
      const spread = m3.getZoom() + 1 >= SPREAD_ZOOM, bnd = m3.getBounds(), pad = 0.01;
      const byPos = new Map(); lastVisible.forEach((r) => { if ((r.lon < bnd.getWest() - pad || r.lon > bnd.getEast() + pad || r.lat < bnd.getSouth() - pad || r.lat > bnd.getNorth() + pad) && r.id !== selected) return; const k = r.lat + "," + r.lon; (byPos.get(k) || byPos.set(k, []).get(k)).push(r); });
      const clusters = [], spacing = 17;
      const fe = (r, lon, lat) => feats.push({ type: "Feature", geometry: { type: "Point", coordinates: [lon, lat] }, properties: { id: r.id, r: r.id === selected ? 9 : starred.has("r:" + r.id) ? 8 : 6, c: color(r), k: ringOf(r), s: starred.has("r:" + r.id) ? 1 : 0 } });
      byPos.forEach((g) => {
        const lat = g[0].lat, lon = g[0].lon;
        if (g.length > 1 && !spread && !g.some((r) => r.id === selected)) { if (lon > bnd.getWest() - pad && lon < bnd.getEast() + pad && lat > bnd.getSouth() - pad && lat < bnd.getNorth() + pad) clusters.push(g); return; }
        if (g.length === 1) return fe(g[0], lon, lat);
        const c0 = m3.project([lon, lat]);
        g.forEach((r, i) => { const ang = i * 2.4, rad = spacing * Math.sqrt(i + 0.6), p = m3.unproject([c0.x + rad * Math.cos(ang), c0.y + rad * Math.sin(ang)]); fe(r, p.lng, p.lat); });
      });
      clusters.sort((p, q) => q.length - p.length).slice(0, 160).forEach((g) => {
        const n = g.length, sz = n < 10 ? 28 : n < 100 ? 34 : 40, el = document.createElement("div"), pos = [g[0].lat, g[0].lon];
        el.className = "clu" + (g.some((r) => starred.has("r:" + r.id)) ? " hot" : ""); el.style.width = el.style.height = sz + "px"; el.textContent = n;
        el.onclick = (e) => { e.stopPropagation(); m3.easeTo({ center: [pos[1], pos[0]], zoom: Math.max(m3.getZoom(), SPREAD_ZOOM - 1), duration: 700 }); };
        m3Markers.push(new maplibregl.Marker({ element: el, anchor: "center", opacityWhenCovered: "0.85" }).setLngLat([pos[1], pos[0]]).addTo(m3));
      });
      placeLabels(clusters.map((g) => ({ g, hot: false, n: g.length })), (x) => [x.g[0].lat, x.g[0].lon], (x) => short((areaById[x.g[0].area] || {}).n || ""), 16, (x, pos, text) => {
        const el = document.createElement("div"); el.className = "m3-pin"; el.textContent = text; el.onclick = (e) => { e.stopPropagation(); peekWall(x.g[0].area); };
        m3Markers.push(new maplibregl.Marker({ element: el, anchor: "top", offset: [0, 20], opacityWhenCovered: "0.7" }).setLngLat([pos[1], pos[0]]).addTo(m3));
      }, null);
    } else if (lv === "walls") {
      // few labels: only walls in view, busiest/starred first, and none that would overlap a label already placed; the rest are small dots
      const cand = P.areas.filter((a) => isWall(a) && wallPos[a.id]).map((a) => ({ a, hot: hotArea(a.id), n: wallCount()[a.id] || 0 }));
      placeLabels(cand, (x) => wallPos[x.a.id], (x) => (x.hot ? "\u2605 " : "") + short(x.a.n), 20,
        (x, pos, text) => mark(pos, esc(text), "m3-pin" + (x.hot ? " hot" : ""), () => peekWall(x.a.id)),
        (x, pos) => feats.push({ type: "Feature", geometry: { type: "Point", coordinates: [pos[1], pos[0]] }, properties: { area: x.a.id, r: 4, c: accent, s: 0 } }));
    } else {
      placeLabels(groups.map((g) => ({ g, hot: false, n: g.walls.length })), (x) => x.g.pos, (x) => x.g.n, 14,
        (x, pos, text) => mark(pos, `${esc(text)} <small>${x.g.walls.length}</small>`, "m3-grp", () => m3.fitBounds(x.g.walls.reduce((b, w) => b.extend([wallPos[w.id][1], wallPos[w.id][0]]), new maplibregl.LngLatBounds()), { padding: 80, maxZoom: 16.5, pitch: 60 })),
        null);
    }
    m3.getSource("pts").setData({ type: "FeatureCollection", features: feats });
  }
  function enter3D() {
    if (!have3D) return;
    $("map3d").hidden = false; $("map").style.visibility = "hidden"; $("btn3d").classList.add("on"); pushLayer("3d", exit3D);
    const c = map.getCenter(), z = Math.max(map.getZoom() - 1, 8);
    if (!m3) {
      maplibregl.setWorkerUrl(new URL("vendor/maplibre/maplibre-gl-csp-worker.js", location.href).href);
      m3 = new maplibregl.Map({ container: "map3d", style: m3Style(), center: [c.lng, c.lat], zoom: z, pitch: 60, bearing: 0, maxPitch: 80, maxZoom: 20, minZoom: 8, attributionControl: { compact: true }, pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5), fadeDuration: 0, maxTileCacheSize: 60, canvasContextAttributes: { antialias: false } });
      m3.on("rotate", onRotate); m3.on("load", () => {
        m3Ready = true;
        m3.setTerrain({ source: "dem", exaggeration: Math.max(0.01, +SET.terrain) });
        m3.on("click", "dots", (e) => { const p = e.features[0].properties; if (p.area) peekWall(p.area); else peekRoute(p.id); });
        m3.on("click", (e) => { if (!m3.queryRenderedFeatures(e.point, { layers: ["dots"] }).length) { if (!$("detail").hidden) closeDetail(); closePeek(); } });
        m3.on("mouseenter", "dots", () => (m3.getCanvas().style.cursor = "pointer"));
        let rt = 0; m3.on("moveend", () => { clearTimeout(rt); rt = setTimeout(render3D, 150); });
        if (window.TRAILS) {
          m3.addSource("trails", { type: "geojson", data: { type: "FeatureCollection", features: (prepTrails(), trailIdx.filter((t) => t.l.k === "trail" && t.len >= 250).slice(0, 4000).map((t) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: t.l.c.map((q) => [q[1], q[0]]) } }))) }, tolerance: 1 }); // only the longer trails: drawing every one over terrain was the lag
          m3.addLayer({ id: "trails", type: "line", source: "trails", layout: { visibility: showTrails ? "visible" : "none" }, paint: { "line-color": "#c2570c", "line-width": 2, "line-dasharray": [2, 1.5] } }, "dots");
        }
        m3Basemap(); render3D();
      });
    } else { m3.jumpTo({ center: [c.lng, c.lat], zoom: z, pitch: 60 }); m3.resize(); render3D(); }
  }
  function exit3D() {
    if (!m3) return;
    const c = m3.getCenter(); map.setView([c.lat, c.lng], m3.getZoom() + 1, { animate: false });
    m3Markers.forEach((m) => m.remove()); m3Markers = [];
    m3.remove(); m3 = null; m3Ready = false; onRotate();
    $("map3d").hidden = true; $("map").style.visibility = ""; $("btn3d").classList.remove("on"); dropLayer("3d");
    map.invalidateSize(); redraw();
  }
  {
    const b = $("btn3d"), pop = $("m3Set"), rng = $("m3sr"), val = $("m3sv"); let t = 0, held = false;
    const show = () => { rng.value = SET.terrain; val.textContent = (+SET.terrain).toFixed(1) + "\u00d7"; };
    const apply = () => { SET.terrain = +rng.value; localStorage.setItem("settings", JSON.stringify(SET)); show(); if (m3 && m3Ready) m3.setTerrain({ source: "dem", exaggeration: Math.max(0.01, SET.terrain) }); };
    rng.oninput = apply; $("m3sx").onclick = () => { rng.value = 1; apply(); };
    const close = () => { pop.hidden = true; dropLayer("m3set"); };
    b.addEventListener("pointerdown", () => { held = false; clearTimeout(t); t = setTimeout(() => { held = true; show(); pop.hidden = false; pushLayer("m3set", close); }, 500); });
    ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => b.addEventListener(ev, () => clearTimeout(t)));
    b.onclick = (e) => { if (held) { held = false; e.preventDefault(); return; } if (!pop.hidden) close(); (m3 ? exit3D : enter3D)(); };
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    document.addEventListener("pointerdown", (e) => { if (!pop.hidden && !e.target.closest("#m3Set") && e.target !== b && !b.contains(e.target)) close(); });
  }
  $("basemap").addEventListener("change", m3Basemap);

  // ---------- generic pieces
  const routeRow = (r, num, where, dim) => `<div class="row${dim ? " dim" : ""}${starred.has("r:" + r.id) ? " starred" : ""}${tickState(r.id) === "sent" ? " done" : ""}" data-route="${r.id}"><span class="grade">${esc(r.g || "?")}</span><div class="meta"><div class="name">${esc(r.n)}</div><div class="sub">${where ? esc(where) : [(r.types || []).length > 1 ? esc(r.types.join(" · ")) : "", r.stars ? st1(r.stars) + "★" + (r.votes ? " (" + r.votes + ")" : "") : ""].filter(Boolean).join(" · ") || "&nbsp;"}</div></div>${typeTag(r)}${tickBtn(r.id)}${starBtn("r:" + r.id)}</div>`;
  const gallery = (items) => items.length ? `<div class="gallery">${ranked(items).map((p) => { const o = photoOwner(p); return `<figure data-photo="${p.id}"><img loading="lazy" src="${photoSrc(p)}">${photoBadge(p) ? `<span class="tag">${photoBadge(p)}</span>` : ""}<figcaption>${esc(o ? o.n : "")}</figcaption></figure>`; }).join("")}</div>` : "";
  const gallery2 = (own, below, ownLabel, belowLabel) => (own.length || below.length) ? (own.length ? (below.length ? `<div class="sec"><h3>${ownLabel}</h3></div>` : "") + gallery(own) : "") + (below.length ? (own.length ? `<div class="sec"><h3>${belowLabel}</h3></div>` : "") + gallery(below) : "") : `<div class="empty">Nothing here.</div>`;
  function wire(el) {
    el.querySelectorAll("[data-route]").forEach((n) => { // tap opens the route; press and hold offers actions
      let t = null, fired = false; const id = n.dataset.route;
      n.addEventListener("touchstart", () => { fired = false; t = setTimeout(() => { fired = true; routeMenu(id); }, 450); }, { passive: true });
      ["touchend", "touchmove", "touchcancel"].forEach((ev) => n.addEventListener(ev, () => clearTimeout(t), { passive: true }));
      n.addEventListener("contextmenu", (e) => e.preventDefault());
      n.onclick = () => { if (fired) { fired = false; return; } openRoute(id); };
    });
    el.querySelectorAll("[data-photo]").forEach((n, _, all) => (n.onclick = () => showPhoto(P.photos.find((p) => p.id === n.dataset.photo), photosOf(all, "photo"))));
    el.querySelectorAll("[data-area]").forEach((n) => (n.onclick = () => openArea(n.dataset.area)));
    el.querySelectorAll("[data-star]").forEach((n) => (n.onclick = (e) => { e.stopPropagation(); toggleStar(n.dataset.star); }));
    el.querySelectorAll("[data-tick]").forEach((n) => (n.onclick = (e) => { e.stopPropagation(); openLog(n.dataset.tick); }));
    el.querySelectorAll("[data-sel]").forEach((n) => { // tap = open or drill in (tick while selecting); press and hold = start selecting
      let t = null, fired = false; const id = n.dataset.sel;
      n.addEventListener("touchstart", () => { fired = false; if (view !== "browse") return; t = setTimeout(() => { fired = true; if (!selecting) startSelect(id); }, 450); }, { passive: true });
      ["touchend", "touchmove", "touchcancel"].forEach((ev) => n.addEventListener(ev, () => clearTimeout(t), { passive: true }));
      n.addEventListener("contextmenu", (e) => e.preventDefault());
      n.onclick = (e) => { if (fired) { fired = false; return; } if (e.target.closest("[data-pick]")) return toggleSel(id); if (e.target.closest("[data-page]")) return openArea(id); nodeTap(id); };
    });
  }
  const wallRow = (a, sub) => {
    const rs = routesIn(a.id), tp = photosIn(a.id).filter(isTopoish).length;
    return `<div class="row${starred.has("a:" + a.id) ? " starred" : ""}" data-area="${a.id}"><div class="meta"><div class="name">${esc(short(a.n))}</div><div class="sub">${sub != null ? esc(sub) : esc(areaPath(a.parent))}</div></div><div class="badge">${rs.length} route${rs.length === 1 ? "" : "s"}${tp ? "<br>" + tp + " topo" + (tp === 1 ? "" : "s") : ""}</div>${starBtn("a:" + a.id)}</div>`;
  };
  const areaName = (a) => String(a.n).replace(/ Climbing$/, "");
  const areaRow = (a) => {
    const ws = wallsOfArea[a.id] || wallsAll.filter((w) => inArea(w.id, a.id)), rn = ws.reduce((s, w) => s + routesByArea[w.id].length, 0), sub = pathOf(a.id).slice(1, AREA_DEPTH).map(areaName).join(" \u203a ");
    return `<div class="row${starred.has("a:" + a.id) ? " starred" : ""}" data-sel="${a.id}"><div class="meta"><div class="name">${esc(areaName(a))}</div><div class="sub">${esc(sub) || "&nbsp;"}</div></div><div class="badge">${ws.length} wall${ws.length === 1 ? "" : "s"}<br>${rn} route${rn === 1 ? "" : "s"}</div><button type="button" class="pg" data-page="${a.id}" aria-label="Open area page">&#8250;</button>${starBtn("a:" + a.id)}</div>`;
  };


  // ---------- Browse: a drill-down. Pack > area > sub-area > ... (as many levels as the pack has) > wall > route.
  let split = false, packOpen = true, focusId = null, focusLayer = null;
  let bTab = "browse", selecting = false, limits = {}; const expanded = new Set(), collapsed = new Set(), sel = new Set(), openLists = new Set();
  const BTABS = [["browse", "Browse"], ["routes", "Routes"], ["saved", "Saved"], ["starred", "Starred"]];
  const PAGE = { routes: 300 };
  const searching = () => !!$("q").value.trim();
  const moreBtn = (k, total, shown) => total > shown ? `<button type="button" class="more" data-more="${k}">Show more (${(total - shown).toLocaleString()} left)</button>` : "";
  function scopedPhotos(f) {
    const seen = new Set();
    return (scope.length ? scope : [f.area]).flatMap(photosIn).filter((p) => !seen.has(p.id) && seen.add(p.id));
  }
  const isContainer = (id) => (childrenOf[id] || []).some((k) => hasRoutes(k.id));
  const statMemo = {};
  const stat = (id) => (statMemo[id] ||= { kids: (childrenOf[id] || []).filter((k) => hasRoutes(k.id)).length, routes: routesIn(id).length });
  const syncSel = () => { if (selecting) pushLayer("multi", () => { selecting = false; sel.clear(); renderBrowse(); }); else dropLayer("multi"); };
  function scopeTo(ids) { // reveal an area in the tree (from search or a saved list): open every level above it and scroll to it
    $("q").value = ""; bTab = "browse"; limits = {};
    ids.forEach((id) => pathOf(id).slice(1, -1).forEach((a) => expanded.add(a.id)));
    if (ids.length === 1 && isContainer(ids[0])) expanded.add(ids[0]);
    const go = () => { renderBrowse(); const r = $("list").querySelector(`[data-sel="${ids[0]}"]`); if (r) { r.scrollIntoView({ block: "center" }); r.classList.add("flash"); } };
    if (view !== "browse") { setView("browse"); go(); } else go();
  }
  function focusOn(id) { // split view: show this area on the map
    focusId = id;
    const rs = routesIn(id).filter((r) => r.lat != null);
    if (focusLayer) { focusLayer.remove(); focusLayer = null; }
    const pts = rs.length ? rs.map((r) => [r.lat, r.lon]) : (wallPos[id] ? [wallPos[id]] : []);
    if (!pts.length) return;
    let b = L.latLngBounds(pts); if (pts.length === 1) b = b.pad(0.0005); else b = b.pad(0.15);
    if (m3) { const sw = b.getSouthWest(), ne = b.getNorthEast(); m3.fitBounds([[sw.lng, sw.lat], [ne.lng, ne.lat]], { padding: 40, maxZoom: 17 }); return; }
    focusLayer = L.rectangle(b, { color: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#2f5d46", weight: 2.5, fill: false, dashArray: "7 5", interactive: false }).addTo(map);
    map.fitBounds(b.pad(0.1), { maxZoom: 18, animate: true });
  }
  function setSplit(on) {
    if (on === split) return;
    if (on && view !== "browse") setView("browse");
    split = on; if (on) loadSplit(); document.body.classList.toggle("split", on); document.body.classList.toggle("list-view", !on && view !== "map");
    $("splitBtn").classList.toggle("on", on); $("splitBtn").setAttribute("aria-pressed", String(on)); $("splitBtn").setAttribute("aria-label", on ? "Hide the map" : "Show map above the list");
    if (!on && focusLayer) { focusLayer.remove(); focusLayer = null; }
    setTimeout(() => { map.invalidateSize(); if (m3) m3.resize(); }, 60);
    refresh(false);
  }
  function nodeTap(id) {
    if (split && !searching()) { if (!isContainer(id) && focusId === id) return openArea(id); focusOn(id); if (!isContainer(id)) return; }
    if (isContainer(id)) { if (searching()) return scopeTo([id]); expanded.has(id) ? expanded.delete(id) : expanded.add(id); const top = $("list").scrollTop; renderBrowse(); $("list").scrollTop = top; return; }
    openArea(id);
  }
  function startSelect(id) { if (!selecting) { selecting = true; sel.clear(); syncSel(); } if (id) sel.add(id); renderBrowse(); }
  function toggleSel(id) { sel.has(id) ? sel.delete(id) : sel.add(id); const top = $("list").scrollTop; renderBrowse(); $("list").scrollTop = top; }
  // ---------- Saved lists: named sets of areas/walls ("Saturday", "Sunday"). Several can exist; one can be used as a filter.
  const listKey = "lists:" + (currentPack || P.root.name);
  let lists = []; try { lists = JSON.parse(localStorage.getItem(listKey) || "[]"); } catch (e) { /* none */ }
  if (!lists.length) { try { lists = JSON.parse(localStorage.getItem("sel:" + (currentPack || P.root.name)) || "[]").map((s, i) => ({ id: "l" + i, name: s.name, ids: s.ids || [] })).filter((l) => l.name && l.ids.length); } catch (e) { /* none */ } }
  let activeList = localStorage.getItem(listKey + ":active") || "";
  const persistLists = () => { localStorage.setItem(listKey, JSON.stringify(lists)); localStorage.setItem(listKey + ":active", activeList); };
  const listById = (id) => lists.find((l) => l.id === id);
  const setActive = (id) => { activeList = id && listById(id) ? id : ""; const ids = activeList ? listById(activeList).ids : []; scope = ids.filter((x) => areaById[x]); routeScope = new Set(ids.filter((x) => x.startsWith("r:") && routeById[x.slice(2)]).map((x) => x.slice(2))); routeAreas = [...routeScope].map((id) => routeById[id].area); persistLists(); if (split) refresh(false); };
  setActive(activeList);
  const selName = (id) => areaName(areaById[id] || { n: id });
  const flash = (msg) => { const t = document.createElement("div"); t.className = "toast"; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 1800); };
  function scopeBarHtml() {
    let h = "";
    if (activeList) h += `<span class="scopechip">Only: ${esc((listById(activeList) || {}).name || "")}<button type="button" data-unscope aria-label="Show everything">\u00d7</button></span>`;
    if (expanded.size && bTab === "browse") h += `<button type="button" class="scopetool" data-collapseall>Collapse all</button>`;
    return h;
  }
  function routeMenu(id) { // press and hold on a route row
    const r = routeById[id]; if (!r) return;
    const menu = $("savedMenu"), close = () => { menu.hidden = true; dropLayer("savedSel"); }, on = starred.has("r:" + id);
    menu.innerHTML = `<div class="pm-h">${esc(r.n)} \u00b7 ${esc(r.g || "")}</div><div class="sv-row"><button type="button" class="sv-go" data-ra="list">Add to a saved list\u2026</button></div><div class="sv-row"><button type="button" class="sv-go" data-ra="star">${on ? "Remove star" : "Star"}</button></div><div class="sv-row"><button type="button" class="sv-go" data-ra="open">Open</button></div>`;
    menu.hidden = false; pushLayer("savedSel", close);
    menu.onclick = (e) => { const b = e.target.closest("[data-ra]"); if (!b) return; const a = b.dataset.ra; close(); if (a === "list") setTimeout(() => saveSheet(["r:" + id]), 0); else if (a === "star") toggleStar("r:" + id); else openRoute(id); };
  }
  function saveSheet(only) { // choose which list to add the ticked places (or one route) to
    const menu = $("savedMenu"), close = () => { menu.hidden = true; dropLayer("savedSel"); };
    const items = only || [...sel], n = items.length, finish = (l) => { l.ids = [...new Set([...l.ids, ...items])]; persistLists(); if (l.id === activeList) setActive(l.id); if (!only) { selecting = false; sel.clear(); syncSel(); } close(); flash(`Added ${n} to \u201c${l.name}\u201d`); renderBrowse(); };
    menu.innerHTML = `<div class="pm-h">Add ${n} to</div>` + lists.map((l) => `<div class="sv-row"><button type="button" class="sv-go" data-addto="${l.id}">${esc(l.name)}<small>${l.ids.length} saved</small></button></div>`).join("") +
      `<div class="sv-new"><input id="svName" type="text" maxlength="60" placeholder="New list, e.g. Saturday"><button type="button" id="svSave" class="primary">Create</button></div>`;
    menu.hidden = false; pushLayer("savedSel", close);
    menu.querySelectorAll("[data-addto]").forEach((b) => (b.onclick = () => finish(listById(b.dataset.addto))));
    $("svSave").onclick = () => { const nm = $("svName").value.trim(); if (!nm) { $("svName").focus(); return; } let l = lists.find((x) => x.name.toLowerCase() === nm.toLowerCase()); if (!l) { l = { id: "l" + Date.now().toString(36), name: nm, ids: [] }; lists.push(l); } finish(l); };
  }
  function savedHtml() {
    if (!lists.length) return `<div class="empty">No saved lists yet.<br>Press and hold an area or wall in Browse, tick a few more, then tap Save to\u2026 to start one, for example one list per day.</div>`;
    return lists.map((l) => {
      const open = openLists.has(l.id), on = l.id === activeList, items = l.ids.filter((x) => areaById[x] || (x.startsWith("r:") && routeById[x.slice(2)]));
      let h = `<div class="slist${on ? " active" : ""}"><div class="shead" data-lopen="${l.id}"><span class="tw">${CHEV(open)}</span><div class="meta"><div class="name">${esc(l.name)}</div><div class="sub">${items.length} item${items.length === 1 ? "" : "s"}</div></div><button type="button" class="pillbtn${on ? " on" : ""}" data-luse="${l.id}">${on ? "Filtering" : "Use as filter"}</button></div>`;
      if (open) h += items.map((id) => { if (id.startsWith("r:")) { const r = routeById[id.slice(2)]; return `<div class="row node d0" data-route="${r.id}"><span class="grade">${esc(r.g || "?")}</span><div class="meta"><div class="name">${esc(r.n)}</div><div class="sub">${esc(areaPath(r.area))}</div></div>${typeTag(r)}<button type="button" class="x" data-lrm="${l.id}:${id}" aria-label="Remove">\u00d7</button></div>`; } const a = areaById[id], cont = isContainer(id); return `<div class="row node d0" data-lgo="${id}"><span class="tw">${cont ? CHEV(false) : ""}</span><div class="meta"><div class="name">${esc(areaName(a))}</div><div class="sub">${esc(areaPath(a.parent))}</div></div><div class="badge">${cont ? `${stat(id).kids} areas \u00b7 ` : ""}${stat(id).routes.toLocaleString()} routes</div><button type="button" class="x" data-lrm="${l.id}:${id}" aria-label="Remove">\u00d7</button></div>`; }).join("") + `<div class="lfoot"><button type="button" class="scopetool" data-lren="${l.id}">Rename</button><button type="button" class="scopetool" data-ldel="${l.id}">Delete list</button></div>`;
      return h + `</div>`;
    }).join("");
  }
  function savedClick(e) {
    const t = e.target, q = (s) => t.closest(s);
    let b;
    if ((b = q("[data-luse]"))) { setActive(activeList === b.dataset.luse ? "" : b.dataset.luse); scope.forEach((id) => pathOf(id).slice(1, -1).forEach((x) => expanded.add(x.id))); renderBrowse(); return true; }
    if ((b = q("[data-lrm]"))) { const k = b.dataset.lrm.indexOf(":"), lid = b.dataset.lrm.slice(0, k), id = b.dataset.lrm.slice(k + 1), l = listById(lid); l.ids = l.ids.filter((x) => x !== id); persistLists(); if (lid === activeList) setActive(lid); renderBrowse(); return true; }
    if ((b = q("[data-lren]"))) { const l = listById(b.dataset.lren), nm = prompt("Rename list", l.name); if (nm && nm.trim()) { l.name = nm.trim(); persistLists(); renderBrowse(); } return true; }
    if ((b = q("[data-ldel]"))) { const l = listById(b.dataset.ldel); if (confirm(`Delete \u201c${l.name}\u201d?`)) { lists = lists.filter((x) => x !== l); if (activeList === l.id) setActive(""); persistLists(); renderBrowse(); } return true; }
    if ((b = q("[data-lgo]"))) { const id = b.dataset.lgo; if (isContainer(id)) scopeTo([id]); else openArea(id); return true; }
    if ((b = q("[data-lopen]"))) { const id = b.dataset.lopen; openLists.has(id) ? openLists.delete(id) : openLists.add(id); renderBrowse(); return true; }
    return false;
  }
  function renderStars(list) {
    const ks = [...starred], as = ks.filter((k) => k[0] === "a").map((k) => areaById[k.slice(2)]).filter(Boolean), rs = ks.filter((k) => k[0] === "r").map((k) => routeById[k.slice(2)]).filter(Boolean);
    const areas = as.filter((a) => !isWall(a)), walls = as.filter(isWall);
    let html = "";
    if (areas.length) html += `<div class="group">Areas</div>` + areas.map(areaRow).join("");
    if (walls.length) html += `<div class="group">Walls</div>` + walls.map((w) => wallRow(w)).join("");
    if (rs.length) html += `<div class="group">Routes</div>` + rs.map((r) => routeRow(r, null, areaPath(r.area))).join("");
    list.innerHTML = html || `<div class="empty">Nothing starred yet.<br>Tap \u2606 on any area, wall or route to keep it here and highlight it on the map.</div>`;
    wire(list);
  }
  const CHEV = (open) => `<svg class="chv${open ? " o" : ""}" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  function nodeRow(c, sub, depth) {
    const cont = isContainer(c.id), st = stat(c.id), tick = sel.has(c.id), open = cont && expanded.has(c.id), d = depth || 0;
    const badge = cont ? `${st.kids} area${st.kids === 1 ? "" : "s"} \u00b7 ${st.routes.toLocaleString()} route${st.routes === 1 ? "" : "s"}` : `${st.routes.toLocaleString()} route${st.routes === 1 ? "" : "s"}`;
    return `<div class="row node d${Math.min(d, 6)}${open ? " open" : ""}${tick ? " picked" : ""}${starred.has("a:" + c.id) ? " starred" : ""}" data-sel="${c.id}" style="--d:${Math.min(d, 6)}"><span class="tw">${cont ? CHEV(open) : ""}</span><div class="meta"><div class="name">${esc(areaName(c))}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}</div><div class="badge">${badge}</div>${cont && !selecting ? `<button type="button" class="pg" data-page="${c.id}" aria-label="Open area page">&#8250;</button>` : ""}${selecting ? `<span class="pick${tick ? " on" : ""}" data-pick="${c.id}" role="checkbox" aria-checked="${tick}">${tick ? "\u2713" : ""}</span>` : ""}</div>`;
  }
  function treeHtml(id, depth) { // one level of the tree; every open level is listed right under its parent
    let h = "";
    if (depth > 0) { const direct = (routesByArea[id] || []).length; if (direct) h += `<div class="row selfrow" data-area="${id}" style="--d:${Math.min(depth, 6)}"><span class="tw"></span><div class="meta"><div class="name">Routes on ${esc(areaName(areaById[id]))} itself</div></div><div class="badge">${direct} route${direct === 1 ? "" : "s"}</div></div>`; }
    (childrenOf[id] || []).filter((k) => hasRoutes(k.id) && (!hasScope() || scope.some((s) => inArea(k.id, s) || inArea(s, k.id)) || routeAreas.some((a) => inArea(a, k.id)))).forEach((k) => { h += nodeRow(k, null, depth); if (expanded.has(k.id) && isContainer(k.id)) h += treeHtml(k.id, depth + 1); });
    return h;
  }
  function browseHtml() { // packs are the top level of Browse; the open pack holds the area tree
    const cur = currentPack || "";
    return PM.map((pk) => {
      if (pk.name !== cur) return `<div class="row node packhead other" data-packgo="${esc(pk.name)}"><span class="tw"></span><div class="meta"><div class="name">${esc(pk.label || pk.name)}</div></div><div class="badge">${(pk.routes || 0).toLocaleString()} routes \u00b7 tap to open</div></div>`;
      return `<div class="row node packhead${packOpen ? " open" : ""}" data-packhead><span class="tw">${CHEV(packOpen)}</span><div class="meta"><div class="name">${esc(pk.label || P.root.name)}</div></div><div class="badge">${P.routes.length.toLocaleString()} routes</div></div>` + (packOpen ? (treeHtml(P.root.id, 1) || `<div class="empty">Nothing here.</div>`) : "");
    }).join("") || treeHtml(P.root.id, 0);
  }
  function renderBrowse() {
    const list = $("list"), starsView = view === "stars", logView = view === "log", setView_ = view === "settings";
    $("panel").classList.toggle("stars", starsView || logView || setView_);
    $("multiBar").hidden = starsView || logView || setView_ || !selecting;
    if (setView_) return renderSettings(list);
    if (logView) return renderLog(list);
    if (starsView) return renderStars(list);
    const f = filters(), q = f.q, within = (a) => f.area === P.root.id || inArea(a.id, f.area);
    const all = P.routes.filter((r) => passes(r, f) && inScopeR(r));
    const hit = (a) => (!q || short(a.n).toLowerCase().includes(q)) && within(a);
    const hits = q ? P.areas.filter((a) => a.id !== P.root.id && hasRoutes(a.id) && hit(a) && inScope(a.id)) : [];
    const conts = hits.filter((a) => isContainer(a.id)), walls = hits.filter(isWall);
    const packHits = PM.filter((pk) => !q || (pk.label || pk.name || "").toLowerCase().includes(q));
    const counts = { browse: null, routes: all.length, saved: lists.length || null, starred: starred.size || null };
    $("bTabs").innerHTML = BTABS.map(([k, l]) => `<button data-b="${k}" class="${!q && k === bTab ? "on" : ""}" type="button">${l}${counts[k] == null ? "" : `<small>${counts[k].toLocaleString()}</small>`}</button>`).join("");
    $("bScope").hidden = !activeList && !(expanded.size && bTab === "browse");
    $("bScope").innerHTML = scopeBarHtml();
    if (selecting) { $("multiGo").textContent = `Save ${sel.size} to\u2026`; $("multiGo").disabled = !sel.size; $("multiCancel").textContent = "Cancel"; }
    const lim = (k) => limits[k] || PAGE[k];
    const packRow = (pk) => `<div class="row packrow" data-packgo="${esc(pk.name)}"><div class="meta"><div class="name">${esc(pk.label || pk.name)}</div><div class="sub">${(pk.routes || 0).toLocaleString()} routes${pk.name === (currentPack || "") ? " \u00b7 open now" : " \u00b7 tap to open"}</div></div></div>`;
    const packNote = false ? `<div class="note packnote">In pack: <b>${esc((PM.find((m) => m.name === (currentPack || "")) || {}).label || P.root.name)}</b></div>` : "";
    if (q) { // searching: every level at once, grouped
      const N = 6, sec = (title, key, n, rows, fn) => n ? `<div class="group">${title}<small> ${n.toLocaleString()}</small></div>${rows.slice(0, limits[key] || N).map(fn).join("")}${n > (limits[key] || N) ? `<button type="button" class="seeall" data-expand="${key}">Show all ${n.toLocaleString()} ${title.toLowerCase()} \u203a</button>` : ""}` : "";
      const byStars = [...all].sort((a, b) => (b.stars || 0) - (a.stars || 0) || (b.votes || 0) - (a.votes || 0));
      const html = sec("Packs", "packs", packHits.length, packHits, packRow) + sec("Areas", "areas", conts.length, conts, (a) => nodeRow(a, areaPath(a.parent))) + sec("Walls", "walls", walls.length, walls, (w) => wallRow(w)) + sec("Routes", "routes", all.length, byStars, (r) => routeRow(r, null, areaPath(r.area)));
      list.innerHTML = packNote + (html || `<div class="empty">Nothing matches.</div>`);
    } else if (bTab === "saved") {
      list.innerHTML = savedHtml();
    } else if (bTab === "starred") {
      renderStars(list); return;
    } else if (bTab === "packs") {
      list.innerHTML = packHits.map(packRow).join("") || `<div class="empty">No packs match.</div>`;
    } else if (bTab === "routes") {
      const sort = localStorage.getItem("routeSort") || "grade", rows = [...all];
      if (sort === "az") rows.sort((a, b) => a.n.localeCompare(b.n));
      else if (sort === "stars") rows.sort((a, b) => (b.stars || 0) - (a.stars || 0) || (b.votes || 0) - (a.votes || 0));
      else rows.sort((a, b) => (a.gs || "z").localeCompare(b.gs || "z") || (a.gk ?? 99) - (b.gk ?? 99) || a.n.localeCompare(b.n));
      const opts = [["grade", "Grade"], ["az", "A\u2013Z"], ["stars", "Stars"]];
      list.innerHTML = packNote + `<div class="sortbar"><select id="routeSort">${opts.map(([k, l]) => `<option value="${k}"${k === sort ? " selected" : ""}>${l}</option>`).join("")}</select></div>` +
        (rows.length ? rows.slice(0, lim("routes")).map((r) => routeRow(r, null, areaPath(r.area))).join("") : `<div class="empty">No routes match these filters.</div>`) + moreBtn("routes", rows.length, lim("routes"));
      $("routeSort").onchange = (e) => { localStorage.setItem("routeSort", e.target.value); renderBrowse(); };
    } else {
      const note = `<div class="note selnote"><span>${selecting ? "Tap the circles to pick, tap a row to open it, then Save to\u2026" : "Tap to open. Press and hold to pick several and save them."}</span></div>`;
      list.innerHTML = packNote + note + browseHtml();
    }
    wire(list);
  }
  $("bTabs").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; if (searching()) { $("q").value = ""; refresh(false); } bTab = b.dataset.b; limits = {}; renderBrowse(); $("list").scrollTop = 0; };
  $("bScope").onclick = (e) => {
    if (e.target.closest("[data-collapseall]")) { expanded.clear(); return renderBrowse(); }
    if (e.target.closest("[data-unscope]")) { setActive(""); renderBrowse(); }
  };
  $("list").addEventListener("click", (e) => {
    const top = $("list").scrollTop;
    const g = e.target.closest("[data-grp]"); if (g) { const k = g.dataset.grp; collapsed.has(k) ? collapsed.delete(k) : collapsed.add(k); renderBrowse(); $("list").scrollTop = top; return; }
    const m = e.target.closest("[data-more]"); if (m) { const k = m.dataset.more; limits[k] = (limits[k] || PAGE[k]) + PAGE[k]; renderBrowse(); $("list").scrollTop = top; return; }
    const x = e.target.closest("[data-expand]"); if (x) { limits[x.dataset.expand] = 1e9; renderBrowse(); $("list").scrollTop = top; return; }
    if (bTab === "saved" && !searching() && savedClick(e)) return;
    if (e.target.closest("[data-packhead]") && !e.target.closest("[data-pick]")) { packOpen = !packOpen; renderBrowse(); $("list").scrollTop = top; return; }
  });
  $("list").addEventListener("click", (e) => {
    const sa = e.target.closest("[data-tab]"); if (sa) { bTab = sa.dataset.tab; limits = {}; renderBrowse(); $("list").scrollTop = 0; return; }
    const r = e.target.closest("[data-packgo]"); if (!r) return;
    const pk = PM.find((x) => x.name === r.dataset.packgo); if (!pk) return;
    if (pk.name === (currentPack || "")) { $("q").value = ""; bTab = "browse"; limits = {}; refresh(false); renderBrowse(); $("list").scrollTop = 0; }
    else { localStorage.setItem("pack", pk.name); sessionStorage.setItem("goBrowse", "browse"); location.reload(); }
  });
  $("multiGo").onclick = () => { if (sel.size) saveSheet(); };
  $("multiCancel").onclick = () => { selecting = false; sel.clear(); syncSel(); renderBrowse(); };
  function refresh(fit) {
    const f = filters(), all = P.routes.filter((r) => passes(r, f) && (!split || inScopeR(r)));
    lastVisible = all.filter((r) => r.lat != null);
    const n = activeFilters(f);
    $("badge").hidden = !n; $("badge").textContent = n;
    $("apply").textContent = `Show ${all.length} route${all.length === 1 ? "" : "s"}`;
    redraw();
    if (view !== "map") renderBrowse();
    if (fit && lastVisible.length) map.fitBounds(L.latLngBounds(lastVisible.map((r) => [r.lat, r.lon])).pad(0.2), { maxZoom: 18 });
  }

  // ---------- photo viewer
  function closeViewer() { $("viewer").hidden = true; document.body.classList.remove("viewer-open"); dropLayer("viewer"); }
  // full-screen viewer: swipe left/right through the set the tapped photo came from, with "N of M"
  function showPhoto(p, list) {
    if (!p) return;
    const set = list && list.length ? list : [p], start = Math.max(0, set.findIndex((x) => x.id === p.id)), v = $("viewer");
    const cap = (q) => { const o = photoOwner(q); return `${esc(o ? o.n : "")}${q.title ? " \u00b7 " + esc(q.title) : ""}`; };
    v.innerHTML = `<div class="bar"><span id="vcap"></span><span id="vcount"></span><button id="vx">Close</button></div><div class="stage"><div class="vtrack">${set.map((q, i) => `<div class="vslide"><img ${Math.abs(i - start) <= 1 ? "" : "data-"}src="${photoSrc(q, true)}"></div>`).join("")}</div></div>`;
    const tr = v.querySelector(".vtrack"); let cur = -1;
    const upd = () => {
      const i = Math.min(set.length - 1, Math.max(0, Math.round(tr.scrollLeft / tr.clientWidth)));
      if (i === cur) return; cur = i;
      $("vcap").innerHTML = cap(set[i]); $("vcount").textContent = set.length > 1 ? `${i + 1} of ${set.length}` : "";
      [i - 1, i, i + 1].forEach((k) => { const im = tr.children[k] && tr.children[k].firstChild; if (im && im.dataset.src) { im.src = im.dataset.src; delete im.dataset.src; } });
    };
    tr.onscroll = upd; tr.addEventListener("scrollend", upd);
    v.hidden = false; document.body.classList.add("viewer-open"); pushLayer("viewer", closeViewer); $("vx").onclick = closeViewer;
    tr.scrollLeft = start * tr.clientWidth; upd();
  }
  const photosOf = (nodes, attr) => [...nodes].map((n) => P.photos.find((p) => p.id === n.dataset[attr])).filter(Boolean);

  // ---------- wall / area page
  let apId = null; const apStack = [];
  const LAYOUTS = { page: "Page", map: "Map", cards: "Cards" };
  let apLayout = (() => { try { const v = localStorage.getItem("apLayout"); return LAYOUTS[v] ? v : "page"; } catch (e) { return "page"; } })();
  function areaBack() { if (apStack.length) openArea(apStack.pop(), null, true); else closeArea(); }
  const distLabel = (m) => SET.units === "metric" ? (m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`) : (m * 3.281 < 1000 ? `${Math.round(m * 3.281 / 10) * 10} ft` : `${(m / 1609.34).toFixed(1)} mi`);
  function nearbyWalls(id) { // closest other walls to this one, within 2 km, nearest first
    const p = wallPos[id]; if (!p) return [];
    const R = 6371000, rad = Math.PI / 180, out = [];
    wallsAll.forEach((w) => {
      if (w.id === id || !wallPos[w.id] || inArea(w.id, id) || inArea(id, w.id)) return;
      const q = wallPos[w.id], dLat = (q[0] - p[0]) * rad, dLon = (q[1] - p[1]) * rad;
      const h = Math.sin(dLat / 2) ** 2 + Math.cos(p[0] * rad) * Math.cos(q[0] * rad) * Math.sin(dLon / 2) ** 2, m = 2 * R * Math.asin(Math.sqrt(h));
      if (m <= 2000) out.push({ w, m });
    });
    return out.sort((a, b) => a.m - b.m).slice(0, 14);
  }
  function openArea(id, tab, isBack) {
    const a = areaById[id]; if (!a) return;
    if (!isBack && apId && apId !== id) apStack.push(apId);
    apId = id;
    const kids = (childrenOf[id] || []).filter((c) => hasRoutes(c.id)), direct = routesByArea[id] || [];
    const photos = photosIn(id), topos = photos.filter(isTopoish), plain = photos.filter((p) => !isTopoish(p));
    const ownAll = (photosBy["area:" + id] || []).filter(hasImg), ownIds = new Set(ownAll.map((p) => p.id));
    const ownTopos = topos.filter((p) => ownIds.has(p.id)), belowTopos = topos.filter((p) => !ownIds.has(p.id)), ownPlain = plain.filter((p) => ownIds.has(p.id)), belowPlain = plain.filter((p) => !ownIds.has(p.id));
    const kind = kids.length ? "area" : "wall", ownLabel = `On this ${kind}`, belowLabel = kids.length ? "From the walls and routes below" : "From the routes";
    const crumbs = []; for (let x = areaById[a.parent]; x; x = areaById[x.parent]) crumbs.unshift(x);
    $("apCrumbs").innerHTML = crumbs.filter((x) => x.id !== P.root.id || true).map((x) => `<a data-area="${x.id}">${esc(short(x.n))}</a>`).join(" › ");
    $("apTitle").textContent = short(a.n);
    $("apStar").dataset.star = "a:" + id; $("apStar").classList.toggle("on", starred.has("a:" + id)); $("apStar").textContent = starred.has("a:" + id) ? "\u2605" : "\u2606";
    $("apTabs").style.display = "none"; $("apLay").textContent = LAYOUTS[apLayout] + " \u25be";
    const body = $("apBody");
    const expanded = new Set();
    const nb = nearbyWalls(id);
    const secH = (t, link) => `<div class="sec"><h3 class="hrow"><span>${t}</span>${link || ""}</h3></div>`;
    const strip = (items, key, title) => {
      if (!items.length) return "";
      const open = expanded.has(key), n = items.length;
      if (open) return secH(`${title} \u00b7 ${n}`, `<button type="button" class="lnk" data-exp="${key}">Show fewer</button>`) + gallery2(key === "topo" ? ownTopos : ownPlain, key === "topo" ? belowTopos : belowPlain, ownLabel, belowLabel);
      const head = ranked(items.filter(hasImg)).slice(0, 14);
      return secH(`${title} \u00b7 ${n}`, n > head.length || true ? `<button type="button" class="lnk" data-exp="${key}">All ${n} \u203a</button>` : "") + `<div class="gallery hstrip">${head.map((p) => { const o = photoOwner(p); return `<figure data-photo="${p.id}"><img loading="lazy" src="${photoSrc(p)}">${photoBadge(p) ? `<span class="tag">${photoBadge(p)}</span>` : ""}<figcaption>${esc(o ? o.n : "")}</figcaption></figure>`; }).join("")}</div>`;
    };
    const kidsTitle = kids.some((k) => isContainer(k.id)) ? "Areas" : "Walls";
    const kidsRows = () => kids.length ? secH(`${kidsTitle} \u00b7 ${kids.length}`) + kids.map((w) => wallRow(w)).join("") : "";
    const kidsCards = () => !kids.length ? "" : secH(`${kidsTitle} \u00b7 ${kids.length}`) + `<div class="cards">${kids.map((k) => { const ph = ranked(photosIn(k.id).filter(hasImg))[0], st = stat(k.id); return `<button type="button" class="card" data-area="${k.id}"><div class="ci">${ph ? `<img loading="lazy" src="${photoSrc(ph)}">` : ""}${ph && photoBadge(ph) ? `<span class="tag">${photoBadge(ph)}</span>` : ""}</div><div class="ct"><b>${esc(short(k.n))}</b><small>${isContainer(k.id) ? `${st.kids} area${st.kids === 1 ? "" : "s"} \u00b7 ` : ""}${st.routes.toLocaleString()} route${st.routes === 1 ? "" : "s"}</small></div></button>`; }).join("")}</div>`;
    const routesPart = () => {
      if (!direct.length) return "";
      const f = filters(), sort = localStorage.getItem("wallSort") || "lr";
      const ok = (r) => passes(r, f), hidden = direct.filter((r) => !ok(r)).length;
      const pos = new Map(direct.map((r, i) => [r.id, i + 1]));
      const rows = [...direct];
      if (sort === "az") rows.sort((a, b) => a.n.localeCompare(b.n));
      else if (sort === "grade") rows.sort((a, b) => (a.gs || "z").localeCompare(b.gs || "z") || (a.gk ?? 99) - (b.gk ?? 99));
      else if (sort === "stars") rows.sort((a, b) => (b.stars || 0) - (a.stars || 0) || (b.votes || 0) - (a.votes || 0));
      const opts = [["lr", "Left to right"], ["az", "A\u2013Z"], ["grade", "Grade"], ["stars", "Stars"]];
      const nearHtml = nb.length ? `<div class="sec"><h3>Nearby walls</h3></div><div class="neighbors" id="nearw">${nb.map(({ w, m }) => `<button type="button" data-nw="${w.id}"><small>${distLabel(m)}</small><span class="nm">${esc(short(w.n))}</span></button>`).join("")}</div>` : "";
      return nearHtml + secH(`Routes \u00b7 ${direct.length}`) + `<div class="sortbar"><select id="wallSort">${opts.map(([k, l]) => `<option value="${k}"${k === sort ? " selected" : ""}>${l}</option>`).join("")}</select><span class="note">${hidden ? `${hidden} of ${direct.length} don't match your filters (greyed)` : "In order along the wall, as Mountain Project lists them."}</span></div>` + rows.map((r) => routeRow(r, pos.get(r.id), null, !ok(r))).join("");
    };
    const infoPart = () => {
      const h = `${EN.areas[id] ? `<div class="sec bar"><h3>Summary <small>written by AI from the description and comments below</small></h3><div class="prose">${prose(EN.areas[id])}</div></div>` : ""}${a.desc ? `<div class="sec bar"><h3>Description</h3><div class="prose">${prose(a.desc)}</div></div>` : ""}${a.access ? `<div class="sec bar"><h3>Getting there</h3><div class="prose">${prose(a.access)}</div></div>` : ""}${(commentsBy["area:" + id] || []).length ? `<div class="sec"><h3>Comments \u00b7 ${commentsBy["area:" + id].length}</h3>${commentsHtml(commentsBy["area:" + id])}</div>` : ""}`;
      return h;
    };
    const facts = () => `<div class="facts">${[[kids.length, kidsTitle.toLowerCase()], [routesIn(id).length, "routes"], [topos.length, "topos"], [plain.length, "photos"]].filter((x) => x[0]).map(([n, l]) => `<div><b>${n.toLocaleString()}</b><small>${l}</small></div>`).join("")}</div>`;
    let mini = null;
    const miniMap = () => {
      const pts = kids.map((k) => ({ k, ll: wallPos[k.id] })).filter((x) => x.ll);
      const own = routesIn(id).filter((r) => r.lat != null).map((r) => [r.lat, r.lon]);
      if (!pts.length && !own.length) return "";
      return `<div id="apMini"></div>`;
    };
    const initMini = () => {
      const el = $("apMini"); if (mini) { mini.remove(); mini = null; } if (!el) return;
      mini = L.map(el, { rotate: false, rotateControl: false, zoomControl: false, attributionControl: false, dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, minZoom: 5, maxZoom: 19 });
      (has("topo") ? tiles("topo") : has("imagery") ? tiles("imagery") : L.tileLayer("", {})).addTo(mini);
      const ll = [];
      kids.forEach((k) => { const p = wallPos[k.id]; if (!p) return; ll.push(p); const st = stat(k.id); L.marker(p, { icon: L.divIcon({ className: "", html: `<div class="minipin" data-area="${k.id}">${esc(short(k.n))}</div>`, iconSize: [0, 0] }) }).on("click", () => openArea(k.id)).addTo(mini); });
      if (!kids.length) routesIn(id).filter((r) => r.lat != null).forEach((r) => { const p = [r.lat, r.lon]; ll.push(p); L.circleMarker(p, { radius: 5, weight: 2, color: "#fff", fillColor: "#1f5c43", fillOpacity: 1 }).addTo(mini); });
      mini.invalidateSize();
      const med = (k) => { const v = ll.map((x) => x[k]).sort((a, b) => a - b); return v[v.length >> 1]; }, mid = ll.length ? [med(0), med(1)] : null;
      const near = mid ? ll.filter((x) => Math.abs(x[0] - mid[0]) < 0.6 && Math.abs(x[1] - mid[1]) < 0.6) : []; // ignore stray far-away coordinates
      const fit = () => { if (!mini) return; mini.invalidateSize(); if (near.length) mini.fitBounds(L.latLngBounds(near).pad(0.25), { maxZoom: 17, animate: false }); else mini.setView(map.getCenter(), 12); if (mini.getZoom() < 10 && mid) mini.setView(mid, 10, { animate: false }); }; // tiles start at zoom 10
      fit(); setTimeout(fit, 120);
    };
    const render = () => {
      const T = strip(topos, "topo", "Topos & maps"), PH = strip(plain, "photo", "Photos"), I = infoPart(), R = routesPart();
      const order = apLayout === "map" ? [miniMap(), kidsRows(), R, T, I, PH] : apLayout === "cards" ? [facts(), kidsCards(), R, T, I, PH] : [T, kidsRows(), R, I, PH];
      body.innerHTML = order.join("") || '<div class="empty">Nothing here.</div>';
      if (apLayout === "map") initMini(); else if (mini) { mini.remove(); mini = null; }
      const ws = $("wallSort"); if (ws) ws.onchange = (e) => { localStorage.setItem("wallSort", e.target.value); const y = body.scrollTop; render(); body.scrollTop = y; };
      body.querySelectorAll("[data-exp]").forEach((b) => (b.onclick = () => { const k = b.dataset.exp, y = body.scrollTop; expanded.has(k) ? expanded.delete(k) : expanded.add(k); render(); body.scrollTop = y; }));
      body.querySelectorAll("[data-nw]").forEach((b) => (b.onclick = () => openArea(b.dataset.nw)));
      wire(body); wireComments(body); body.scrollTop = 0;
    };
    $("apLay").onclick = () => { const ks = Object.keys(LAYOUTS); apLayout = ks[(ks.indexOf(apLayout) + 1) % ks.length]; try { localStorage.setItem("apLayout", apLayout); } catch (e) { /* ignore */ } $("apLay").textContent = LAYOUTS[apLayout] + " \u25be"; render(); };
    $("apCrumbs").onclick = (e) => { const l = e.target.closest("[data-area]"); if (l) openArea(l.dataset.area); };
    $("apBack").onclick = areaBack; $("apStar").onclick = () => toggleStar("a:" + id);
    $("apMap").onclick = () => { closeArea(); setView("map"); const rs = routesIn(id).filter((r) => r.lat != null); if (rs.length) map.fitBounds(L.latLngBounds(rs.map((r) => [r.lat, r.lon])).pad(0.3), { maxZoom: 19 }); else if (wallPos[id]) map.setView(wallPos[id], 17); };
    closeDetail(); render(); $("areaPage").hidden = false; document.body.classList.add("page-open"); pushLayer("area", areaBack);
  }
  function closeArea() { $("areaPage").hidden = true; document.body.classList.remove("page-open"); apId = null; apStack.length = 0; dropLayer("area"); }

  // ---------- route sheet with "next door" neighbours
  function closeDetail() { const was = !$("detail").hidden; $("detail").hidden = true; document.body.classList.remove("sheet-open"); selected = null; dropLayer("detail"); if (was) redraw(); }
  function carousel(photos) {
    const have = ranked(photos.filter(hasImg));
    return have.length ? `<div class="carousel">${have.map((p) => `<figure data-p="${p.id}"><img loading="lazy" src="${photoSrc(p, p.kind === "topo")}">${photoBadge(p) ? `<span class="tag">${photoBadge(p)}</span>` : ""}</figure>`).join("")}</div>` : "";
  }
  // Protection text on MP is free text. Pull out the parts that recur (bolt count, anchor type, gear range and kinds,
  // pads, warnings) as chips; the full original text is always shown under them.
  const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
  function protInfo(text) {
    const t = String(text || ""), L = t.toLowerCase(), out = [];
    const bm = L.match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:\s*(?:or|-|to)\s*(\d+))?\s*(?:\+\s*)?(?:[\w\/"-]+\s+){0,3}bolts?\b(?!\s*anchors?)/);
    if (bm && !/\b(?:no|not)\s+bolts?/.test(L)) out.push(["Bolts", String(NUMW[bm[1]] || bm[1]) + (bm[2] ? "\u2013" + bm[2] : "")]);
    const an = [];
    if (/no (?:bolted )?anchors?|no anchor/.test(L)) an.push("None bolted");
    else {
      if (/chains?\b/.test(L)) an.push("Chains");
      if (/rap(?:pel)? rings?|link anchor|quick ?links?|maillons?/.test(L)) an.push("Rap rings");
      if (/mussy|mussie|hooks?\b/.test(L)) an.push("Mussy hooks");
      if (/lower[- ]?offs?\b/.test(L)) an.push("Lower-off");
      if (!an.length && /two[- ]bolt|2[- ]bolt|bolted anchors?|bolt anchors?|bolts? to (?:an? |the |two |2 )?(?:top )?(?:bolted )?anchors?|top anchor bolts?/.test(L)) an.push("Bolted");
    }
    if (/\btree\b/.test(L) && /anchor|rap|lower|top|sling/.test(L)) an.push("Tree");
    if (/walk[- ]?off|walk (?:off|down)/.test(L)) an.push("Walk-off");
    if (an.length) out.push(["Anchor", an.slice(0, 3).join(" \u00b7 ")]);
    const U = '(?:"|\'\'|\u201d|in\\b|inch|camalots?|cams?|c4s?|friends?|bd)?';
    const tos = [...L.matchAll(new RegExp('(?:to|through|thru)\\s+(?:a\\s+|an\\s+|a single\\s+|one\\s+)?#?\\s*(\\d*\\.?\\d+)\\s*' + U + '(?:\\s*\\+)?', 'g'))];
    const rng = L.match(new RegExp('#?\\s*(\\d*\\.?\\d+)\\s*(?:-|\u2013)\\s*#?\\s*(\\d*\\.?\\d+)\\s*' + U));
    const gr = tos.length ? tos[tos.length - 1] : rng;
    if (gr && /cam|camalot|friend|c4|rack|gear|pro\b|#|"|nuts?|stoppers?|wires?|piece|tcu|brass/.test(L)) out.push(["Gear size", gr[0].trim().replace(/\s*\+$/, "").replace(/\s+/g, " ")]);
    const kinds = [];
    if (/cams?\b|camalots?|friends?|\bc4|tcus?|#\s?\d/.test(L)) kinds.push("Cams");
    if (/\bnuts\b|stoppers?|wires?\b|\brps?\b|brass|ballnut|offset|tricams?/.test(L)) kinds.push("Wires");
    if (/slings?\b|runners?|alpine draws?/.test(L)) kinds.push("Slings");
    if (/draws?\b|\bqds?\b|quick ?draws?/.test(L)) kinds.push("Draws");
    if (kinds.length) out.push(["Bring", kinds.join(" \u00b7 ")]);
    if (/doubles?\b/.test(L)) out.push(["Rack", "Doubles"]); else if (/\bsingles\b|single (?:rack|set)|\bstd\b|standard rack|normal rack/.test(L)) out.push(["Rack", "Single / standard"]);
    const pm = L.match(/\b(\d+(?:\s*(?:-|\u2013|or|to)\s*\d+)?|one|two|three|four|a couple|couple|several|multiple|many)\s*(?:of\s+)?(?:crash\s*)?(?:pads?|mats?)\b/);
    if (/\bpads?\b|crash ?pads?|\bmats?\b/.test(L)) out.push(["Pads", pm ? String(NUMW[pm[1]] || pm[1].replace(/\s*(?:-|or|to)\s*/, "\u2013")).replace(/^a couple$/, "A couple").replace(/^(many|several|multiple|couple)$/, (x) => x[0].toUpperCase() + x.slice(1)) : "Yes"]);
    if (/spott/.test(L)) out.push(["Spotter", "Yes"]);
    if (/stick[- ]?clip/.test(L)) out.push(["Stick-clip", "Yes"]);
    if (/pre-?clip/.test(L)) out.push(["Pre-clip", "Yes"]);
    const rm = L.match(/\b(\d{2,3})\s?m(?:eters?)?\b/); if (rm && /rope/.test(L)) out.push(["Rope", rm[1] + " m"]);
    const w = L.match(/\bpg-?13\b|\br-rated\b|\bx-rated\b|\brunout\b|\brun-out\b|\bserious\b|\bbold\b|\bsketchy\b|\bdangerous\b|\bhighball\b|\bno pro\b|\bunprotectable\b|\bground[- ]fall\b/);
    if (w) out.push(["Heads up", w[0].replace(/^./, (c) => c.toUpperCase()), true]);
    return out;
  }
  function protBlock(r) {
    if (!r.prot) return "";
    const info = protInfo(r.prot);
    if (!info.length) return `<div class="sec"><h3>Protection</h3><div class="prose">${prose(r.prot)}</div></div>`;
    const chips = `<div class="pchips">${info.map(([k, v, warn]) => `<span class="pchip${warn ? " warn" : ""}"><small>${esc(k)}</small>${esc(v)}</span>`).join("")}</div>`;
    return `<div class="sec prot"><div class="hd" data-rawtoggle-row><h3>Protection</h3><button type="button" class="chev" data-rawtoggle aria-label="Original protection text"><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button></div><div class="prot-raw" hidden><div class="pr-lab">Original text</div><div class="prose">${prose(r.prot)}</div></div>${chips}</div>`;
  }
  function styleBlock(r) {
    const e = EN.routes[r.id]; if (!e || !((e.t || []).length || e.o)) return "";
    const chips = (e.t || []).map(([t, q]) => `<button type="button" class="chip tagchip" data-q="${esc(q || "")}">${esc(t)}</button>`).join("");
    const op = e.o ? `<div class="note">Commenters say it's ${esc(e.o === "soft" ? "soft" : e.o === "hard" ? "hard" : "fair")} for the grade${e.oq ? `: "${esc(e.oq)}"` : ""}</div>` : "";
    return `<div class="sec"><h3>Style <small>auto-tagged from the text below · tap a tag for the quote</small></h3><div class="chips">${chips}</div><div class="note" id="tagq"></div>${op}</div>`;
  }
  // ---------- map tap on a route or wall: preview card (grab bar to resize, arrow opens the full page)
  let pkWalls = [], pkFrom = null;
  const pkDefault = (wall) => Math.round(innerHeight * (wall ? 0.595 : 0.58));
  function pkSize(pk, wall, wasOpen) {
    const maxH = Math.max(160, pk.getBoundingClientRect().bottom - 80);
    if (!wasOpen || !pk.style.height) pk.style.height = Math.min(maxH, pkDefault(wall)) + "px";
    else if (pk.offsetHeight > maxH) pk.style.height = maxH + "px";
  }
  function pkWire(pk, id, open, opts) {
    pk.querySelectorAll("[data-pkclose]").forEach((b) => (b.onclick = closePeek));
    pk.querySelectorAll("[data-pkopen]").forEach((b) => (b.onclick = () => { closePeek(true); open(id); }));
    pk.querySelectorAll("[data-star]").forEach((b) => (b.onclick = () => toggleStar(b.dataset.star)));
    pk.querySelectorAll("img[data-pp]").forEach((im, _, all) => (im.onclick = () => showPhoto(P.photos.find((p) => p.id === im.dataset.pp), photosOf(all, "pp"))));
    const cur = pk.querySelector(".neighbors .cur"); if (cur) cur.scrollIntoView({ inline: "center", block: "nearest" });
    // drag the top of the card (grab bar or header, not the buttons) up/down to resize; drag it all the way down to close
    const head = pk.querySelector(".pk-head"); let drag = null, moved = false;
    const start = (y, e) => { if (e.target.closest("button, .star")) return false; drag = { y0: y, h0: pk.offsetHeight, maxH: Math.max(160, pk.getBoundingClientRect().bottom - 80), h: pk.offsetHeight }; moved = false; return true; };
    const move = (y) => { if (!drag) return; const dy = drag.y0 - y; if (Math.abs(dy) > 6) moved = true; if (!moved) return; drag.h = Math.min(drag.maxH, drag.h0 + dy); pk.style.height = Math.max(0, drag.h) + "px"; pk.classList.toggle("dismiss", drag.h < 150); };
    const end = () => { if (!drag) return; const h = drag.h; drag = null; pk.classList.remove("dismiss"); if (moved && h < 150) { closePeek(); } };
    head.addEventListener("touchstart", (e) => { if (start(e.touches[0].clientY, e)) e.stopPropagation(); }, { passive: true });
    head.addEventListener("touchmove", (e) => { if (drag) { e.preventDefault(); e.stopPropagation(); move(e.touches[0].clientY); } }, { passive: false });
    head.addEventListener("touchend", end); head.addEventListener("touchcancel", end);
    head.addEventListener("click", (e) => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
    head.addEventListener("mousedown", (e) => { if (!start(e.clientY, e)) return; const mm = (m) => move(m.clientY), mu = () => { removeEventListener("mousemove", mm); removeEventListener("mouseup", mu); end(); }; addEventListener("mousemove", mm); addEventListener("mouseup", mu); });
  }
  function pkPan(pk, pos) {
    if (!pos) return;
    const up = (parseFloat(getComputedStyle(pk).bottom) + pk.offsetHeight) / 2;
    if (m3 && !$("map3d").hidden) m3.easeTo({ center: [pos[1], pos[0]], offset: [0, -up], duration: 500 });
    else { const q = map.project(pos); map.panTo(map.unproject([q.x, q.y + up]), { animate: true }); }
  }
  const chipB = (id, cls, label, sub) => `<button data-${cls}="${id}"><span class="nm">${esc(label)}</span><small>${esc(sub)}</small></button>`;
  function peekRoute(id, pan, from) {
    const r = routeById[id]; if (!r) return;
    const wasOpen = !$("peek").hidden; selected = id; pkFrom = from || null;
    const sibs = routesByArea[r.area] || [];
    const pics = ranked((photosBy["route:" + id] || []).concat(photosBy["area:" + r.area] || []).filter(hasImg)).slice(0, 8);
    const facts = [(r.types || []).join(" \u00b7 "), r.ft ? fmtLen(r.ft) : "", r.pitches ? `${r.pitches} pitches` : "", r.stars ? `${st1(r.stars)} \u2605 (${r.votes})` : ""].filter(Boolean).join("  \u00b7  ");
    const desc = String(r.desc || "").replace(/\s+/g, " ").trim();
    const pk = $("peek"); pk.classList.remove("wall");
    pk.innerHTML = `<div class="pk-head"><div class="pk-grab"><i></i></div>${pkFrom ? `<button type="button" class="pk-back" data-pkback>\u2039 Back to wall</button>` : ""}
      <div class="pk-top"><div class="pk-t" data-pkopen role="button"><b>${esc(r.n)} <span class="pk-g">${esc(r.g || "?")}</span></b><small>${esc(areaPath(r.area))}</small></div>${starBtn("r:" + id)}<button type="button" class="icon acc" data-pkopen aria-label="Open route page">&#8250;</button></div></div>
      <div class="pk-body">${facts ? `<div class="pk-f">${esc(facts)}</div>` : ""}
      ${pics.length ? `<div class="pk-pics tall">${pics.map((p) => `<img data-pp="${p.id}" loading="lazy" src="${photoSrc(p, false)}">`).join("")}</div>` : ""}
      ${desc ? `<div class="pk-d">${esc(desc)}</div>` : ""}</div>
      <div class="pk-nav"><div class="neighbors" id="pkn">${sibs.map((s) => chipB(s.id, "pn", s.n, s.g || "").replace("<button", `<button class="${s.id === id ? "cur" : ""}"`)).join("")}</div></div>`;
    pk.hidden = false; document.body.classList.add("peek-open"); pushLayer("peek", peekBack); pkSize(pk, false, wasOpen);
    pkWire(pk, id, openRoute);
    pk.querySelectorAll("[data-pn]").forEach((b) => (b.onclick = () => peekRoute(b.dataset.pn, true, pkFrom)));
    const bk = pk.querySelector("[data-pkback]"); if (bk) bk.onclick = peekBack;
    if (pan && r.lat != null) pkPan(pk, lastPos.get(id) || [r.lat, r.lon]);
    redraw();
  }
  function peekWall(id, pan, keep, scrollTo) {
    const a = areaById[id]; if (!a) return;
    if (!keep || !pkWalls.includes(id)) pkWalls = [id, ...nearbyWalls(id).map((x) => x.w.id)];
    const wasOpen = !$("peek").hidden; selected = null; pkFrom = null;
    const rs = routesIn(id), tc = {}; rs.forEach((r) => { const t = (r.types || [])[0]; if (t) tc[t] = (tc[t] || 0) + 1; });
    const facts = [`${rs.length} route${rs.length === 1 ? "" : "s"}`, ...Object.entries(tc).sort((p, q) => q[1] - p[1]).slice(0, 4).map(([t, n]) => `${t === "TR" ? "Top rope" : t} ${n}`)].join("  \u00b7  ");
    const pics = ranked(photosIn(id).filter(hasImg)).slice(0, 8);
    const desc = String(EN.areas[id] || a.desc || "").replace(/\s+/g, " ").trim();
    const pk = $("peek"); pk.classList.add("wall");
    pk.innerHTML = `<div class="pk-head"><div class="pk-grab"><i></i></div>
      <div class="pk-top"><div class="pk-t" data-pkopen role="button"><b>${esc(short(a.n))}</b><small>${esc(areaPath(a.parent))}</small></div>${starBtn("a:" + id)}<button type="button" class="icon acc" data-pkopen aria-label="Open wall page">&#8250;</button></div></div>
      <div class="pk-body"><div class="pk-f">${esc(facts)}</div>
      ${pics.length ? `<div class="pk-pics">${pics.map((p) => `<img data-pp="${p.id}" loading="lazy" src="${photoSrc(p, false)}">`).join("")}</div>` : ""}
      ${desc ? `<div class="pk-d clamp">${esc(desc)}</div>` : ""}
      ${pkWalls.length > 1 ? `<div class="pk-nav"><div class="neighbors" id="pkn">${pkWalls.map((w) => chipB(w, "pw", short(areaById[w].n), `${routesIn(w).length} routes`).replace("<button", `<button class="${w === id ? "cur" : ""}"`)).join("")}</div></div>` : ""}
      <div class="pk-rl">${rs.map((r) => `<div class="row" data-pr="${r.id}"><span class="grade-pill">${esc(r.g || "?")}</span><div class="meta"><div class="name">${esc(r.n)}</div><div class="sub">${r.stars ? st1(r.stars) + " \u2605" : ""}</div></div>${typeTag(r)}</div>`).join("")}</div></div>`;
    pk.hidden = false; document.body.classList.add("peek-open"); pushLayer("peek", peekBack); pkSize(pk, true, wasOpen);
    pkWire(pk, id, openArea);
    pk.querySelectorAll("[data-pw]").forEach((b) => (b.onclick = () => peekWall(b.dataset.pw, true, true)));
    pk.querySelectorAll("[data-pr]").forEach((b) => (b.onclick = () => peekRoute(b.dataset.pr, true, { wall: id, st: pk.querySelector(".pk-body").scrollTop })));
    if (scrollTo) pk.querySelector(".pk-body").scrollTop = scrollTo;
    if (pan && wallPos[id]) pkPan(pk, wallPos[id]);
    redraw();
  }
  function peekBack() { // back arrow / system back: a route opened from a wall returns to that wall first
    if (pkFrom && !$("peek").hidden) { const f = pkFrom; peekWall(f.wall, true, true, f.st); } else closePeek();
  }
  function closePeek(keepSel) {
    if ($("peek").hidden) return;
    $("peek").hidden = true; $("peek").style.height = ""; pkFrom = null; document.body.classList.remove("peek-open"); dropLayer("peek");
    if (keepSel !== true) { selected = null; redraw(); }
  }
  function openRoute(id) {
    const r = routeById[id]; if (!r) return;
    selected = id;
    const sibs = routesByArea[r.area] || [], idx = sibs.findIndex((s) => s.id === id);
    const cm = commentsBy["route:" + id] || [];
    const photos = (photosBy["route:" + id] || []).concat(photosBy["area:" + r.area] || []);
    const facts = [(r.types || []).join(" · "), r.ft ? fmtLen(r.ft) : "", r.pitches ? `${r.pitches} pitches` : "", r.stars ? `${st1(r.stars)} ★ (${r.votes})` : "", r.ticks != null ? `${r.ticks} ticks` : ""].filter(Boolean);
    const nf = filters(); const next = sibs.length > 1 ? `<div class="sec"><h3>Routes next door · ${idx + 1} of ${sibs.length} along the wall</h3></div><div class="neighbors" id="nbrs">${sibs.map((s, i) => `<button data-n="${s.id}" class="${s.id === id ? "cur" : ""}${passes(s, nf) ? "" : " dim"}"><small>${i + 1} · ${esc(s.g || "?")}</small><span class="nm">${esc(s.n)}</span></button>`).join("")}</div>` : "";
    const d = $("detail");
    d.innerHTML = `<div class="rbar"><button type="button" class="icon" data-close aria-label="Back">&#8249;</button><div class="rtitle"><h2>${esc(r.n)}</h2><div class="path">${esc(areaPath(r.area))}</div></div>${starBtn("r:" + id)}<span class="grade-pill">${esc(r.g || "?")}</span></div>
      ${next}${carousel(photos)}
      <div class="facts">${facts.map((f) => `<span class="fact">${esc(f)}</span>`).join("")}</div>
      <div class="rbtns"><button type="button" class="pill logbtn" data-log>\u2713 Log</button><button type="button" class="pill" data-onmap>On map</button><button type="button" class="pill" data-wall="${r.area}">Open wall \u203a</button></div>
      ${logSection(id)}
      ${protBlock(r)}
      ${r.desc ? `<div class="sec bar"><h3>Description</h3><div class="prose">${prose(r.desc)}</div></div>` : ""}
      ${r.loc ? `<div class="sec bar"><h3>Location</h3><div class="prose">${prose(r.loc)}</div></div>` : ""}
      ${r.fa ? `<div class="sec bar"><h3>First ascent</h3>${esc(r.fa)}</div>` : ""}
      ${styleBlock(r)}
      ${cm.length ? `<div class="sec"><h3>Comments \u00b7 ${cm.length}</h3>${commentsHtml(cm)}</div>` : ""}
      <a class="link" href="${esc(r.url)}" target="_blank" rel="noopener">Open on Mountain Project (needs signal)</a>`;
    d.hidden = false; d.scrollTop = 0; document.body.classList.add("sheet-open"); pushLayer("detail", closeDetail);
    wireComments(d);
    d.querySelectorAll("[data-rawtoggle]").forEach((b) => { // popover with the original wording; tap anywhere else to close
      const raw = b.closest(".sec").querySelector(".prot-raw");
      const close = () => { raw.hidden = true; b.classList.remove("open"); };
      const row = b.closest(".hd"); (row || b).onclick = (e) => { e.stopPropagation(); if (raw.hidden) { raw.hidden = false; b.classList.add("open"); } else close(); };
      raw.onclick = (e) => e.stopPropagation();
      d._closeProt = () => { if (!raw.hidden) close(); };
    });
    if (!d._protWired) { d._protWired = true; d.addEventListener("click", () => d._closeProt && d._closeProt()); }
    d.querySelectorAll("figure[data-p]").forEach((el, _, all) => (el.onclick = () => showPhoto(P.photos.find((p) => p.id === el.dataset.p), photosOf(all, "p"))));
    d.querySelectorAll(".tagchip").forEach((el) => (el.onclick = () => { const t = d.querySelector("#tagq"); if (t) t.textContent = el.dataset.q ? `"${el.dataset.q}"` : ""; }));
    d.querySelectorAll("[data-n]").forEach((el) => (el.onclick = () => openRoute(el.dataset.n)));
    d.querySelectorAll("[data-wall]").forEach((el) => (el.onclick = () => openArea(el.dataset.wall)));
    d.querySelectorAll("[data-log]").forEach((el) => (el.onclick = () => openLog(id)));
    d.querySelectorAll("[data-edit]").forEach((c) => (c.onclick = () => openLog(id, c.dataset.edit)));
    d.querySelectorAll("[data-close]").forEach((el) => (el.onclick = closeDetail));
    d.querySelectorAll("[data-onmap]").forEach((el) => (el.onclick = () => { closeDetail(); setView("map"); selected = id; if (r.lat != null) map.setView(lastPos.get(id) || [r.lat, r.lon], Math.max(map.getZoom(), 18)); redraw(); }));
    d.querySelectorAll("[data-star]").forEach((el) => (el.onclick = () => toggleStar(el.dataset.star)));
    const cur = d.querySelector(".neighbors .cur"); if (cur) cur.scrollIntoView({ inline: "center", block: "nearest" });
    if (r.lat != null && $("areaPage").hidden) map.panTo(lastPos.get(r.id) || [r.lat, r.lon]);
    redraw();
  }

  // ---------- GPS: blue dot while you walk in
  let watchId = null, following = false, meDot = null, meRing = null, lastFix = null;
  const cap = window.Capacitor, Geo = cap && cap.Plugins && cap.Plugins.Geolocation;
  function onFix(pos) {
    if (!pos || !pos.coords) return;
    const ll = [pos.coords.latitude, pos.coords.longitude], acc = pos.coords.accuracy || 0;
    lastFix = ll;
    if (!meDot) {
      meRing = L.circle(ll, { radius: acc, color: "#1a73e8", weight: 1, fillColor: "#1a73e8", fillOpacity: 0.12, interactive: false }).addTo(meLayer);
      meDot = L.circleMarker(ll, { radius: 8, color: "#fff", weight: 3, fillColor: "#1a73e8", fillOpacity: 1, interactive: false }).addTo(meLayer);
      map.setView(ll, Math.max(map.getZoom(), 16));
    } else { meDot.setLatLng(ll); meRing.setLatLng(ll); meRing.setRadius(acc); }
    if (following) map.panTo(ll, { animate: true });
  }
  async function toggleLocate() {
    const btn = $("locate");
    if (watchId != null) { // second tap: stop
      if (Geo) await Geo.clearWatch({ id: watchId }); else navigator.geolocation.clearWatch(watchId);
      watchId = null; following = false; btn.classList.remove("on"); meLayer.clearLayers(); meDot = meRing = null; return;
    }
    btn.classList.add("on"); following = true;
    try {
      if (Geo) {
        const perm = await Geo.requestPermissions();
        if (perm.location === "denied") { btn.classList.remove("on"); alert("Location permission is off for this app."); return; }
        watchId = await Geo.watchPosition({ enableHighAccuracy: true }, (pos, err) => { if (pos) onFix(pos); });
      } else watchId = navigator.geolocation.watchPosition(onFix, () => btn.classList.remove("on"), { enableHighAccuracy: true });
    } catch (e) { btn.classList.remove("on"); }
  }
  $("locate").onclick = toggleLocate;
  map.on("dragstart", () => { following = false; });

  // ---------- Log: ticks per person (Peter or Celina), saved on the phone for every pack
  const logFormEl = $("logForm");
  const today = () => { const d = new Date(), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const FEEL = { soft: "Soft for the grade", fair: "About right", hard: "Stiff for the grade" };
  // Mountain Project's own terms: Style (Lead / Follow / TR / Solo) and, for leads, Lead style (Onsight / Flash / Redpoint / Pinkpoint)
  const STYLES = ["Lead", "Follow", "Top rope", "Solo"], LEAD_STYLES = ["Onsight", "Flash", "Redpoint", "Pinkpoint"];
  const STYLE_HELP = { Lead: "You climb it first, taking the rope up and clipping the draws.", Follow: "You climb second, on the rope the leader left, unclipping the draws as you go.", "Top rope": "The rope runs through the anchor, e.g. you tie into the free end of a rope that's already up.", Solo: "No rope." };
  const LEAD_HELP = { Onsight: "First try, no falls, no prior information.", Flash: "First try, no falls, but you had beta.", Redpoint: "Lead with no falls, after earlier tries.", Pinkpoint: "Lead with the draws already hung, e.g. you're second up and take the rope." };
  const rangeGrades = (sys) => sys === "v" ? ["VB", ...Array.from({ length: 18 }, (_, i) => "V" + i)] : [...Array.from({ length: 10 }, (_, i) => "5." + i), ...Array.from({ length: 11 }, (_, i) => ["a", "b", "c", "d"].map((l) => "5." + (i + 5) + l)).flat().filter((g) => +g.slice(2, g.length - 1) >= 10)];
  const BASE_TAGS = ["slabby", "techy", "pumpy", "crimpy", "runout", "scary", "juggy", "sustained", "reachy", "dynamic", "awkward", "fun", "classic", "polished", "loose"];
  const saveLog = () => localStorage.setItem("log", JSON.stringify(LOG));
  const setPerson = (p) => { logPerson = p; localStorage.setItem("logPerson", p); };
  const entriesFor = (rid) => LOG.filter((e) => e.route === rid);
  const customTags = () => { try { return JSON.parse(localStorage.getItem("customTags") || "[]"); } catch (e) { return []; } };
  const tagChoices = () => [...new Set([...BASE_TAGS, ...styleList, ...customTags()])];
  function updateTicks() {
    document.querySelectorAll("[data-tick]").forEach((b) => { const s = tickState(b.dataset.tick); b.className = "tick" + (s ? " " + s : ""); });
    document.querySelectorAll(".row[data-route]").forEach((row) => row.classList.toggle("done", tickState(row.dataset.route) === "sent"));
  }
  function openLog(rid, eid) {
    const r = routeById[rid]; if (!r) return;
    const ex = eid ? LOG.find((e) => e.id === eid) : null, types = r.types || [];
    const boulder = types.includes("Boulder") || r.gs === "v";
    const before = entriesFor(rid), mine = before.some((e) => e.person === logPerson), otherToday = before.some((e) => e.person !== logPerson && e.date === today());
    const st = ex ? { ...ex, tags: [...(ex.tags || [])] } : { person: logPerson, date: today(), sent: true, falls: 0, style: boulder ? "Boulder" : types.includes("TR") && !types.includes("Sport") && !types.includes("Trad") ? "Top rope" : "Lead", lead: mine ? "Redpoint" : otherToday ? "Pinkpoint" : "Onsight", stars: 0, tags: [], grade: "", feel: "fair", note: "" };
    const grades = rangeGrades(boulder ? "v" : "yds"); // boulders get V grades, roped climbs get 5.x grades
    const draw = () => {
      const keep = logFormEl.scrollTop;
      logFormEl.innerHTML = `<div class="lf-bar"><button type="button" class="ghost" data-x="cancel">Cancel</button><div class="lf-title"><b>${esc(r.n)}</b><small>${esc(r.g || "")} \u00b7 ${esc(areaPath(r.area))}</small></div><button type="button" class="primary" data-x="save">Save</button></div>
      <div class="lf-body">
        <div class="field"><span>Who</span><div class="seg">${PEOPLE.map((p) => `<button type="button" data-person="${p}" class="${p === st.person ? "on" : ""}">${p}</button>`).join("")}</div></div>
        <label class="field">Date<input type="date" id="lfDate" value="${esc(st.date)}"></label>
        <div class="field"><span>Result</span><div class="seg"><button type="button" data-sent="1" class="${st.sent ? "on" : ""}">Sent</button><button type="button" data-sent="0" class="${st.sent ? "" : "on"}">Not sent</button></div></div>
        <div class="field"><span>Falls</span><div class="stepper"><button type="button" data-falls="-1">\u2212</button><b>${st.falls}</b><button type="button" data-falls="1">+</button></div></div>
        ${boulder ? "" : `<div class="field"><span>Style</span><div class="chips">${STYLES.map((s) => `<button type="button" class="chip${s === st.style ? " on" : ""}" data-style="${s}">${s}</button>`).join("")}</div><div class="hint">${esc(STYLE_HELP[st.style] || "")}</div></div>
        ${st.style === "Lead" ? `<div class="field"><span>Lead style</span><div class="chips">${LEAD_STYLES.map((s) => `<button type="button" class="chip${s === st.lead ? " on" : ""}" data-lead="${s}">${s}</button>`).join("")}</div><div class="hint">${esc(LEAD_HELP[st.lead] || "")}</div></div>` : ""}`}
        <div class="field"><span>Your rating</span><div class="rate">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-rate="${n}" class="${n <= st.stars ? "on" : ""}">\u2605</button>`).join("")}</div></div>
        <div class="field"><span>Tags</span><div class="chips">${tagChoices().map((t) => `<button type="button" class="chip${st.tags.includes(t) ? " on" : ""}" data-tag="${esc(t)}">${esc(t)}</button>`).join("")}</div>
          <div class="addtag"><input id="lfTag" placeholder="Add a tag" autocomplete="off"><button type="button" data-addtag>Add</button></div></div>
        <label class="field">Grade estimate<select id="lfGrade"><option value="">As listed (${esc(r.g || "?")})</option>${(st.grade && !grades.includes(st.grade) ? [st.grade, ...grades] : grades).map((g) => `<option${g === st.grade ? " selected" : ""}>${esc(g)}</option>`).join("")}</select></label>
        <div class="field"><span>Soft or stiff?</span><div class="seg">${Object.entries(FEEL).map(([k, l]) => `<button type="button" data-feel="${k}" class="${k === st.feel ? "on" : ""}">${l}</button>`).join("")}</div></div>
        <label class="field">Notes<textarea id="lfNote" rows="4" placeholder="Beta, conditions, partners\u2026">${esc(st.note)}</textarea></label>
        ${ex ? `<button type="button" class="danger" data-x="delete">Delete this entry</button>` : ""}
      </div>`;
      logFormEl.scrollTop = keep;
    };
    const readInputs = () => { const n = $("lfNote"), d = $("lfDate"), g = $("lfGrade"); if (n) st.note = n.value; if (d && d.value) st.date = d.value; if (g) st.grade = g.value; };
    logFormEl.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      readInputs();
      const D = b.dataset;
      if (D.x === "cancel") return closeLog();
      if (D.x === "save") {
        const ent = { ...st, route: rid, ts: Date.now(), updated: Date.now(), note: (st.note || "").slice(0, 4000) };
        let saved;
        if (ex) { Object.assign(ex, ent, { id: ex.id, ts: ex.ts }); saved = ex; } else { saved = { ...ent, id: rnd() }; LOG.push(saved); }
        saveLog(); queueTick(saved, false); setPerson(st.person); logViewPerson = st.person; closeLog(); afterLogChange(rid); return;
      }
      if (D.x === "delete") { if (confirm("Delete this log entry?")) { LOG.splice(LOG.findIndex((x) => x.id === ex.id), 1); saveLog(); queueTick({ ...ex, updated: Date.now() }, true); closeLog(); afterLogChange(rid); } return; }
      if (D.person) st.person = D.person; else if (D.sent != null) st.sent = D.sent === "1";
      else if (D.falls) st.falls = Math.max(0, st.falls + +D.falls); else if (D.style) st.style = D.style; else if (D.lead) st.lead = D.lead;
      else if (D.rate) st.stars = st.stars === +D.rate ? 0 : +D.rate; else if (D.feel) st.feel = D.feel;
      else if (D.tag) { st.tags = st.tags.includes(D.tag) ? st.tags.filter((t) => t !== D.tag) : [...st.tags, D.tag]; }
      else if (D.addtag != null) {
        const t = ($("lfTag").value || "").trim().toLowerCase(); if (!t) return;
        if (!tagChoices().includes(t)) { localStorage.setItem("customTags", JSON.stringify([...customTags(), t])); queueTag(t); }
        if (!st.tags.includes(t)) st.tags.push(t);
      } else return;
      draw();
    };
    draw(); logFormEl.hidden = false; document.body.classList.add("form-open"); logFormEl.scrollTop = 0; pushLayer("logform", closeLog);
  }
  function closeLog() { logFormEl.hidden = true; document.body.classList.remove("form-open"); dropLayer("logform"); }
  function afterLogChange(rid) {
    updateTicks();
    if (view === "log") renderLog($("list"));
    if (!$("detail").hidden && selected === rid) { const top = $("detail").scrollTop; openRoute(rid); $("detail").scrollTop = top; }
  }
  const logCard = (e, showWho, inRoute) => {
    const r = routeById[e.route]; if (!r) return "";
    const stars = e.stars ? `<span class="rs" aria-label="${e.stars} of 5">${"\u2605".repeat(e.stars)}<i>${"\u2605".repeat(5 - e.stars)}</i></span>` : "";
    if (inRoute) { // outcome mark + falls, date, name, stars at the right
      const rb = [`<span class="b">${esc(e.style === "Lead" && e.lead ? "Lead \u00b7 " + e.lead : e.style)}</span>`, e.grade ? `<span class="b">feels ${esc(e.grade)}</span>` : "", e.feel && e.feel !== "fair" ? `<span class="b">${e.feel === "soft" ? "soft" : "stiff"}</span>` : "", ...(e.tags || []).map((t) => `<span class="b utag">${esc(t)}</span>`)].filter(Boolean).join("");
      const mark = `<span class="om ${e.sent ? "sent" : "tried"}" role="img" aria-label="${e.sent ? "Sent" : "Attempted"}">${e.sent ? "\u2713" : "\u2717"}</span>`;
      const fl = e.falls ? `<span class="fl" aria-label="${e.falls} fall${e.falls === 1 ? "" : "s"}">\u2193${e.falls}</span>` : "";
      return `<div class="logcard" data-edit="${e.id}"><div class="lc-top">${mark}${fl}<b>${esc(e.date)}</b><span class="who">${esc(e.person)}</span>${stars}</div><div class="bits">${rb}</div>${e.note ? `<div class="lc-note">${esc(e.note)}</div>` : ""}</div>`;
    }
    const rb2 = [`<span class="b">${esc(e.style === "Lead" && e.lead ? "Lead \u00b7 " + e.lead : e.style)}</span>`, e.grade ? `<span class="b">feels ${esc(e.grade)}</span>` : "", e.feel && e.feel !== "fair" ? `<span class="b">${e.feel === "soft" ? "soft" : "stiff"}</span>` : "", ...(e.tags || []).map((t) => `<span class="b utag">${esc(t)}</span>`)].filter(Boolean).join("");
    const mark2 = `<span class="om ${e.sent ? "sent" : "tried"}" role="img" aria-label="${e.sent ? "Sent" : "Attempted"}">${e.sent ? "\u2713" : "\u2717"}</span>`;
    const fl2 = e.falls ? `<span class="fl" aria-label="${e.falls} fall${e.falls === 1 ? "" : "s"}">\u2193${e.falls}</span>` : "";
    return `<div class="logcard" data-go="${esc(e.route)}" data-edit="${e.id}"><div class="lc-top lc-list">${mark2}${fl2}<b>${esc(r.n)}</b><span class="gp">${esc(r.g || "?")}</span>${stars}</div><div class="sub">${esc(areaPath(r.area))}${showWho ? ` \u00b7 ${esc(e.person)}` : ""}</div><div class="bits">${rb2}</div>${e.note ? `<div class="lc-note">${esc(e.note)}</div>` : ""}</div>`;
  };
  function renderLog(list) {
    const who = logViewPerson, shown = LOG.filter((e) => who === "Both" || e.person === who).sort((a, b) => b.date.localeCompare(a.date) || (b.ts || 0) - (a.ts || 0));
    const sent = shown.filter((e) => e.sent), routes = new Set(sent.map((e) => e.route)), best = {};
    sent.forEach((e) => { const r = routeById[e.route]; if (r && r.gk != null && (best[r.gs] == null || r.gk > best[r.gs].gk)) best[r.gs] = r; });
    const stats = `${sent.length} send${sent.length === 1 ? "" : "s"} \u00b7 ${routes.size} route${routes.size === 1 ? "" : "s"}${shown.length - sent.length ? ` \u00b7 ${shown.length - sent.length} attempt${shown.length - sent.length === 1 ? "" : "s"}` : ""}${shown.reduce((s, e) => s + (e.falls || 0), 0) ? ` \u00b7 ${shown.reduce((s, e) => s + (e.falls || 0), 0)} falls` : ""}${best.yds ? ` \u00b7 best rope ${esc(best.yds.g)}` : ""}${best.v ? ` \u00b7 best boulder ${esc(best.v.g)}` : ""}`;
    let html = `<div class="seg logwho">${["Peter", "Celina", "Both"].map((p) => `<button type="button" data-lw="${p}" class="${p === who ? "on" : ""}">${p}</button>`).join("")}</div><div class="note">${stats}</div>`, last = null;
    shown.forEach((e) => { if (e.date !== last) { html += `<div class="group">${esc(e.date)}</div>`; last = e.date; } html += logCard(e, who === "Both"); });
    if (!shown.length) html += `<div class="empty">Nothing logged yet.<br>Tap \u2713 on a route, or open a route and press Log.</div>`;
    list.innerHTML = html;
    list.querySelectorAll("[data-lw]").forEach((b) => (b.onclick = () => { logViewPerson = b.dataset.lw; if (b.dataset.lw !== "Both") setPerson(b.dataset.lw); updateTicks(); renderLog(list); }));
    list.querySelectorAll("[data-go]").forEach((c) => { // tap = go to the route; press and hold = edit this entry
      let t = null, fired = false;
      const edit = () => { const e = LOG.find((x) => x.id === c.dataset.edit); if (e) openLog(e.route, e.id); };
      c.addEventListener("touchstart", () => { fired = false; t = setTimeout(() => { fired = true; edit(); }, 450); }, { passive: true });
      ["touchend", "touchmove", "touchcancel"].forEach((ev) => c.addEventListener(ev, () => clearTimeout(t), { passive: true }));
      c.addEventListener("contextmenu", (e) => e.preventDefault());
      c.onclick = () => { if (fired) { fired = false; return; } openRoute(c.dataset.go); };
    });
  }
  function renderSettings(list) {
    const opt = (key, val, label) => `<button type="button" data-set="${key}" data-val="${val}" class="${SET[key] === val ? "on" : ""}">${label}</button>`;
    list.innerHTML = `<div class="settings"><div class="settings-h">Settings</div>
      <div class="sec"><h3>Appearance</h3><div class="field"><span>Light or dark</span><div class="seg">${opt("theme", "system", "System")}${opt("theme", "light", "Light")}${opt("theme", "dark", "Dark")}</div></div>
        <div class="field"><span>App colour</span><div class="swatches">${Object.keys(ACCENTS).map((k) => `<button type="button" data-set="accent" data-val="${k}" class="swatch${(SET.accent || "green") === k ? " on" : ""}" aria-label="${k}" style="background:${ACCENTS[k] ? ACCENTS[k].l : "#1f5c43"}"></button>`).join("")}</div></div>
        <div class="field"><span>Climb type colours</span><div class="palopts">${Object.entries(PALETTES).map(([k, p]) => `<button type="button" data-set="palette" data-val="${k}" class="palopt${(SET.palette || "pastel") === k ? " on" : ""}"><span class="sw">${["Sport", "Trad", "TR", "Boulder"].map((t) => `<i style="background:${p.f[t]};${p.s ? "box-shadow:0 0 0 1.5px " + p.s[t] : ""}"></i>`).join("")}</span>${p.name}</button>`).join("")}</div></div></div>
      ${P.hasBoundaries ? `<div class="sec"><h3>Map</h3><div class="field"><span>Park, wilderness and restricted-land boundaries</span><div class="seg">${opt("bounds", "on", "Show")}${opt("bounds", "off", "Hide")}</div></div></div>` : ""}
      <div class="sec"><h3>Units</h3><div class="field"><span>Route length</span><div class="seg">${opt("units", "imperial", "Feet")}${opt("units", "metric", "Metres")}</div></div></div>
      ${syncCard()}
      <div class="sec"><h3>Your data</h3><button type="button" class="more" data-export>Copy the whole log (everyone) as JSON</button></div>
      <div class="sec"><h3>About</h3><div class="note">Crag Finder \u00b7 ${esc(P.root.name)} \u00b7 ${P.routes.length.toLocaleString()} routes, ${wallsAll.length.toLocaleString()} walls</div></div></div>`;
    list.querySelectorAll("[data-set]").forEach((b) => (b.onclick = () => { SET[b.dataset.set] = b.dataset.val; localStorage.setItem("settings", JSON.stringify(SET)); applySettings(); if (b.dataset.set === "palette") { redraw(); } if (b.dataset.set === "accent" || b.dataset.set === "palette") renderSettings(list); if (b.dataset.set === "bounds") drawBoundaries(); renderSettings(list); }));
    wireSync(list);
    list.querySelectorAll("[data-export]").forEach((b) => (b.onclick = () => { const t = JSON.stringify(LOG, null, 1); (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => (b.textContent = "Copied \u2713"), () => (b.textContent = "Couldn't copy")); }));
  }
  function logSection(rid) { // on the route page
    const es = entriesFor(rid).sort((a, b) => b.date.localeCompare(a.date));
    return es.length ? `<div class="sec"><h3>Your log</h3>${es.map((e) => logCard(e, true, true)).join("")}</div>` : "";
  }

  // ---------- Sync with crag-sync (crag.peterwilliams.dev): ticks, stars and custom tags, whenever there is internet.
  // Local state stays the source the UI reads; changes go into an outbox and are pushed with the pull in one call.
  // Protocol: crag-sync/docs/protocol.md. Last writer wins per record by `updated`.
  const rnd = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  let S = { cursor: 0, outbox: {}, device: "", seeded: false, last: 0, rejected: [], error: "" };
  try { S = { ...S, ...JSON.parse(localStorage.getItem("sync") || "{}") }; } catch (e) { /* ignore */ }
  if (!S.device) S.device = "pack-" + rnd();
  const saveSync = () => localStorage.setItem("sync", JSON.stringify(S));
  const syncCfg = () => ({ url: (localStorage.getItem("syncUrl") || "https://crag.peterwilliams.dev").replace(/\/+$/, ""), key: localStorage.getItem("syncKey") || "" });
  const TICK_FIELDS = ["route", "date", "sent", "falls", "style", "lead", "stars", "tags", "grade", "feel", "note", "ts"];
  const tickRecord = (e, deleted) => ({ kind: "tick", id: e.id, person: e.person, updated: e.updated, deleted: !!deleted, data: Object.fromEntries(TICK_FIELDS.filter((k) => e[k] !== undefined).map((k) => [k, e[k]])) });
  function queue(rec) { S.outbox[rec.kind + "|" + rec.id] = rec; saveSync(); scheduleSync(); }
  const queueTick = (e, deleted) => queue(tickRecord(e, deleted));
  const queueStar = (k, on) => queue({ kind: "star", id: k, person: null, updated: Date.now(), deleted: !on, data: {} });
  const queueTag = (t) => queue({ kind: "tag", id: t, person: null, updated: Date.now(), deleted: false, data: {} });
  let syncTimer = null, syncing = false;
  function scheduleSync(ms = 1500) { clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms); }
  const CH = cap && cap.Plugins && cap.Plugins.CapacitorHttp;
  async function http(method, path, body) {
    const { url, key } = syncCfg(), headers = { Authorization: "Bearer " + key, "Device-Id": S.device, "Content-Type": "application/json" };
    if (CH) { // native HTTP: no CORS from the app's own origin
      const r = await CH.request({ url: url + path, method, headers, data: body, connectTimeout: 15000, readTimeout: 20000 });
      return { status: r.status, json: typeof r.data === "string" ? (() => { try { return JSON.parse(r.data); } catch (e) { return null; } })() : r.data };
    }
    const r = await fetch(url + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json().catch(() => null) };
  }
  function seedOutbox() { // first sync: everything already on this phone goes up
    LOG.forEach((e) => { if (!e.updated) e.updated = e.ts || Date.now(); S.outbox["tick|" + e.id] = tickRecord(e, false); });
    saveLog(); [...starred].forEach((k) => (S.outbox["star|" + k] = { kind: "star", id: k, person: null, updated: Date.now(), deleted: false, data: {} }));
    customTags().forEach((t) => (S.outbox["tag|" + t] = { kind: "tag", id: t, person: null, updated: Date.now(), deleted: false, data: {} }));
    S.seeded = true; saveSync();
  }
  function applyRemote(recs) {
    let changed = false;
    recs.forEach((r) => {
      const mine = S.outbox[r.kind + "|" + r.id]; if (mine && mine.updated > r.updated) return; // a newer local edit is still waiting to go up
      if (r.kind === "tick") {
        const i = LOG.findIndex((e) => e.id === r.id);
        if (r.deleted) { if (i >= 0) { LOG.splice(i, 1); changed = true; } return; }
        const e = { ...r.data, id: r.id, person: r.person, updated: r.updated };
        if (i >= 0) { if (LOG[i].updated >= r.updated) return; LOG[i] = e; } else LOG.push(e);
        changed = true;
      } else if (r.kind === "star") {
        if (r.deleted ? starred.delete(r.id) : !starred.has(r.id) && starred.add(r.id)) changed = true;
      } else if (r.kind === "tag") {
        const t = customTags(), has = t.includes(r.id);
        if (!r.deleted && !has) { localStorage.setItem("customTags", JSON.stringify([...t, r.id])); changed = true; }
      }
    });
    if (changed) {
      saveLog(); localStorage.setItem(starKey, JSON.stringify([...starred]));
      updateTicks(); redraw(); if (view !== "map") renderBrowse();
      document.querySelectorAll("[data-star]").forEach((b) => { const on = starred.has(b.dataset.star); b.classList.toggle("on", on); b.textContent = on ? "\u2605" : "\u2606"; });
    }
  }
  async function pushBatch(batch) {
    const res = await http("POST", "/api/device/changes", { records: batch, since: S.cursor });
    if (res.status === 422 && batch.length > 1) { // one bad record must not block the rest
      for (const r of batch) await pushBatch([r]);
      return null;
    }
    if (res.status === 422) { S.rejected.push({ rec: batch[0], why: (res.json && res.json.detail) || "rejected" }); delete S.outbox[batch[0].kind + "|" + batch[0].id]; return null; }
    return res;
  }
  async function sync() {
    const { key } = syncCfg();
    if (!key || syncing) { renderSyncStatus(); return; }
    if (typeof navigator !== "undefined" && navigator.onLine === false) { S.error = "Offline"; renderSyncStatus(); return; }
    syncing = true; S.error = ""; renderSyncStatus();
    try {
      if (!S.seeded) seedOutbox();
      for (let guard = 0; guard < 20; guard++) {
        const batch = Object.values(S.outbox).slice(0, 200);
        let res;
        if (batch.length) res = await pushBatch(batch); else { const g = await http("GET", `/api/device/changes?since=${S.cursor}`); res = g.status === 200 ? g : null; if (!res) throw Object.assign(new Error("http"), { status: g.status }); }
        if (!res) continue;
        if (res.status !== 200) throw Object.assign(new Error("http"), { status: res.status });
        batch.forEach((r) => { const k = r.kind + "|" + r.id; if (S.outbox[k] && S.outbox[k].updated === r.updated) delete S.outbox[k]; });
        applyRemote(res.json.records || []); S.cursor = res.json.cursor; saveSync();
        if (!Object.keys(S.outbox).length) break;
      }
      S.last = Date.now();
    } catch (e) {
      S.error = e.status === 401 || e.status === 403 ? "The sync key was rejected" : e.status ? `Server error ${e.status}` : "Offline";
    }
    syncing = false; saveSync(); renderSyncStatus();
  }
  function syncStatusText() {
    const { key } = syncCfg(), n = Object.keys(S.outbox).length;
    if (!key) return "Not set up. Paste the sync key to back up your ticks and share them between phones.";
    if (syncing) return "Syncing\u2026";
    const ago = S.last ? (() => { const m = Math.round((Date.now() - S.last) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; })() : "never";
    return `${S.error ? S.error + ". " : ""}${n ? `${n} change${n === 1 ? "" : "s"} waiting. ` : ""}Last synced ${ago}.${S.rejected.length ? ` ${S.rejected.length} rejected.` : ""}`;
  }
  function renderSyncStatus() { const el = document.getElementById("syncStatus"); if (el) el.textContent = syncStatusText(); }
  function syncCard() {
    const { url, key } = syncCfg();
    return `<div class="sec synccard"><h3>Sync</h3><div class="note" id="syncStatus">${esc(syncStatusText())}</div>
      <label class="field">Sync key<input id="syncKey" type="password" autocomplete="off" value="${esc(key)}" placeholder="Paste the key from /link-device"></label>
      <label class="field">Server<input id="syncUrl" type="text" autocomplete="off" value="${esc(url)}"></label>
      <div class="actions"><button type="button" class="ghost" data-syncsave>Save</button><button type="button" class="primary" data-syncnow>Sync now</button></div></div>`;
  }
  function wireSync(root) {
    const save = () => { localStorage.setItem("syncKey", ($("syncKey").value || "").trim()); localStorage.setItem("syncUrl", ($("syncUrl").value || "").trim()); };
    root.querySelectorAll("[data-syncsave]").forEach((b) => (b.onclick = () => { save(); S.error = ""; renderSyncStatus(); scheduleSync(200); }));
    root.querySelectorAll("[data-syncnow]").forEach((b) => (b.onclick = () => { save(); sync(); }));
  }
  window.addEventListener("online", () => scheduleSync(500));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") scheduleSync(500); });
  setInterval(() => { if (document.visibilityState === "visible") sync(); }, 5 * 60 * 1000);
  setTimeout(sync, 2500);

  // ---------- navigation, filters, modes
  // ---------- pack chooser: a button in the top bar (map and Browse)
  const packBtn = $("packBtn");
  if (packNames.length > 1) {
    packBtn.hidden = false;
    const menu = $("packMenu"), closeMenu = () => { menu.hidden = true; dropLayer("packmenu"); };
    packBtn.onclick = () => {
      if (!menu.hidden) return closeMenu();
      menu.innerHTML = `<div class="pm-h">Pack</div>${packNames.map((n) => `<button type="button" data-pack="${esc(n)}" class="${n === currentPack ? "on" : ""}">${esc(n)}${n === currentPack ? " \u2713" : ""}</button>`).join("")}`;
      menu.querySelectorAll("[data-pack]").forEach((b) => (b.onclick = () => { if (b.dataset.pack === currentPack) return closeMenu(); localStorage.setItem("pack", b.dataset.pack); location.reload(); }));
      menu.hidden = false; pushLayer("packmenu", closeMenu);
    };
  }
  function setView(v) {
    view = v; if (v !== "browse" && split) { split = false; document.body.classList.remove("split"); $("splitBtn").classList.remove("on"); if (focusLayer) { focusLayer.remove(); focusLayer = null; } }
    document.querySelectorAll("#nav button").forEach((x) => x.classList.toggle("on", x.dataset.view === v));
    $("panel").hidden = v === "map"; document.body.classList.toggle("list-view", v !== "map" && !split); closeArea(); closeDetail();
    if (v === "map") dropLayer("view"); else pushLayer("view", () => setView("map"));
    if (v !== "browse") { selecting = false; dropLayer("multi"); }
    if (v === "browse" && $("q").value.trim() && !selecting) { limits = {}; }
    refresh(false); if (v === "map") map.invalidateSize(); updateChip();
  }
  document.querySelectorAll("#nav button").forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  $("splitBtn").onclick = () => setSplit(!split);
  // drag the grip to resize the map/list split; the position is remembered
  const splitMin = () => 150, splitMax = () => innerHeight - 64 - 110;
  const applySplit = (y) => { y = Math.max(splitMin(), Math.min(splitMax(), y)); document.body.style.setProperty("--splitTop", y + "px"); document.body.classList.toggle("split-short", y < 330); return y; };
  const loadSplit = () => applySplit(innerHeight * (parseFloat(localStorage.getItem("splitFrac")) || 0.5));
  addEventListener("resize", () => { if (split) { loadSplit(); map.invalidateSize(); } });
  (() => {
    const g = $("splitGrip"); let drag = false, raf = 0;
    const settle = () => { map.invalidateSize(); if (m3) m3.resize(); };
    g.addEventListener("pointerdown", (e) => { drag = true; g.setPointerCapture(e.pointerId); e.preventDefault(); });
    g.addEventListener("pointermove", (e) => { if (!drag) return; applySplit(e.clientY - 13); if (!raf) raf = requestAnimationFrame(() => { raf = 0; settle(); }); });
    const end = (e) => { if (!drag) return; drag = false; const y = applySplit(e.clientY - 13); localStorage.setItem("splitFrac", String(y / innerHeight)); settle(); };
    g.addEventListener("pointerup", end); g.addEventListener("pointercancel", end);
  })();
  const openFilters = () => { $("filterSheet").hidden = false; $("scrim").hidden = false; pushLayer("filters", closeFilters); };
  const closeFilters = () => { $("filterSheet").hidden = true; $("scrim").hidden = true; dropLayer("filters"); };
  $("filterBtn").onclick = openFilters; $("scrim").onclick = closeFilters; $("apply").onclick = () => { closeFilters(); refresh(view === "map" && $("area").value !== P.root.id); };
  $("reset").onclick = () => {
    $("area").value = P.root.id; $("votes").value = 0; typeOn.clear(); typeSet.forEach((t) => typeOn.add(t));
    document.querySelectorAll("#types .chip").forEach((c) => c.classList.add("on"));
    styleOn.clear(); document.querySelectorAll("#styles .chip").forEach((c) => c.classList.remove("on"));
    minStars = 0; [...$("stars").children].forEach((c, i) => c.classList.toggle("on", i === 0));
    fillRange("ymin", "ymax", "yds"); fillRange("vmin", "vmax", "v"); refresh(false);
  };
  ["q", "area", "ymin", "ymax", "vmin", "vmax", "votes"].forEach((id) => ($(id).oninput = () => { if (id === "q" && view === "browse") { limits = {}; } refresh(false); }));
  $("area").onchange = () => refresh(view === "map" && $("area").value !== P.root.id);

  function fitAll() {
    const rs = P.routes.filter((r) => r.lat != null); if (!rs.length) return map.fitBounds([[0, 0], [1, 1]]);
    const trim = (v) => { const s = [...v].sort((a, b) => a - b), k = Math.floor(s.length * 0.02); return [s[k], s[s.length - 1 - k]]; };
    const [a0, a1] = trim(rs.map((r) => r.lat)), [o0, o1] = trim(rs.map((r) => r.lon));
    map.fitBounds(L.latLngBounds([a0, o0], [a1, o1]).pad(0.1));
  }
  window.addEventListener("resize", () => map.invalidateSize());
  applyToggles(); fitAll(); refresh(false);
  setTimeout(() => { map.invalidateSize(); fitAll(); redraw(); }, 350);

  window.__crag = { get PM() { return PM; }, updateChip, sync, openLog, LOG, starred, S, queueStar, enter3D, exit3D, get m3() { return m3; }, openArea, openRoute, setView, map, get level() { return level(); } }; // handy for debugging over adb
  if (sessionStorage.getItem("goBrowse")) { bTab = "browse"; sessionStorage.removeItem("goBrowse"); setView("browse"); }
}

const PACK_DIR = "dev.peterwilliams.cragpack/files/packs";
function message(html) { document.body.insertAdjacentHTML("beforeend", `<div id="boot">${html}</div>`); }

async function boot() {
  if (window.PACK) return start(window.PACK, "", [], null, window.PACKMETA); // opened straight from a pack folder (PACKMETA only for testing)
  const cap = window.Capacitor, FS = cap && cap.Plugins && cap.Plugins.Filesystem;
  if (!FS) return message("<h2>No pack found</h2><p>This page needs a pack's data.js next to it.</p>");
  let names = [], newest = null;
  try {
    const r = await FS.readdir({ path: "packs", directory: "EXTERNAL" });
    const dirs = r.files.filter((f) => f.type === "directory");
    names = dirs.map((f) => f.name).sort(); newest = dirs.slice().sort((a, b) => (+b.mtime || 0) - (+a.mtime || 0))[0];
  } catch (e) { /* folder not created yet */ }
  if (!names.length) {
    return message(`<h2>No packs yet</h2><p>Copy a pack folder to the phone:</p><pre>adb push data/packs/&lt;name&gt; /sdcard/Android/data/${PACK_DIR}/</pre>`);
  }
  let cur = localStorage.getItem("pack");
  if (!names.includes(cur)) cur = newest ? newest.name : names[0]; // never chosen: the pack pushed most recently
  const u = await FS.getUri({ path: "packs/" + cur, directory: "EXTERNAL" });
  const base = cap.convertFileSrc(u.uri).replace(/\/+$/, "") + "/";
  await new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = base + "data.js"; s.onload = resolve; s.onerror = () => reject(new Error("data.js missing in " + cur));
    document.head.appendChild(s);
  }).catch((e) => message(`<h2>Pack problem</h2><p>${esc(e.message)}</p>`));
  const metas = await Promise.all(names.map(async (n) => { try { const r = await FS.readFile({ path: "packs/" + n + "/meta.json", directory: "EXTERNAL", encoding: "utf8" }); return JSON.parse(typeof r.data === "string" ? r.data : await r.data.text()); } catch (e) { return null; } }));
  if (window.PACK) start(window.PACK, base, names, cur, metas);
}
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
boot();
