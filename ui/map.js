"use strict";
/* The campaign map: terrain drawn from the game's files, realm colours, moving parties and following someone. */
const M = {z: 1, x: 0, y: 0, show: {Town: 1, Castle: 1, Village: 1, Bridge: 1, Lord: 1, Caravan: 0, Bandit: 0}, fit: false, mode: "look", realms: true, plates: false, follow: null, lock: true, trail: [], sel: null, move: new Map(), turn: new Map(), pin: null, goods: "", hits: []};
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

/* Realms as shapes, so their borders stay sharp at any zoom: every town and castle holds the land nearest to it, and the
   edges between different realms are rounded off a little. Worked out again only when something changes hands. */
function realmShapes(forts, world) {
  const key = forts.map(s => `${s.sid}:${s.kingdom}`).join(); if (M.realmKey === key) return M.realmShapes;
  const far = 60, points = [], links = new Map(), realms = new Map();
  const point = (x, y) => { let i = points.findIndex(p => Math.abs(p[0] - x) < .05 && Math.abs(p[1] - y) < .05); if (i < 0) i = points.push([x, y]) - 1; return i; };
  for (const a of forts) {
    // corners in order, each with the fort on the other side of the edge that starts there
    let cell = [[-far, -far], [world + far, -far], [world + far, world + far], [-far, world + far]].map(p => ({p, n: null}));
    for (const b of [...forts].sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y))) {
      const dx = b.x - a.x, dy = b.y - a.y; if (b === a || !(dx || dy)) continue;
      const mid = (b.x * b.x + b.y * b.y - a.x * a.x - a.y * a.y) / 2, side = p => p[0] * dx + p[1] * dy - mid, out = [];
      if (cell.every(c => side(c.p) <= 0)) continue;
      cell.forEach((c, i) => {
        const e = cell[(i + 1) % cell.length], s = side(c.p), t = side(e.p), cut = () => { const f = s / (s - t); return [c.p[0] + (e.p[0] - c.p[0]) * f, c.p[1] + (e.p[1] - c.p[1]) * f]; };
        if (s <= 0) out.push(c);
        if (s <= 0 && t > 0) out.push({p: cut(), n: b}); else if (s > 0 && t <= 0) out.push({p: cut(), n: c.n});
      });
      cell = out;
    }
    const mine = realms.get(a.kingdom) || realms.set(a.kingdom, []).get(a.kingdom);
    cell.forEach((c, i) => {
      if (c.n && c.n.kingdom === a.kingdom) return;
      const p = point(...c.p), q = point(...cell[(i + 1) % cell.length].p); if (p === q) return;
      mine.push([p, q]); for (const [u, v] of [[p, q], [q, p]]) (links.get(u) || links.set(u, new Set()).get(u)).add(v);
    });
  }
  const soften = (line, closed) => {
    for (let k = 0; k < 3; k++) { const out = closed ? [] : [line[0]]; for (let i = 0; i < line.length - (closed ? 0 : 1); i++) { const a = line[i], b = line[(i + 1) % line.length]; out.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]); } if (!closed) out.push(line[line.length - 1]); line = out; }
    return line;
  };
  M.realmKey = key;
  return M.realmShapes = [...realms].map(([id, edges]) => {
    const next = new Map(), path = new Path2D(); for (const [p, q] of edges) (next.get(p) || next.set(p, []).get(p)).push(q);
    for (const [start, list] of next) while (list.length) {
      let loop = [start], at = list.pop(); while (at !== start && next.get(at)?.length) { loop.push(at); at = next.get(at).pop(); }
      // places where three realms meet stay put, so neighbours keep sharing one line
      const fixed = i => links.get(i).size !== 2, first = loop.findIndex(fixed); let line = [];
      if (first < 0) line = soften(loop.map(i => points[i]), true);
      else { loop = [...loop.slice(first), ...loop.slice(0, first), loop[first]]; let part = [points[loop[0]]]; for (const i of loop.slice(1)) { part.push(points[i]); if (fixed(i)) { line.push(...soften(part, false).slice(0, -1)); part = [points[i]]; } } }
      line.forEach((p, i) => i ? path.lineTo(...p) : path.moveTo(...p)); path.closePath();
    }
    return {color: (M.then ? M.then.hue.get(id) : kingdom(id)?.color) || "#8c8f98", path};
  });
}
/* Where realm colours may show: land within reach of a town or castle, fading out beyond. */
function realmMask(art, forts) {
  return art.mask ||= (() => {
    const make = n => { const c = document.createElement("canvas"); c.width = c.height = n; return [c, c.getContext("2d")]; }, n = 212, [near, h] = make(n), out = h.createImageData(n, n), k = art.world / n;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = (i + .5) * k, y = art.world - (j + .5) * k; let d = 1e9; for (const f of forts) d = Math.min(d, (f.x - x) ** 2 + (f.y - y) ** 2); out.data[(j * n + i) * 4 + 3] = Math.max(0, Math.min(255, (75 - Math.sqrt(d)) * 17)); }
    h.putImageData(out, 0, 0);
    const [c, g] = make(art.land.width), px = art.land; for (let i = 0; i < px.data.length; i += 4) px.data[i + 3] = px.data[i];
    g.putImageData(px, 0, 0); g.globalCompositeOperation = "destination-in"; g.imageSmoothingQuality = "high"; g.drawImage(near, 0, 0, c.width, c.height);
    return c;
  })();
}
/* The flags of all clans in this save, by clan id. */
function flags() {
  if (!S.w || M.flagsOf === S.w) return;
  const w = M.flagsOf = S.w;
  call("banners").then(all => { if (S.w !== w) return; M.flags = new Map(Object.entries(all).map(([sid, src]) => { const i = new Image(); i.onload = () => M.redraw?.(); i.src = src; return [sid, i]; })); fillFlags(); })
    .catch(e => toast(`The clan flags could not be drawn: ${e.message}`));
}
/* What the map shows, kept between sessions. */
const saveMap = () => { clearTimeout(M.saving); M.saving = setTimeout(() => call("map_settings", {value: {show: M.show, mode: M.mode, realms: M.realms, plates: M.plates}}).catch(() => {}), 600); };
/* The settings page of the side window. */
function mapSettings() {
  const box = (id, on, t, sub) => `<label class="opt"><span>${esc(t)}${sub ? `<small>${esc(sub)}</small>` : ""}</span><input type="checkbox" role="switch" data-k="${id}"${on ? " checked" : ""}></label>`;
  const names = {Town: "Towns", Castle: "Castles", Village: "Villages", Bridge: "Bridges", Lord: "Lord parties", Caravan: "Caravans", Bandit: "Bandits"};
  drawer(`<div id="mset"><h1>Map settings</h1><h3>Show on the map</h3>${Object.keys(names).filter(k => S.w || /Town|Castle|Village|Bridge/.test(k)).map(k => box(k, M.show[k], names[k])).join("")}
    <h3>Style</h3>${S.w ? box("realms", M.realms, "Realm colors") + box("plates", M.plates, "In-game castle and town icons", "The owner's house flag on their realm's color") : ""}
    <h3>Village goods</h3><select id="mg" aria-label="Highlight villages by what they produce"></select><p class="mute">Highlights the villages that produce it.</p><button id="mr">Reset view</button></div>`);
  const mg = $("#mg"), keep = M.goods, ps = S.w ? S.w.settlements.filter(s => s.x != null) : S.st.settlements, count = id => { M.goods = id; return ps.filter(makesGoods).length; };
  mg.innerHTML = `<option value="">Any</option>` + [...villageGoods()].map(([id, v]) => [id, v.name, count(id)]).filter(r => r[2]).sort((a, b) => a[1].localeCompare(b[1])).map(([id, n, c]) => `<option value="${esc(id)}">${esc(n)} (${c})</option>`).join("");
  M.goods = mg.value = keep;
  $("#mset").onchange = e => {
    const t = e.target, k = t.dataset.k;
    if (t === mg) M.goods = t.value; else if (k === "realms" || k === "plates") M[k] = t.checked; else M.show[k] = +t.checked;
    t.blur(); saveMap(); M.redraw?.();   // let go of the control, so Tab keeps working on the map
  };
  $("#mr").onclick = () => M.reset?.();
}

