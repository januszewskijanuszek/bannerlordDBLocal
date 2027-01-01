"use strict";
/* Earlier days of the open campaign: what changed since the last save, trend lines, and the days the map can go back to. */
const HY = {w: null, data: null, busy: null, stale: false, error: "", days: 0, fief: "", table: false};
/* The record of the open campaign, or null while it is being read. The page is drawn again once it is there. */
function past() {
  if (!S.w) return null;
  if ((HY.w !== S.w || HY.stale) && !HY.busy) {
    const w = S.w; HY.stale = false;
    HY.busy = call("history").then(d => { if (S.w === w) { HY.data = d; HY.error = ""; } }, e => { if (S.w === w) HY.error = e.message; })
      .then(() => { HY.busy = null; if (S.w !== w) return past(); HY.w = w; pastReady(); });
  }
  return HY.data;
}
function pastReady() {
  const r = location.hash.slice(2) || "home";
  if (r === "map") return M.ages?.();
  if (r !== "home" && r !== "chronicle/trends") return;
  if ($("main.old") || HM.drag) return setTimeout(pastReady, 250);              // busy with another change
  renew(r === "home");
}
const pastWait = () => `<p class="mute">${HY.error ? `The history could not be read: ${esc(HY.error)}` : "Reading your older saves of this campaign…"}</p>`;

