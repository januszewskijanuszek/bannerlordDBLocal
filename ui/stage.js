"use strict";
/* The forge's 3D view: the weapon put together from the game's own part models, free to turn, with a ruler along its reach.
   Along a weapon z runs from the pommel to the tip and 0 is the hand on the grip, which is where the game measures reach from. */
const F3 = {ruler: true, apart: false, spin: false, models: new Map(), on: [], yaw: 0, roll: 0, zoom: 1, pan: [0, 0], to: null, lo: 0, hi: 1, wide: .1, grow: 0, pull: 0, len: 0, reach: 0, pinned: null, glow: 0, lit: null, run: 0, ticket: 0};
const REST = {yaw: -.28, roll: .3}, FLAT = {yaw: 0, roll: .12}, PULL = {Blade: 1, Guard: .36, Handle: -.3, Pommel: -1};
const calm = matchMedia("(prefers-reduced-motion: reduce)");

function stageOpen(el, pick) {
  if (!F3.cv || F3.gl.isContextLost()) {
    F3.cv = document.createElement("canvas"); F3.models.clear();
    try { Object.assign(F3, glStart(F3.cv)); } catch (e) { F3.cv = null; el.insertAdjacentHTML("beforeend", `<div class="empty">${esc(e.message)}</div>`); }
  }
  F3.el = el; F3.pick = pick; F3.on = []; F3.grow = F3.pull = 0; F3.zoom = 1; F3.pan = [0, 0]; F3.to = null;
  Object.assign(F3, {yaw: -1.1, roll: 1.2}); F3.to = {...(F3.ruler ? FLAT : REST)};
  if (F3.cv) el.prepend(F3.cv, F3.svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"));
  new ResizeObserver((_, o) => el.isConnected ? wake() : o.disconnect()).observe(el);
  el.onpointerdown = e => {
    if (e.button || e.target.closest("button,select")) return;
    let x = e.clientX, y = e.clientY, far = 0; const stop = new AbortController(), on = {signal: stop.signal};
    el.classList.add("held");
    const end = u => { stop.abort(); el.classList.remove("held"); if (far < 5 && u?.type === "pointerup") pickPart(u); };
    addEventListener("pointermove", m => { if (!m.buttons) return end(); const dx = m.clientX - x, dy = m.clientY - y; x = m.clientX; y = m.clientY; far += Math.abs(dx) + Math.abs(dy); if (far >= 5) { F3.to = null; F3.yaw += dx * .008; F3.roll += dy * .01; wake(); } }, on);
    addEventListener("pointerup", end, on); addEventListener("pointercancel", end, on);
  };
  el.addEventListener("wheel", e => { e.preventDefault(); const b = el.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * .0014), e.clientX - b.left - b.width / 2, e.clientY - b.top - b.height / 2); }, {passive: false});
  el.ondblclick = e => { if (!e.target.closest("button,select")) { F3.zoom = 1; F3.pan = [0, 0]; F3.to = {...(F3.ruler ? FLAT : REST)}; wake(); } };
  el.onkeydown = e => {
    if (e.target !== el || e.altKey || e.ctrlKey) return;
    const k = {ArrowLeft: [-.15, 0], ArrowRight: [.15, 0], ArrowUp: [0, -.15], ArrowDown: [0, .15]}[e.key];
    if (k) { e.preventDefault(); F3.to = null; F3.yaw += k[0]; F3.roll += k[1]; wake(); }
    if (/^[-+=]$/.test(e.key)) zoomAt(e.key === "-" ? .8 : 1.25, 0, 0);
  };
  el.onclick = e => {
    const b = e.target.closest("[data-sw]"); if (!b) return;
    const k = b.dataset.sw; F3[k] = !F3[k];
    if (F3[k] && k === "ruler") { F3.apart = false; F3.grow = 0; F3.to = {...FLAT}; }       // straight from the side, so it reads true
    if (F3[k] && k === "apart") { F3.ruler = false; F3.to = {...REST}; }
    for (const s of $$("[data-sw]", el)) s.setAttribute("aria-checked", !!F3[s.dataset.sw]);
    call("forge_settings", {ruler: F3.ruler, spin: F3.spin}).catch(() => {}); wake();
  };
}
function zoomAt(by, x, y) {
  const z = Math.max(.6, Math.min(9, F3.zoom * by)), k = z / F3.zoom; F3.zoom = z;
  F3.pan = z <= 1 ? [0, 0] : [x - (x - F3.pan[0]) * k, y - (y - F3.pan[1]) * k]; wake();
}
const stageGlow = slot => { F3.lit = slot; F3.glow = 1; wake(); };

