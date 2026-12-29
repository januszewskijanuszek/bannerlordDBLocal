"use strict";
/* The campaign map: terrain drawn from the game's files, realm colours, moving parties and following someone. */
const M = {z: 1, x: 0, y: 0, show: {Town: 1, Castle: 1, Village: 1, Lord: 1, Caravan: 0, Bandit: 0}, fit: false, mode: "look", realms: true, follow: null, lock: true, trail: [], sel: null, move: new Map(), turn: new Map(), pin: null, goods: ""};
const STEP = 3200;   // live positions arrive every 3 seconds: glide between them
const stateClass = h => h.dead ? "dead" : h.state === "Prisoner" ? "jailed" : "";

/* Where a party is drawn right now, part-way between its last two reported places. */
function partyPos(p) {
  const m = M.move.get(p.sid);
  if (!m) return p;
  const f = Math.min(1, (performance.now() - m.t) / STEP);
  return {x: m.x + (p.x - m.x) * f, y: m.y + (p.y - m.y) * f};
}
/* Which way a party is heading, clockwise from north, easing from its previous course. null when it is not known. */
function partyAngle(p) {
  if (!p.dir) return null;
  const to = Math.atan2(p.dir[0], p.dir[1]), m = M.turn.get(p.sid), f = m ? Math.min(1, (performance.now() - m.t) / 500) : 1;
  if (f === 1) return to;
  const d = Math.atan2(Math.sin(to - m.a), Math.cos(to - m.a));
  return m.a + d * f * (2 - f);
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

/* Goods villages make: item -> {name, max}. A village counts as a producer from a quarter of the best daily amount,
   so the few sacks of grain every village grows do not light up the whole map. */
const villageGoods = () => S.goodsMade ||= (() => {
  const out = new Map();
  for (const v of S.by.villages.values()) for (const m of v.makes) { const g = out.get(m.item) || {name: m.name, max: 0}; g.max = Math.max(g.max, m.per_day); out.set(m.item, g); }
  return out;
})();
function makesGoods(p) {
  if (!M.goods || p.type !== "Village") return null;
  const m = S.by.villages.get(p.village_type)?.makes.find(m => m.item === M.goods);
  return m && m.per_day >= villageGoods().get(M.goods).max / 4 ? m : null;
}
/* Point out one settlement on the map. */
const pinButton = (sid, x) => x != null && sid ? `<button class="pri" data-pin="${esc(sid)}">Show on map</button>` : "";
document.addEventListener("click", e => {
  const b = e.target.closest("[data-pin]"); if (!b) return;
  Object.assign(M, {pin: b.dataset.pin, center: true, lock: false, sel: null, fit: true, z: Math.max(M.z, 6), pinT: performance.now()});
  if (location.hash === "#/map") M.update?.(); else location.hash = "#/map";
});

/* What the ground is and what it does to a party. Speeds are the game's own. */
const GROUND = {
  1: ["Plains", "Open ground, full speed"], 2: ["Desert", "Parties move 10% slower"], 3: ["Snow", "Falling snow slows parties by 12.5%"], 4: ["Forest", "Parties move 20% slower"], 5: ["Steppe", "Open ground, full speed"],
  6: ["Ford", "A place to cross the river, 30% slower"], 7: ["Mountains", "Cannot be crossed"], 8: ["Lake", "Cannot be crossed on land"], 10: ["Sea", "Cannot be crossed on land"], 11: ["River", "Crossed only at fords and bridges, 30% slower there"],
  13: ["Canyon", "Cannot be crossed"], 14: ["Farmland", "Fields that parties go around"], 15: ["Swamp", "Open to parties"], 16: ["Dunes", "Parties move 10% slower"], 17: ["Bridge", "Parties move 30% slower"], 18: ["Sea", "Cannot be crossed on land"], 19: ["Sea", "Cannot be crossed on land"], 20: ["Beach", "Open ground, full speed"]};
const BLOCKED = 99, KIN = {6: 11, 8: 11, 17: 11, 18: 10, 19: 10, 16: 2, 20: 2};   // types that share a colour on the biome map
/* Ground that cannot be walked has no type of its own: give it that of the nearest land, as the biome picture does. */
function nearestGround(ids, n) {
  const out = Uint8Array.from(ids), wet = new Set([6, 8, 10, 11, 17, 18, 19]); let edge = [];
  for (let i = 0; i < n * n; i++) if (out[i] !== BLOCKED && !wet.has(out[i])) edge.push(i);
  while (edge.length) {
    const next = [];
    for (const i of edge) { const x = i % n; for (const j of [x ? i - 1 : -1, x < n - 1 ? i + 1 : -1, i - n, i + n]) if (j >= 0 && j < n * n && out[j] === BLOCKED) { out[j] = out[i]; next.push(j); } }
    edge = next;
  }
  return out;
}
/* A dark sheet over everything but one biome. */
function shade(art, kind) {
  return (art.shades ||= {})[kind] ||= (() => {
    const c = document.createElement("canvas"), n = c.width = c.height = art.n, g = c.getContext("2d"), out = g.createImageData(n, n);
    for (let i = 0; i < n * n; i++) if ((KIN[art.near[i]] || art.near[i]) !== kind) out.data[i * 4 + 3] = 150;
    g.putImageData(out, 0, 0); return c;
  })();
}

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
    const pixels = im => { const c = document.createElement("canvas"), g = c.getContext("2d"); c.width = c.height = im.width; g.drawImage(im, 0, 0); return g.getImageData(0, 0, c.width, c.height); };
    const [look, biome, land, idp] = await Promise.all([a.look, a.biome, a.land, a.ids].map(load)), n = idp.width, raw = pixels(idp).data, ids = new Uint8Array(n * n);
    for (let i = 0; i < n * n; i++) ids[i] = raw[i * 4];
    return {world: a.world, legend: a.legend, look, biome, land: pixels(land), n, ids, near: nearestGround(ids, n)};
  })().catch(e => { S.mapArt = null; throw e; });
}