/* ---- What can be followed over time. v gives the value on a day, or null when it is not known ---- */
const mean = (d, i) => { const f = HY.fief ? [d.fiefs[HY.fief]] : Object.values(d.fiefs), v = f.filter(Boolean).map(x => x[i]).filter(x => x != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
const realmAt = (c, realms) => c == null || c === "0" ? null : realms[c.charCodeAt(0) - 49];
const LINES = {
  gold: ["Gold", d => d.gold], troops: ["Troops in your party", d => d.troops], renown: ["Renown", d => d.renown], influence: ["Influence", d => d.influence], food: ["Food", d => d.food],
  prosperity: ["Prosperity of your fiefs", d => mean(d, 0)], loyalty: ["Loyalty of your fiefs", d => mean(d, 1)],
  lands: ["Fiefs of your kingdom", (d, h) => d.realm ? [...d.own].filter(c => realmAt(c, h.realms)?.[0] === d.realm).length : null],
};
const daysShown = h => { const last = h.days[h.days.length - 1]?.day; return h.days.filter(d => !HY.days || d.day > last - HY.days); };
const points = (h, days, k) => days.map(d => ({d, v: LINES[k][1](d, h)})).filter(p => p.v != null);
const diff = (a, b) => b === a ? `<span class="mute">no change</span>` : `<span class="${b > a ? "good" : "bad"}">${b > a ? "+" : "−"}${num(Math.abs(b - a))}</span>`;
/* Round numbers around the values: the lowest line, the highest, and the step between. */
function scale(vs) {
  let lo = Math.min(...vs), hi = Math.max(...vs); if (lo === hi) { lo = Math.max(0, lo - 1); hi += 1; }
  const raw = (hi - lo) / 3, p = 10 ** Math.floor(Math.log10(raw)), step = Math.max(1, [1, 2, 5, 10].find(m => m * p >= raw) * p);
  return {lo: Math.floor(lo / step) * step, hi: Math.ceil(hi / step) * step, step};
}
/* Places are in percent of the plot, so it can be any size. */
function plot(ps, s, a = ps[0].d.day, b = ps[ps.length - 1].d.day) {
  const x = p => b === a ? 50 : (p.d.day - a) / (b - a) * 100, y = p => 100 - (p.v - s.lo) / (s.hi - s.lo) * 100;
  return {at: ps.map(p => [x(p), y(p)]), svg: `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M${ps.map(p => `${x(p).toFixed(2)} ${y(p).toFixed(2)}`).join("L")}"/></svg>`};
}
const short = v => Math.abs(v) >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e4 ? `${+(v / 1e3).toFixed(1)}K` : num(v);

/* ---- Cards of the overview ---- */
const lastRow = r => { const [kind, sid, name] = r.who, id = S.sid[kind === "hero" ? "heroes" : kind + "s"].get(sid)?.id; return `<p><i class="tone ${r.tone}"></i>${id == null ? esc(name) : link(kind, id, name)} ${esc(r.text)}</p>`; };
function lastCard() {
  const h = past(); if (!h) return pastWait();
  const l = h.last; if (!l) return `<p class="mute">This is the earliest save of this campaign the app knows. Changes appear here after your next save.</p>`;
  const few = l.rows.slice(0, 8), rest = l.rows.slice(8);
  return `<p class="mute">${esc(l.date)}, ${l.days ? plural(l.days, "day") + " earlier" : "the same day"}</p><dl class="kv">${l.values.filter(([, a, b]) => a != null && b != null).map(([k, a, b]) => `<dt>${LINES[k][0].replace(" in your party", "")}</dt><dd>${diff(a, b)}</dd>`).join("")}</dl>
    <div class="since">${few.map(lastRow).join("") || `<p class="mute">Nothing else of note happened.</p>`}${rest.length ? `<details><summary>${num(rest.length)} more</summary>${rest.map(lastRow).join("")}</details>` : ""}</div>`;
}
function trendCard() {
  const h = past(); if (!h) return pastWait();
  const days = h.days.slice(-60); if (days.length < 2) return `<p class="mute">One day is recorded so far. Lines appear once there are more: every save counts, and every day while tracking with the live link.</p>`;
  return `<div class="minis">${["gold", "renown", "troops", "prosperity"].map(k => [k, points(h, days, k)]).filter(([, p]) => p.length > 1).map(([k, p]) => `<span>${LINES[k][0].replace(" in your party", "").replace(" of your fiefs", "")}</span><div class="line">${plot(p, scale(p.map(q => q.v))).svg}</div><b>${short(p[p.length - 1].v)}</b>`).join("")}</div><p class="mute">Since ${esc(days[0].date)}</p><a href="#/chronicle/trends">All trends</a>`;
}

/* ---- Trends ---- */
const CH_TABS = [["chronicle", "Events"], ["chronicle/trends", "Trends"]];
VIEWS["chronicle/trends"] = el => {
  el.innerHTML = head("Chronicle", CH_TABS, "chronicle/trends"); if (!S.w) { el.innerHTML += needSave(); return; }
  const h = past(); if (!h) { el.innerHTML += `<div class="empty">${pastWait()}</div>`; return; }
  const fiefs = [...new Set(h.days.flatMap(d => Object.keys(d.fiefs)))].map(s => [s, S.sid.settlements.get(s)?.name || s]).sort((a, b) => a[1].localeCompare(b[1]));
  if (!fiefs.some(f => f[0] === HY.fief)) HY.fief = "";
  const days = daysShown(h), sets = Object.keys(LINES).map(k => [k, points(h, days, k)]).filter(([, p]) => p.length);
  el.innerHTML += `<div class="row trbar"><span>${[[21, "Last 21 days"], [84, "Last year"], [0, "Everything"]].map(([n, t]) => `<button class="chip ${HY.days === n ? "on" : ""}" aria-pressed="${HY.days === n}" data-days="${n}">${t}</button>`).join("")}</span>${fiefs.length > 1 ? `<select id="trf" aria-label="Fief">${options(fiefs, HY.fief, "All my fiefs, average")}</select>` : ""}<span class="mute" id="trd"></span><button id="trt">${HY.table ? "Show charts" : "Show as table"}</button></div>
    ${HY.table ? `<div id="tra"></div>` : days.length < 2 ? `<div class="empty">${h.days.length < 2 ? "One day is recorded so far." : "Only one day falls in this period."}<br>Every save adds a day, and so does every day while tracking with the live link.</div>` : `<div class="trends">${sets.map(([k, p]) => {
      const s = scale(p.map(q => q.v)), g = plot(p, s), lines = []; for (let v = s.lo; v <= s.hi + s.step / 2; v += s.step) lines.push(v);
      return `<figure class="card" data-line="${k}"><figcaption><span>${LINES[k][0]}</span><b class="big">${num(p[p.length - 1].v)}</b><small>${diff(p[0].v, p[p.length - 1].v)}</small></figcaption><div class="chart">${lines.map(v => `<i class="gl" style="bottom:${(v - s.lo) / (s.hi - s.lo) * 100}%"><small>${short(v)}</small></i>`).join("")}<div class="line">${g.svg}${p.length <= 40 ? g.at.map(([x, y]) => `<i class="pt" style="left:${x}%;top:${y}%"></i>`).join("") : ""}<i class="cur" hidden></i><i class="pt now" hidden></i></div></div><div class="row sp mute"><small>${esc(p[0].d.date)}</small><small>${p.length > 1 ? esc(p[p.length - 1].d.date) : ""}</small></div></figure>`; }).join("")}</div>`}`;
  if (HY.table) table($("#tra"), "trends", {rows: days, sort: "day", search: d => d.date, cols: [{k: "day", t: "Date", r: 0, v: d => -d.day, h: d => esc(d.date)}, ...sets.map(([k]) => ({k, t: LINES[k][0], r: 1, v: d => LINES[k][1](d, h)})), {k: "live", t: "From", v: d => d.live ? "Live link" : "Save"}]});
  el.onclick = e => { const d = e.target.dataset.days; if (d != null) HY.days = +d; else if (e.target.id === "trt") HY.table = !HY.table; else return; renew(); };
  if ($("#trf", el)) $("#trf", el).onchange = e => { HY.fief = e.target.value; renew(); };
  /* One day is picked out in every chart at once. */
  const figs = HY.table ? [] : sets.map(([k, p]) => ({f: $(`[data-line="${k}"]`, el), p})).filter(r => r.f).map(r => ({...r, g: plot(r.p, scale(r.p.map(q => q.v)))}));
  const pick = day => {
    $("#trd", el).textContent = day == null ? "" : days.find(d => d.day === day).date;
    for (const {f, p, g} of figs) {
      const i = day == null ? -1 : p.findIndex(q => q.d.day === day), cur = $(".cur", f), dot = $(".now", f); cur.hidden = dot.hidden = i < 0;
      if (i >= 0) { cur.style.left = dot.style.left = g.at[i][0] + "%"; dot.style.top = g.at[i][1] + "%"; }
      $(".big", f).textContent = day == null ? num(p[p.length - 1].v) : i < 0 ? "–" : num(p[i].v);
      $("figcaption small", f).innerHTML = day == null ? diff(p[0].v, p[p.length - 1].v) : i < 0 ? "" : esc(p[i].d.date);
    }
  };
  el.onpointermove = e => {
    const r = figs.find(r => r.f.contains(e.target)); if (!r) return pick(null);
    const b = $(".line", r.f).getBoundingClientRect(), x = (e.clientX - b.left) / b.width * 100; let best = 0;
    r.g.at.forEach(([q], i) => { if (Math.abs(q - x) < Math.abs(r.g.at[best][0] - x)) best = i; });
    pick(r.p[best].d.day);
  };
  el.onpointerleave = () => pick(null);
};
