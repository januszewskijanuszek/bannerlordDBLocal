"use strict";
/* Economy > Gold: where the gold comes from and where it goes. The bookkeeping itself is done in bdb/gold.py. */
const GD = {days: 7, path: {in: [], out: []}, by: {in: 3, out: 3}, what: "net"};
const GOLD_COLORS = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"], GOLD_OTHER = "#868c98", GOLD_GAP = "#4b515d";
const goldDate = d => `${["Spring", "Summer", "Autumn", "Winter"][Math.floor(d % 84 / 21)]} ${d % 21 + 1}, ${Math.floor(d / 84)}`;
const goldPeriods = [[1, "Today"], [7, "7 days"], [21, "Season"], [0, "Everything"]];
function goldChanged() { if (location.hash === "#/economy/gold" && !document.activeElement?.closest?.("#view select")) renew(true); }

/* The slices of one side: [{id, name, color, v, open}], and how much is switched off. */
function goldSlices(d, side, rows, gap) {
  const groups = Object.entries(d.groups).filter(([, g]) => g[0] === side), group = new Map(groups.flatMap(([g, [, , kinds]]) => Object.keys(kinds).map(k => [k, g]))), names = new Map(groups.flatMap(([g, [, n, kinds]]) => [[g, n], ...Object.entries(kinds)]));
  const way = k => { const g = group.get(k), own = d.show[k] || "group", all = d.show[g] || "own"; return own === "off" || own === "group" && all === "off" ? "off" : g === `other_${side}` || own === "other" || own === "group" && all === "other" ? "other" : own === "own" ? k : g; };
  const order = groups.map(g => g[0]).filter(g => g !== `other_${side}`), alone = [...group.keys()].filter(k => way(k) === k), color = new Map([...order, ...alone].slice(0, 8).map((id, i) => [id, GOLD_COLORS[i]]));
  const place = k => { const w = way(k); return w === "off" || w === "other" || color.has(w) ? w : "other"; };
  const path = GD.path[side], mine = rows.filter(r => group.has(r[1])), off = mine.filter(r => place(r[1]) === "off"), on = mine.filter(r => place(r[1]) !== "off");
  const sum = rs => rs.reduce((n, r) => n + r[4], 0), pile = key => { const m = new Map(); for (const r of inside) { const k = key(r); (m.get(k) || m.set(k, []).get(k)).push(r); } return [...m]; };
  let inside = on, out = [], level = "top";
  if (path[0]) { inside = inside.filter(r => place(r[1]) === path[0]); level = new Set(inside.map(r => r[1])).size > 1 ? "kinds" : "labels"; }
  if (path[1]) { inside = inside.filter(r => r[1] === path[1]); level = "labels"; }
  if (level === "top") {
    out = pile(r => place(r[1])).map(([id, rs]) => ({id, name: id === "other" ? "Other" : names.get(id), color: id === "other" ? GOLD_OTHER : color.get(id), v: sum(rs), open: true}));
    out.sort((a, b) => (a.id === "other") - (b.id === "other") || GOLD_COLORS.indexOf(a.color) - GOLD_COLORS.indexOf(b.color));
    if (gap) out.push({id: "gap", name: "Not tracked", color: GOLD_GAP, v: gap});
  } else {
    const kinds = level === "kinds", all = pile(r => kinds ? r[1] : r[GD.by[side] - 1] || "Elsewhere").map(([id, rs]) => ({id, name: kinds ? names.get(id) : id, v: sum(rs), open: kinds})).sort((a, b) => b.v - a.v);
    out = all.slice(0, 7).map((s, i) => ({...s, color: GOLD_COLORS[i]})); const rest = all.slice(7);
    if (rest.length) out.push({id: "rest", name: `${num(rest.length)} more`, color: GOLD_OTHER, v: rest.reduce((n, s) => n + s.v, 0), tip: rest.map(s => `${s.name} ${num(s.v)}`).slice(0, 25).join("\n")});
  }
  return {out: out.filter(s => s.v > 0), level, title: path.map(p => p === "other" ? "Other" : names.get(p)), places: level === "labels" && inside.some(r => r[3]), hidden: sum(off), which: uniq(off.map(r => names.get(d.show[r[1]] === "off" ? r[1] : group.get(r[1]))))};
}
function donut(side, s) {
  const total = s.out.reduce((n, x) => n + x.v, 0), p = (a, r) => `${(100 + r * Math.sin(a)).toFixed(2)} ${(100 - r * Math.cos(a)).toFixed(2)}`, name = side === "in" ? "Income" : "Spending", pct = v => v / total * 100 >= 1 || !v ? `${Math.round(v / total * 100)}%` : "<1%"; let at = 0;
  const arcs = s.out.map((x, i) => { const a = at, b = at += x.v / total * Math.PI * 2, big = +(b - a > Math.PI), full = b - a > 6.28; return `<path data-i="${i}" fill="${x.color}" d="${full ? `M100 4A96 96 0 1 1 99.99 4ZM100 38A62 62 0 1 0 100.01 38Z` : `M${p(a, 96)}A96 96 0 ${big} 1 ${p(b, 96)}L${p(b, 62)}A62 62 0 ${big} 0 ${p(a, 62)}Z`}"/>`; }).join("");
  return `<div class="card gside" data-side="${side}"><div class="row sp gtop"><h2>${s.title.length ? `<a data-up="0">${name}</a>${s.title.map((t, i) => ` <span class="mute">›</span> ${i < s.title.length - 1 ? `<a data-up="${i + 1}">${esc(t)}</a>` : esc(t)}`).join("")}` : name}</h2><span class="row">${s.places ? `<span class="tabs"><a data-by="3" class="${GD.by[side] === 3 ? "on" : ""}">By name</a><a data-by="4" class="${GD.by[side] === 4 ? "on" : ""}">By town</a></span>` : ""}${s.title.length ? `<button data-up="${s.title.length - 1}">Back</button>` : ""}</span></div>
    ${total ? `<div class="gbody"><div class="donut"><svg viewBox="0 0 200 200" role="img" aria-label="${name}, ${num(total)} gold">${arcs}</svg><div><b>${short(total)}</b><small>${s.title.length ? esc(s.title[s.title.length - 1]) : name}</small></div></div>
    <div class="glist">${s.out.map((x, i) => `<button data-i="${i}"${x.open ? "" : ` class="flat"`}${x.tip ? ` title="${esc(x.tip)}"` : ""}><i class="sw" style="background:${x.color}"></i><span>${esc(x.name)}</span><b>${pct(x.v)}</b><small>${num(x.v)}</small></button>`).join("")}</div></div>` : `<p class="mute">${side === "in" ? "No income" : "No spending"} in this period.</p>`}
    ${s.hidden ? `<p class="mute ghid">Switched off and not counted: ${num(s.hidden)} gold (${esc(s.which.join(", "))}).</p>` : ""}</div>`;
}
/* Lines over days. sets: [{name, color, ps: [{d: {day, date}, v}]}], all on one scale. */
function goldLines(id, sets) {
  const all = sets.flatMap(s => s.ps), sc = scale([...all.map(p => p.v), 0]), days = all.map(p => p.d.day), a = Math.min(...days), b = Math.max(...days), lines = []; for (let v = sc.lo; v <= sc.hi + sc.step / 2; v += sc.step) lines.push(v);
  return `<div class="chart" id="${id}">${lines.map(v => `<i class="gl${v === 0 ? " zero" : ""}" style="bottom:${(v - sc.lo) / (sc.hi - sc.lo) * 100}%"><small>${short(v)}</small></i>`).join("")}<div class="line">${sets.map(s => `<div style="--accent:${s.color}">${plot(s.ps, sc, a, b).svg}</div>`).join("")}<i class="cur" hidden></i>${sets.map(s => `<i class="pt" style="background:${s.color}" hidden></i>`).join("")}</div></div>`;
}
function goldHover(el, id, sets, say) {
  const box = $("#" + id, el); if (!box) return;
  const all = sets.flatMap(s => s.ps), sc = scale([...all.map(p => p.v), 0]), days = [...new Set(all.map(p => p.d.day))].sort((a, b) => a - b), a = days[0], b = days[days.length - 1], X = d => a === b ? 50 : (d - a) / (b - a) * 100, cur = $(".cur", box), dots = $$(".pt", box);
  const pick = d => {
    cur.hidden = d == null; if (d != null) cur.style.left = X(d) + "%";
    const at = sets.map(s => s.ps.find(p => p.d.day === d)); dots.forEach((o, i) => { o.hidden = !at[i]; if (at[i]) { o.style.left = X(d) + "%"; o.style.top = 100 - (at[i].v - sc.lo) / (sc.hi - sc.lo) * 100 + "%"; } });
    say(d == null ? null : at, d);
  };
  box.onpointermove = e => { const r = $(".line", box).getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 100; pick(days.reduce((p, q) => Math.abs(X(q) - x) < Math.abs(X(p) - x) ? q : p)); };
  box.onpointerleave = () => pick(null); pick(null);
}
const signed = v => `<span class="${v > 0 ? "good" : v < 0 ? "bad" : "mute"}">${v > 0 ? "+" : v < 0 ? "−" : ""}${num(Math.abs(Math.round(v)))}</span>`;

