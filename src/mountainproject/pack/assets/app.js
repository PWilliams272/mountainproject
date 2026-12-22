function start(P, BASE, packNames, currentPack) {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const COLORS = { Sport: "#e5484d", Trad: "#3e63dd", TR: "#30a46c", Boulder: "#8e4ec6", Other: "#889096" };
  const color = (r) => COLORS[(r.types || []).find((t) => COLORS[t]) || "Other"];
  const short = (n) => String(n).replace(/ (Rock |Boulder(ing|s)? )?Climbing$/, "");

  $("title").textContent = short(P.root.name);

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
  const typeSet = [...new Set(P.routes.flatMap((r) => r.types || []))].sort();
  const typeOn = new Set(typeSet);
  $("types").innerHTML = typeSet.map((t) => `<button type="button" class="chip on" data-t="${esc(t)}"><i class="dot" style="background:${COLORS[t] || COLORS.Other}"></i>${esc(t)}</button>`).join("");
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
  const map = L.map("map", { preferCanvas: true, zoomControl: false, attributionControl: true, maxZoom: 21, zoomSnap: 0.5 });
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
  map.on("click", () => { if (!$("detail").hidden) closeDetail(); });

  const trailLayer = L.layerGroup().addTo(map), routeLayer = L.layerGroup().addTo(map), labelLayer = L.layerGroup().addTo(map), meLayer = L.layerGroup().addTo(map);
  let m3 = null, selected = null, view = "map", manualLevel = "routes", autoZoom = true, lastVisible = [], lastPos = new Map();

  // Level of detail: groups of walls -> walls -> individual climbs. Chosen from zoom when "auto" is on.
  const LEVEL_ZOOM = { walls: 15, routes: 17 };
  const level = (zoom) => { if (!autoZoom) return manualLevel; const z = zoom ?? (m3 ? m3.getZoom() + 1 : map.getZoom()); return z >= LEVEL_ZOOM.routes ? "routes" : z >= LEVEL_ZOOM.walls ? "walls" : "groups"; };
  const groupMap = {}; // sector id -> its walls
  P.areas.filter((a) => isWall(a) && wallPos[a.id]).forEach((w) => { const g = w.parent && areaById[w.parent] ? w.parent : w.id; (groupMap[g] ||= []).push(w); });
  const groups = Object.entries(groupMap).map(([id, walls]) => {
    const pts = walls.map((w) => wallPos[w.id]);
    return { id, walls, n: short(areaById[id].n), pos: [pts.reduce((s, q) => s + q[0], 0) / pts.length, pts.reduce((s, q) => s + q[1], 0) / pts.length], routes: walls.reduce((s, w) => s + routesByArea[w.id].length, 0) };
  });
  function syncLevelUI() {
    const l = level();
    document.querySelectorAll("#levels button").forEach((b) => { b.classList.toggle("on", b.dataset.level === l); b.disabled = autoZoom; });
  }
  function drawTrails() {
    trailLayer.clearLayers();
    const T = window.TRAILS; if (!T) return;
    const approach = level() !== "routes";
    T.lines.forEach((l) => L.polyline(l.c, l.k === "road"
      ? { color: "#9aa0a6", weight: approach ? 3 : 2, opacity: 0.8, interactive: false }
      : { color: approach ? "#c2570c" : "#b9711f", weight: approach ? 3 : 2, opacity: 0.9, dashArray: "6 4", interactive: false }).addTo(trailLayer));
    T.points.forEach((p) => L.marker([p.lat, p.lon], { icon: L.divIcon({ className: "", html: `<div class="poi ${p.k}">${p.k === "parking" ? "P" : "TH"}</div>`, iconSize: [0, 0] }), interactive: false }).addTo(trailLayer));
  }
  let showTrails = localStorage.getItem("showTrails") !== "0", showLabels = localStorage.getItem("showLabels") !== "0";
  function applyToggles() {
    document.body.classList.toggle("no-labels", !showLabels);
    $("btnTrails").classList.toggle("on", showTrails); $("btnLabels").classList.toggle("on", showLabels);
    $("btnTrails").hidden = !P.hasTrails;
    if (showTrails) trailLayer.addTo(map); else map.removeLayer(trailLayer);
    if (typeof m3 !== "undefined" && m3 && m3.getLayer("trails")) m3.setLayoutProperty("trails", "visibility", showTrails ? "visible" : "none");
  }
  $("btnTrails").onclick = () => { showTrails = !showTrails; localStorage.setItem("showTrails", showTrails ? "1" : "0"); applyToggles(); };
  $("btnLabels").onclick = () => { showLabels = !showLabels; localStorage.setItem("showLabels", showLabels ? "1" : "0"); applyToggles(); };
  if (P.hasTrails) {
    const s = document.createElement("script"); s.src = BASE + "trails.js";
    s.onload = drawTrails; document.head.appendChild(s);
  }

  function layoutStacks(visible) {
    const groups = new Map();
    visible.forEach((r) => { const k = r.lat + "," + r.lon; (groups.get(k) || groups.set(k, []).get(k)).push(r); });
    const pos = new Map();
    groups.forEach((g) => {
      const c = map.latLngToLayerPoint([g[0].lat, g[0].lon]);
      g.forEach((r, i) => {
        if (g.length === 1) return pos.set(r.id, map.layerPointToLatLng(c));
        const ang = i * 2.4, rad = 6 + 3.6 * Math.sqrt(i + 1);
        pos.set(r.id, map.layerPointToLatLng(L.point(c.x + rad * Math.cos(ang), c.y + rad * Math.sin(ang))));
      });
    });
    return pos;
  }
  function drawRoutes() {
    routeLayer.clearLayers();
    const lv = level(); syncLevelUI();
    if (lv !== "routes") { // wall or group level: no individual climbs
      lastPos = new Map();
      const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#1f5c43";
      if (lv === "walls") P.areas.filter((a) => isWall(a) && wallPos[a.id]).forEach((a) =>
        L.circleMarker(wallPos[a.id], { radius: 7, color: "#fff", weight: 2, fillColor: accent, fillOpacity: 1, bubblingMouseEvents: false }).on("click", () => openArea(a.id)).addTo(routeLayer));
      else groups.forEach((g) => L.circleMarker(g.pos, { radius: 6 + Math.min(10, Math.sqrt(g.routes)), color: "#fff", weight: 2, fillColor: accent, fillOpacity: 0.9, bubblingMouseEvents: false })
        .on("click", () => map.fitBounds(L.latLngBounds(g.walls.map((w) => wallPos[w.id])).pad(0.5), { maxZoom: 18 })).addTo(routeLayer));
      return;
    }
    lastPos = layoutStacks(lastVisible);
    const z = map.getZoom(), radius = z >= 18 ? 8 : z >= 16 ? 6.5 : 5;
    lastVisible.forEach((r) => {
      const sel = r.id === selected;
      L.circleMarker(lastPos.get(r.id), { radius: sel ? radius + 3 : radius, color: sel ? "#111" : "#fff", weight: sel ? 3 : 1.5, fillColor: color(r), fillOpacity: 1, bubblingMouseEvents: false })
        .on("click", () => openRoute(r.id)).addTo(routeLayer);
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
      L.marker(pos, { icon: L.divIcon({ className: "", html: `<div class="${cls}">${esc(text)}</div>`, iconSize: [0, 0] }), keyboard: false, bubblingMouseEvents: false })
        .on("click", () => openArea(a.id)).addTo(labelLayer);
    };
    const lv = level();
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
      lastVisible.slice().sort((a, b) => (b.votes || 0) - (a.votes || 0)).forEach((r) => {
        const p = map.latLngToContainerPoint(lastPos.get(r.id)), text = r.n + (r.g ? "  " + r.g : ""), w = text.length * 6.3 + 16;
        if (free(p.x + w / 2 + 10, p.y + 12, w)) L.marker(lastPos.get(r.id), { icon: L.divIcon({ className: "", html: `<div class="lbl route">${esc(text)}</div>`, iconSize: [0, 0] }), interactive: false }).addTo(labelLayer);
      });
    }
  }
  const redraw = () => { if (m3) return render3D(); drawRoutes(); drawLabels(); };
  map.on("zoomend", redraw); map.on("moveend", drawLabels);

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
      { id: "dots", type: "circle", source: "pts", paint: { "circle-radius": ["get", "r"], "circle-color": ["get", "c"], "circle-stroke-color": "#fff", "circle-stroke-width": 1.5, "circle-pitch-alignment": "viewport" } },
    ] };
  }
  function m3Basemap() {
    if (!m3 || !m3Ready) return;
    const b = $("basemap").value, vis = (id, on) => m3.getLayer(id) && m3.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    vis("topo", b === "Topo"); vis("imagery", b === "Satellite"); vis("naip", b === "Satellite");
  }
  function render3D() {
    if (!m3 || !m3Ready) return;
    m3Markers.forEach((m) => m.remove()); m3Markers = [];
    const lv = level(), feats = [], mark = (pos, html, cls, onclick) => {
      const el = document.createElement("div"); el.className = cls; el.innerHTML = html; el.onclick = (e) => { e.stopPropagation(); onclick(); };
      m3Markers.push(new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([pos[1], pos[0]]).addTo(m3));
    };
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#1f5c43";
    if (lv === "routes") {
      lastVisible.forEach((r) => feats.push({ type: "Feature", geometry: { type: "Point", coordinates: [r.lon, r.lat] }, properties: { id: r.id, r: r.id === selected ? 9 : 6, c: color(r) } }));
    } else if (lv === "walls") {
      P.areas.filter((a) => isWall(a) && wallPos[a.id]).forEach((a) => mark(wallPos[a.id], esc(short(a.n)), "m3-pin", () => openArea(a.id)));
    } else {
      groups.forEach((g) => mark(g.pos, `${esc(g.n)} <small>${g.walls.length}</small>`, "m3-grp", () => m3.fitBounds(g.walls.reduce((b, w) => b.extend([wallPos[w.id][1], wallPos[w.id][0]]), new maplibregl.LngLatBounds()), { padding: 80, maxZoom: 16.5, pitch: 60 })));
    }
    m3.getSource("pts").setData({ type: "FeatureCollection", features: feats });
    syncLevelUI();
  }
  function enter3D() {
    if (!have3D) return;
    $("map3d").hidden = false; $("map").style.visibility = "hidden"; $("btn3d").classList.add("on");
    const c = map.getCenter(), z = Math.max(map.getZoom() - 1, 8);
    if (!m3) {
      maplibregl.setWorkerUrl(new URL("vendor/maplibre/maplibre-gl-csp-worker.js", location.href).href);
      m3 = new maplibregl.Map({ container: "map3d", style: m3Style(), center: [c.lng, c.lat], zoom: z, pitch: 60, bearing: 0, maxPitch: 80, maxZoom: 20, minZoom: 8, attributionControl: { compact: true }, canvasContextAttributes: { antialias: true } });
      m3.on("load", () => {
        m3Ready = true;
        m3.setTerrain({ source: "dem", exaggeration: 1.4 });
        m3.on("click", "dots", (e) => openRoute(e.features[0].properties.id));
        m3.on("click", (e) => { if (!$("detail").hidden && !m3.queryRenderedFeatures(e.point, { layers: ["dots"] }).length) closeDetail(); });
        m3.on("mouseenter", "dots", () => (m3.getCanvas().style.cursor = "pointer"));
        m3.on("zoomend", render3D);
        if (window.TRAILS) {
          m3.addSource("trails", { type: "geojson", data: { type: "FeatureCollection", features: window.TRAILS.lines.filter((l) => l.k === "trail").map((l) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: l.c.map((q) => [q[1], q[0]]) } })) } });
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
    m3.remove(); m3 = null; m3Ready = false;
    $("map3d").hidden = true; $("map").style.visibility = ""; $("btn3d").classList.remove("on");
    map.invalidateSize(); redraw();
  }
  $("btn3d").onclick = () => (m3 ? exit3D() : enter3D());
  $("basemap").addEventListener("change", m3Basemap);

  // ---------- generic pieces
  const routeRow = (r, num, where, dim) => `<div class="row${dim ? " dim" : ""}" data-route="${r.id}">${num != null ? `<span class="num">${num}</span>` : ""}<span class="grade">${esc(r.g || "?")}</span><div class="meta"><div class="name">${esc(r.n)}</div><div class="sub">${where ? esc(where) : esc((r.types || []).join(" · ")) + (r.stars ? " · " + r.stars + "★" : "") + (r.votes ? " (" + r.votes + ")" : "")}</div></div><i class="dot" style="background:${color(r)}"></i></div>`;
  const gallery = (items) => items.length ? `<div class="gallery">${items.map((p) => { const o = photoOwner(p); return `<figure data-photo="${p.id}"><img loading="lazy" src="${photoSrc(p)}"><figcaption>${esc(o ? o.n : "")}</figcaption></figure>`; }).join("")}</div>` : `<div class="empty">Nothing here.</div>`;
  function wire(el) {
    el.querySelectorAll("[data-route]").forEach((n) => (n.onclick = () => openRoute(n.dataset.route)));
    el.querySelectorAll("[data-photo]").forEach((n) => (n.onclick = () => showPhoto(P.photos.find((p) => p.id === n.dataset.photo))));
    el.querySelectorAll("[data-area]").forEach((n) => (n.onclick = () => openArea(n.dataset.area)));
  }
  const wallRow = (a) => {
    const rs = routesIn(a.id), tp = photosIn(a.id).filter((p) => p.kind === "topo").length;
    return `<div class="row" data-area="${a.id}"><div class="meta"><div class="name">${esc(short(a.n))}</div><div class="sub">${esc(areaPath(a.parent))}</div></div><div class="badge">${rs.length} route${rs.length === 1 ? "" : "s"}${tp ? "<br>" + tp + " topo" + (tp === 1 ? "" : "s") : ""}</div></div>`;
  };

  // ---------- main panel: walls / routes / topos / photos
  function renderPanel(visible, f) {
    const list = $("list");
    if (view === "walls") {
      const q = f.q;
      const walls = P.areas.filter((a) => isWall(a) && (!q || short(a.n).toLowerCase().includes(q)) && (f.area === P.root.id || inArea(a.id, f.area)))
        .sort((a, b) => areaPath(a.parent).localeCompare(areaPath(b.parent)) || (a.ord ?? 0) - (b.ord ?? 0));
      $("count").textContent = `${walls.length}`;
      let last = null, html = "";
      walls.forEach((a) => { const g = areaPath(a.parent) || short(P.root.name); if (g !== last) { html += `<div class="group">${esc(g)}</div>`; last = g; } html += wallRow(a); });
      list.innerHTML = html || `<div class="empty">No walls match.</div>`; wire(list);
    } else if (view === "routes") {
      $("count").textContent = `${visible.length} of ${P.routes.length}`;
      const rows = [...visible].sort((a, b) => (a.gs || "z").localeCompare(b.gs || "z") || (a.gk ?? 99) - (b.gk ?? 99) || a.n.localeCompare(b.n));
      list.innerHTML = rows.length ? rows.map((r) => routeRow(r, null, areaPath(r.area))).join("") : `<div class="empty">No routes match these filters.</div>`;
      wire(list);
    } else {
      const items = photosIn(f.area).filter((p) => p.kind === view);
      $("count").textContent = `${items.length}`;
      list.innerHTML = gallery(items); wire(list);
    }
  }
  function refresh(fit) {
    const f = filters(), all = P.routes.filter((r) => passes(r, f));
    lastVisible = all.filter((r) => r.lat != null);
    const n = activeFilters(f);
    $("badge").hidden = !n; $("badge").textContent = n;
    $("apply").textContent = `Show ${all.length} route${all.length === 1 ? "" : "s"}`;
    redraw();
    if (view !== "map") renderPanel(all, f);
    if (fit && lastVisible.length) map.fitBounds(L.latLngBounds(lastVisible.map((r) => [r.lat, r.lon])).pad(0.2), { maxZoom: 18 });
  }

  // ---------- photo viewer
  function showPhoto(p) {
    if (!p) return;
    const o = photoOwner(p), v = $("viewer");
    v.innerHTML = `<div class="bar"><span>${esc(o ? o.n : "")}${p.title ? " · " + esc(p.title) : ""}</span><button id="vx">Close</button></div><div class="stage"><img src="${photoSrc(p, true)}"></div>`;
    v.hidden = false; $("vx").onclick = () => (v.hidden = true);
  }

  // ---------- wall / area page
  let apId = null, apTab = null;
  function openArea(id, tab) {
    const a = areaById[id]; if (!a) return;
    apId = id;
    const kids = (childrenOf[id] || []).filter((c) => hasRoutes(c.id)), direct = routesByArea[id] || [];
    const photos = photosIn(id), topos = photos.filter((p) => p.kind === "topo"), plain = photos.filter((p) => p.kind !== "topo");
    const tabs = [];
    if (kids.length) tabs.push(["walls", `Walls ${kids.length}`]);
    if (direct.length) tabs.push(["routes", `Routes ${direct.length}`]);
    tabs.push(["topo", `Topos ${topos.length}`], ["photo", `Photos ${plain.length}`], ["info", "Info"]);
    apTab = tabs.some((t) => t[0] === tab) ? tab : tabs[0][0];
    const crumbs = []; for (let x = areaById[a.parent]; x; x = areaById[x.parent]) crumbs.unshift(x);
    $("apCrumbs").innerHTML = crumbs.filter((x) => x.id !== P.root.id || true).map((x) => `<a data-area="${x.id}">${esc(short(x.n))}</a>`).join(" › ");
    $("apTitle").textContent = short(a.n);
    $("apTabs").innerHTML = tabs.map(([k, l]) => `<button data-t="${k}" class="${k === apTab ? "on" : ""}" type="button">${esc(l)}</button>`).join("");
    const body = $("apBody");
    const render = () => {
      if (apTab === "walls") body.innerHTML = kids.map(wallRow).join("");
      else if (apTab === "routes") {
        const f = filters(), sort = localStorage.getItem("wallSort") || "lr";
        const ok = (r) => passes(r, f), hidden = direct.filter((r) => !ok(r)).length;
        const pos = new Map(direct.map((r, i) => [r.id, i + 1]));
        const rows = [...direct];
        if (sort === "az") rows.sort((a, b) => a.n.localeCompare(b.n));
        else if (sort === "grade") rows.sort((a, b) => (a.gs || "z").localeCompare(b.gs || "z") || (a.gk ?? 99) - (b.gk ?? 99));
        else if (sort === "stars") rows.sort((a, b) => (b.stars || 0) - (a.stars || 0) || (b.votes || 0) - (a.votes || 0));
        const opts = [["lr", "Left to right"], ["az", "A–Z"], ["grade", "Grade"], ["stars", "Stars"]];
        body.innerHTML = `<div class="sortbar"><select id="wallSort">${opts.map(([k, l]) => `<option value="${k}"${k === sort ? " selected" : ""}>${l}</option>`).join("")}</select><span class="note">${hidden ? `${hidden} of ${direct.length} don't match your filters (greyed)` : "Numbered in order along the wall, as Mountain Project lists them."}</span></div>` + rows.map((r) => routeRow(r, pos.get(r.id), null, !ok(r))).join("");
        $("wallSort").onchange = (e) => { localStorage.setItem("wallSort", e.target.value); render(); };
      }
      else if (apTab === "topo") body.innerHTML = gallery(topos);
      else if (apTab === "photo") body.innerHTML = gallery(plain);
      else body.innerHTML = `${EN.areas[id] ? `<div class="sec"><h3>Summary <small>written by AI from the description and comments below</small></h3><div class="pre">${esc(EN.areas[id])}</div></div>` : ""}${a.desc ? `<div class="sec"><h3>Description</h3><div class="pre">${esc(a.desc)}</div></div>` : ""}${a.access ? `<div class="sec"><h3>Getting there</h3><div class="pre">${esc(a.access)}</div></div>` : ""}${!a.desc && !a.access ? '<div class="empty">No description.</div>' : ""}${(commentsBy["area:" + id] || []).length ? `<div class="sec"><h3>Comments</h3>${commentsBy["area:" + id].map((c) => `<div class="comment"><b>${esc(c.by)}</b> <small>${esc(c.at)}</small><div class="pre">${esc(c.body)}</div></div>`).join("")}</div>` : ""}`;
      wire(body); body.scrollTop = 0;
    };
    $("apTabs").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; apTab = b.dataset.t; [...$("apTabs").children].forEach((x) => x.classList.toggle("on", x === b)); render(); };
    $("apCrumbs").onclick = (e) => { const l = e.target.closest("[data-area]"); if (l) openArea(l.dataset.area); };
    $("apBack").onclick = closeArea;
    $("apMap").onclick = () => { closeArea(); setView("map"); const rs = routesIn(id).filter((r) => r.lat != null); if (rs.length) map.fitBounds(L.latLngBounds(rs.map((r) => [r.lat, r.lon])).pad(0.3), { maxZoom: 19 }); else if (wallPos[id]) map.setView(wallPos[id], 17); };
    render(); $("areaPage").hidden = false; document.body.classList.add("page-open"); $("detail").hidden = true; document.body.classList.remove("sheet-open");
  }
  function closeArea() { $("areaPage").hidden = true; document.body.classList.remove("page-open"); apId = null; }

  // ---------- route sheet with "next door" neighbours
  function closeDetail() { $("detail").hidden = true; document.body.classList.remove("sheet-open"); selected = null; redraw(); }
  function carousel(photos) {
    const have = photos.filter(hasImg).sort((a, b) => (a.kind === "topo" ? 0 : 1) - (b.kind === "topo" ? 0 : 1));
    return have.length ? `<div class="carousel">${have.map((p) => `<figure data-p="${p.id}"><img loading="lazy" src="${photoSrc(p, p.kind === "topo")}">${p.kind === "topo" ? '<span class="tag">TOPO</span>' : ""}</figure>`).join("")}</div>` : "";
  }
  function styleBlock(r) {
    const e = EN.routes[r.id]; if (!e || !((e.t || []).length || e.o)) return "";
    const chips = (e.t || []).map(([t, q]) => `<button type="button" class="chip tagchip" data-q="${esc(q || "")}">${esc(t)}</button>`).join("");
    const op = e.o ? `<div class="note">Commenters say it's ${esc(e.o === "soft" ? "soft" : e.o === "hard" ? "hard" : "fair")} for the grade${e.oq ? `: "${esc(e.oq)}"` : ""}</div>` : "";
    return `<div class="sec"><h3>Style <small>auto-tagged from the text below · tap a tag for the quote</small></h3><div class="chips">${chips}</div><div class="note" id="tagq"></div>${op}</div>`;
  }
  function openRoute(id) {
    const r = routeById[id]; if (!r) return;
    selected = id;
    const sibs = routesByArea[r.area] || [], idx = sibs.findIndex((s) => s.id === id);
    const cm = commentsBy["route:" + id] || [];
    const photos = (photosBy["route:" + id] || []).concat(photosBy["area:" + r.area] || []);
    const facts = [(r.types || []).join(" · "), r.ft ? `${r.ft} ft` : "", r.pitches ? `${r.pitches} pitches` : "", r.stars ? `${r.stars} ★ (${r.votes})` : "", r.ticks != null ? `${r.ticks} ticks` : ""].filter(Boolean);
    const nf = filters(); const next = sibs.length > 1 ? `<div class="sec"><h3>Routes next door · ${idx + 1} of ${sibs.length} along the wall</h3></div><div class="neighbors" id="nbrs">${sibs.map((s, i) => `<button data-n="${s.id}" class="${s.id === id ? "cur" : ""}${passes(s, nf) ? "" : " dim"}"><small>${i + 1} · ${esc(s.g || "?")}</small><span class="nm">${esc(s.n)}</span></button>`).join("")}</div>` : "";
    const d = $("detail");
    d.innerHTML = `<div class="grab"></div><div class="head"><h2>${esc(r.n)}</h2><span class="grade-pill">${esc(r.g || "?")}</span></div>
      <div class="path">${esc(areaPath(r.area))}<button class="wallbtn" data-wall="${r.area}">Open wall ›</button></div>
      <div class="facts">${facts.map((f) => `<span class="fact">${esc(f)}</span>`).join("")}</div>
      ${next}${carousel(photos)}
      ${r.fa ? `<div class="sec"><h3>First ascent</h3>${esc(r.fa)}</div>` : ""}
      ${styleBlock(r)}
      ${r.desc ? `<div class="sec"><h3>Description</h3><div class="pre">${esc(r.desc)}</div></div>` : ""}
      ${r.loc ? `<div class="sec"><h3>Location</h3><div class="pre">${esc(r.loc)}</div></div>` : ""}
      ${r.prot ? `<div class="sec"><h3>Protection</h3><div class="pre">${esc(r.prot)}</div></div>` : ""}
      ${cm.length ? `<div class="sec"><h3>Comments · ${cm.length}</h3>${cm.map((c) => `<div class="comment"><b>${esc(c.by)}</b> <small>${esc(c.at)}</small><div class="pre">${esc(c.body)}</div></div>`).join("")}</div>` : ""}
      <a class="link" href="${esc(r.url)}" target="_blank" rel="noopener">Open on Mountain Project (needs signal)</a>`;
    d.hidden = false; d.scrollTop = 0; document.body.classList.add("sheet-open");
    d.querySelectorAll("figure[data-p]").forEach((el) => (el.onclick = () => showPhoto(P.photos.find((p) => p.id === el.dataset.p))));
    d.querySelectorAll(".tagchip").forEach((el) => (el.onclick = () => { const t = d.querySelector("#tagq"); if (t) t.textContent = el.dataset.q ? `"${el.dataset.q}"` : ""; }));
    d.querySelectorAll("[data-n]").forEach((el) => (el.onclick = () => openRoute(el.dataset.n)));
    d.querySelectorAll("[data-wall]").forEach((el) => (el.onclick = () => openArea(el.dataset.wall)));
    const cur = d.querySelector(".neighbors .cur"); if (cur) cur.scrollIntoView({ inline: "center", block: "nearest" });
    if (r.lat != null && $("areaPage").hidden) map.panTo(lastPos.get(r.id) || [r.lat, r.lon]);
    redraw();
  }
  $("detail").addEventListener("click", (e) => { if (e.target.classList.contains("grab")) closeDetail(); });
  let startY = null;
  $("detail").addEventListener("touchstart", (e) => { startY = $("detail").scrollTop === 0 ? e.touches[0].clientY : null; }, { passive: true });
  $("detail").addEventListener("touchend", (e) => { if (startY != null && e.changedTouches[0].clientY - startY > 90) closeDetail(); startY = null; }, { passive: true });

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

  // ---------- navigation, filters, modes
  function setView(v) {
    view = v;
    document.querySelectorAll("#nav button").forEach((x) => x.classList.toggle("on", x.dataset.view === v));
    $("panel").hidden = v === "map"; document.body.classList.toggle("list-view", v !== "map"); closeArea(); $("detail").hidden = true; document.body.classList.remove("sheet-open"); selected = null;
    $("panel").querySelector("h1").textContent = { walls: "Walls", routes: "Routes", topo: "Topos", photo: "Photos" }[v] || "";
    refresh(false); if (v === "map") map.invalidateSize();
  }
  document.querySelectorAll("#nav button").forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  document.querySelectorAll("#levels button").forEach((b) => (b.onclick = () => { manualLevel = b.dataset.level; drawTrails(); redraw(); }));
  document.querySelector("#autoZoom input").onchange = (e) => { autoZoom = e.target.checked; if (!autoZoom) manualLevel = level(); drawTrails(); redraw(); };
  const openFilters = () => { $("filterSheet").hidden = false; $("scrim").hidden = false; };
  const closeFilters = () => { $("filterSheet").hidden = true; $("scrim").hidden = true; };
  $("filterBtn").onclick = openFilters; $("scrim").onclick = closeFilters; $("apply").onclick = () => { closeFilters(); refresh(view === "map"); };
  $("reset").onclick = () => {
    $("area").value = P.root.id; $("votes").value = 0; typeOn.clear(); typeSet.forEach((t) => typeOn.add(t));
    document.querySelectorAll("#types .chip").forEach((c) => c.classList.add("on"));
    styleOn.clear(); document.querySelectorAll("#styles .chip").forEach((c) => c.classList.remove("on"));
    minStars = 0; [...$("stars").children].forEach((c, i) => c.classList.toggle("on", i === 0));
    fillRange("ymin", "ymax", "yds"); fillRange("vmin", "vmax", "v"); refresh(false);
  };
  ["q", "area", "ymin", "ymax", "vmin", "vmax", "votes"].forEach((id) => ($(id).oninput = () => refresh(false)));
  $("area").onchange = () => refresh(view === "map");

  function fitAll() {
    const rs = P.routes.filter((r) => r.lat != null); if (!rs.length) return map.fitBounds([[0, 0], [1, 1]]);
    const trim = (v) => { const s = [...v].sort((a, b) => a - b), k = Math.floor(s.length * 0.02); return [s[k], s[s.length - 1 - k]]; };
    const [a0, a1] = trim(rs.map((r) => r.lat)), [o0, o1] = trim(rs.map((r) => r.lon));
    map.fitBounds(L.latLngBounds([a0, o0], [a1, o1]).pad(0.1));
  }
  window.addEventListener("resize", () => map.invalidateSize());
  applyToggles(); fitAll(); refresh(false);
  setTimeout(() => { map.invalidateSize(); fitAll(); redraw(); }, 350);

  if (packNames.length > 1) {
    $("packField").hidden = false;
    $("pack").innerHTML = packNames.map((n) => `<option${n === currentPack ? " selected" : ""}>${esc(n)}</option>`).join("");
    $("pack").onchange = (e) => { localStorage.setItem("pack", e.target.value); location.reload(); };
  }
  window.__crag = { enter3D, exit3D, get m3() { return m3; }, openArea, openRoute, setView, map, get level() { return level(); } }; // handy for debugging over adb
}

