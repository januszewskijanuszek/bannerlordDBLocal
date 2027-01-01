"use strict";
/* Pictures of items and people. The game has no ready-made ones, so each is drawn here once from the game's own 3D model
   (bdb/pictures.py reads it) and kept on disk. A picture's place in the page is <span class="pic" data-pic="item:some_id">;
   lists use a little copy of their own, "icon:item:some_id", which needs far less of the model and is drawn much sooner. */
const PIC = {have: new Map(), old: new Map(), ask: new Set(), draw: [], line: [], shrink: new Map(), rest: [], busy: false, gl: null, used: 0};
const picKey = (kind, id) => `${kind}:${id}`;
const picture = (kind, id, cls = "") => {
  if (id == null || id === "") return "";
  const big = picKey(kind, id), k = kind === "hero" || /\bshow\b/.test(cls) ? big : "icon:" + big, url = PIC.have.get(k) ?? PIC.old.get(k) ?? PIC.have.get("icon:" + big);
  return `<span class="pic ${cls}${url === "" ? " none" : ""}" data-pic="${esc(k)}" aria-hidden="true">${url ? `<img src="${url}" alt="" decoding="sync">` : ""}</span>`;
};
/* An item's name with its small picture in front. html: the name, already escaped */
const withIcon = (id, html) => `<span class="it">${picture("item", id)}<span>${html}</span></span>`;

const picSeen = new IntersectionObserver(rows => {
  for (const r of rows) if (r.isIntersecting) { picSeen.unobserve(r.target); PIC.ask.add(r.target.dataset.pic); }
  if (PIC.ask.size) { clearTimeout(PIC.t); PIC.t = setTimeout(askPictures, 30); }
}, {rootMargin: "120px"});
new MutationObserver(list => {
  for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) for (const s of n.matches(".pic") ? [n] : n.querySelectorAll(".pic")) {
    const k = s.dataset.pic; if (!k) continue;
    if (!PIC.have.has(k)) picSeen.observe(s); else if (!s.firstChild && !s.classList.contains("none")) fillPicture(s, PIC.have.get(k));
  }
}).observe(document.documentElement, {childList: true, subtree: true});

