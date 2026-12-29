"use strict";
/* The campaign map: terrain drawn from the game's files, realm colours, moving parties and following someone. */
const M = {z: 1, x: 0, y: 0, show: {Town: 1, Castle: 1, Village: 1, Lord: 1, Caravan: 0, Bandit: 0}, fit: false, mode: "look", realms: true, follow: null, lock: true, trail: [], sel: null, move: new Map()};
const STEP = 3200;   // live positions arrive every 3 seconds: glide between them
const stateClass = h => h.dead ? "dead" : h.state === "Prisoner" ? "jailed" : "";

/* Where a party is drawn right now, part-way between its last two reported places. */
function partyPos(p) {
  const m = M.move.get(p.sid);
  if (!m) return p;
  const f = Math.min(1, (performance.now() - m.t) / STEP);
  return {x: m.x + (p.x - m.x) * f, y: m.y + (p.y - m.y) * f};
}
/* Where a character is: their party, the place they stay in, whoever holds them, or where they were last seen. */
function heroPlace(h) {
  if (h.dead) return null;
  const jailer = h.state === "Prisoner" && S.wb.parties.get(h.captor_party), jail = h.state === "Prisoner" && sett(h.captor_at);
  if (jailer) return {...partyPos(jailer), party: jailer};
  if (jail) return {x: jail.x, y: jail.y};
  const p = S.wb.parties.get(h.party) || S.w.parties.find(p => p.leader === h.id);
  if (p) return {...partyPos(p), party: p};
  const at = sett(h.at) || sett(h.last);
  return at && at.x != null ? {x: at.x, y: at.y, seen: !sett(h.at)} : null;
}
function followed() {
  const f = M.follow; if (!f || !S.w) return null;
  if (f.hero) { const h = S.sid.heroes.get(f.hero); return h && {name: h.name, h, pos: heroPlace(h)}; }
  const p = S.w.parties.find(p => p.sid === f.party);
  return p && {name: partyName(p), p, pos: {...partyPos(p), party: p}};
}
async function follow(kind, sid) {
  M.follow = {[kind]: sid}; M.lock = true; M.trail = []; M.sel = null;
  if (M.z < 5) M.z = 5;
  M.fit = true;
  if (location.hash === "#/map") M.update?.(); else location.hash = "#/map";
  if (!track) await setTrack(true);
}
const followButton = (kind, sid, ok = true) => ok && sid ? `<button class="pri" data-follow="${kind}" data-sid="${esc(sid)}">Follow on map</button>` : "";
document.addEventListener("click", guard(async e => { const b = e.target.closest("[data-follow]"); if (b) await follow(b.dataset.follow, b.dataset.sid); }));

/* Land shaded by the nearest town or castle's owner. Only redrawn when something changes hands. */
function realmLayer(land, world) {
  const forts = S.w.settlements.filter(s => s.x != null && (s.type === "Town" || s.type === "Castle")), key = forts.map(s => s.kingdom).join();
  if (M.realmKey === key && M.realmLayer) return M.realmLayer;
  const n = land.width, c = document.createElement("canvas"), g = c.getContext("2d"), out = g.createImageData(n, n), own = new Int16Array(n * n).fill(-1), k = world / n;
  const rgb = forts.map(s => { const h = kingdom(s.kingdom)?.color; return h ? [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)) : [140, 143, 152]; }), ids = forts.map(s => s.kingdom ?? -2);
  c.width = c.height = n;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    if (land.data[(j * n + i) * 4] < 128) continue;
    const x = (i + .5) * k, y = world - (j + .5) * k; let best = 70 * 70, b = -1;
    for (let q = 0; q < forts.length; q++) { const dx = forts[q].x - x, dy = forts[q].y - y, d = dx * dx + dy * dy; if (d < best) { best = d; b = q; } }
    own[j * n + i] = b;
  }
  for (let q = 0; q < n * n; q++) {
    const b = own[q]; if (b < 0) continue;
    const edge = [q + 1, q + n].some(r => r < n * n && own[r] >= 0 && ids[own[r]] !== ids[b]);
    out.data.set([...rgb[b], edge ? 235 : 92], q * 4);
  }
  g.putImageData(out, 0, 0);
  M.realmKey = key; return M.realmLayer = c;
}
async function mapArt() {
  return S.mapArt ||= (async () => {
    const a = await call("map_art"), load = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("The map picture could not be read")); i.src = src; });
    const [look, biome, land] = await Promise.all([a.look, a.biome, a.land].map(load)), c = document.createElement("canvas"), g = c.getContext("2d");
    c.width = c.height = land.width; g.drawImage(land, 0, 0);
    return {world: a.world, legend: a.legend, look, biome, land: g.getImageData(0, 0, c.width, c.height)};
  })().catch(e => { S.mapArt = null; throw e; });
}