async function mapArt() {
  return S.mapArt ||= (async () => {
    const a = await call("map_art"), load = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("The map picture could not be read")); i.src = src; });
    const pixels = im => { const c = document.createElement("canvas"), g = c.getContext("2d"); c.width = c.height = im.width; g.drawImage(im, 0, 0); return g.getImageData(0, 0, c.width, c.height); };
    const [look, biome, land, idp] = await Promise.all([a.look, a.biome, a.land, a.ids].map(load)), n = idp.width, raw = pixels(idp).data, ids = new Uint8Array(n * n);
    for (let i = 0; i < n * n; i++) ids[i] = raw[i * 4];
    return {world: a.world, legend: a.legend, bridges: a.bridges, look, biome, land: pixels(land), n, ids, near: nearestGround(ids, n)};
  })().catch(e => { S.mapArt = null; throw e; });
}

VIEWS.map = el => {
  const places = () => S.w ? S.w.settlements.filter(s => s.x != null && s.type !== "Hideout") : S.st.settlements.filter(s => s.type !== "Hideout");
  const then = s => M.then?.own.get(s.type === "Village" ? sett(s.bound)?.sid : s.sid);   // the realm that held it on the day being shown
  const color = s => M.then ? then(s)?.[2] || "#8b8f98" : S.w ? kingdom(s.kingdom)?.color || "#8b8f98" : S.by.cultures.get(s.culture)?.color || "#8b8f98";
  if (!M.loaded) { M.loaded = true; const o = S.st.settings.map || {}; Object.assign(M.show, o.show); for (const k of ["mode", "realms", "plates"]) if (o[k] != null) M[k] = o[k]; }
  el.innerHTML = `<div class="head maphead"><h1>Map</h1>${S.w ? `<span class="mfind"><input type="search" id="mq" placeholder="Follow a character" aria-label="Follow a character"><div id="mf" hidden></div></span>` : ""}
    <button id="mgear" title="Map settings" aria-label="Map settings"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3.1 14H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg></button></div>
    <div id="mbox"><canvas id="map"></canvas><div id="mbar" hidden></div><div id="mline" hidden></div><div id="mcorner"><div id="mleg" hidden></div><div class="tabs" id="mm"><a data-m="look">Terrain</a><a data-m="biome">Biomes</a></div>${S.w ? `<button id="mago" aria-pressed="false">Timeline</button>` : ""}</div><div id="mhint"><kbd>Alt</kbd> terrain, garrisons and village goods<br><kbd>Tab</kbd> fade between Terrain and Biomes</div><div id="mload">Drawing the map from your game's terrain. This takes a few seconds the first time.</div></div><div id="mtip" hidden></div>`;
  const cv = $("#map"), g = cv.getContext("2d"), tip = $("#mtip"), ps = places(), xs = ps.map(p => p.x), ys = ps.map(p => p.y), x0 = Math.min(...xs) - 20, x1 = Math.max(...xs) + 20, y0 = Math.min(...ys) - 20, y1 = Math.max(...ys) + 20;
  let W = 0, H = 0, k = 1, art = null, queued = false, last = 0, alt = false, hold = false, over = null, hot = null, busy = false, mix = M.mode === "biome" ? 1 : 0;
  const glow = new Map(), biomes = () => (M.mode === "biome") !== hold;
  const px = p => [(p.x - x0) * k * M.z + M.x, (y1 - p.y) * k * M.z + M.y];
  const reset = () => { M.z = 1; M.x = (W - (x1 - x0) * k) / 2; M.y = (H - (y1 - y0) * k) / 2; };
  const shown = p => M.show[p.type] || !!makesGoods(p);
  const parties = () => S.w && !M.then ? S.w.parties.filter(p => p.main || (M.show[p.kind] && !p.in) || p.sid === M.sel || p.sid === M.follow?.party) : [];
  const text = (t, x, y, fill) => { g.strokeText(t, x, y); g.fillStyle = fill; g.fillText(t, x, y); };
  const ring = (x, y, r, c) => { g.lineWidth = 5; g.strokeStyle = "#0009"; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke(); g.lineWidth = 2.5; g.strokeStyle = c; g.stroke(); };
  const arrow = (x, y, a, fill) => {
    g.save(); g.translate(x, y); g.beginPath();
    if (a == null) g.arc(0, 0, 4.5, 0, 7); else { g.rotate(a); g.moveTo(0, -9); g.lineTo(6, 6.5); g.lineTo(0, 3); g.lineTo(-6, 6.5); g.closePath(); }
    g.lineWidth = 3.5; g.strokeStyle = "#111318"; g.stroke(); g.lineWidth = 1.2; g.strokeStyle = "#fff"; g.stroke(); g.fillStyle = fill; g.fill(); g.restore();
  };
  /* Realm colours at the screen's own sharpness, each with a border of its own just inside its edge. */
  const veil = document.createElement("canvas"), v = veil.getContext("2d");
  const tint = (ax, ay, s) => {
    const forts = S.w.settlements.filter(p => p.x != null && (p.type === "Town" || p.type === "Castle")).map(p => M.then ? {...p, kingdom: then(p)?.[0] ?? null} : p), q = s / art.world, r = devicePixelRatio;
    if (veil.width !== cv.width || veil.height !== cv.height) { veil.width = cv.width; veil.height = cv.height; }
    v.setTransform(1, 0, 0, 1, 0, 0); v.globalCompositeOperation = "source-over"; v.clearRect(0, 0, veil.width, veil.height);
    v.setTransform(r * q, 0, 0, -r * q, r * ax, r * (ay + s)); v.lineJoin = "round";
    const wide = Math.min(4.5, 2.2 + M.z * .35) / q, all = realmShapes(forts, art.world);
    for (const {color, path} of all) { v.fillStyle = color + "5c"; v.fill(path); }
    for (const {color, path} of all) { v.save(); v.clip(path); v.strokeStyle = color; v.lineWidth = wide * 2; v.stroke(path); v.restore(); }
    v.strokeStyle = "#0b0c0e99"; v.lineWidth = 1 / q; for (const {path} of all) v.stroke(path);
    v.setTransform(r, 0, 0, r, 0, 0); v.globalCompositeOperation = "destination-in"; v.imageSmoothingQuality = "high"; v.drawImage(realmMask(art, forts), ax, ay, s, s);
    return veil;
  };
  /* A bridge from above, as long as the real one once zoomed in, lying the way it crosses the river. */
  const bridge = b => {
    const [x, y] = px(b); if (x < -30 || y < -30 || x > W + 30 || y > H + 30) return;
    const a = Math.max(5 + Math.min(3, M.z), b.len * k * M.z / 2), h = Math.max(2.6, Math.min(9, a * .3));
    g.save(); g.translate(x, y); g.rotate(-b.turn); g.lineCap = "round"; g.lineJoin = "round";
    g.fillStyle = b.kind === "wood" ? "#b98546" : "#d9d3c6"; g.fillRect(-a, -h, 2 * a, 2 * h);
    if (a > 13) { g.lineWidth = 1; g.strokeStyle = "#0005"; g.beginPath(); for (let i = -a + 4; i < a - 1; i += 4) { g.moveTo(i, -h); g.lineTo(i, h); } g.stroke(); }
    g.beginPath(); for (const q of [-1, 1]) { g.moveTo(-a - h * .7, q * h * 1.8); g.lineTo(-a, q * h); g.lineTo(a, q * h); g.lineTo(a + h * .7, q * h * 1.8); }
    g.lineWidth = 3.4; g.strokeStyle = "#14161a"; g.stroke(); g.lineWidth = 1.4; g.strokeStyle = "#fff"; g.stroke(); g.restore();
  };
  /* A town or castle as the game marks it: the owner's flag, and from closer by a name bar in the realm's colour. */
  const plate = p => {
    const [x, y] = px(p), town = p.type === "Town"; if (x < -160 || y < -60 || x > W + 160 || y > H + 60) return;
    const near = M.z > (town ? 1.7 : 2.6), h = (town ? 30 : 23) * Math.min(1.35, .85 + M.z * .06), w = h * 72 / 92, tone = color(p), flag = !M.then && M.flags?.get(clan(p.clan)?.sid), siege = p.besieged && !M.then;
    g.font = `600 ${town ? 14 : 12.5}px Segoe UI`;
    const tw = near ? g.measureText(p.name).width : 0, bar = near ? w + tw + 22 : w, left = x - bar / 2, top = near ? y - h - 9 : y - h / 2, bh = h * .7, by = top + h * .12;
    if (near) {
      g.beginPath(); g.arc(x, y, town ? 4.5 : 3.5, 0, 7); g.lineWidth = 3.5; g.strokeStyle = siege ? "#ff4a33" : "#14161a"; g.stroke(); g.lineWidth = 1.3; g.strokeStyle = "#fff"; g.stroke(); g.fillStyle = tone; g.fill();
      g.beginPath(); g.moveTo(left - 3, by); g.lineTo(left + bar - 6, by); g.lineTo(left + bar + 3, by + bh / 2); g.lineTo(left + bar - 6, by + bh); g.lineTo(left - 3, by + bh); g.closePath();
      g.lineWidth = 3; g.strokeStyle = siege ? "#ff4a33" : "#111318"; g.stroke(); g.fillStyle = tone; g.fill(); g.fillStyle = "#0000002e"; g.fill();
    }
    g.beginPath(); g.moveTo(left, top); g.lineTo(left + w, top); g.lineTo(left + w, top + h * .86); g.lineTo(left + w / 2, top + h * 1.06); g.lineTo(left, top + h * .86); g.closePath();
    g.lineWidth = 3; g.strokeStyle = siege && !near ? "#ff4a33" : "#111318"; g.stroke(); g.fillStyle = tone; g.fill();
    if (flag?.complete && flag.naturalWidth) { g.save(); g.clip(); g.imageSmoothingQuality = "high"; g.drawImage(flag, left, top, w, h * 1.06); g.restore(); }
    g.lineWidth = 1; g.strokeStyle = "#ffffffb0"; g.stroke();
    if (near) { g.textAlign = "left"; g.textBaseline = "middle"; g.lineWidth = 3; g.strokeStyle = "#0009"; text(p.name, left + w + 7, by + bh / 2 + .5, "#fff"); g.textBaseline = "alphabetic"; g.textAlign = "center"; }
    M.hits.push({p, x: left - 4, y: top - 2, w: bar + 8, h: h * 1.06 + 4});
  };
  const plated = p => M.plates && S.w && (p.type === "Town" || p.type === "Castle");
  const draw = () => {
    M.hits = [];
    const f = M.then ? null : followed();
    const pin = M.pin && (S.w && S.sid.settlements.get(M.pin) || S.by.settlements.get(M.pin));
    if (M.center && W) { M.center = false; if (pin) { M.x = W / 2 - (pin.x - x0) * k * M.z; M.y = H / 2 - (y1 - pin.y) * k * M.z; } }
    if (f?.pos && M.lock) { M.x = W / 2 - (f.pos.x - x0) * k * M.z; M.y = H / 2 - (y1 - f.pos.y) * k * M.z; }
    g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    const sea = [[31, 63], [62, 120], [88, 168]].map(([a, b]) => Math.round(a + (b - a) * mix)).join(); g.fillStyle = `rgb(${sea})`; g.fillRect(0, 0, W, H);
    if (art) {
      const [ax, ay] = px({x: 0, y: art.world}), s = art.world * k * M.z;
      g.imageSmoothingQuality = "high"; if (mix < 1) g.drawImage(art.look, ax, ay, s, s);
      if (mix > 0) { g.globalAlpha = mix; g.drawImage(art.biome, ax, ay, s, s); g.globalAlpha = 1; }
      if (S.w && (M.realms || M.then)) { g.globalAlpha = 1 - .85 * mix * Math.min(1, [...glow.values()].reduce((a, b) => a + b, 0)); g.drawImage(tint(ax, ay, s), 0, 0, W, H); g.globalAlpha = 1; }   // realm colours step back while a biome is picked out
      for (const [kind, a] of glow) if (a * mix > 0) { g.globalAlpha = a * mix; g.drawImage(shade(art, kind), ax, ay, s, s); }
      g.globalAlpha = 1;
      // let the picture melt into the background where the game's terrain ends
      const e = 26 * k * M.z;
      for (const [x, y, w, h, ...line] of [[ax - 1, ay, e, s, ax, 0, ax + e, 0], [ax + s - e, ay, e + 1, s, ax + s, 0, ax + s - e, 0], [ax, ay - 1, s, e, 0, ay, 0, ay + e], [ax, ay + s - e, s, e + 1, 0, ay + s, 0, ay + s - e]]) { const q = g.createLinearGradient(...line); q.addColorStop(0, `rgb(${sea})`); q.addColorStop(1, `rgba(${sea},0)`); g.fillStyle = q; g.fillRect(x, y, w, h); }
    }
    const inside = (x, y) => x > -30 && y > -30 && x < W + 30 && y < H + 30, all = places();
    g.lineJoin = "round";
    if (art && M.show.Bridge) for (const b of art.bridges) bridge(b);
    for (const p of all) {
      if (!shown(p) || plated(p)) continue;
      const [x, y] = px(p); if (!inside(x, y) || makesGoods(p)) continue;
      g.globalAlpha = M.goods && p.type === "Village" ? .3 : 1;
      const r = p.type === "Town" ? 6.5 : p.type === "Castle" ? 4.5 : 2.5;
      g.beginPath(); p.type === "Castle" ? g.rect(x - r, y - r, 2 * r, 2 * r) : g.arc(x, y, r, 0, 7);
      g.lineWidth = p.type === "Village" ? 2 : 4; g.strokeStyle = p.besieged && !M.then ? "#e0402c" : "#14161acc"; g.stroke();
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
    for (const p of all) if (p !== pin && !plated(p) && shown(p) && (p.type === "Town" || (M.z > 1.8 && makesGoods(p)) || (p.type === "Castle" && M.z > 2.2) || M.z > 4)) { const [x, y] = px(p); if (!inside(x, y)) continue; g.font = p.type === "Town" ? "600 13px Segoe UI" : "12px Segoe UI"; text(p.name, x, y - 11, makesGoods(p) ? "#9dffb0" : p.type === "Town" ? "#fff" : "#dfe1e6"); }
    if (M.plates && S.w) { flags(); for (const p of all.filter(p => plated(p) && shown(p)).sort((a, b) => (a.type === "Town") - (b.type === "Town") || b.y - a.y)) plate(p); }
    if (M.then) for (const p of all) if (M.then.changed.has(p.sid)) { const [x, y] = px(p); if (inside(x, y)) ring(x, y, 13, "#fff"); }
    const me = !M.then && S.w?.parties.find(p => p.main);
    if (me) { const [x, y] = px(partyPos(me)); if (!me.in) arrow(x, y, partyAngle(me), "#ffc04d"); ring(x, y, 13, "#ffc04d"); g.font = "600 13px Segoe UI"; g.lineWidth = 3.5; g.strokeStyle = "#111318d9"; text("You", x, y + 29, "#ffc04d"); }
    if (pin) { const [x, y] = px(pin), q = Math.min(1, (performance.now() - (M.pinT || 0)) / 700); ring(x, y, 15 + 60 * (1 - q) ** 2, "#ffd23f"); g.font = "600 15px Segoe UI"; g.lineWidth = 4; g.strokeStyle = "#111318"; if (!plated(pin) || !M.show[pin.type]) text(pin.name, x, y - 23, "#ffd23f"); }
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
    b.hidden = !M.follow || !!M.then; if (b.hidden) return;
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
  /* Going back in time: the towns and castles take the colours of whoever held them on that day. */
  const line = $("#mline"); let play = 0; M.then = null;
  const go = i => {
    const h = HY.data, d = h.days[i], owner = (d, j) => realmAt(d.own[j], h.realms), was = h.days[i - 1], own = new Map(h.forts.map((s, j) => [s, owner(d, j)]));
    const moved = was ? h.forts.map((s, j) => [s, owner(was, j), owner(d, j)]).filter(([, a, b]) => a?.[0] !== b?.[0]) : [];
    M.then = {day: d.day, own, hue: new Map(h.realms.map(r => [r[0], r[2]])), changed: new Set(moved.map(m => m[0]))};
    const gains = new Map(); for (const [s, , b] of moved) { const k = b?.[1] || "No kingdom"; gains.set(k, [...gains.get(k) || [], S.sid.settlements.get(s)?.name || s]); }
    $("#mld").textContent = d.date; $("#mls").value = i;
    $("#mlt").textContent = !was ? "The earliest day known" : `${plural(d.day - was.day, "day")} later: ` + ([...gains].map(([k, t]) => `${k} took ${t.slice(0, 3).join(", ")}${t.length > 3 ? ` and ${t.length - 3} more` : ""}`).join("; ") || "nothing changed hands");
    $("#mlt").title = $("#mlt").textContent; hover(); kick();
  };
  const halt = () => { clearInterval(play); play = 0; if ($("#mlp")) $("#mlp").textContent = "Play"; };
  const leave = () => { halt(); M.then = null; line.hidden = true; $("#mago").setAttribute("aria-pressed", "false"); bar(); kick(); };
  const ages = M.ages = () => {
    if (!cv.isConnected || line.hidden) return; const h = past(), n = h?.days.length;
    if (!h || n < 2) { halt(); M.then = null; line.innerHTML = `<span>${h ? "Only one day is recorded so far. Every save adds one." : HY.error ? esc(HY.error) : "Reading your older saves…"}</span><button data-l="off">Close</button>`; return bar(); }
    const at = M.then ? h.days.findIndex(d => d.day >= M.then.day) : n - 1;
    line.innerHTML = `<button data-l="play" id="mlp">${play ? "Stop" : "Play"}</button><b id="mld"></b><input type="range" id="mls" min="0" max="${n - 1}" step="1" aria-label="Day"><span class="mute" id="mlt"></span><button data-l="off">Close</button>`;
    go(at < 0 ? n - 1 : at); bar();
  };
  if ($("#mago")) $("#mago").onclick = () => { if (!line.hidden) return leave(); line.hidden = false; $("#mago").setAttribute("aria-pressed", "true"); ages(); };
  line.oninput = e => { halt(); go(+e.target.value); };
  line.onclick = e => {
    const l = e.target.dataset.l; if (l === "off") return leave(); if (l !== "play") return; if (play) return halt();
    const end = () => HY.data.days.length - 1; if (+$("#mls").value >= end()) go(0);
    $("#mlp").textContent = "Stop"; play = setInterval(() => { if (!cv.isConnected) return clearInterval(play); const i = +$("#mls").value + 1; if (i > end()) return halt(); go(i); if (i === end()) halt(); }, Math.max(120, Math.min(1100, 30000 / end())));
  };
  const legend = () => { const l = $("#mleg"); $$("#mm a").forEach(a => a.classList.toggle("on", (a.dataset.m === "biome") === biomes())); l.hidden = !art || !biomes(); if (art) l.innerHTML = art.legend.map(([n, c, id]) => `<div class="${hot === id ? "on" : ""}"><span class="sw" style="background:${esc(c)}"></span>${esc(n)}</div>`).join(""); };
  const size = () => { if (!cv.isConnected) return; const old = k; W = cv.clientWidth; H = cv.clientHeight; if (!W || !H) return; const cx = M.w ? M.w / 2 : W / 2, cy = M.h ? M.h / 2 : H / 2; cv.width = W * devicePixelRatio; cv.height = H * devicePixelRatio; k = Math.min(W / (x1 - x0), H / (y1 - y0)); if (!M.fit) { reset(); M.fit = true; } else if (M.w) { const f = k / (M.k || old); M.x = W / 2 - (cx - M.x) * f; M.y = H / 2 - (cy - M.y) * f; } Object.assign(M, {w: W, h: H, k}); draw(); };
  new ResizeObserver(size).observe(cv);
  const at = e => { const b = cv.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top; let best = [...M.hits].reverse().find(h => mx >= h.x && my >= h.y && mx <= h.x + h.w && my <= h.y + h.h)?.p; if (best) return best; best = null; let d = 13; for (const p of [...parties(), ...places().filter(p => shown(p) && !(plated(p) && M.z < 1.7))]) { const [x, y] = px(p.type == null ? partyPos(p) : p), q = Math.hypot(x - mx, y - my); if (q < d) { d = q; best = p; } } return best; };
  const ground = e => {
    if (!art) return null;
    const b = cv.getBoundingClientRect(), i = Math.floor((x0 + (e.clientX - b.left - M.x) / (k * M.z)) / art.world * art.n), j = Math.floor((art.world - y1 + (e.clientY - b.top - M.y) / (k * M.z)) / art.world * art.n);
    if (i < 0 || j < 0 || i >= art.n || j >= art.n) return null;
    const q = j * art.n + i, near = art.near[q];
    return {kind: KIN[near] || near, name: GROUND[near]?.[0] || "Impassable ground", note: art.ids[q] === BLOCKED ? "Too steep or rough here to be crossed" : GROUND[near]?.[1] || ""};
  };
  const about = p => {
    const line = (a, b, item) => `<div class="row sp"><span>${item ? withIcon(item, esc(a)) : esc(a)}</span><b>${esc(b)}</b></div>`;
    if (p.type === "Village") { const v = S.by.villages.get(p.village_type); return v?.makes.length ? v.makes.map(m => line(m.name, `${m.per_day} a day`, m.item)).join("") : `<small class="mute">Its goods are not known</small>`; }
    return !S.w ? `<small class="mute">Open a save to see its garrison</small>` : p.guard ? line("Footmen", num(p.guard.foot)) + line("Archers", num(p.guard.bow)) : `<small class="mute">No garrison</small>`;
  };
  const span = e => {
    if (!art || !M.show.Bridge) return null;
    const b = cv.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top;
    return art.bridges.find(o => { const [x, y] = px(o); return Math.hypot(x - mx, y - my) < Math.max(9, o.len * k * M.z / 2); });
  };
  const course = t => ["east and west", "north-east and south-west", "north and south", "north-west and south-east"][Math.round(t / (Math.PI / 4)) % 4];
  /* The box beside the mouse. Alt turns it into details about the place, or the ground when there is no place. */
  const hover = () => {
    const e = over, p = e && at(e), way = e && !p && span(e), land = e && alt ? ground(e) : null, was = hot;
    hot = land?.kind ?? null; if (hot !== was) { legend(); kick(); }
    cv.style.cursor = p ? "pointer" : "grab"; tip.hidden = !p && !way && !land; if (tip.hidden) return;
    tip.innerHTML = way ? `${way.kind === "wood" ? "Wooden bridge" : "Stone bridge"}<br><small class="mute">Crosses between ${course(way.turn)}</small>` : !p ? `${esc(land.name)}<br><small class="mute">${esc(land.note)}</small>` : p.type == null ? `${esc(partyName(p))}<br><small class="mute">${num(p.troops)} troops</small>` : alt ? `${esc(p.name)}${about(p)}` : `${esc(p.name)}<br><small class="mute">${esc(p.type)}${S.w ? ", " + esc(M.then ? then(p)?.[1] || "no kingdom" : clan(p.clan)?.name || "no owner") : ""}</small>${makesGoods(p) ? `<br><small>${esc(makesGoods(p).name)}, ${makesGoods(p).per_day} a day</small>` : ""}`;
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
  $("#mm").onclick = e => { const m = e.target.dataset.m; if (m) { M.mode = m; legend(); kick(); saveMap(); } };
  $("#mgear").onclick = () => $("#mset") && !$("#drawer").hidden ? closeDrawer() : mapSettings();
  M.redraw = () => { if (cv.isConnected) draw(); };
  M.reset = () => { if (!cv.isConnected) return; if (M.follow) M.lock = false; M.pin = null; reset(); bar(); draw(); };
  const q = $("#mq"), box = $("#mf");
  if (q) {
    q.oninput = () => { const t = q.value.trim().toLowerCase(), hit = t.length < 2 ? [] : S.w.heroes.filter(h => !h.dead && h.name.toLowerCase().includes(t)).sort((a, b) => (b.occupation === "Lord") - (a.occupation === "Lord") || a.name.length - b.name.length).slice(0, 9); box.hidden = t.length < 2; box.innerHTML = hit.map(h => `<a data-follow="hero" data-sid="${esc(h.sid)}"><span class="${stateClass(h)}">${esc(h.name)}</span><small>${esc(clan(h.clan)?.name || words(h.occupation))}, ${esc(h.where || "unknown")}</small></a>`).join("") || `<p class="mute">Nobody alive by that name.</p>`; };
    q.onkeydown = e => { if (e.key === "Enter") $("a", box)?.click(); if (e.key === "Escape") box.hidden = true; };
    box.onclick = () => { box.hidden = true; q.value = ""; };
  }
  legend(); bar();
  mapArt().then(a => { art = a; if (!cv.isConnected) return; $("#mload").hidden = true; legend(); draw(); }).catch(e => { if ($("#mload")) $("#mload").textContent = `The terrain could not be drawn: ${e.message}`; });
};
