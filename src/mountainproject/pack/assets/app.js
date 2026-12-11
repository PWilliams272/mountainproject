(function () {
  const P = window.PACK;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const COLORS = { Sport: "#d62728", Trad: "#1f77b4", TR: "#2ca02c", Boulder: "#9467bd", Other: "#7f7f7f" };
  const color = (r) => COLORS[(r.types || []).find((t) => COLORS[t]) || "Other"];

  document.title = $("title").textContent = P.root.name + " (offline pack)";
  const areaById = Object.fromEntries(P.areas.map((a) => [a.id, a]));
  const routeById = Object.fromEntries(P.routes.map((r) => [r.id, r]));
  const photosBy = {};
  P.photos.forEach((p) => (photosBy[p.pt + ":" + p.pid] ||= []).push(p));
  const commentsBy = {};
  P.comments.forEach((c) => (commentsBy[c.pt + ":" + c.pid] ||= []).push(c));

  function areaPath(id) {
    const out = [];
    for (let a = areaById[id]; a && a.id !== P.root.id; a = areaById[a.parent]) out.unshift(a.n);
    return out.join(" > ");
  }
  function inArea(areaId, rootId) {
    for (let a = areaById[areaId]; a; a = areaById[a.parent]) if (a.id === rootId) return true;
    return false;
  }

  // ---- grade selects
  const gradeLabels = (sys) => {
    const m = new Map();
    P.routes.filter((r) => r.gs === sys && r.gk != null).forEach((r) => m.set(r.gk, r.g));
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  };
  function fillRange(minId, maxId, sys) {
    const g = gradeLabels(sys);
    for (const [id, last] of [[minId, false], [maxId, true]]) {
      $(id).innerHTML = g.map(([k, l], i) => `<option value="${k}"${(last ? i === g.length - 1 : i === 0) ? " selected" : ""}>${esc(l)}</option>`).join("");
    }
  }
  fillRange("ymin", "ymax", "yds");
  fillRange("vmin", "vmax", "v");

  // ---- type checkboxes
  const typeSet = [...new Set(P.routes.flatMap((r) => r.types || []))].sort();
  $("types").innerHTML = typeSet.map((t) => `<label><input type="checkbox" value="${esc(t)}" checked> <span style="color:${COLORS[t] || "#555"}">&#9679;</span> ${esc(t)}</label>`).join("");

  // ---- area select (areas that contain routes, plus ancestors)
  const withRoutes = new Set();
  P.routes.forEach((r) => { for (let a = areaById[r.area]; a; a = areaById[a.parent]) withRoutes.add(a.id); });
  const depth = (a) => { let d = 0; for (let x = a; x && x.id !== P.root.id; x = areaById[x.parent]) d++; return d; };
  $("area").innerHTML = `<option value="${esc(P.root.id)}">All of ${esc(P.root.name)}</option>` +
    P.areas.filter((a) => withRoutes.has(a.id) && a.id !== P.root.id).sort((a, b) => areaPath(a.id).localeCompare(areaPath(b.id)))
      .map((a) => `<option value="${esc(a.id)}">${"&nbsp;&nbsp;".repeat(depth(a) - 1)}${esc(a.n)}</option>`).join("");

  // ---- state / filtering
  let tab = "routes", selected = null;
  function filters() {
    return {
      q: $("q").value.trim().toLowerCase(), area: $("area").value,
      types: new Set([...document.querySelectorAll("#types input:checked")].map((i) => i.value)),
      ymin: +$("ymin").value, ymax: +$("ymax").value, vmin: +$("vmin").value, vmax: +$("vmax").value,
      stars: +$("stars").value, votes: +$("votes").value || 0,
    };
  }
  function passes(r, f) {
    if (f.q && !r.n.toLowerCase().includes(f.q)) return false;
    if (f.area !== P.root.id && !inArea(r.area, f.area)) return false;
    if ((r.types || []).length && !r.types.some((t) => f.types.has(t))) return false;
    if (r.gs === "yds" && (r.gk < f.ymin || r.gk > f.ymax)) return false;
    if (r.gs === "v" && (r.gk < f.vmin || r.gk > f.vmax)) return false;
    if ((r.stars || 0) < f.stars) return false;
    if ((r.votes || 0) < f.votes) return false;
    return true;
  }

  // ---- map
  const map = L.map("map", { preferCanvas: true, zoomControl: true });
  const base = {
    "Plain (offline)": L.tileLayer("", { attribution: "" }),
    "USGS Topo (online only)": L.tileLayer("https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}", { maxZoom: 16, attribution: "USGS The National Map" }),
    "USGS Imagery (online only)": L.tileLayer("https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}", { maxZoom: 16, attribution: "USGS The National Map" }),
  };
  $("basemap").innerHTML = Object.keys(base).map((k) => `<option>${esc(k)}</option>`).join("");
  let current = null;
  function setBase(name) { if (current) map.removeLayer(current); current = base[name]; current.addTo(map); }
  $("basemap").onchange = (e) => setBase(e.target.value);
  setBase("Plain (offline)");
  map.getContainer().style.background = "#f1efe7";

  const routeLayer = L.layerGroup().addTo(map);
  const areaLayer = L.layerGroup().addTo(map);
  let markers = [];

  function layoutStacks(visible) {
    // Routes sharing one coordinate are fanned out on a spiral in screen pixels (no clustering:
    // every route stays its own dot at every zoom).
    const groups = new Map();
    visible.forEach((r) => { const k = r.lat + "," + r.lon; (groups.get(k) || groups.set(k, []).get(k)).push(r); });
    const pos = new Map();
    groups.forEach((g) => {
      const c = map.latLngToLayerPoint([g[0].lat, g[0].lon]);
      g.forEach((r, i) => {
        if (g.length === 1) return pos.set(r.id, map.layerPointToLatLng(c));
        const ang = i * 2.4, rad = 5 + 3.2 * Math.sqrt(i + 1);
        pos.set(r.id, map.layerPointToLatLng(L.point(c.x + rad * Math.cos(ang), c.y + rad * Math.sin(ang))));
      });
    });
    return pos;
  }

  let lastVisible = [];
  function drawRoutes() {
    routeLayer.clearLayers(); markers = [];
    const pos = layoutStacks(lastVisible);
    const labels = map.getZoom() >= 18;
    lastVisible.forEach((r) => {
      const m = L.circleMarker(pos.get(r.id), { radius: r.id === selected ? 9 : 6, color: r.id === selected ? "#000" : "#fff", weight: r.id === selected ? 3 : 1, fillColor: color(r), fillOpacity: 0.95 });
      m.on("click", () => openRoute(r.id));
      if (labels) m.bindTooltip(esc(r.n) + (r.g ? " " + esc(r.g) : ""), { permanent: true, direction: "right", offset: [6, 0], className: "crag-label" });
      m.addTo(routeLayer);
    });
  }
  function drawAreas() {
    areaLayer.clearLayers();
    const z = map.getZoom();
    if (z >= 17) return;
    P.areas.filter((a) => a.lat != null && withRoutes.has(a.id) && a.id !== P.root.id && !P.areas.some((b) => b.parent === a.id && withRoutes.has(b.id)) )
      .forEach((a) => L.marker([a.lat, a.lon], { icon: L.divIcon({ className: "", html: `<div class="crag-label">${esc(a.n)}</div>`, iconSize: null }), interactive: true })
        .on("click", () => { $("area").value = a.id; refresh(true); }).addTo(areaLayer));
  }
  map.on("zoomend", () => { drawRoutes(); drawAreas(); });

  // ---- list rendering
  function photoGallery(kind, rows) {
    const items = rows.flatMap((r) => (photosBy["route:" + r.id] || []).concat(photosBy["area:" + r.id] || []));
    return items;
  }
  function renderList(visible, f, fit) {
    $("count").textContent = `${visible.length} of ${P.routes.length} routes`;
    const list = $("list");
    if (tab === "routes") {
      const rows = [...visible].sort((a, b) => (a.gs || "z").localeCompare(b.gs || "z") || (a.gk ?? 99) - (b.gk ?? 99) || a.n.localeCompare(b.n));
      list.innerHTML = rows.map((r) => `<div class="item${r.id === selected ? " sel" : ""}" data-id="${r.id}"><span class="g">${esc(r.g || "?")}</span>${esc(r.n)}<small>${esc(areaPath(r.area))} · ${esc((r.types || []).join(", "))}${r.stars ? " · " + r.stars + "★ (" + r.votes + ")" : ""}</small></div>`).join("");
      list.querySelectorAll(".item").forEach((el) => (el.onclick = () => openRoute(el.dataset.id)));
    } else {
      const areaPhotos = P.photos.filter((p) => p.kind === tab && (p.thumb || p.medium) && (p.pt === "route" ? routeById[p.pid] && inArea(routeById[p.pid].area, f.area) : areaById[p.pid] && inArea(p.pid, f.area)));
      const seen = new Set();
      const uniq = areaPhotos.filter((p) => !seen.has(p.id) && seen.add(p.id));
      list.innerHTML = `<div class="gallery">${uniq.map((p) => `<figure data-id="${p.id}"><img loading="lazy" src="photos/${p.thumb ? "thumb" : "medium"}/${p.id}.jpg"><figcaption>${esc(p.pt === "route" ? (routeById[p.pid] || {}).n : (areaById[p.pid] || {}).n)}</figcaption></figure>`).join("")}</div>`;
      list.querySelectorAll("figure").forEach((el) => (el.onclick = () => showPhoto(P.photos.find((p) => p.id === el.dataset.id))));
    }
    if (fit && visible.length) map.fitBounds(L.latLngBounds(visible.map((r) => [r.lat, r.lon])).pad(0.15), { maxZoom: 18 });
  }
  function refresh(fit) {
    const f = filters();
    lastVisible = P.routes.filter((r) => r.lat != null && passes(r, f));
    drawRoutes(); drawAreas();
    renderList(P.routes.filter((r) => passes(r, f)), f, fit);
  }

  // ---- detail
  function showPhoto(p) {
    if (!p) return;
    const v = $("viewer");
    const owner = p.pt === "route" ? routeById[p.pid] : areaById[p.pid];
    v.innerHTML = `<div>${esc(p.title || "")} ${owner ? " — " + esc(owner.n) : ""} [${esc(p.kind)}] <button id="vx">Close</button></div><img src="photos/${p.medium ? "medium" : "thumb"}/${p.id}.jpg">`;
    v.hidden = false; $("vx").onclick = () => (v.hidden = true);
  }
  function strip(photos) {
    const have = photos.filter((p) => p.thumb || p.medium);
    have.sort((a, b) => (a.kind === "topo" ? 0 : 1) - (b.kind === "topo" ? 0 : 1));
    return have.length ? `<div class="strip">${have.map((p) => `<img data-p="${p.id}" title="${esc(p.kind)}" src="photos/${p.thumb ? "thumb" : "medium"}/${p.id}.jpg">`).join("")}</div>` : "<i>No photos stored.</i>";
  }
  function openRoute(id) {
    selected = id; const r = routeById[id]; if (!r) return;
    const d = $("detail");
    const rp = photosBy["route:" + id] || [];
    const ap = photosBy["area:" + r.area] || [];
    const cm = commentsBy["route:" + id] || [];
    d.innerHTML = `<button class="close" id="dx">&times;</button><h2>${esc(r.n)} <small>${esc(r.g || "")}</small></h2>
      <div>${esc(areaPath(r.area))}</div>
      <div>${esc((r.types || []).join(", "))}${r.ft ? " · " + r.ft + " ft" : ""}${r.pitches ? " · " + r.pitches + " pitches" : ""}${r.stars ? " · " + r.stars + "★ (" + r.votes + " votes)" : ""}${r.ticks != null ? " · " + r.ticks + " ticks" : ""}</div>
      ${r.fa ? `<div>FA: ${esc(r.fa)}</div>` : ""}
      <h3>Route photos</h3>${strip(rp)}<h3>Area photos</h3>${strip(ap)}
      ${r.desc ? `<h3>Description</h3><div class="pre">${esc(r.desc)}</div>` : ""}
      ${r.loc ? `<h3>Location</h3><div class="pre">${esc(r.loc)}</div>` : ""}
      ${r.prot ? `<h3>Protection</h3><div class="pre">${esc(r.prot)}</div>` : ""}
      ${cm.length ? `<h3>Comments (${cm.length})</h3>${cm.map((c) => `<div class="comment"><b>${esc(c.by)}</b> <small>${esc(c.at)}</small><div class="pre">${esc(c.body)}</div></div>`).join("")}` : ""}
      <p><a href="${esc(r.url)}" target="_blank" rel="noopener">Open on Mountain Project (needs internet)</a></p>`;
    d.hidden = false;
    $("dx").onclick = () => { d.hidden = true; selected = null; refresh(false); };
    d.querySelectorAll("img[data-p]").forEach((el) => (el.onclick = () => showPhoto(P.photos.find((p) => p.id === el.dataset.p))));
    if (r.lat != null) map.panTo([r.lat, r.lon]);
    drawRoutes();
    document.querySelectorAll("#list .item").forEach((el) => el.classList.toggle("sel", el.dataset.id === id));
  }

  // ---- wiring
  ["q", "area", "ymin", "ymax", "vmin", "vmax", "stars", "votes"].forEach((id) => ($(id).oninput = () => refresh($("area").value !== "" && id === "area")));
  document.querySelectorAll("#types input").forEach((i) => (i.onchange = () => refresh(false)));
  document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => {
    tab = b.dataset.tab;
    document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("on", x === b));
    document.querySelectorAll("#filters > :not(#area):not(#count)").forEach((el) => (el.style.display = tab === "routes" ? "" : "none")); refresh(false);
  }));
  $("toggle").onclick = () => { document.body.classList.toggle("show-map"); map.invalidateSize(); };
  const pts = P.routes.filter((r) => r.lat != null).map((r) => [r.lat, r.lon]);
  map.fitBounds(pts.length ? L.latLngBounds(pts).pad(0.1) : [[0, 0], [1, 1]]);
  refresh(false);
})();