VIEWS.map = el => {
  const places = () => S.w ? S.w.settlements.filter(s => s.x != null && s.type !== "Hideout") : S.st.settlements.filter(s => s.type !== "Hideout");
  const color = s => S.w ? kingdom(s.kingdom)?.color || "#8b8f98" : S.by.cultures.get(s.culture)?.color || "#8b8f98";
  el.innerHTML = head("Map") + `<div class="filters"><div class="tabs" id="mm"><a data-m="look">Terrain</a><a data-m="biome">Biomes</a></div>${S.w ? `<button class="chip ${M.realms ? "on" : ""}" id="mk">Realm colors</button>` : ""}${Object.keys(M.show).filter(k => S.w || /Town|Castle|Village/.test(k)).map(k => `<button class="chip ${M.show[k] ? "on" : ""}" data-s="${k}">${k === "Lord" ? "Lord parties" : k + "s"}</button>`).join("")}<button id="mr">Reset view</button>
    ${S.w ? `<span class="mfind"><input type="search" id="mq" placeholder="Follow a character" aria-label="Follow a character"><div id="mf" hidden></div></span>` : ""}</div>
    <div id="mbox"><canvas id="map"></canvas><div id="mbar" hidden></div><div id="mleg" hidden></div><div id="mload">Drawing the map from your game's terrain. This takes a few seconds the first time.</div></div><div id="mtip" hidden></div>`;
  const cv = $("#map"), g = cv.getContext("2d"), tip = $("#mtip"), ps = places(), xs = ps.map(p => p.x), ys = ps.map(p => p.y), x0 = Math.min(...xs) - 20, x1 = Math.max(...xs) + 20, y0 = Math.min(...ys) - 20, y1 = Math.max(...ys) + 20;
  let W = 0, H = 0, k = 1, art = null, queued = false, last = 0;
  const px = p => [(p.x - x0) * k * M.z + M.x, (y1 - p.y) * k * M.z + M.y];
  const reset = () => { M.z = 1; M.x = (W - (x1 - x0) * k) / 2; M.y = (H - (y1 - y0) * k) / 2; };
  const parties = () => S.w ? S.w.parties.filter(p => p.main || (M.show[p.kind] && !p.in) || p.sid === M.sel || p.sid === M.follow?.party) : [];
  const text = (t, x, y, fill) => { g.strokeText(t, x, y); g.fillStyle = fill; g.fillText(t, x, y); };
  const ring = (x, y, r, c) => { g.lineWidth = 5; g.strokeStyle = "#0009"; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke(); g.lineWidth = 2.5; g.strokeStyle = c; g.stroke(); };
  const draw = () => {
    const f = followed();
    if (f?.pos && M.lock) { M.x = W / 2 - (f.pos.x - x0) * k * M.z; M.y = H / 2 - (y1 - f.pos.y) * k * M.z; }
    g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    g.fillStyle = M.mode === "look" ? "#1f3e58" : "#3f78a8"; g.fillRect(0, 0, W, H);
    if (art) {
      const [ax, ay] = px({x: 0, y: art.world}), s = art.world * k * M.z;
      g.imageSmoothingQuality = "high"; g.drawImage(art[M.mode], ax, ay, s, s);
      if (S.w && M.realms) g.drawImage(realmLayer(art.land, art.world), ax, ay, s, s);
      // let the picture melt into the background where the game's terrain ends
      const e = 26 * k * M.z, bg = M.mode === "look" ? "#1f3e58" : "#3f78a8";
      for (const [x, y, w, h, ...line] of [[ax - 1, ay, e, s, ax, 0, ax + e, 0], [ax + s - e, ay, e + 1, s, ax + s, 0, ax + s - e, 0], [ax, ay - 1, s, e, 0, ay, 0, ay + e], [ax, ay + s - e, s, e + 1, 0, ay + s, 0, ay + s - e]]) { const q = g.createLinearGradient(...line); q.addColorStop(0, bg); q.addColorStop(1, bg + "00"); g.fillStyle = q; g.fillRect(x, y, w, h); }
    }
    const inside = (x, y) => x > -30 && y > -30 && x < W + 30 && y < H + 30, all = places();
    g.lineJoin = "round";
    for (const p of all) {
      if (!M.show[p.type]) continue;
      const [x, y] = px(p); if (!inside(x, y)) continue;
      const r = p.type === "Town" ? 6.5 : p.type === "Castle" ? 4.5 : 2.5;
      g.beginPath(); p.type === "Castle" ? g.rect(x - r, y - r, 2 * r, 2 * r) : g.arc(x, y, r, 0, 7);
      g.lineWidth = p.type === "Village" ? 2 : 4; g.strokeStyle = p.besieged ? "#e0402c" : "#14161acc"; g.stroke();
      if (p.type !== "Village") { g.lineWidth = 1.5; g.strokeStyle = "#fff"; g.stroke(); }
      g.fillStyle = color(p); g.fill();
    }
    for (const p of parties()) {
      if (p.main) continue;
      const [x, y] = px(partyPos(p)); if (!inside(x, y)) continue;
      g.fillStyle = kingdom(clan(p.clan)?.kingdom)?.color || (p.kind === "Bandit" ? "#d8503f" : "#e2e4e8"); g.strokeStyle = "#111318"; g.lineWidth = 3;
      g.beginPath(); g.moveTo(x, y - 7); g.lineTo(x + 5.5, y + 4); g.lineTo(x - 5.5, y + 4); g.closePath(); g.stroke(); g.lineWidth = 1; g.strokeStyle = "#fff"; g.stroke(); g.fill();
      if (p.sid === M.sel) ring(x, y, 13, "#fff");
    }
    g.textAlign = "center"; g.lineWidth = 3.5; g.strokeStyle = "#111318d9";
    for (const p of all) if (M.show[p.type] && (p.type === "Town" || (p.type === "Castle" && M.z > 2.2) || M.z > 4)) { const [x, y] = px(p); if (!inside(x, y)) continue; g.font = p.type === "Town" ? "600 13px Segoe UI" : "12px Segoe UI"; text(p.name, x, y - 11, p.type === "Town" ? "#fff" : "#dfe1e6"); }
    const me = S.w?.parties.find(p => p.main);
    if (me) { const [x, y] = px(partyPos(me)); ring(x, y, 11, "#ffc04d"); g.font = "600 13px Segoe UI"; g.lineWidth = 3.5; g.strokeStyle = "#111318d9"; text("You", x, y + 27, "#ffc04d"); }
    if (f?.pos) {
      const [x, y] = px(f.pos);
      if (M.trail.length > 1) { g.beginPath(); M.trail.slice(0, -1).forEach((p, i) => { const [a, b] = px(p); i ? g.lineTo(a, b) : g.moveTo(a, b); }); g.lineTo(x, y); g.setLineDash([6, 5]); g.lineWidth = 4; g.strokeStyle = "#0008"; g.stroke(); g.lineWidth = 2; g.strokeStyle = "#fff"; g.stroke(); g.setLineDash([]); }
      ring(x, y, 15, "#6fe0ff"); g.font = "600 14px Segoe UI"; g.lineWidth = 3.5; g.strokeStyle = "#111318d9"; text(f.name, x, y - 22, "#6fe0ff");
    }
  };
  /* Keep drawing only while something is gliding to a new place. */
  const tick = t => { queued = false; if (!cv.isConnected) return; if (t - last > 30) { last = t; draw(); } if (M.until > performance.now()) kick(); else draw(); };
  const kick = () => { if (!queued) { queued = true; requestAnimationFrame(tick); } };
  const bar = () => {
    const b = $("#mbar"), f = followed(); if (!b) return;
    b.hidden = !M.follow; if (!M.follow) return;
    const p = f?.pos?.party, h = f?.h, to = p && sett(p.target), at = p && sett(p.in);
    const what = !f ? "Not in this save" : !f.pos ? h?.dead ? "Dead" : "Whereabouts unknown" : f.pos.seen ? h.where : h?.state === "Prisoner" ? h.where : at ? `In ${at.name}` : p ? `${plural(p.troops, "troop")}${to ? `, heading to ${to.name}` : ", on the move"}` : h.where;
    b.innerHTML = `<b class="${h ? stateClass(h) : ""}">${esc(f?.name || "Following")}</b><span>${esc(what)}</span><small class="mute">${S.live ? "Live" : track ? "Waiting for the game: moves with each save, or every 3 seconds with the live link" : "Turn on Track game to see them move"}</small><span class="row">${M.lock ? "" : `<button data-b="lock">Center again</button>`}${h ? `<button data-b="info">Details</button>` : ""}<button data-b="stop">Stop following</button></span>`;
  };
  $("#mbar").onclick = guard(async e => { const b = e.target.dataset.b; if (b === "lock") M.lock = true; if (b === "stop") { M.follow = null; M.trail = []; } if (b === "info") return OPEN.hero(followed().h.id); bar(); draw(); });
  M.update = () => {
    if (!cv.isConnected) return;
    const f = followed(), t = M.trail[M.trail.length - 1];
    if (f?.pos) { const q = f.pos.party || f.pos; if (!t || Math.hypot(t.x - q.x, t.y - q.y) > .05) M.trail = [...M.trail, {x: q.x, y: q.y}].slice(-200); }
    bar(); kick();
  };
  const legend = () => { const l = $("#mleg"); $$("#mm a").forEach(a => a.classList.toggle("on", a.dataset.m === M.mode)); l.hidden = !art || M.mode !== "biome"; if (art) l.innerHTML = art.legend.map(([n, c]) => `<div><span class="sw" style="background:${esc(c)}"></span>${esc(n)}</div>`).join(""); };
  const size = () => { if (!cv.isConnected) return; const old = k; W = cv.clientWidth; H = cv.clientHeight; if (!W || !H) return; const cx = M.w ? M.w / 2 : W / 2, cy = M.h ? M.h / 2 : H / 2; cv.width = W * devicePixelRatio; cv.height = H * devicePixelRatio; k = Math.min(W / (x1 - x0), H / (y1 - y0)); if (!M.fit) { reset(); M.fit = true; } else if (M.w) { const f = k / (M.k || old); M.x = W / 2 - (cx - M.x) * f; M.y = H / 2 - (cy - M.y) * f; } Object.assign(M, {w: W, h: H, k}); draw(); };
  new ResizeObserver(size).observe(cv);
  const at = e => { const b = cv.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top; let best = null, d = 13; for (const p of [...parties(), ...places().filter(p => M.show[p.type])]) { const [x, y] = px(p.type == null ? partyPos(p) : p), q = Math.hypot(x - mx, y - my); if (q < d) { d = q; best = p; } } return best; };
  let drag = null;
  cv.onpointerdown = e => { drag = {x: e.clientX, y: e.clientY, ox: M.x, oy: M.y, moved: false}; cv.setPointerCapture(e.pointerId); };
  cv.onpointermove = e => {
    if (drag) { if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) drag.moved = true; if (!drag.moved) return; if (M.follow && M.lock) { M.lock = false; bar(); } M.x = drag.ox + e.clientX - drag.x; M.y = drag.oy + e.clientY - drag.y; return kick(); }
    const p = at(e); tip.hidden = !p; cv.style.cursor = p ? "pointer" : "grab";
    if (p) { tip.innerHTML = p.type == null ? `${esc(partyName(p))}<br><small class="mute">${num(p.troops)} troops</small>` : `${esc(p.name)}<br><small class="mute">${esc(p.type)}${S.w ? ", " + esc(clan(p.clan)?.name || "no owner") : ""}</small>`; tip.style.left = Math.min(innerWidth - 220, e.clientX + 14) + "px"; tip.style.top = e.clientY + 14 + "px"; }
  };
  cv.onpointerup = guard(async e => { const m = drag?.moved; drag = null; if (m) return; const p = at(e); M.sel = p && p.type == null ? p.sid : null; draw(); if (p) await (p.type == null ? OPEN.party(p.id) : S.w ? OPEN.settlement(p.id) : OPEN.place(p.id)); });
  cv.onpointerleave = () => tip.hidden = true;
  cv.onwheel = e => { e.preventDefault(); const b = cv.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top, z = Math.max(.7, Math.min(14, M.z * Math.exp(-e.deltaY * .0015))), f = z / M.z; M.x = mx - (mx - M.x) * f; M.y = my - (my - M.y) * f; M.z = z; kick(); };
  $(".filters", el).onclick = e => {
    const s = e.target.dataset.s, m = e.target.dataset.m;
    if (s) { M.show[s] = !M.show[s]; e.target.classList.toggle("on"); }
    if (m) { M.mode = m; legend(); }
    if (e.target.id === "mk") { M.realms = !M.realms; e.target.classList.toggle("on"); }
    if (e.target.id === "mr") { if (M.follow) M.lock = false; reset(); bar(); }
    draw();
  };
  const q = $("#mq"), box = $("#mf");
  if (q) {
    q.oninput = () => { const t = q.value.trim().toLowerCase(), hit = t.length < 2 ? [] : S.w.heroes.filter(h => !h.dead && h.name.toLowerCase().includes(t)).sort((a, b) => (b.occupation === "Lord") - (a.occupation === "Lord") || a.name.length - b.name.length).slice(0, 9); box.hidden = t.length < 2; box.innerHTML = hit.map(h => `<a data-follow="hero" data-sid="${esc(h.sid)}"><span class="${stateClass(h)}">${esc(h.name)}</span><small>${esc(clan(h.clan)?.name || words(h.occupation))}, ${esc(h.where || "unknown")}</small></a>`).join("") || `<p class="mute">Nobody alive by that name.</p>`; };
    q.onkeydown = e => { if (e.key === "Enter") $("a", box)?.click(); if (e.key === "Escape") box.hidden = true; };
    box.onclick = () => { box.hidden = true; q.value = ""; };
  }
  legend(); bar();
  mapArt().then(a => { art = a; if (!cv.isConnected) return; $("#mload").hidden = true; legend(); draw(); }).catch(e => { if ($("#mload")) $("#mload").textContent = `The terrain could not be drawn: ${e.message}`; });
};