VIEWS["economy/gold"] = async el => {
  el.innerHTML = head("Economy", EC_TABS, "economy/gold"); if (!S.w) { el.innerHTML += needSave(); return; }
  const title = el.innerHTML; el.innerHTML += `<p class="mute">Reading the record of this campaign…</p>`;
  const d = await call("gold"); el.innerHTML = title;
  const sideOf = new Map(Object.values(d.groups).flatMap(([side, , kinds]) => Object.keys(kinds).map(k => [k, side]))), flow = new Map(d.flow);
  const first = Math.min(d.now, ...d.rows.map(r => r[0]), ...d.flow.map(f => f[0]), ...d.gaps.map(g => g[0])), n = GD.days, from = n ? d.now - n + 1 : first;
  const within = (a, b) => ({rows: d.rows.filter(r => r[0] >= a && r[0] <= b), gaps: d.gaps.filter(g => g[0] >= a && g[0] <= b), flow: d.flow.filter(f => f[0] >= a && f[0] <= b)}), now = within(from, d.now), total = (p, side) => p.rows.filter(r => sideOf.get(r[1]) === side && r[4]).reduce((s, r) => s + r[4], 0), add = rs => rs.reduce((s, r) => s + r[1], 0);
  const gap = {in: add(now.gaps.filter(g => g[1] > 0)), out: -add(now.gaps.filter(g => g[1] < 0))}, real = add(now.flow) + add(now.gaps), week = d.flow.filter(f => f[0] > d.now - 7), rate = week.length ? add(week) / week.length : null;
  const st = (a, b, sub) => `<div><small>${a}</small><span class="big">${b}</span>${sub ? `<small class="mute">${sub}</small>` : ""}</div>`;
  const old = S.st.live_outdated, none = d.since == null, note = none || old ? `<div class="card gnote"><b>${none ? "No payments are recorded yet" : "The live link is out of date"}</b><p class="mute">${old ? "Close the game and update the live link on the overview. " : S.st.live_installed ? "Play with the live link switched on in the game launcher. " : "Install the live link on the overview. "}From then on every payment is written down, also while this app is closed.${none && d.gaps.length ? " Until then you only see how your gold changed between saves, as Not tracked." : ""}</p>${old || !S.st.live_installed ? `<button data-link class="pri">Go to the live link</button>` : ""}</div>` : "";
  const profit = now.flow.map(([day, v]) => ({d: {day, date: goldDate(day)}, v})), before = n ? within(from - n, from - 1) : null, comparable = before && (before.rows.length || before.flow.length) && d.since != null;
  /* Running totals of this period and of the one before, side by side. */
  const run = (p, start) => { let sum = 0; const out = [{d: {day: 0}, v: 0}]; for (let i = 0; i < n; i++) { sum += GD.what === "net" ? add(p.flow.filter(f => f[0] === start + i)) : total({rows: p.rows.filter(r => r[0] === start + i)}, GD.what); out.push({d: {day: i + 1}, v: Math.round(sum)}); } return out; };
  const pair = comparable ? [{name: "Before", color: GOLD_OTHER, ps: run(before, from - n)}, {name: "Now", color: GOLD_COLORS[0], ps: run(now, from)}] : [], words = comparable ? Object.entries(d.groups).filter(([g]) => d.show[g] !== "off").map(([g, [side, name, kinds]]) => { const s = p => p.rows.filter(r => r[1] in kinds && d.show[r[1]] !== "off").reduce((t, r) => t + r[4], 0); return {side, name: name === "Other" ? side === "in" ? "Other income" : "Other spending" : name, a: s(before), b: s(now)}; }).filter(w => w.a || w.b).sort((x, y) => Math.abs(y.b - y.a) - Math.abs(x.b - x.a)) : [];
  const slices = {in: goldSlices(d, "in", now.rows, gap.in), out: goldSlices(d, "out", now.rows, gap.out)}, span = n === 1 ? "day" : n === 21 ? "season" : `${n} days`;
  el.innerHTML += `${note}<div class="row trbar"><span>${goldPeriods.map(([k, t]) => `<button class="chip ${n === k ? "on" : ""}" aria-pressed="${n === k}" data-days="${k}">${t}</button>`).join("")}</span><span class="mute">${from === d.now ? goldDate(d.now) : `${goldDate(Math.max(from, first))} to ${goldDate(d.now)}`}</span><button id="gset" title="Choose what is shown" aria-label="Choose what is shown" style="margin-left:auto;padding:6px 9px;display:grid">${$("#mgear svg")?.outerHTML || `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3.1 14H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>`}</button></div>
    <div class="card stats" style="margin-bottom:14px">${st("Gold", num(d.gold))}${st("Change in this period", signed(real))}${rate == null ? "" : st("A day, lately", signed(rate), `average of ${plural(week.length, "day")}`) + (rate >= 0 ? st("In 10 days", num(Math.round(d.gold + rate * 10)), "at this rate") : st("Gold lasts", `${num(Math.floor(d.gold / -rate))} days`, "at this rate"))}</div>
    <div class="gpair">${donut("in", slices.in)}${donut("out", slices.out)}</div>
    ${profit.length > 1 ? `<div class="card" style="margin-top:14px"><div class="row sp"><h2>Profit per day</h2><span id="gpv" class="mute"></span></div>${goldLines("gpl", [{color: GOLD_COLORS[0], ps: profit}])}<div class="row sp mute" style="padding-left:52px"><small>${profit[0].d.date}</small><small>${profit[profit.length - 1].d.date}</small></div><p class="mute" style="margin:8px 0 0">This follows your real gold, so a big purchase is a drop on that day.</p></div>` : ""}
    ${comparable ? `<div class="card" style="margin-top:14px"><div class="row sp"><h2>Compared with the ${span} before</h2><div class="tabs" id="gwhat">${[["net", "Profit"], ["in", "Income"], ["out", "Spending"]].map(([k, t]) => `<a data-what="${k}" class="${GD.what === k ? "on" : ""}">${t}</a>`).join("")}</div></div>
      ${n > 1 ? `<div class="row gkey"><span><i style="background:${GOLD_COLORS[0]}"></i>This ${span}</span><span><i style="background:${GOLD_OTHER}"></i>The ${span} before</span><span id="gcv" class="mute"></span></div>${goldLines("gcl", pair)}<div class="row sp mute" style="padding-left:52px"><small>Start</small><small>Day ${n}</small></div>` : ""}
      <div class="gwords">${words.slice(0, 6).map(w => { const p = w.a ? Math.round((w.b / w.a - 1) * 100) : null, up = w.b > w.a, good = up === (w.side === "in"); return `<p><b>${esc(w.name)}</b> ${w.b === w.a ? `<span class="mute">the same</span>` : p == null ? `<span class="${good ? "good" : "bad"}">new</span>` : !w.b ? `<span class="${good ? "good" : "bad"}">none this time</span>` : `<span class="${good ? "good" : "bad"}">${p > 999 ? "over 10 times" : Math.abs(p) + "%"} ${up ? "higher" : "lower"}</span>`}<small class="mute">${num(w.a)} → ${num(w.b)}</small></p>`; }).join("")}</div></div>` : ""}`;
  goldHover(el, "gpl", [{ps: profit}], at => { $("#gpv", el).innerHTML = at ? `${esc(at[0].d.date)}: <b>${signed(at[0].v)}</b>` : ""; });
  if (comparable && n > 1) goldHover(el, "gcl", pair, (at, day) => { $("#gcv", el).innerHTML = at ? `Day ${day}: <b style="color:var(--text)">${num(at[1].v)}</b> now, ${num(at[0].v)} before` : "Running total from the first day"; });
  const light = (card, i) => { for (const o of $$("[data-i]", card)) o.classList.toggle("dim", i != null && o.dataset.i !== i); };
  el.onpointerover = el.onfocusin = e => { const o = e.target.closest(".gside [data-i]"); for (const c of $$(".gside", el)) light(c, o && c.contains(o) ? o.dataset.i : null); };
  el.onclick = e => {
    const b = e.target.closest("[data-days],[data-up],[data-by],[data-what],[data-i],[data-link],#gset"); if (!b) return;
    if (b.id === "gset") return goldSettings(d); const side = b.closest("[data-side]")?.dataset.side, x = b.dataset;
    if (x.link != null) { HM.link = true; location.hash = "#/home"; setTimeout(() => $("#ll")?.scrollIntoView({block: "center"}), 400); return; }
    if (x.days) GD.days = +x.days; else if (x.what) GD.what = x.what; else if (x.by) GD.by[side] = +x.by; else if (x.up) GD.path[side] = GD.path[side].slice(0, +x.up);
    else { const s = slices[side].out[x.i]; if (!s?.open) return; GD.path[side] = [...GD.path[side], s.id]; GD.by[side] = 3; }
    renew();
  };
};
/* The gear: every kind can have a slice of its own, go into its group or Other, or be left out. */
function goldSettings(d) {
  const pick = (k, cur, own) => `<select data-k="${k}" aria-label="How to show it">${options(own ? [["own", "Own slice"], ["other", "In Other"], ["off", "Off"]] : [["group", "In its group"], ["own", "Own slice"], ["other", "In Other"], ["off", "Off"]], cur)}</select>`, row = (k, t, own) => `<div class="row sp gopt${own ? " top" : ""}"><span>${esc(t)}</span>${pick(k, d.show[k] || (own ? "own" : "group"), own)}</div>`;
  drawer(`<div id="gform"><h1>What the charts show</h1><p class="mute">Anything that is off is left out of the percentages, and the page says how much that is.</p>${[["in", "Income"], ["out", "Spending"]].map(([side, t]) => `<h2 style="margin-top:20px">${t}</h2>${Object.entries(d.groups).filter(([g, v]) => v[0] === side && !g.startsWith("other_")).map(([g, [, n, kinds]]) => row(g, n, true) + Object.entries(kinds).map(([k, n]) => row(k, n)).join("")).join("")}`).join("")}<button id="gres" style="margin-top:18px">Reset</button></div>`);
  const save = guard(async value => { await call("gold_settings", {value}); d.show = value; GD.path = {in: [], out: []}; await renew(); });
  $("#gform").onchange = () => save(Object.fromEntries($$("#gform select").filter(s => s.value !== (s.options.length === 3 ? "own" : "group")).map(s => [s.dataset.k, s.value])));
  $("#gres").onclick = async () => { await save({}); goldSettings(d); };
}