function fillPicture(s, url) {
  s.classList.toggle("none", !url);
  if (!url) return s.replaceChildren();
  if (s.firstChild?.src === url) return;
  const i = new Image(); i.alt = ""; i.decoding = "sync"; i.src = url; s.replaceChildren(i);
}
function setPicture(k, url) {
  PIC.have.set(k, url); PIC.old.delete(k);
  for (const s of $$(`.pic[data-pic="${CSS.escape(k)}"]`)) fillPicture(s, url);
}
async function askPictures() {
  const keys = [...PIC.ask].filter(k => !PIC.have.has(k)).slice(0, 200); for (const k of [...PIC.ask]) if (PIC.have.has(k) || keys.includes(k)) PIC.ask.delete(k);
  if (!keys.length) return;
  const age = PIC.age;
  let got; try { got = await call("pictures", {keys}); } catch { return; }
  if (age !== PIC.age) return;
  for (const k of keys) {
    const p = got[k], todo = !p || p.old;
    if (p?.old && !PIC.old.has(k)) { PIC.old.set(k, p.url); for (const s of spotsOf(k)) fillPicture(s, p.url); }
    if (!todo) { setPicture(k, p.url); if (p.shrink) PIC.shrink.set(p.shrink, p.url); } else if (!PIC.draw.includes(k)) PIC.draw.push(k);
  }
  drawPictures();
  if (PIC.ask.size) askPictures();
}
const spotsOf = k => $$(`.pic[data-pic="${CSS.escape(k)}"]`);
/* What to draw next: a large picture, then icons on screen, then others on this page, and with nothing else to do the rest of the game's items. */
function nextPicture() {
  let best = -1, rank = 0;
  PIC.draw = PIC.draw.filter(k => spotsOf(k).length);                            // gone from the page before its turn came; asked for again when it returns
  for (let i = 0; i < PIC.draw.length && rank < 3; i++) {
    const k = PIC.draw[i], r = !k.startsWith("icon:") ? 3 : rank < 2 && spotsOf(k).some(s => { const b = s.getBoundingClientRect(); return b.height && b.bottom > 0 && b.top < innerHeight; }) ? 2 : 1;
    if (r > rank) { rank = r; best = i; }
  }
  if (best >= 0) return {k: PIC.draw.splice(best, 1)[0]};
  return PIC.rest.length && resting() ? {k: PIC.rest.shift(), spare: true} : null;
}
const resting = () => performance.now() - PIC.used > 800 && !/^#\/(map|smith\/forge)/.test(location.hash);
for (const e of ["pointerdown", "pointermove", "wheel", "keydown", "scroll"]) addEventListener(e, () => PIC.used = performance.now(), {passive: true, capture: true});
async function drawPictures() {
  if (PIC.busy) return;
  PIC.busy = true;
  for (;;) {
    while (PIC.line.length < 3) {                                                // the next models are fetched while one is being drawn
      const n = nextPicture(); if (!n) break;
      if (PIC.have.has(n.k) || PIC.line.some(x => x.k === n.k)) continue;
      PIC.line.push({...n, age: PIC.age, job: call("picture_model", {key: n.k}).catch(e => { console.warn("No picture for", n.k, e); return null; })});
      if (n.spare) break;
    }
    const n = PIC.line.shift(); if (!n) break;
    let url = ""; const m = await n.job;
    try { if (m) url = drawModel(m); } catch (e) { console.warn("No picture for", n.k, e); }
    if (url) call("picture_save", {file: m.file, picture: url}).catch(() => {});
    if (n.age === PIC.age || n.spare) setPicture(n.k, url);
    await new Promise(r => setTimeout(r, n.spare ? 40 : 0));
  }
  PIC.busy = false;
  if (PIC.shrink.size && resting()) for (const [file, url] of [...PIC.shrink].slice(0, 20)) { PIC.shrink.delete(file); shrinkPicture(file, url); }
  if (PIC.rest.length || PIC.shrink.size) { clearTimeout(PIC.later); PIC.later = setTimeout(drawPictures, 400); }
}
/* A little copy of a large picture that is already there. */
async function shrinkPicture(file, url) {
  const i = new Image(); i.src = url; try { await i.decode(); } catch { return; }
  const c = document.createElement("canvas"); c.width = c.height = ICON_SIZE; const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(i, 0, 0, ICON_SIZE, ICON_SIZE);
  call("picture_save", {file, picture: c.toDataURL("image/webp", .9)}).catch(() => {});
}
/* Once the app has settled, draw the icons nobody has looked at yet, so lists open with theirs in place. */
async function drawAhead() {
  try { PIC.rest = await call("pictures_missing"); } catch { return; }
  drawPictures();
}
/* Another save numbers people afresh and has its own crafted weapons. people: everyone in a later save of the same campaign;
   their last pictures stay up until it is known whether they look different now. */
function forgetPictures(people) {
  PIC.age = {}; PIC.draw = [];
  const last = k => PIC.have.get(k) ?? PIC.old.get(k), keep = new Map();
  if (people) {
    for (const h of people) { const was = S.sid.heroes.get(h.sid), url = was && last(picKey("hero", was.id)); if (url) keep.set(picKey("hero", h.id), url); }
    for (const [k, url] of [...PIC.old, ...PIC.have]) if (url && /^(icon:)?(item|piece):/.test(k)) keep.set(k, url);
  }
  PIC.old = keep;
  for (const k of [...PIC.have.keys()]) { const [, kind, id] = k.match(/^(?:icon:)?(\w+):(.*)$/s) || []; if (kind === "hero" || (kind === "item" && !S.by.items?.has(id))) PIC.have.delete(k); }
}

