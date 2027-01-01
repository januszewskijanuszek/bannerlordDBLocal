"use strict";
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const num = v => v == null || v === "" ? "–" : (+v).toLocaleString("en-US", {maximumFractionDigits: 2});
const words = s => String(s || "").replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, c => c.toUpperCase());
const S = {st: null, w: null, live: null, by: {}, wb: {}};   // static data, opened save, live values, lookups
const VIEWS = {};
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many || one + "s"}`;

async function call(name, args) {
  const r = await window.pywebview.api.call(name, args || {});
  if (r.error) throw new Error(r.error);
  return r.ok;
}
let toastT;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 3500); }
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message); } };

function index(rows) { const m = new Map(); for (const r of rows) m.set(r.id, r); return m; }
const cultureName = id => S.by.cultures?.get(id)?.name || (id ? words(id) : "–");
const itemName = id => S.by.items?.get(id)?.name || words(id);
const hero = id => S.wb.heroes?.get(id), clan = id => S.wb.clans?.get(id), kingdom = id => S.wb.kingdoms?.get(id), sett = id => S.wb.settlements?.get(id);
const link = (kind, id, text) => id == null || text == null ? "–" : `<a data-open="${kind}" data-id="${esc(id)}">${esc(text)}</a>`;
const heroLink = id => hero(id) ? link("hero", id, hero(id).name) : "–";
const settLink = id => sett(id) ? link("settlement", id, sett(id).name) : "–";
const clanLink = id => clan(id) ? link("clan", id, clan(id).name) : "–";
const realm = id => kingdom(id) ? `<span class="sw" style="background:${esc(kingdom(id).color)}"></span>${link("kingdom", id, kingdom(id).name)}` : `<span class="mute">None</span>`;
const rel = v => v == null ? "–" : `<span class="${v > 0 ? "good" : v < 0 ? "bad" : "mute"}">${v > 0 ? "+" : ""}${v}</span>`;
const bar = (label, v, max, text) => `<div class="bar"><span>${esc(label)}</span><i><b style="width:${Math.max(0, Math.min(100, v / max * 100))}%"></b></i><span>${text ?? num(v)}</span></div>`;
const kv = rows => `<dl class="kv">${rows.filter(Boolean).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
const head = (title, tabs, cur) => `<div class="head"><h1>${esc(title)}</h1>${tabs ? `<div class="tabs">${tabs.map(([r, t]) => `<a href="#/${r}" class="${r === cur ? "on" : ""}">${esc(t)}</a>`).join("")}</div>` : ""}</div>`;
const needSave = () => `<div class="empty">Pick a save at the top to see this.</div>`;
const options = (list, cur, any) => (any ? `<option value="">${esc(any)}</option>` : "") + list.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${String(v) === String(cur ?? "") ? " selected" : ""}>${esc(t)}</option>`; }).join("");
const uniq = a => [...new Set(a.filter(x => x != null && x !== ""))];

/* Table: sorting, search, filters. cols: {k, t, r(right), v(row)->sort value, h(row)->html}
   filters: {k, t, o:[[value,label]], f(row,value)}  Remembers its state per id. */
const TS = {};
function table(el, id, {rows, cols, filters = [], open, sort, search = r => r.name, extra = "", height}) {
  const st = TS[id] ||= {sort: sort || cols[0].k, dir: null, q: "", f: {}, n: 150};
  const val = (c, r) => c.v ? c.v(r) : r[c.k];
  el.innerHTML = `<div class="filters"><input type="search" placeholder="Filter by name" aria-label="Filter by name" value="${esc(st.q)}">` +
    filters.map((f, i) => `<select data-f="${i}" aria-label="${esc(f.t)}">${options(f.o, st.f[f.k], f.t)}</select>`).join("") + extra +
    `<span class="n"></span></div><div class="tw" style="max-height:${height || "calc(100vh - 210px)"}"><table><thead></thead><tbody></tbody></table></div>`;
  let shown = [];
  el._table = {give: () => ({rows, cols, filters, open, search, shown}), take: t => ({rows, cols, filters, open, search, shown} = t)};   // for patch()
  const draw = () => {
    const c = cols.find(c => c.k === st.sort) || cols[0];
    const q = st.q.toLowerCase();
    shown = rows.filter(r => (!q || String(search(r) || "").toLowerCase().includes(q)) && filters.every(f => !st.f[f.k] || f.f(r, st.f[f.k])));
    const dir = st.dir ?? (c.r ? -1 : 1);
    shown.sort((a, b) => { const x = val(c, a), y = val(c, b); if (x == null || x === "") return y == null || y === "" ? 0 : 1; if (y == null || y === "") return -1; return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * dir; });
    $("thead", el).innerHTML = `<tr>${cols.map(k => `<th data-k="${k.k}" class="${k.r ? "r " : ""}${k.k === c.k ? "s" : ""}"${k.tip ? ` title="${esc(k.tip)}"` : ""}>${esc(k.t)}${k.k === c.k ? (dir > 0 ? " ↑" : " ↓") : ""}</th>`).join("")}</tr>`;
    $("tbody", el).innerHTML = shown.slice(0, st.n).map((r, i) => `<tr${open ? ` data-i="${i}"` : ""}>${cols.map(k => `<td class="${k.r ? "r" : ""}${k.wrap ? " wrap" : ""}">${k.h ? k.h(r) : k.r ? num(val(k, r)) : esc(val(k, r) ?? "–")}</td>`).join("")}</tr>`).join("") +
      (shown.length > st.n ? `<tr><td colspan="${cols.length}"><button data-more>Show ${Math.min(300, shown.length - st.n)} more</button></td></tr>` : "") ||
      `<tr><td colspan="${cols.length}" class="empty">Nothing matches these filters.</td></tr>`;
    $(".n", el).textContent = `${num(shown.length)} of ${num(rows.length)}`;
  };
  el.oninput = e => { if (e.target.type === "search") { st.q = e.target.value; st.n = 150; draw(); } };
  el.onchange = e => { if (e.target.dataset.f != null) { st.f[filters[e.target.dataset.f].k] = e.target.value; st.n = 150; draw(); } };
  el.onclick = e => {
    const th = e.target.closest("th[data-k]");
    if (th) { const c = cols.find(c => c.k === th.dataset.k); if (st.sort === c.k) st.dir = -(st.dir ?? (c.r ? -1 : 1)); else { st.sort = c.k; st.dir = null; } return draw(); }
    if (e.target.dataset.more != null) { st.n += 300; return draw(); }
    if (e.target.closest("a,button,input")) return;
    const tr = e.target.closest("tr[data-i]");
    if (tr) open(shown[tr.dataset.i], tr);
  };
  draw();
  return {draw, state: st};
}

/* Make the page on screen look like a freshly built one by touching only what differs, so nothing flickers, jumps or loses
   the mouse. Only for live values: the numbers behind the buttons stay valid then, so the old buttons can stay too. */
const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");
function patch(a, b) {
  if (a.nodeType !== 1) { if (a.data !== b.data) a.data = b.data; return; }
  if (a._table && b._table) a._table.take(b._table.give());
  if (a.dataset.hot != null && a.textContent !== b.textContent && !lessMotion.matches) a.animate([{color: "#ffd88a", textShadow: "0 0 12px #dca54c90"}, {}], {duration: 1400, easing: "ease-out"});
  for (const {name, value} of b.attributes) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  for (const {name} of [...a.attributes]) if (!b.hasAttribute(name) && !(name === "open" || (name === "src" && a.dataset.flag))) a.removeAttribute(name);
  if (a.dataset.pic != null) return;                                            // the same picture: leave it be
  const old = [...a.childNodes], now = [...b.childNodes];
  now.forEach((n, i) => { const o = old[i]; if (!o) a.append(n); else if (o.nodeName === n.nodeName && o.id === n.id && o.dataset?.pic === n.dataset?.pic) patch(o, n); else o.replaceWith(n); });
  old.slice(now.length).forEach(n => n.remove());
}

/* The side window. Pages opened from it are kept whole (contents, buttons, scroll position) so Back returns to them. */
const D = {html: null, past: []};
function drawer(html) {
  const b = $("#dbody"), d = $("#drawer");
  if (!d.hidden && html !== D.html) { D.past.push({html: D.html, nodes: [...b.childNodes], onclick: b.onclick, y: d.scrollTop}); D.past = D.past.slice(-50); }
  D.html = html; b.onclick = null; b.replaceChildren(); b.innerHTML = html; d.hidden = false; d.scrollTop = 0; $("#dback").disabled = !D.past.length;
}
function drawerBack() {
  const p = D.past.pop(), b = $("#dbody"); if (!p) return;
  D.html = p.html; b.replaceChildren(...p.nodes); b.onclick = p.onclick; $("#drawer").scrollTop = p.y; fillFlags(); $("#dback").disabled = !D.past.length;
}
function closeDrawer() { $("#drawer").hidden = true; D.past = []; D.html = null; $("#dback").disabled = true; }
/* The side window's width: drag its left edge, or use the arrow keys on it. */
const DW = {want: 400, now: 400};
function drawerWidth(px, keep) {
  if (px) DW.want = Math.round(Math.max(320, Math.min(1000, px)));
  DW.now = Math.max(320, Math.min(DW.want, innerWidth - 420));                 // always leaves room for the page itself
  document.documentElement.style.setProperty("--dw", DW.now + "px");
  if (keep) { clearTimeout(DW.t); DW.t = setTimeout(() => call("drawer_settings", {width: DW.want}).catch(e => toast(e.message)), 300); }
}
addEventListener("resize", () => drawerWidth());
$("#dsize").onpointerdown = e => { e.preventDefault(); const d = e.currentTarget, off = innerWidth - e.clientX - DW.now; const stop = new AbortController(), on = {signal: stop.signal};
  d.classList.add("on"); document.body.classList.add("sizing");
  const end = () => { stop.abort(); d.classList.remove("on"); document.body.classList.remove("sizing"); if (DW.now !== from) drawerWidth(DW.now, true); }, from = DW.now;
  addEventListener("pointermove", m => m.buttons ? drawerWidth(innerWidth - m.clientX - off) : end(), on);
  addEventListener("pointerup", end, on); addEventListener("pointercancel", end, on); };
$("#dsize").ondblclick = () => drawerWidth(400, true);
$("#dsize").onkeydown = e => { const s = {ArrowLeft: 20, ArrowRight: -20}[e.key]; if (s && !e.altKey) { e.preventDefault(); drawerWidth(DW.now + s, true); } };
/* A new save numbers everything afresh: point the links of open and past pages at the same people and places. */
function relinkDrawer(old) {
  const kinds = {hero: "heroes", clan: "clans", kingdom: "kingdoms", settlement: "settlements", party: "parties"}, now = {};
  for (const root of [$("#dbody"), ...D.past.flatMap(p => p.nodes)]) for (const a of root.querySelectorAll ? [...(root.matches("[data-open]") ? [root] : []), ...$$("[data-open]", root)] : []) {
    const k = kinds[a.dataset.open]; if (!k) continue;
    const id = a.dataset.id, was = old[k].get(id.startsWith("live:") ? id : +id);
    const is = was && (now[k] ||= new Map(S.w[k].map(x => [x.sid, x]))).get(was.sid);
    if (is) a.dataset.id = is.id; else a.removeAttribute("data-open");
  }
  for (const root of [$("#dbody"), ...D.past.flatMap(p => p.nodes)]) for (const s of root.querySelectorAll ? [...(root.matches('[data-pic^="hero:"]') ? [root] : []), ...$$('[data-pic^="hero:"]', root)] : []) {
    const was = old.heroes.get(+s.dataset.pic.slice(5)), is = was && S.w.heroes.find(h => h.sid === was.sid);
    s.dataset.pic = is ? picKey("hero", is.id) : "";
  }
}

function ask(title, body, okText, onOk) {
  const d = document.createElement("dialog");
  d.innerHTML = `<h2>${esc(title)}</h2>${body}<div class="row" style="justify-content:flex-end;margin-top:14px"><button data-x>Cancel</button><button class="pri" data-ok>${esc(okText)}</button></div>`;
  document.body.append(d);
  d.addEventListener("close", () => d.remove());
  $("[data-x]", d).onclick = () => d.close();
  $("[data-ok]", d).onclick = guard(async () => { await onOk(d); d.close(); });
  d.showModal();
  $("input,textarea", d)?.focus();
}
const askName = (title, value, fn) => ask(title, `<input type="text" style="width:100%" maxlength="80" value="${esc(value)}" aria-label="Name">`, "Save", d => fn($("input", d).value));
async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); }
  catch { const t = document.createElement("textarea"); t.value = text; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); }
  toast(msg);
}

/* Saved lists (designs, builds, ...): a card with save / load / delete. */
async function savedList(el, kind, {title, load, current, describe, empty}) {
  const rows = await call("list_saved", {kind});
  el.innerHTML = `<div class="card"><h2>${esc(title)}</h2><div class="row" style="margin-bottom:8px"><button data-save class="pri">Save current</button></div>
    <div class="list">${rows.map((r, i) => `<div class="act" data-l="${i}"><b>${esc(r.name)}</b><span><small>${esc(describe ? describe(r) : "")}</small> <button class="ghost" data-del="${i}" title="Delete ${esc(r.name)}">Delete</button></span></div>`).join("") || `<p class="mute">${esc(empty)}</p>`}</div></div>`;
  const again = () => savedList(el, kind, {title, load, current, describe, empty});
  el.onclick = guard(async e => {
    if (e.target.dataset.save != null) {
      const c = current();
      return askName("Save as", c.name || "", async name => { const same = rows.find(r => r.name === name.trim()); await call("save_entry", {kind, entry: {...c, name, id: same?.id}}); toast("Saved"); again(); });
    }
    if (e.target.dataset.del != null) {
      const r = rows[e.target.dataset.del];
      return ask(`Delete “${r.name}”?`, `<p class="mute">This cannot be undone.</p>`, "Delete", async () => { await call("delete_entry", {kind, id: r.id}); again(); });
    }
    const l = e.target.closest("[data-l]");
    if (l) { load(rows[l.dataset.l]); toast(`Loaded ${rows[l.dataset.l].name}`); }
  });
}
