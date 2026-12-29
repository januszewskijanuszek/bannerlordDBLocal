"use strict";
/* Market prices: the save's supply and demand put through the game's own price model, before trade penalties. */
const TRADE_TABS = [["trade", "Workshops"], ["trade/goods", "Goods"]];
const basePrice = cat => (S.catPrice ||= (() => { const m = {}; for (const i of S.st.items) if (i.category && (i.type === "Goods" || i.type === "Horse" || i.type === "Animal") && i.value > 0 && !(i.category in m)) m[i.category] = i.value; return m; })())[cat] || 0;
const priceIn = (town, cat) => { const m = town.market?.[cat]; return m && m[0] != null && basePrice(cat) ? basePrice(cat) * m[0] : null; };
const catOf = id => S.by.items.get(id)?.category || id;
const goodName = cat => S.st.items.find(i => i.category === cat && i.type === "Goods")?.name || words(cat);
function workshopRows() {
  const out = [];
  for (const t of S.w.settlements.filter(s => s.type === "Town")) {
    const made = {};
    for (const v of S.w.settlements.filter(s => s.bound === t.id && s.type === "Village")) for (const m of S.by.villages.get(v.village_type)?.makes || []) { const c = catOf(m.item); made[c] = (made[c] || 0) + m.per_day; }
    for (const w of S.st.workshops.filter(w => !w.hidden)) {
      let profit = 0, known = false, local = 0; const needs = [];
      for (const p of w.productions) {
        const cost = p.inputs.reduce((n, [c, k]) => n + (priceIn(t, c) ?? NaN) * k, 0), gain = p.outputs.reduce((n, [c, k]) => n + (priceIn(t, c) ?? NaN) * k, 0);
        if (Number.isFinite(gain - cost)) { known = true; profit += Math.max(0, gain - cost) * p.speed; }
        for (const [c] of p.inputs) if (!needs.includes(c)) { needs.push(c); local += made[c] || 0; }
      }
      out.push({id: t.id + w.id, name: w.name, town: t, w, profit: known ? Math.round(profit) : null, local, needs});
    }
  }
  return out;
}
VIEWS.trade = el => {
  el.innerHTML = head("Trade", TRADE_TABS, "trade");
  if (!S.w) { el.innerHTML += needSave(); return; }
  el.innerHTML += `<p class="mute">Daily margin at today's prices in your save, before wages and the game's market slowdown. Use it to rank towns, not as a promise of income.</p><div id="ws"></div>`;
  table($("#ws"), "ws", {rows: workshopRows(), sort: "profit", search: r => r.name + " " + r.town.name, filters: [{k: "w", t: "All workshops", o: S.st.workshops.filter(w => !w.hidden).map(w => [w.id, w.name]), f: (r, v) => r.w.id === v}, {k: "k", t: "All kingdoms", o: S.w.kingdoms.filter(k => !k.eliminated).map(k => [k.id, k.name]), f: (r, v) => r.town.kingdom == v}, {k: "l", t: "Any supply", o: [["y", "Villages supply the input"]], f: r => r.local > 0}], height: "calc(100vh - 250px)",
    cols: [{k: "name", t: "Workshop"}, {k: "town", t: "Town", v: r => r.town.name, h: r => settLink(r.town.id)}, {k: "k", t: "Kingdom", v: r => kingdom(r.town.kingdom)?.name, h: r => realm(r.town.kingdom)}, {k: "profit", t: "Daily margin", r: 1}, {k: "local", t: "Village input / day", r: 1}, {k: "needs", t: "Uses", v: r => r.needs.map(goodName).join(", ")}, {k: "pros", t: "Prosperity", r: 1, v: r => r.town.prosperity}],
    open: r => drawer(`<h1>${esc(r.name)}</h1><p class="mute">${esc(r.town.name)}</p><p>${esc(r.w.text)}</p>${r.w.productions.map(p => `<h3>${p.speed} runs a day</h3>${kv([...p.inputs.map(([c, n]) => [`Uses ${n} ${goodName(c)}`, num(Math.round(priceIn(r.town, c)))]), ...p.outputs.map(([c, n]) => [`Makes ${n} ${goodName(c)}`, priceIn(r.town, c) ? num(Math.round(priceIn(r.town, c))) : "varies"])])}`).join("")}`)});
};
VIEWS["trade/goods"] = el => {
  el.innerHTML = head("Trade", TRADE_TABS, "trade/goods");
  if (!S.w) { el.innerHTML += needSave(); return; }
  const towns = S.w.settlements.filter(s => s.type === "Town"), rows = [];
  for (const cat of Object.keys(basePrice("") || S.catPrice)) {
    const p = towns.map(t => ({t, p: priceIn(t, cat), n: t.market?.[cat]?.[1] || 0})).filter(x => x.p != null);
    if (!p.length || !p.some(x => x.n)) continue;
    const buy = p.filter(x => x.n > 0).sort((a, b) => a.p - b.p)[0], sell = [...p].sort((a, b) => b.p - a.p)[0];
    rows.push({id: cat, name: goodName(cat), base: basePrice(cat), buy, sell, spread: Math.round(sell.p - buy.p), ratio: Math.round((sell.p / buy.p - 1) * 100), dist: Math.hypot(sell.t.x - buy.t.x, sell.t.y - buy.t.y), all: p});
  }
  el.innerHTML += `<p class="mute">Prices in every town in your save. Click a good to see all towns.</p><div id="gd"></div>`;
  table($("#gd"), "goods", {rows, sort: "spread", height: "calc(100vh - 250px)", cols: [{k: "name", t: "Good"}, {k: "base", t: "Base price", r: 1}, {k: "b", t: "Cheapest in", v: r => r.buy.t.name, h: r => settLink(r.buy.t.id)}, {k: "bp", t: "Price", r: 1, v: r => Math.round(r.buy.p)}, {k: "bn", t: "In stock", r: 1, v: r => r.buy.n}, {k: "s", t: "Dearest in", v: r => r.sell.t.name, h: r => settLink(r.sell.t.id)}, {k: "sp", t: "Price", r: 1, v: r => Math.round(r.sell.p)}, {k: "spread", t: "Difference", r: 1}, {k: "dist", t: "Distance", r: 1, v: r => Math.round(r.dist)}],
    open: r => drawer(`<h1>${esc(r.name)}</h1><p class="mute">Base price ${num(r.base)}</p>${[...r.all].sort((a, b) => a.p - b.p).map(x => `<div class="row sp"><span>${settLink(x.t.id)}</span><span class="num">${num(Math.round(x.p))} <small class="mute">${num(x.n)} in stock</small></span></div>`).join("")}`)});
};
const P = {on: new Set(), q: "", name: "", lean: ""};
VIEWS.politics = el => {
  const mine = S.w && kingdom(S.w.summary.kingdom), act = new Set(mine?.policies || []);
  el.innerHTML = head("Kingdom policies") + `<div class="three"><div><div class="filters"><input type="search" id="pq" placeholder="Search effects, e.g. loyalty" value="${esc(P.q)}" aria-label="Search effects"><select id="pl" aria-label="Ideology">${options(["authoritarian", "oligarchic", "egalitarian"].map(x => [x, words(x)]), P.lean, "All ideologies")}</select>${mine ? `<button id="pm">Select ${esc(mine.name)}'s policies</button>` : ""}<button id="pc">Clear selection</button></div><div class="grid" id="pg"></div></div><div><div class="card" id="ps"></div><div id="pv" style="margin-top:14px"></div></div></div>`;
  const draw = () => {
    const q = P.q.toLowerCase();
    $("#pg").innerHTML = S.st.policies.filter(p => (!q || (p.name + p.text + p.effects.join(" ")).toLowerCase().includes(q)) && (!P.lean || p[P.lean] > 0)).map(p => `<div class="slot ${P.on.has(p.id) ? "on" : ""}" data-p="${esc(p.id)}" style="margin:0"><div class="row sp"><b>${esc(p.name)}</b>${act.has(p.id) ? `<small class="good">Active</small>` : ""}</div>${p.effects.map(x => `<small style="display:block;margin-top:4px">${esc(x)}</small>`).join("")}</div>`).join("") || `<div class="empty">No policy matches.</div>`;
    const on = S.st.policies.filter(p => P.on.has(p.id));
    $("#ps").innerHTML = `<h2>${plural(on.length, "policy", "policies")} selected</h2>${["authoritarian", "oligarchic", "egalitarian"].map(k => bar(words(k), on.reduce((n, p) => n + p[k], 0), 10, num(Math.round(on.reduce((n, p) => n + p[k], 0) * 100) / 100))).join("")}${on.map(p => `<h3>${esc(p.name)}</h3>${p.effects.map(x => `<small style="display:block">${esc(x)}</small>`).join("")}`).join("")}`;
  };
  draw();
  $("#pq").oninput = e => { P.q = e.target.value; draw(); };
  $("#pl").onchange = e => { P.lean = e.target.value; draw(); };
  el.onclick = e => { const p = e.target.closest("[data-p]"); if (p) P.on.has(p.dataset.p) ? P.on.delete(p.dataset.p) : P.on.add(p.dataset.p); else if (e.target.id === "pm") P.on = new Set(act); else if (e.target.id === "pc") P.on.clear(); else return; draw(); };
  savedList($("#pv"), "policies", {title: "My policy sets", empty: "Save a selection to load it later.", describe: x => plural(x.ids.length, "policy", "policies"), current: () => ({name: P.name, ids: [...P.on]}), load: x => { P.on = new Set(x.ids); P.name = x.name; draw(); }}).catch(e => toast(e.message));
};
VIEWS.quests = el => {
  const now = {};
  for (const i of S.w?.issues || []) (now[i.type] ||= []).push(i);
  el.innerHTML = head("Quests") + `<p class="mute">‹Marked› words are filled in by the game.${S.w ? " “Open now” counts the people offering it in your save." : ""}</p><div id="qs"></div>`;
  table($("#qs"), "quests", {rows: S.st.quests.map(q => ({...q, name: q.title, now: (now[q.id] || []).length})), sort: S.w ? "now" : "name", search: q => q.title + q.code + q.text, filters: [{k: "k", t: "All quests", o: ["Issue", "Story"], f: (q, v) => q.kind === v}], height: "calc(100vh - 250px)",
    cols: [{k: "name", t: "Quest"}, {k: "kind", t: "Kind"}, ...(S.w ? [{k: "now", t: "Open now", r: 1}] : []), {k: "text", t: "What it is about", wrap: 1}],
    open: q => drawer(`<h1>${esc(q.title)}</h1><p class="mute">${esc(q.code)}</p>${(now[q.id] || []).length ? `<h3>Open now</h3>${now[q.id].map(i => `<div class="row sp"><span>${heroLink(i.giver)} <small class="mute">${esc(i.where)}</small></span><small class="mute">${i.active ? "Taken" : i.days != null ? plural(i.days, "day") + " left" : ""}</small></div>`).join("")}` : ""}${[["Summary", q.text], ["What they say", q.brief], ["What they ask", q.solution], ["Sending a companion", q.alternative]].filter(x => x[1]).map(([t, x]) => `<h3>${t}</h3><p>${esc(x)}</p>`).join("")}`)});
};