VIEWS.map = el => {
  const places = () => S.w ? S.w.settlements.filter(s => s.x != null && s.type !== "Hideout") : S.st.settlements.filter(s => s.type !== "Hideout");
  const color = s => S.w ? kingdom(s.kingdom)?.color || "#8b8f98" : S.by.cultures.get(s.culture)?.color || "#8b8f98";
  el.innerHTML = head("Map") + `<div class="filters"><div class="tabs" id="mm"><a data-m="look">Terrain</a><a data-m="biome">Biomes</a></div>${S.w ? `<button class="chip ${M.realms ? "on" : ""}" id="mk">Realm colors</button>` : ""}${Object.keys(M.show).filter(k => S.w || /Town|Castle|Village/.test(k)).map(k => `<button class="chip ${M.show[k] ? "on" : ""}" data-s="${k}">${k === "Lord" ? "Lord parties" : k + "s"}</button>`).join("")}<select id="mg" aria-label="Highlight villages by what they produce"></select><button id="mr">Reset view</button>
    ${S.w ? `<span class="mfind"><input type="search" id="mq" placeholder="Follow a character" aria-label="Follow a character"><div id="mf" hidden></div></span>` : ""}</div>
    <div id="mbox"><canvas id="map"></canvas><div id="mbar" hidden></div><div id="mleg" hidden></div><div id="mhint"><kbd>Alt</kbd> terrain, garrisons and village goods<br><kbd>Tab</kbd> fade between Terrain and Biomes</div><div id="mload">Drawing the map from your game's terrain. This takes a few seconds the first time.</div></div><div id="mtip" hidden></div>`;
  const cv = $("#map"), g = cv.getContext("2d"), tip = $("#mtip"), ps = places(), xs = ps.map(p => p.x), ys = ps.map(p => p.y), x0 = Math.min(...xs) - 20, x1 = Math.max(...xs) + 20, y0 = Math.min(...ys) - 20, y1 = Math.max(...ys) + 20;
  let W = 0, H = 0, k = 1, art = null, queued = false, last = 0, alt = false, hold = false, over = null, hot = null, busy = false, mix = M.mode === "biome" ? 1 : 0;
  const glow = new Map(), biomes = () => (M.mode === "biome") !== hold;
  const px = p => [(p.x - x0) * k * M.z + M.x, (y1 - p.y) * k * M.z + M.y];
  const reset = () => { M.z = 1; M.x = (W - (x1 - x0) * k) / 2; M.y = (H - (y1 - y0) * k) / 2; };
  const shown = p => M.show[p.type] || !!makesGoods(p);
  const parties = () => S.w ? S.w.parties.filter(p => p.main || (M.show[p.kind] && !p.in) || p.sid === M.sel || p.sid === M.follow?.party) : [];
  const text = (t, x, y, fill) => { g.strokeText(t, x, y); g.fillStyle = fill; g.fillText(t, x, y); };
  const ring = (x, y, r, c) => { g.lineWidth = 5; g.strokeStyle = "#0009"; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke(); g.lineWidth = 2.5; g.strokeStyle = c; g.stroke(); };
  const arrow = (x, y, a, fill) => {
    g.save(); g.translate(x, y); g.beginPath();
    if (a == null) g.arc(0, 0, 4.5, 0, 7); else { g.rotate(a); g.moveTo(0, -9); g.lineTo(6, 6.5); g.lineTo(0, 3); g.lineTo(-6, 6.5); g.closePath(); }
    g.lineWidth = 3.5; g.strokeStyle = "#111318"; g.stroke(); g.lineWidth = 1.2; g.strokeStyle = "#fff"; g.stroke(); g.fillStyle = fill; g.fill(); g.restore();
  };
  const draw = () => {
    const f = followed();
    const pin = M.pin && (S.w && S.sid.settlements.get(M.pin) || S.by.settlements.get(M.pin));
    if (M.center && W) { M.center = false; if (pin) { M.x = W / 2 - (pin.x - x0) * k * M.z; M.y = H / 2 - (y1 - pin.y) * k * M.z; } }
    if (f?.pos && M.lock) { M.x = W / 2 - (f.pos.x - x0) * k * M.z; M.y = H / 2 - (y1 - f.pos.y) * k * M.z; }
    g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    const sea = [[31, 63], [62, 120], [88, 168]].map(([a, b]) => Math.round(a + (b - a) * mix)).join(); g.fillStyle = `rgb(${sea})`; g.fillRect(0, 0, W, H);
    if (art) {
      const [ax, ay] = px({x: 0, y: art.world}), s = art.world * k * M.z;
      g.imageSmoothingQuality = "high"; if (mix < 1) g.drawImage(art.look, ax, ay, s, s);
      if (mix > 0) { g.globalAlpha = mix; g.drawImage(art.biome, ax, ay, s, s); g.globalAlpha = 1; }
      if (S.w && M.realms) { g.globalAlpha = 1 - .85 * mix * Math.min(1, [...glow.values()].reduce((a, b) => a + b, 0)); g.drawImage(realmLayer(art.land, art.world), ax, ay, s, s); g.globalAlpha = 1; }   // realm colours step back while a biome is picked out
      for (const [kind, a] of glow) if (a * mix > 0) { g.globalAlpha = a * mix; g.drawImage(shade(art, kind), ax, ay, s, s); }
      g.globalAlpha = 1;
      // let the picture melt into the background where the game's terrain ends
      const e = 26 * k * M.z;
      for (const [x, y, w, h, ...line] of [[ax - 1, ay, e, s, ax, 0, ax + e, 0], [ax + s - e, ay, e + 1, s, ax + s, 0, ax + s - e, 0], [ax, ay - 1, s, e, 0, ay, 0, ay + e], [ax, ay + s - e, s, e + 1, 0, ay + s, 0, ay + s - e]]) { const q = g.createLinearGradient(...line); q.addColorStop(0, `rgb(${sea})`); q.addColorStop(1, `rgba(${sea},0)`); g.fillStyle = q; g.fillRect(x, y, w, h); }
    }
    const inside = (x, y) => x > -30 && y > -30 && x < W + 30 && y < H + 30, all = places();
    g.lineJoin = "round";
    for (const p of all) {
      if (!shown(p)) continue;
      const [x, y] = px(p); if (!inside(x, y) || makesGoods(p)) continue;
      g.globalAlpha = M.goods && p.type === "Village" ? .3 : 1;
      const r = p.type === "Town" ? 6.5 : p.type === "Castle" ? 4.5 : 2.5;
      g.beginPath(); p.type === "Castle" ? g.rect(x - r, y - r, 2 * r, 2 * r) : g.arc(x, y, r, 0, 7);
      g.lineWidth = p.type === "Village" ? 2 : 4; g.strokeStyle = p.besieged ? "#e0402c" : "#14161acc"; g.stroke();
      if (p.type !== "Village") { g.lineWidth = 1.5; g.strokeStyle = "#fff"; g.stroke(); }
      g.fillStyle = color(p); g.fill();
    }
    g.globalAlpha = 1;
    for (const p of parties()) {
      if (p.main) continue;
      const [x, y] = px(partyPos(p)); if (!inside(x, y)) continue;
      arrow(x, y, partyAngle(p), kingdom(clan(p.clan)?.kingdom)?.color || (p.kind === "Bandit" ? "#d8503f" : "#e2e4e8"));
      if (p.sid === M.sel) ring(x, y, 13, "#fff");
    }
    const makers = M.goods ? all.filter(makesGoods) : [];
    for (const p of makers) { const [x, y] = px(p); if (!inside(x, y)) continue; g.beginPath(); g.arc(x, y, 6, 0, 7); g.lineWidth = 5; g.strokeStyle = "#111318"; g.stroke(); g.lineWidth = 2; g.strokeStyle = "#fff"; g.stroke(); g.fillStyle = "#5df07f"; g.fill(); }
    g.textAlign = "center"; g.lineWidth = 3.5; g.strokeStyle = "#111318d9";
    for (const p of all) if (p !== pin && shown(p) && (p.type === "Town" || (M.z > 1.8 && makesGoods(p)) || (p.type === "Castle" && M.z > 2.2) || M.z > 4)) { const [x, y] = px(p); if (!inside(x, y)) continue; g.font = p.type === "Town" ? "600 13px Segoe UI" : "12px Segoe UI"; text(p.name, x, y - 11, makesGoods(p) ? "#9dffb0" : p.type === "Town" ? "#fff" : "#dfe1e6"); }
    const me = S.w?.parties.find(p => p.main);
    if (me) { const [x, y] = px(partyPos(me)); if (!me.in) arrow(x, y, partyAngle(me), "#ffc04d"); ring(x, y, 13, "#ffc04d"); g.font = "600 13px Segoe UI"; g.lineWidth = 3.5; g.strokeStyle = "#111318d9"; text("You", x, y + 29, "#ffc04d"); }
    if (pin) { const [x, y] = px(pin), q = Math.min(1, (performance.now() - (M.pinT || 0)) / 700); ring(x, y, 15 + 60 * (1 - q) ** 2, "#ffd23f"); g.font = "600 15px Segoe UI"; g.lineWidth = 4; g.strokeStyle = "#111318"; text(pin.name, x, y - 23, "#ffd23f"); }
    if (f?.pos) {
      const [x, y] = px(f.pos);
      if (M.trail.length > 1) { g.beginPath(); M.trail.slice(0, -1).forEach((p, i) => { const [a, b] = px(p); i ? g.lineTo(a, b) : g.moveTo(a, b); }); g.lineTo(x, y); g.setLineDash([6, 5]); g.lineWidth = 4; g.strokeStyle = "#0008"; g.stroke(); g.lineWidth = 2; g.strokeStyle = "#fff"; g.stroke(); g.setLineDash([]); }
      ring(x, y, 15, "#6fe0ff"); g.font = "600 14px Segoe UI"; g.lineWidth = 3.5; g.strokeStyle = "#111318d9"; text(f.name, x, y - 22, "#6fe0ff");
    }
  };
  /* Keep drawing only while something is gliding to a new place. */
  const tick = t => {
    queued = false; if (!cv.isConnected) return;
    const run = t - last > (busy ? 0 : 30); if (run) { busy = fade(Math.min(40, t - last)); last = t; draw(); }
    if (busy || Math.max(M.until || 0, (M.pinT || -1e4) + 800) > performance.now()) kick(); else if (!run) draw();
  };
  /* Move the picture and the highlighted biome a little towards where they should be. True while there is more to do. */
  const fade = dt => {
    const go = (v, to, ms) => v < to ? Math.min(to, v + dt / ms) : Math.max(to, v - dt / ms), to = +biomes(); let more = false;
    mix = go(mix, to, 450); more = mix !== to;
    if (hot != null && !glow.has(hot)) glow.set(hot, 0);
    for (const [q, a] of glow) { const v = go(a, +(q === hot), 260); if (v || q === hot) glow.set(q, v); else glow.delete(q); more ||= v !== +(q === hot); }
    return more;
  };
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
  const legend = () => { const l = $("#mleg"); $$("#mm a").forEach(a => a.classList.toggle("on", (a.dataset.m === "biome") === biomes())); l.hidden = !art || !biomes(); if (art) l.innerHTML = art.legend.map(([n, c, id]) => `<div class="${hot === id ? "on" : ""}"><span class="sw" style="background:${esc(c)}"></span>${esc(n)}</div>`).join(""); };
  const size = () => { if (!cv.isConnected) return; const old = k; W = cv.clientWidth; H = cv.clientHeight; if (!W || !H) return; const cx = M.w ? M.w / 2 : W / 2, cy = M.h ? M.h / 2 : H / 2; cv.width = W * devicePixelRatio; cv.height = H * devicePixelRatio; k = Math.min(W / (x1 - x0), H / (y1 - y0)); if (!M.fit) { reset(); M.fit = true; } else if (M.w) { const f = k / (M.k || old); M.x = W / 2 - (cx - M.x) * f; M.y = H / 2 - (cy - M.y) * f; } Object.assign(M, {w: W, h: H, k}); draw(); };
  new ResizeObserver(size).observe(cv);
  const at = e => { const b = cv.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top; let best = null, d = 13; for (const p of [...parties(), ...places().filter(shown)]) { const [x, y] = px(p.type == null ? partyPos(p) : p), q = Math.hypot(x - mx, y - my); if (q < d) { d = q; best = p; } } return best; };
  const ground = e => {
    if (!art) return null;
    const b = cv.getBoundingClientRect(), i = Math.floor((x0 + (e.clientX - b.left - M.x) / (k * M.z)) / art.world * art.n), j = Math.floor((art.world - y1 + (e.clientY - b.top - M.y) / (k * M.z)) / art.world * art.n);
    if (i < 0 || j < 0 || i >= art.n || j >= art.n) return null;
    const q = j * art.n + i, near = art.near[q];
    return {kind: KIN[near] || near, name: GROUND[near]?.[0] || "Impassable ground", note: art.ids[q] === BLOCKED ? "Too steep or rough here to be crossed" : GROUND[near]?.[1] || ""};
  };
  const about = p => {
    const line = (a, b) => `<div class="row sp"><span>${esc(a)}</span><b>${esc(b)}</b></div>`;
    if (p.type === "Village") { const v = S.by.villages.get(p.village_type); return v?.makes.length ? v.makes.map(m => line(m.name, `${m.per_day} a day`)).join("") : `<small class="mute">Its goods are not known</small>`; }
    return !S.w ? `<small class="mute">Open a save to see its garrison</small>` : p.guard ? line("Footmen", num(p.guard.foot)) + line("Archers", num(p.guard.bow)) : `<small class="mute">No garrison</small>`;
  };
  /* The box beside the mouse. Alt turns it into details about the place, or the ground when there is no place. */
  const hover = () => {
    const e = over, p = e && at(e), land = e && alt ? ground(e) : null, was = hot;
    hot = land?.kind ?? null; if (hot !== was) { legend(); kick(); }
    cv.style.cursor = p ? "pointer" : "grab"; tip.hidden = !p && !land; if (tip.hidden) return;
    tip.innerHTML = !p ? `${esc(land.name)}<br><small class="mute">${esc(land.note)}</small>` : p.type == null ? `${esc(partyName(p))}<br><small class="mute">${num(p.troops)} troops</small>` : alt ? `${esc(p.name)}${about(p)}` : `${esc(p.name)}<br><small class="mute">${esc(p.type)}${S.w ? ", " + esc(clan(p.clan)?.name || "no owner") : ""}</small>${makesGoods(p) ? `<br><small>${esc(makesGoods(p).name)}, ${makesGoods(p).per_day} a day</small>` : ""}`;
    tip.style.left = Math.min(innerWidth - tip.offsetWidth - 10, e.clientX + 14) + "px"; tip.style.top = Math.min(innerHeight - tip.offsetHeight - 10, e.clientY + 14) + "px";
  };
  M.off?.abort(); M.off = new AbortController();
  const on = (ev, f) => addEventListener(ev, e => { if (cv.isConnected) f(e); }, {signal: M.off.signal});
  const setAlt = v => { if (alt !== v) { alt = v; hover(); } }, setHold = v => { if (hold !== v) { hold = v; legend(); kick(); } };
  const isAlt = e => e.key === "Alt" || e.key === "AltGraph";
  on("keydown", e => {
    if (isAlt(e)) { if (over) e.preventDefault(); setAlt(true); }
    if (e.key === "Tab" && over && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) { e.preventDefault(); setHold(true); }
    if (e.key === "Escape" && M.pin) { M.pin = null; draw(); }
  });
  on("keyup", e => { if (isAlt(e)) { if (over) e.preventDefault(); setAlt(false); } if (e.key === "Tab") setHold(false); });
  on("blur", () => { setAlt(false); setHold(false); });
  let drag = null;
  cv.onpointerdown = e => { drag = {x: e.clientX, y: e.clientY, ox: M.x, oy: M.y, moved: false}; cv.setPointerCapture(e.pointerId); };
  cv.onpointermove = e => {
    over = {clientX: e.clientX, clientY: e.clientY}; alt = e.altKey || (alt && e.getModifierState("AltGraph"));
    if (drag) { if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) drag.moved = true; if (!drag.moved) return; if (M.follow && M.lock) { M.lock = false; bar(); } M.x = drag.ox + e.clientX - drag.x; M.y = drag.oy + e.clientY - drag.y; return kick(); }
    hover();
  };
  cv.onpointerup = guard(async e => { const m = drag?.moved; drag = null; if (m) return; const p = at(e); M.sel = p && p.type == null ? p.sid : null; if (p?.sid !== M.pin && p?.id !== M.pin) M.pin = null; draw(); if (p) await (p.type == null ? OPEN.party(p.id) : S.w ? OPEN.settlement(p.id) : OPEN.place(p.id)); });
  cv.onpointerleave = () => { over = null; hover(); };
  cv.onwheel = e => { e.preventDefault(); const b = cv.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top, z = Math.max(.7, Math.min(14, M.z * Math.exp(-e.deltaY * .0015))), f = z / M.z; M.x = mx - (mx - M.x) * f; M.y = my - (my - M.y) * f; M.z = z; kick(); };
  $(".filters", el).onclick = e => {
    const s = e.target.dataset.s, m = e.target.dataset.m;
    if (s) { M.show[s] = !M.show[s]; e.target.classList.toggle("on"); }
    if (m) { M.mode = m; legend(); kick(); }
    if (e.target.id === "mk") { M.realms = !M.realms; e.target.classList.toggle("on"); }
    if (e.target.id === "mr") { if (M.follow) M.lock = false; M.pin = null; reset(); bar(); }
    draw();
  };
  const mg = $("#mg"), keep = M.goods, count = id => { M.goods = id; return ps.filter(makesGoods).length; };
  mg.innerHTML = `<option value="">Village goods: any</option>` + [...villageGoods()].map(([id, v]) => [id, v.name, count(id)]).filter(r => r[2]).sort((a, b) => a[1].localeCompare(b[1])).map(([id, n, c]) => `<option value="${esc(id)}">${esc(n)} (${c})</option>`).join("");
  M.goods = mg.value = keep;
  // let go of the list afterwards, so Tab and new saves keep working on the map
  mg.onchange = () => { M.goods = mg.value; mg.classList.toggle("on", !!M.goods); mg.blur(); draw(); };
  mg.classList.toggle("on", !!M.goods);
  const q = $("#mq"), box = $("#mf");
  if (q) {
    q.oninput = () => { const t = q.value.trim().toLowerCase(), hit = t.length < 2 ? [] : S.w.heroes.filter(h => !h.dead && h.name.toLowerCase().includes(t)).sort((a, b) => (b.occupation === "Lord") - (a.occupation === "Lord") || a.name.length - b.name.length).slice(0, 9); box.hidden = t.length < 2; box.innerHTML = hit.map(h => `<a data-follow="hero" data-sid="${esc(h.sid)}"><span class="${stateClass(h)}">${esc(h.name)}</span><small>${esc(clan(h.clan)?.name || words(h.occupation))}, ${esc(h.where || "unknown")}</small></a>`).join("") || `<p class="mute">Nobody alive by that name.</p>`; };
    q.onkeydown = e => { if (e.key === "Enter") $("a", box)?.click(); if (e.key === "Escape") box.hidden = true; };
    box.onclick = () => { box.hidden = true; q.value = ""; };
  }
  legend(); bar();
  mapArt().then(a => { art = a; if (!cv.isConnected) return; $("#mload").hidden = true; legend(); draw(); }).catch(e => { if ($("#mload")) $("#mload").textContent = `The terrain could not be drawn: ${e.message}`; });
};