/* Show a weapon. rows: where the game puts each part; reach: what the ruler measures; pinned: the reach it is compared with */
async function stageWeapon(rows, reach, pinned) {
  const mine = ++F3.ticket; F3.reach = reach; F3.pinned = pinned ?? null;
  if (!F3.cv) return;
  const got = await Promise.all(rows.map(r => partModel(r.id).catch(() => null)));
  if (mine !== F3.ticket) return;
  const fresh = !F3.on.length;
  F3.on = rows.map((r, i) => {
    const was = F3.on.find(o => o.slot === r.slot), m = got[i];
    return {...r, m, z: was?.z ?? r.at, k: was?.k ?? r.along, w: was?.w ?? r.across, off: was?.id === r.id ? was.off : calm.matches ? 0 : PULL[r.slot] * (fresh ? .7 : .35)};
  }).filter(r => r.m);
  const ends = F3.on.flatMap(r => [r.at + r.m.lo[2] * r.along, r.at + r.m.hi[2] * r.along]);
  F3.end = ends.length ? {lo: Math.min(...ends), hi: Math.max(...ends), wide: Math.max(...F3.on.map(r => Math.max(...[0, 1].flatMap(c => [-r.m.lo[c], r.m.hi[c]])) * r.across))} : {lo: 0, hi: 1, wide: .1};
  if (pinned) F3.end.hi = Math.max(F3.end.hi, pinned / 100);                              // room for the mark of a longer pinned weapon
  if (fresh) { Object.assign(F3, F3.end); F3.len = reach; }
  const b = (F3.on.find(r => r.slot === "Blade") || F3.on[0])?.m;                       // the broad side of the blade faces us, its longer side up
  if (b) {
    const flat = b.hi[0] - b.lo[0] < b.hi[1] - b.lo[1] ? 0 : 1, up = 1 - flat, s = -b.lo[up] > b.hi[up] ? -1 : 1, U = [0, 0, 0], W = [0, 0, 0];
    U[up] = s; W[flat] = up === 0 ? s : -s;                                               // tip to the right: right x up = towards us
    F3.base = [[0, 0, 1], U, W];
  }
  wake();
}
async function partModel(id) {
  if (F3.models.has(id)) return F3.models.get(id);
  const job = call("picture_model", {key: "piece:" + id}).then(d => {
    if (!d) return null;
    const free = [], tex = d.textures.map(t => glTexture(F3, t, free)), parts = d.parts.map(partOf), lo = [9, 9, 9], hi = [-9, -9, -9];
    for (const p of parts) { glMesh(F3, p, free); for (const n of p.index) for (let c = 0; c < 3; c++) { const v = p.pos[3 * n + c]; if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; } }
    F3.gl.bindVertexArray(null);
    return {parts: parts.map(p => ({vao: p.vao, n: p.index.length, maps: p.maps, metal: p.metal, dye: p.dye, test: p.test})), tex, lo, hi, free};
  });
  F3.models.set(id, job); job.catch(() => F3.models.delete(id));
  if (F3.models.size > 40) for (const [k, j] of F3.models) if (k !== id && !F3.on.some(o => o.id === k)) { F3.models.delete(k); j.then(m => { if (m && !F3.on.some(o => o.m === m)) m.free.forEach(f => f()); }).catch(() => {}); break; }
  return job;
}