const PACK_DIR = "dev.peterwilliams.cragpack/files/packs";
function message(html) { document.body.insertAdjacentHTML("beforeend", `<div id="boot">${html}</div>`); }

async function boot() {
  if (window.PACK) return start(window.PACK, "", [], null); // opened straight from a pack folder
  const cap = window.Capacitor, FS = cap && cap.Plugins && cap.Plugins.Filesystem;
  if (!FS) return message("<h2>No pack found</h2><p>This page needs a pack's data.js next to it.</p>");
  let names = [];
  try {
    const r = await FS.readdir({ path: "packs", directory: "EXTERNAL" });
    names = r.files.filter((f) => f.type === "directory").map((f) => f.name).sort();
  } catch (e) { /* folder not created yet */ }
  if (!names.length) {
    return message(`<h2>No packs yet</h2><p>Copy a pack folder to the phone:</p><pre>adb push data/packs/&lt;name&gt; /sdcard/Android/data/${PACK_DIR}/</pre>`);
  }
  let cur = localStorage.getItem("pack");
  if (!names.includes(cur)) cur = names[0];
  const u = await FS.getUri({ path: "packs/" + cur, directory: "EXTERNAL" });
  const base = cap.convertFileSrc(u.uri).replace(/\/+$/, "") + "/";
  await new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = base + "data.js"; s.onload = resolve; s.onerror = () => reject(new Error("data.js missing in " + cur));
    document.head.appendChild(s);
  }).catch((e) => message(`<h2>Pack problem</h2><p>${esc(e.message)}</p>`));
  if (window.PACK) start(window.PACK, base, names, cur);
}
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
boot();
