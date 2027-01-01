"use strict";
/* Trade routes: where to buy and sell on a trip through 3 to 5 towns. */
const TR = {stops: "", per: "day", gold: null, speed: null, w: null, res: null, key: "", at: 0};
const liveSpeed = () => S.live?.party?.speed || S.live?.player?.speed || null;
const daysText = d => d < .05 ? "You are here" : d < 1 ? `${Math.max(1, Math.round(d * 24))} hours` : plural(+d.toFixed(1), "day");

function routeDetail(r, res) {
  const goods = (list, town, word) => plain([["Good"], ["Pieces", 1], [word === "to" ? "Costs" : "Brings", 1], ["Each", 1], [word === "to" ? "Sell it in" : "Bought in"]],
    uniq(list.map(x => x.id)).map(id => { const part = list.filter(x => x.id === id), n = part.reduce((k, x) => k + x.count, 0), sum = part.reduce((k, x) => k + x.sum, 0); return {id, n, sum, where: part.map(x => settLink(x[word]) + (part.length > 1 ? ` <small class="mute">${num(x.count)}</small>` : "")).join(", ")}; })
      .sort((a, b) => b.sum - a.sum).map(x => [withIcon(x.id, esc(itemName(x.id))), num(x.n), num(x.sum), goldText(x.sum / x.n), x.where]), "");
  return `<div class="card stats" style="margin-bottom:14px"><div><small>Profit</small><span class="big good">+${num(r.gain)}</span></div><div><small>Takes</small><span class="big">${r.days.toFixed(1)} days</span></div><div><small>A day</small><span class="big">${num(Math.round(r.gain / Math.max(.5, r.days)))}</span></div></div>
    ${r.stops.map((s, i) => { const t = sett(s.town); return `<div class="card leg"><div class="row sp"><h2>${i + 1}. ${settLink(s.town)} <small>${realm(t.kingdom)}</small></h2><span class="mute">${i ? "then " : ""}${daysText(s.days)}</span></div>
      ${s.sell.length ? `<h3>Sell</h3>${goods(s.sell, s.town, "from")}` : ""}${s.buy.length ? `<h3>Buy</h3>${goods(s.buy, s.town, "to")}` : ""}
      <p class="mute">You leave with ${num(s.gold)} gold${s.weight ? ` and ${num(s.weight)} of ${num(Math.max(0, res.capacity - res.load))} free weight used` : ""}.</p></div>`; }).join("")}`;
}

VIEWS["economy/trade"] = async el => {
  el.innerHTML = head("Economy", EC_TABS, "economy/trade"); if (!S.w) { el.innerHTML += needSave(); return; }
  if (TR.w !== S.w) Object.assign(TR, {w: S.w, res: null, key: "", gold: null, at: 0});
  const purse = S.w.summary.gold;
  el.innerHTML += `<div class="filters" id="trset"><select id="trn" aria-label="Number of towns">${options([["", "3 to 5 towns"], ["3", "3 towns"], ["4", "4 towns"], ["5", "5 towns"]], TR.stops)}</select>
      <select id="trp" aria-label="What counts">${options([["day", "Most profit a day"], ["trip", "Most profit in all"]], TR.per)}</select>
      <label class="row">Gold to spend <input type="number" id="trg" min="0" max="${purse}" step="1000" value="${TR.gold ?? purse}" style="width:110px"></label>
      <label class="row" title="Your party's speed on the map. Point at your party in the game to see it">Party speed <input type="number" id="trs" min="1" max="12" step="0.1" value="${TR.speed ?? liveSpeed() ?? 5}" style="width:75px"></label></div><div id="trout"><div class="empty">Comparing prices in every town…</div></div>`;
  const out = $("#trout", el), args = () => ({stops: TR.stops ? +TR.stops : null, per: TR.per, gold: TR.gold, speed: +(TR.speed ?? liveSpeed() ?? 5)});
  const show = () => {
    const res = TR.res, room = res.capacity - res.load;
    if (!res.routes.length) { out.innerHTML = `<div class="empty">${room < 50 ? `Your bags are full: ${num(res.load)} of ${num(res.capacity)} weight. Sell something or get pack animals first.` : "No route pays enough right now. Try more gold or fewer towns."}</div>`; return; }
    const cur = res.routes[TR.at] || res.routes[0];
    out.innerHTML = `<div class="shops"><div class="card"><h2>Best routes</h2><div class="list" id="trl">${res.routes.map((r, i) => `<div class="slot ${r === cur ? "on" : ""}" data-r="${i}" role="button" tabindex="0" style="display:block;margin-bottom:6px"><div class="row sp"><b class="good">+${num(r.gain)}</b><small>${r.days.toFixed(1)} days, ${num(Math.round(r.gain / Math.max(.5, r.days)))} a day</small></div><small class="way">${r.stops.map(s => esc(sett(s.town).name)).join(" → ")}</small></div>`).join("")}</div>
        <p class="mute">You can carry ${num(Math.max(0, room))} more: ${num(res.load)} of ${num(res.capacity)} weight is taken.${res.skipped ? ` Left out: ${plural(res.skipped, "town")} at war with you, under siege or in revolt.` : ""}</p>
        <p class="mute">Profit is an estimate from the prices in this save. They move while you travel, so short routes are safer. What you already carry is not counted.</p></div><div>${routeDetail(cur, res)}</div></div>`;
    const pick = e => { const b = e.target.closest("[data-r]"); if (b && (e.type === "click" || e.key === "Enter")) { TR.at = +b.dataset.r; show(); } };
    $("#trl", el).onclick = pick; $("#trl", el).onkeydown = pick;
  };
  const find = async () => {
    const a = args(), key = JSON.stringify(a), w = S.w;
    if (!TR.res || TR.key !== key) {
      TR.key = key; out.style.opacity = TR.res ? .5 : 1;
      const r = await call("trade_routes", a);
      if (S.w !== w || TR.key !== key) return;
      TR.res = r; TR.at = 0;
    }
    if (out.isConnected) { out.style.opacity = 1; show(); }
  };
  $("#trset", el).onchange = guard(async e => {
    const t = e.target, v = +t.value;
    if (t.id === "trn") TR.stops = t.value;
    if (t.id === "trp") TR.per = t.value;
    if (t.id === "trg") { TR.gold = t.value === "" ? null : Math.max(0, Math.min(purse, Math.round(v))); t.value = TR.gold ?? purse; }
    if (t.id === "trs") { TR.speed = v >= 1 && v <= 12 ? v : null; t.value = TR.speed ?? liveSpeed() ?? 5; }
    await find();
  });
  try { await find(); } catch (e) { TR.key = ""; if (out.isConnected) out.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
};