function wake() { if (!F3.run && F3.cv) { F3.last = 0; F3.run = requestAnimationFrame(stageFrame); } }
function stageFrame(t) {
  F3.run = 0;
  if (!F3.cv.isConnected) return;
  const dt = Math.min(.05, F3.last ? (t - F3.last) / 1000 : .016), k = calm.matches ? 1 : 1 - Math.exp(-dt * 7); F3.last = t;
  let busy = F3.spin;
  const ease = (o, n, to, tiny = 1e-4) => { const d = to - o[n]; if (Math.abs(d) < tiny) o[n] = to; else { o[n] += d * k; busy = true; } };
  if (F3.spin) F3.roll += dt * .7;
  if (F3.to) { ease(F3, "yaw", F3.to.yaw, 1e-3); if (!F3.spin) { F3.roll = Math.atan2(Math.sin(F3.roll), Math.cos(F3.roll)); ease(F3, "roll", F3.to.roll, 1e-3); } }
  if (F3.end) for (const n of ["lo", "hi", "wide"]) ease(F3, n, F3.end[n]);
  ease(F3, "len", F3.reach, .05); ease(F3, "grow", F3.ruler ? 1 : 0, .002); ease(F3, "pull", F3.apart ? 1 : 0, .002); ease(F3, "glow", 0, .01);
  for (const r of F3.on) { ease(r, "z", r.at); ease(r, "k", r.along); ease(r, "w", r.across); ease(r, "off", 0, 5e-4); }
  stageDraw();
  if (busy) F3.run = requestAnimationFrame(stageFrame);
}
/* What the eye sees: turns a place along the weapon into a place on screen. drop: pixels straight down from it */
function stageView() {
  const W = F3.el.clientWidth, H = F3.el.clientHeight, long = (F3.hi - F3.lo) * (1 + F3.pull * .55), s = Math.min(W * .84 / long, H * .3 / F3.wide) * F3.zoom, mid = (F3.lo + F3.hi) / 2, near = long * 4;
  const T = matMul(about.y(F3.yaw), matMul(about.x(F3.roll), F3.base)), cx = -F3.pan[0] / s, cy = (F3.pan[1] - H * .05) / s;
  const at = (z, drop = 0) => { const v = z - mid, w = 1 - T[2][2] * v / near; return [W / 2 + (T[0][2] * v - cx) * s / w, H / 2 - (T[1][2] * v - drop / s - cy) * s / w]; };
  return {W, H, s, mid, near, T, cx, cy, at, long};
}
const placeOf = r => r.z + PULL[r.slot] * F3.pull * (F3.hi - F3.lo) * .24 + r.off * (F3.hi - F3.lo) * .5;
function stageDraw() {
  if (!F3.base || !F3.on.length || !F3.el.clientWidth) return;
  const {gl, u} = F3, v = stageView(), px = Math.min(2, devicePixelRatio || 1), w = Math.round(v.W * px), h = Math.round(v.H * px);
  if (F3.cv.width !== w || F3.cv.height !== h) { F3.cv.width = w; F3.cv.height = h; }
  gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND);
  gl.uniformMatrix3fv(u.turn, false, [0, 1, 2].flatMap(c => [0, 1, 2].map(r => v.T[r][c])));
  gl.uniform4f(u.fit, v.cx, v.cy, 2 * v.s / v.W, 2 * v.s / v.H); gl.uniform2f(u.depth, 0, .9 / v.long); gl.uniform1f(u.near, v.near); gl.uniform1f(u.spread, 1.1 / v.long); gl.uniform1f(u.fire, .15);
  gl.uniform3f(u.dyeA, 1, 1, 1); gl.uniform3f(u.dyeB, 1, 1, 1); gl.uniform1i(u.soft, 0);
  for (const r of F3.on) {
    const g = r.slot === F3.lit ? F3.glow * 1.6 : 0;
    gl.uniform3f(u.place, r.w, r.k, placeOf(r) - v.mid); gl.uniform3f(u.glow, g, g * .55, g * .15);
    for (const p of r.m.parts) { glLook(F3, p, r.m.tex, 0); gl.uniform1f(u.cut, p.test ? .4 : 0); gl.bindVertexArray(p.vao); gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_SHORT, 0); }
  }
  gl.bindVertexArray(null);
  F3.svg.innerHTML = F3.grow > .01 ? rulerLines(v) : "";
}
/* The ruler lies beneath the weapon in the same space, so it turns and shortens with it. */
function rulerLines(v) {
  const down = Math.min(v.H * .3, F3.wide * v.s + 22), end = F3.len * F3.grow, f = n => n.toFixed(1), pt = p => p.map(f).join(" "), one = Math.hypot(...[0, 1].map(i => v.at(.01)[i] - v.at(0)[i]));
  const step = [1, 2, 5, 10, 20, 50, 100].find(n => n * one >= 7) || 100, name = [5, 10, 20, 50, 100, 200].find(n => n * one >= 38 && n % step === 0) || 200;
  let ticks = "", text = "";
  for (let n = 0; n <= end + .01; n += step) {
    const big = n % name === 0, a = v.at(n / 100, down);
    ticks += `M${pt(a)}L${pt(v.at(n / 100, down + (big ? 12 : 6)))}`;
    if (big && n) { const p = v.at(n / 100, down + 25); text += `<text x="${f(p[0])}" y="${f(p[1])}">${n}</text>`; }
  }
  const mark = (z, cls) => `<path class="${cls}" d="M${pt(v.at(z / 100, 0))}L${pt(v.at(z / 100, down + 14))}"/>`, say = (z, t, cls, low) => { const p = v.at(z / 100, down + low); return `<text class="${cls}" x="${f(Math.max(50, Math.min(v.W - 50, p[0])))}" y="${f(p[1])}">${t}</text>`; };
  return `<path class="rl" d="M${pt(v.at(0, down))}L${pt(v.at(end / 100, down))}${ticks}"/>${mark(0, "rd")}${mark(end, "rd")}${text}${say(0, "Hand", "", 25)}${F3.pinned && Math.abs(F3.pinned - F3.reach) >= 1 && F3.grow > .9 ? mark(F3.pinned, "rd pl") + say(F3.pinned, `Pinned ${num(F3.pinned)}`, "p", 62) : ""}${say(end, `Reach ${Math.round(end)}`, "r", 45)}`;
}
/* A click takes the part whose middle is nearest along the weapon, or the one right under the pointer. */
function pickPart(e) {
  if (!F3.on.length || !F3.base) return;
  const b = F3.el.getBoundingClientRect(), v = stageView(), x = e.clientX - b.left, y = e.clientY - b.top; let best = null;
  for (const r of F3.on) {
    const z = placeOf(r), [ax, ay] = v.at(z + r.m.lo[2] * r.k), [bx, by] = v.at(z + r.m.hi[2] * r.k), dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l));
    const d = Math.hypot(x - ax - dx * t, y - ay - dy * t), wide = Math.max(...[0, 1].flatMap(c => [-r.m.lo[c], r.m.hi[c]])) * v.s + 8;
    if (d < wide && (!best || l < best.l)) best = {r, l};                                  // of two that overlap, the shorter one: a guard over a grip
  }
  if (best) F3.pick(best.r.slot);
}