/* ---- drawing ---- */
const PIC_VS = `#version 300 es
in vec3 pos; in vec3 normal; in vec4 tangent; in vec2 uv; in vec4 tone;
uniform mat3 turn; uniform vec3 place; uniform vec4 fit; uniform vec2 depth; uniform float near, spread;
out vec3 vC, vV; out vec3 vN; out vec4 vT; out vec2 vUv; out vec3 vP;
void main() {
  vec3 p = turn * (pos * place.xxy + vec3(0., 0., place.z)); vP = p; vN = turn * normal; vT = vec4(turn * tangent.xyz, tangent.w); vUv = uv; vC = tone.rgb; vV = vec3((fit.xy - p.xy) * spread, 1.);
  float w = near > 0. ? 1. - (p.z - depth.x) / near : 1.;
  gl_Position = vec4((p.xy - fit.xy) * fit.zw, -(p.z - depth.x) * depth.y * w, w);
}`;
const PIC_FS = `#version 300 es
precision highp float;
in vec3 vN; in vec4 vT; in vec2 vUv; in vec3 vP, vC, vV;
uniform sampler2D m0, m1, m2, m3, m4;
uniform vec4 has; uniform float has4; uniform int role; uniform bool metal, dye, soft; uniform float cut, old, fire;
uniform vec3 tint, dyeA, dyeB, glow;
out vec4 color;
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
/* What shiny things reflect: a dark hall with a bright window, two long lamps and, in the forge, the fire below. */
float lamp(float x, float at, float wide, float rough) { float w = wide + rough * rough * .9, q = (x - at) / w; return exp(-q * q) * wide / w; }
vec3 room(vec3 d, float rough) {
  vec3 c = mix(vec3(.07, .065, .06), vec3(.62, .68, .78), smoothstep(-.5 - rough, .7 + rough, d.y));
  float r = .12 + rough * .6, box = smoothstep(-r, r, .42 - abs(dot(d, vec3(.8, -.1, .6)) + .05)) * smoothstep(-r, r, d.y - .3) * smoothstep(-r, r, .92 - d.y);
  c += vec3(3.6, 3.45, 3.2) * box * (1. - rough * .5);
  c += vec3(4.2, 4.1, 3.9) * lamp(dot(d, normalize(vec3(.35, .8, .1))), .12, .07, rough) + vec3(2., 2.5, 3.2) * lamp(d.x, .72, .1, rough);
  c += vec3(1.25, 1.35, 1.5) * lamp(d.x, -.3, .16, rough) * smoothstep(-.9, .2, d.y);
  return c + vec3(1., .5, .2) * fire * smoothstep(-.35 + rough * .3, -1., d.y);
}
void main() {
  vec4 a = texture(m0, vUv);
  if (cut > 0. && !soft && a.a < cut) discard;
  if (soft && (a.a >= cut || a.a < .04)) discard;
  vec3 base = lin(a.rgb) * vC;
  if (role == 1) base = mix(base, lin(texture(m1, vUv).rgb), has.y * old) * pow(tint, vec3(1.2)) * .9;
  else if (role == 2) base = mix(base, base * tint * 1.6, a.a);
  else if (role == 3) { float g = dot(a.rgb, vec3(.333)); base = pow(tint, vec3(1.65)) * mix(.2, 1.35, g); }
  else if (dye) { vec2 d = texture(m1, vUv).rg; base *= mix(mix(vec3(1.), lin(dyeA), d.r), lin(dyeB), d.g); }   // where each colour goes; the rest keeps its own
  vec3 N = normalize(vN);
  if (has.z > 0.) {
    vec2 b = texture(m2, vUv).rg * 2. - 1.;
    if (role == 1) b = mix(b, texture(m3, vUv).rg * 2. - 1., has.w * old);
    vec3 T = normalize(vT.xyz - N * dot(N, vT.xyz)), B = cross(N, T) * vT.w;
    N = normalize(T * b.x + B * b.y + N * sqrt(max(.05, 1. - dot(b, b))));
  }
  if (N.z < 0. && !gl_FrontFacing) N = -N;
  vec3 s = has4 > 0. ? texture(m4, vUv).rgb : vec3(role == 3 ? .25 : .2, .35, 1.);
  float rough = clamp(1. - s.g, .12, 1.), ao = mix(1., s.b, .85), metalness = metal ? s.r : 0.;
  if (role == 1) rough = clamp(rough, .42, .8);
  vec3 F0 = mix(vec3(metal ? .04 : .02 + s.r * .08), base, metalness), D = base * (1. - metalness), V = normalize(vV);
  float nv = max(dot(N, V), .05);
  vec3 L[3]; L[0] = normalize(vec3(-.55, .62, .75)); L[1] = normalize(vec3(.85, .1, .55)); L[2] = normalize(vec3(.35, .55, -.8));
  vec3 P[3]; P[0] = vec3(2.7, 2.55, 2.35); P[1] = vec3(.62, .7, .85); P[2] = vec3(1.5, 1.5, 1.6);
  vec3 c = D * mix(vec3(.26, .24, .23), vec3(.58, .61, .68), N.y * .5 + .5) * ao;
  float a2 = rough * rough * rough * rough;
  for (int i = 0; i < 3; i++) {
    float nl = dot(N, L[i]), wrap = role == 1 ? .25 : 0., d = max(0., (nl + wrap) / (1. + wrap)); nl = max(nl, 0.);
    vec3 H = normalize(L[i] + V); float nh = max(dot(N, H), 0.), q = nh * nh * (a2 - 1.) + 1.;
    float k = rough * rough * .5 + .001, g = 1. / ((nl * (1. - k) + k) * (nv * (1. - k) + k) * 4.);
    vec3 F = F0 + (1. - F0) * pow(1. - max(dot(H, V), 0.), 5.);
    c += (D * d / 1.9 * mix(vec3(1.), vec3(1.06, .97, .93), role == 1 ? 1. - d : 0.) + min(F * a2 / (3.14 * q * q) * g, vec3(4.)) * nl * .8) * P[i] * mix(1., ao, .5);
  }
  vec3 F = F0 + (max(vec3(1. - rough), F0) - F0) * pow(1. - nv, 5.);
  c += F * room(reflect(-V, N), rough) * ao * mix(.35, 1.5, metalness);
  c += glow * pow(1. - nv, 1.6);
  c = mix(vec3(dot(c, vec3(.3, .59, .11))), c, .95); c = c * (2.1 * c + .2) / (c * (2.05 * c + .75) + .3);
  float al = soft ? a.a / max(cut, .01) : 1.;
  color = vec4(pow(clamp(c, 0., 1.), vec3(1. / 2.2)) * al, al);
}`;
const PIC_SIZE = 1024, ICON_SIZE = 144;                 // large enough for the biggest icon on a sharp screen
function picContext() {
  if (PIC.gl && !PIC.gl.isContextLost()) return PIC.gl;
  const c = document.createElement("canvas"); c.width = c.height = PIC_SIZE;
  Object.assign(PIC, glStart(c));
  return PIC.gl;
}
/* A canvas made ready for drawing models: {gl, u: its settings, formats, aniso} */
function glStart(c) {
  const x = {}, gl = c.getContext("webgl2", {alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true});
  if (!gl) throw new Error("3D drawing is not available");
  const s3 = gl.getExtension("WEBGL_compressed_texture_s3tc"), bp = gl.getExtension("EXT_texture_compression_bptc"), rg = gl.getExtension("EXT_texture_compression_rgtc");
  x.formats = {DXT1: s3?.COMPRESSED_RGBA_S3TC_DXT1_EXT, DXT3: s3?.COMPRESSED_RGBA_S3TC_DXT3_EXT, DXT5: s3?.COMPRESSED_RGBA_S3TC_DXT5_EXT, BC7: bp?.COMPRESSED_RGBA_BPTC_UNORM_EXT, BC4: rg?.COMPRESSED_RED_RGTC1_EXT, BC5: rg?.COMPRESSED_RED_GREEN_RGTC2_EXT};
  x.aniso = gl.getExtension("EXT_texture_filter_anisotropic");
  const p = gl.createProgram();
  for (const [t, src] of [[gl.VERTEX_SHADER, PIC_VS], [gl.FRAGMENT_SHADER, PIC_FS]]) {
    const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  ["pos", "normal", "tangent", "uv", "tone"].forEach((n, i) => gl.bindAttribLocation(p, i, n));
  gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  gl.useProgram(p); x.u = new Proxy({}, {get: (o, n) => o[n] ??= gl.getUniformLocation(p, n)});
  for (let i = 0; i < 5; i++) gl.uniform1i(x.u["m" + i], i);
  gl.uniform3f(x.u.place, 1, 1, 0); gl.vertexAttrib4f(4, 1, 1, 1, 1); x.gl = gl;
  return x;
}
const bytesOf = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const floatsOf = s => new Float32Array(bytesOf(s).buffer);
const rgbOf = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16) / 255);
const matMul = (a, b) => a.map(r => [0, 1, 2].map(j => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
const about = {x: a => [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]], y: a => [[Math.cos(a), 0, Math.sin(a)], [0, 1, 0], [-Math.sin(a), 0, Math.cos(a)]], z: a => [[Math.cos(a), -Math.sin(a), 0], [Math.sin(a), Math.cos(a), 0], [0, 0, 1]]};
const FACING = [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], SIDEWAYS = [[0, 1, 0], [0, 0, 1], [1, 0, 0]];   // models look along +y, z is up

/* From which side a kind of item is shown. size: its extent along x, y, z */
const LONG = /OneHanded|TwoHanded|Polearm|Thrown|Bow$|Crossbow|Arrows|Bolts|Bullets|Pistol|Musket|Sling$|Banner|PieceBlade|PieceHandle/;
function poseOf(kind, size) {
  const turn = (m, yaw, pitch, roll = 0) => matMul(about.z(roll), matMul(about.x(pitch), matMul(about.y(yaw), m)));
  if (kind === "Banner") return turn(size[0] >= size[1] ? FACING : SIDEWAYS, .2, 0);
  if (LONG.test(kind)) {                               // the longest side up, the flattest side towards us, then tilted
    const by = [0, 1, 2].sort((a, b) => size[b] - size[a]), up = size[2] > .6 * size[by[0]] ? 2 : by[0], to = by[2] === up ? by[1] : by[2], m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    m[1][up] = 1; m[2][to] = 1; const r = 3 - up - to; m[0][r] = (up + 1) % 3 === to ? 1 : -1;
    return turn(m, kind === "Bow" ? 0 : .25, 0, -Math.PI / 4);
  }
  if (kind === "Horse" || kind === "HorseHarness") return turn(SIDEWAYS, .45, .12);
  if (kind === "Shield") return size[2] < Math.min(size[0], size[1]) ? turn([[1, 0, 0], [0, 1, 0], [0, 0, 1]], .35, .1) : turn(size[0] >= size[1] ? FACING : SIDEWAYS, .35, .08);
  if (kind === "Goods" || kind === "Animal") return turn(FACING, .6, .35);
  if (kind === "HandArmor") return turn([[0, -1, 0], [1, 0, 0], [0, 0, 1]], .3, 0, -.5);
  return turn(FACING, kind === "person" ? .22 : .4, kind === "person" ? 0 : .12);
}
/* Gloves and shoes are modelled on a body with arms and legs apart: show one glove, and shoes side by side. */
function pairUp(kind, parts) {
  for (const p of parts) {
    const x = p.pos;
    if (kind === "HandArmor") p.index = p.index.filter((v, i) => { const t = i - i % 3; return x[3 * p.index[t]] > 0; });
    if (kind === "LegArmor") p.near = [...x.filter((v, i) => i % 3 === 0 && v > 0)].reduce((a, v) => Math.min(a, v), 9);
  }
  if (kind !== "LegArmor") return;
  const gap = Math.min(...parts.map(p => p.near)) - .025;
  if (gap > 0 && gap < 1) for (const p of parts) for (let i = 0; i < p.pos.length; i += 3) p.pos[i] -= Math.sign(p.pos[i]) * gap;
}
/* Hair, beards and brows are modelled on the plain head; move them along with the skin beneath. */
function followSkin(p, skin, reach) {
  const {rest, pos} = skin, n = rest.length / 3;
  for (let i = 0; i < p.length; i += 3) {
    const best = [9, 9, 9], at = [0, 0, 0];
    for (let j = 0; j < n; j++) {
      const x = rest[3 * j] - p[i], y = rest[3 * j + 1] - p[i + 1], z = rest[3 * j + 2] - p[i + 2], d = x * x + y * y + z * z;
      if (d < best[2]) { let k = 2; while (k && best[k - 1] > d) { best[k] = best[k - 1]; at[k] = at[k - 1]; k--; } best[k] = d; at[k] = j; }
    }
    const w = best.map(d => 1 / (d + 1e-6)), sum = w[0] + w[1] + w[2], fade = Math.max(0, 1 - Math.sqrt(best[0]) / reach);
    for (let c = 0; c < 3; c++) p[i + c] += fade * (w[0] * (pos[3 * at[0] + c] - rest[3 * at[0] + c]) + w[1] * (pos[3 * at[1] + c] - rest[3 * at[1] + c]) + w[2] * (pos[3 * at[2] + c] - rest[3 * at[2] + c])) / sum;
  }
}

const partOf = p => ({...p, pos: floatsOf(p.pos), normal: floatsOf(p.normal), tangent: floatsOf(p.tangent), uv: floatsOf(p.uv), tone: p.tinted && p.color ? bytesOf(p.color) : null, index: new Uint16Array(bytesOf(p.index).buffer), rest: p.rest && floatsOf(p.rest)});
/* Put a texture, or a model part, on the graphics card. free: gets what to call to take it off again. */
function glTexture({gl, formats, aniso}, t, free) {
  const x = gl.createTexture(), d = bytesOf(t.data), f = formats[t.format]; free.push(() => gl.deleteTexture(x));
  gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, x);
  t.levels.forEach(([w, h, o, n], i) => {
    const s = d.subarray(o, o + n);
    if (f) gl.compressedTexImage2D(gl.TEXTURE_2D, i, f, w, h, 0, s);
    else if (t.format === "R8G8B8A8_UNORM") gl.texImage2D(gl.TEXTURE_2D, i, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, s);
    else if (t.format === "R8_UNORM") { gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, i, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, s); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); }
    else throw new Error("Unsupported texture " + t.format);
  });
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, t.levels.length - 1);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  if (aniso) gl.texParameteri(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  return x;
}
function glMesh({gl}, p, free) {
  p.vao = gl.createVertexArray(); gl.bindVertexArray(p.vao); free.push(() => gl.deleteVertexArray(p.vao));
  [[p.pos, 3], [p.normal, 3], [p.tangent, 4], [p.uv, 2]].forEach(([d, n], i) => { const x = gl.createBuffer(); free.push(() => gl.deleteBuffer(x)); gl.bindBuffer(gl.ARRAY_BUFFER, x); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 0, 0); });
  if (p.tone?.length === p.pos.length / 3 * 4) { const x = gl.createBuffer(); free.push(() => gl.deleteBuffer(x)); gl.bindBuffer(gl.ARRAY_BUFFER, x); gl.bufferData(gl.ARRAY_BUFFER, p.tone, gl.STATIC_DRAW); gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, true, 0, 0); }
  const x = gl.createBuffer(); free.push(() => gl.deleteBuffer(x)); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, x); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, p.index, gl.STATIC_DRAW);
}
function glLook({gl, u}, p, tex, role) {
  const on = i => p.maps[i] != null;
  for (let i = 0; i < 5; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, on(i) ? tex[p.maps[i]] : null); }
  gl.uniform4f(u.has, +on(0), +on(1), +on(2), +on(3)); gl.uniform1f(u.has4, +on(4)); gl.uniform1i(u.role, role); gl.uniform1i(u.metal, +p.metal); gl.uniform1i(u.dye, +(p.dye && on(1)));
}

function drawModel(m) {
  const gl = picContext(), u = PIC.u, person = m.view === "person", free = [];
  const parts = m.parts.map(partOf);
  const skin = parts.find(p => p.role === "skin");
  for (const p of parts) {
    if (p.at || p.along !== undefined && (p.along !== 1 || p.across !== 1)) for (let i = 0; i < p.pos.length; i += 3) { p.pos[i] *= p.across; p.pos[i + 1] *= p.across; p.pos[i + 2] = p.pos[i + 2] * p.along + p.at; }
    if (p.flip) for (let i = 0; i < p.pos.length; i += 3) { p.pos[i] *= -1; p.normal[i] *= -1; }
    if (skin && /hair|beard|brow/.test(p.role)) followSkin(p.pos, skin, p.role === "hair" ? .12 : .06);
  }
  if (!person) pairUp(m.view, parts);
  const lo = [9e9, 9e9, 9e9], hi = [-9e9, -9e9, -9e9];
  for (const p of parts) for (const n of p.index) for (let c = 0; c < 3; c++) { const v = p.pos[3 * n + c]; if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; }
  const T = poseOf(m.view, hi.map((v, i) => v - lo[i]));
  const a = [9e9, 9e9, 9e9], b = [-9e9, -9e9, -9e9];
  for (const p of person ? [skin || parts[0]] : parts) for (const n of new Set(p.index)) for (let r = 0, i = 3 * n; r < 3; r++) {
    const v = T[r][0] * p.pos[i] + T[r][1] * p.pos[i + 1] + T[r][2] * p.pos[i + 2]; if (v < a[r]) a[r] = v; if (v > b[r]) b[r] = v;
  }
  let cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, k = 1.9 / Math.max(b[0] - a[0], b[1] - a[1], 1e-6), cz = (a[2] + b[2]) / 2, deep = Math.max(b[2] - a[2], .01);
  const thin = m.view === "Polearm" && hi[2] - lo[2] > 1.3;
  if (thin) { k *= 1.7; cx = b[0] - .95 / k; cy = b[1] - .95 / k; }          // long shafts: the business end
  if (person) { cy = b[1] - .19; k = 2 / .52; deep = 2; }
  const size = m.small ? ICON_SIZE : person ? 480 : 400, full = m.small ? 2 * size : PIC_SIZE;
  gl.viewport(0, 0, full, full); gl.clearColor(0, 0, 0, 0); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE);
  gl.uniformMatrix3fv(u.turn, false, [0, 1, 2].flatMap(c => [0, 1, 2].map(r => T[r][c])));
  gl.uniform4f(u.fit, cx, cy, k, k); gl.uniform2f(u.depth, cz, .9 / deep); gl.uniform1f(u.near, person ? 1.8 : 0); gl.uniform1f(u.spread, person ? 0 : k * .4);
  gl.uniform3fv(u.dyeA, rgbOf(m.dyes[0])); gl.uniform3fv(u.dyeB, rgbOf(m.dyes[1]));
  const tex = m.textures.map(t => glTexture(PIC, t, free));
  const show = (p, soft) => {
    const strands = /hair|beard|brow/.test(p.role);
    glLook(PIC, p, tex, p.role === "skin" || p.role === "body" ? 1 : p.role === "eyes" ? 2 : strands ? 3 : 0);
    gl.uniform1i(u.soft, +soft); gl.uniform1f(u.cut, strands ? .6 : p.test ? .4 : 0); gl.uniform1f(u.old, p.old || 0); gl.uniform3fv(u.tint, p.tint || [1, 1, 1]);
    if (p.role === "brow" || p.role === "beard") { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -4); }
    else if (p.role === "body") { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(0, 60000); }          // skin stays under the clothes
    else gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindVertexArray(p.vao); gl.drawElements(gl.TRIANGLES, p.index.length, gl.UNSIGNED_SHORT, 0);
  };
  parts.forEach(p => glMesh(PIC, p, free)); gl.disable(gl.BLEND);
  for (const p of parts) show(p, false);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
  for (const p of parts) if (/hair|beard|brow/.test(p.role)) show(p, true);
  gl.bindVertexArray(null); free.forEach(f => f());
  const half = document.createElement("canvas"), c = document.createElement("canvas");
  half.width = half.height = size * 2; c.width = c.height = size;
  let g = half.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(gl.canvas, 0, PIC_SIZE - full, full, full, 0, 0, size * 2, size * 2);
  g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(half, 0, 0, size, size);
  return c.toDataURL("image/webp", .9);
}
