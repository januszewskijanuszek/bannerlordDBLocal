"use strict";
/* Market prices: the save's supply and demand put through the game's own price model.
   Workshop rules (read from the game): a recipe only runs when its margin beats 200 a day at base speed, every shop
   pays 100 a day in wages, and the owner is paid a fifth of whatever the shop holds above its starting 10,000. */
const EC_TABS = [["economy", "My workshops"], ["economy/trade", "Trade routes"], ["economy/cities", "Cities"], ["economy/best", "Best workshops"], ["economy/goods", "Goods"], ["economy/gold", "Gold"]];
const WAGE = 100, IDLE = 200, LIVESTOCK = new Set(["cow", "sheep", "hog"]);
const E = {shop: null, city: null, by: "profit"};
const basePrice = cat => (S.catPrice ||= (() => { const m = {}; for (const i of S.st.items) if (i.category && (i.type === "Goods" || i.type === "Horse" || i.type === "Animal") && i.value > 0 && !(i.category in m)) m[i.category] = i.value; return m; })())[cat] || 0;
const priceIn = (town, cat) => { const m = town.market?.[cat]; return m && m[0] != null && basePrice(cat) ? basePrice(cat) * m[0] : null; };
const catOf = id => S.by.items.get(id)?.category || id;
const goodOf = cat => (S.catGood ||= new Map(S.st.items.filter(i => i.type === "Goods" || LIVESTOCK.has(i.category)).map(i => [i.category, i]).reverse())).get(cat);
const goodName = cat => goodOf(cat)?.name || ({garment: "Clothing", melee_weapons: "Melee weapons, tier 1", ranged_weapons: "Ranged weapons, tier 1", shield: "Shields, tier 1"})[cat] || words(cat).replace(/ (\d)$/, ", tier $1");
const goodLabel = cat => withIcon((goodOf(cat) || (S.catAny ||= new Map(S.st.items.filter(i => i.merch).map(i => [i.category, i]).reverse())).get(cat))?.id, esc(goodName(cat)));
const goldText = v => v == null ? "–" : num(Math.round(v));
const towns = () => S.w.settlements.filter(s => s.type === "Town");
const gap = (a, b) => a && b && a.x != null && b.x != null ? Math.hypot(a.x - b.x, a.y - b.y) : null;
const mainParty = () => S.w.parties.find(p => p.main);
const shopName = type => S.by.workshops.get(type)?.name || words(type);
const payout = w => Math.floor(Math.max(0, w.capital - w.start) / 5);
/* What the player gets for one piece of a trade good here. */
const sellsFor = (town, cat) => { const f = town.market?.[cat]?.[0], g = goodOf(cat); return f == null || !g ? null : g.value * f * g.sell; };
/* What a workshop earns with one recipe. Gear is picked at random from its category, cheap pieces more often. The game
   starts a run only if the piece would sell for more than the inputs plus 200 / speed, then pays the shop the town's
   price for it, but never more than 1,000. */
function output(town, p, cost) {
  let gain = 0, share = 1;
  for (const [cat, k] of p.outputs) {
    const f = town.market?.[cat]?.[0]; if (f == null) return null;
    const good = goodOf(cat), key = cat + "|" + (good ? "" : town.culture || ""), pool = (S.catPool ||= {})[key] ||= good ? [[1, good]] : S.st.items.filter(i => i.category === cat && i.merch && i.value > 0 && (!i.culture || i.culture === "neutral_culture" || !town.culture || i.culture === town.culture)).map(i => [1 / (Math.max(100, i.value) + 100), i]);
    let all = 0, ok = 0, sum = 0, any = 0;
    for (const [q, i] of pool) { const pay = Math.min(1000, i.value * f * 1.012) * k; all += q; any += q * pay; if (i.value * f * i.sell * k > cost + IDLE / p.speed) { ok += q; sum += q * pay; } }
    if (!all) return null;
    gain += ok ? sum / ok : any / all; share = Math.min(share, ok / all);
  }
  return {gain, share};
}
function speedOf(town, mine) {
  const pol = kingdom(town.kingdom)?.policies || [], parts = [];
  if (pol.includes("policy_forgiveness_of_debts")) parts.push(["Forgiveness of Debts", -.05]);
  if (pol.includes("policy_state_monopolies")) parts.push(["State Monopolies", -.1]);
  if (town.warehouse) parts.push([`Town warehouse, level ${town.warehouse}`, .05 * town.warehouse]);
  if (town.governor_merc) parts.push(["Governor's Mercenary Connections", .25]);
  if (mine && S.w.summary.sweatshops) parts.push(["Your Sweatshops perk", .2]);
  return {k: 1 + parts.reduce((n, p) => n + p[1], 0), parts};
}
/* Every recipe of a workshop type in one town, and what it should earn per day. */
function plan(town, w, own) {
  const sp = speedOf(town, true).k, made = {};
  for (const v of S.w.settlements.filter(s => s.bound === town.id && s.type === "Village")) for (const m of S.by.villages.get(v.village_type)?.makes || []) { const c = catOf(m.item); made[c] = (made[c] || 0) + m.per_day; }
  const rows = w.productions.map(p => {
    const has = c => (town.market?.[c]?.[1] || 0) + (own?.from_store ? (own.stock || []).filter(i => catOf(i.id) === c).reduce((n, i) => n + i.count, 0) : 0);
    const sum = (list, f) => list.reduce((n, [c, k]) => { const v = f(town, c); return v == null ? NaN : n + v * k; }, 0);
    const cost = sum(p.inputs, priceIn), o = output(town, p, cost), gain = o ? o.gain : NaN, margin = gain - cost, lack = p.inputs.filter(([c, k]) => has(c) < k).map(x => x[0]), full = p.speed * sp, rate = !o || !o.share ? full : full <= 1 ? 1 / (1 / full + 1 / o.share - 1) : full * o.share;
    const why = !Number.isFinite(margin) ? "No price known" : lack.length ? `No ${lack.map(goodName).join(", ")} in town` : !o.share || margin <= 0 ? "Margin too small" : town.gold != null && town.gold < gain ? "Town is out of gold" : "";
    return {p, cost, gain, margin, lack, rate, why, day: why ? 0 : margin * rate, could: margin > 0 && o?.share ? margin * rate : 0};
  });
  const needs = uniq(w.productions.flatMap(p => p.inputs.map(i => i[0])));
  return {rows, needs, local: needs.reduce((n, c) => n + (made[c] || 0), 0), made, net: Math.round(rows.reduce((n, r) => n + r.day, 0) - WAGE), could: Math.round(rows.reduce((n, r) => n + r.could, 0) - WAGE), known: rows.some(r => Number.isFinite(r.margin))};
}
const kinds = () => S.st.workshops.filter(w => !w.hidden);
/* Reality check: what all workshops of a kind in this save really pay, as a share of what their recipes add up to.
   Kinds with many recipes fall far short, because they run out of inputs and flood their own market. */
function trust(type) {
  const c = S.w.trust ||= {};
  if (type in c) return c[type];
  let real = 0, sum = 0, n = 0; const w = S.by.workshops.get(type);
  for (const t of towns()) for (const s of t.shops || []) if (s.type === type) { const p = plan(t, w); if (p.known) { real += payout(s) + WAGE; sum += Math.max(0, p.net + WAGE); n++; } }
  return c[type] = n >= 3 && sum ? Math.max(.1, Math.min(1.2, real / sum)) : .5;
}
const expect = (net, type) => Math.round((net + WAGE) * trust(type) - WAGE);
/* For a workshop that is not there yet: a scarce product's price drops once someone makes it, so lean towards what the
   kind really averages, and stay below the best one in the save. */
function forecast(town, w, net) {
  const pays = (S.w.pays ||= {})[w.id] ||= towns().flatMap(t => (t.shops || []).filter(s => s.type === w.id).map(payout)), e = expect(net, w.id);
  if (!pays.length) return Math.min(e, 300);
  const mean = pays.reduce((n, v) => n + v, 0) / pays.length;
  return Math.round(Math.min((mean + Math.max(...pays)) / 2, (town.shops || []).some(s => s.type === w.id) || e < mean ? e : (e + mean) / 2));
}
const bestFor = town => kinds().map(w => { const p = plan(town, w); return {w, ...p, net: forecast(town, w, p.net)}; }).filter(r => r.known).sort((a, b) => b.net - a.net);

/* ---- Tips for one of the player's workshops ---- */
function shopTips(shop, town, w, pl) {
  const real = trust(w.id), now = Math.max(payout(shop), expect(pl.net, w.id)), out = [], tip = (title, text, gain = 0, each = 0) => out.push({title, text, gain, each}), all = towns(), mineK = S.w.summary.kingdom, ownTown = town.clan === S.w.summary.clan, a = v => `<b class="num" style="display:inline">${goldText(v)}</b>`;
  const idle = pl.rows.filter(r => r.why), thin = idle.filter(r => r.why === "Margin too small");
  if (town.rebellious) tip("The town is in revolt", "Workshops here stand still until the revolt ends.");
  if (shop.capital < shop.start) tip("It is refilling its cash", `The shop holds ${a(shop.capital)} and pays you nothing until it is back above ${a(shop.start)}.${shop.capital <= 5000 ? " Below 5,000 its wages come out of your own purse." : ""}`);
  // feed it cheaper inputs through the warehouse
  for (const c of pl.needs) {
    const here = priceIn(town, c), use = pl.rows.reduce((n, r) => n + (r.p.inputs.find(i => i[0] === c)?.[1] || 0) * (r.why && !r.lack.includes(c) ? 0 : r.rate), 0), missing = !(town.market?.[c]?.[1]);
    const from = all.filter(t => t.id !== town.id && (t.market?.[c]?.[1] || 0) >= 10 && priceIn(t, c) != null).map(t => ({t, p: priceIn(t, c), d: gap(town, t)})).filter(x => x.d != null).sort((x, y) => x.p + x.d * .05 - y.p - y.d * .05)[0];
    if (!from || here == null) continue;
    const steps = `Buy it in ${settLink(from.t.id)} for about ${a(from.p)} each (${num(from.t.market[c][1])} in stock), store it in this town's workshop warehouse and let the shop take its inputs from there${shop.from_store ? " (already switched on)" : ""}.`;
    if (missing) tip(`${goodName(c)} has run out in ${town.name}`, steps, (pl.could - pl.net) * real);
    else if (use && from.p < here * .8) tip(`Bring your own ${goodName(c)}`, `It costs the shop ${a(here)} here. ${steps}`, (here - from.p) * use * Math.min(1, real));
  }
  // carry the output somewhere better
  if (shop.to_store < 1) for (const c of uniq(w.productions.flatMap(p => p.outputs.map(o => o[0]))).filter(goodOf)) {
    const here = sellsFor(town, c), make = pl.rows.some(r => r.p.outputs.some(o => o[0] === c)), best = all.filter(t => t.id !== town.id).map(t => ({t, p: sellsFor(t, c)})).filter(x => x.p != null).sort((x, y) => y.p - x.p)[0];
    if (best && here && make && best.p > here * 1.25) tip(`Sell the ${goodName(c)} yourself`, `It brings ${a(here)} here but about ${a(best.p)} in ${settLink(best.t.id)}. Set the shop to store its output in the warehouse and take a few along when you travel that way, since each piece you sell lowers the price. It also keeps the local price from sinking.`, 0, best.p - here);
  }
  const better = bestFor(town)[0];
  if (better && better.w.id !== w.id && better.net > now + 100 && better.net > now * 1.3) tip(`${/^[AEIOU]/.test(better.w.name) ? "An" : "A"} ${better.w.name} would suit this town better`, `Going by today's prices and what such workshops really earn in your save, it should make about ${a(better.net)} a day against ${a(now)} now. Converting costs ${a(better.w.cost)}, earned back in about ${plural(Math.ceil(better.w.cost / (better.net - now)), "day")}.`, better.net - now);
  if (thin.length && thin.length < pl.rows.length) tip(`${thin.length} of ${pl.rows.length} recipes are not worth running today`, `A recipe only starts when it earns more than ${IDLE} a day. Idle now: ${thin.map(r => goodName(r.p.outputs[0]?.[0])).join(", ")}. Cheaper inputs or a higher price wake them up.`);
  else if (thin.length) tip("Nothing here is worth making today", `Each recipe must earn more than ${IDLE} a day before the shop starts it. The price of ${uniq(w.productions.flatMap(p => p.outputs.map(o => goodName(o[0])))).slice(0, 3).join(", ")} is too low, usually because the town is full of it.`);
  const twins = (town.shops || []).filter(s => s.type === shop.type).length;
  if (twins > 1) tip(`${twins} workshops of this kind in town`, "They compete for the same inputs and push the price of their goods down together. Converting one usually lifts the other.");
  const hurt = S.w.settlements.filter(s => s.bound === town.id && s.state && s.state !== "Normal" && (S.by.villages.get(s.village_type)?.makes || []).some(m => pl.needs.includes(catOf(m.item))));
  if (hurt.length) tip("A supplying village is in trouble", `${hurt.map(s => `${settLink(s.id)} (${esc(words(s.state).toLowerCase())})`).join(", ")}. Expect dearer inputs until it recovers, so stock the warehouse.`);
  else if (!pl.local) tip(`No village here makes ${pl.needs.map(goodName).join(" or ")}`, "The shop lives on what caravans and villagers bring from elsewhere, so its input price swings. A stocked warehouse evens that out.");
  if (town.kingdom !== mineK) tip("War would cost you this workshop", `${realm(town.kingdom)} is not your realm. If it goes to war with you, the shop is taken away. Keep its cash low by not over-investing here.`);
  else if (town.loyalty != null && town.loyalty < 25) tip("Loyalty is low here", `At ${town.loyalty} loyalty the town may revolt, which stops every workshop in it.`);
  if (!S.w.summary.sweatshops) tip("Take the Sweatshops perk", "Steward 75: all your workshops work 20% faster.", (now + WAGE) * .2);
  if (ownTown && town.warehouse < 3) tip(`Build the town's Warehouse (level ${town.warehouse} of 3)`, "This is your town. Each level makes every workshop in it 5% faster.", (now + WAGE) * .05);
  if (ownTown && !town.governor_merc) tip("Pick a governor with Mercenary Connections", "This Trade 150 perk makes workshops in the town they govern 25% faster.", (now + WAGE) * .25);
  const cut = speedOf(town, true).parts.filter(p => p[1] < 0);
  if (cut.length) tip("The realm's policies slow it down", cut.map(p => `${p[0]} (${Math.round(p[1] * 100)}%)`).join(", ") + ". Vote them out if you can.");
  return out.sort((x, y) => (y.gain || Math.min(150, y.each)) - (x.gain || Math.min(150, x.each)));
}
const tipList = tips => { const li = t => `<li><b>${esc(t.title)}${t.gain >= 5 ? ` <span class="good" style="font-weight:500">about +${goldText(t.gain)} a day</span>` : t.each ? ` <span class="good" style="font-weight:500">+${goldText(t.each)} a piece</span>` : ""}</b>${t.text}</li>`; return tips.length ? `<ul class="tips">${tips.slice(0, 4).map(li).join("")}</ul>${tips.length > 4 ? `<details id="more" ${E.more ? "open" : ""}><summary>${plural(tips.length - 4, "more tip")}</summary><ul class="tips" style="margin-top:10px">${tips.slice(4).map(li).join("")}</ul></details>` : ""}` : `<p class="mute">Nothing to improve: this shop is doing well where it is.</p>`; };
const plain = (cols, rows, none) => rows.length ? `<div class="tw"><table><thead><tr>${cols.map(([t, r]) => `<th class="${r ? "r" : ""}" style="cursor:default">${t}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((v, i) => `<td class="${cols[i][1] ? "r" : ""}">${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : `<p class="mute">${none}</p>`;

VIEWS.economy = el => {
  el.innerHTML = head("Economy", EC_TABS, "economy"); if (!S.w) { el.innerHTML += needSave(); return; }
  const mine = S.w.summary.workshops.map(s => { const town = sett(s.settlement), w = S.by.workshops.get(s.type); return {s, town, w, pl: town && w && plan(town, w, s), pay: payout(s)}; }).filter(m => m.pl).sort((a, b) => b.pay - a.pay);
  if (!mine.length) { el.innerHTML += `<div class="empty">You own no workshops in this save. <a href="#/economy/best">See where one would earn the most</a>.</div>`; return; }
  const key = m => m.town.sid + m.s.tag, cur = mine.find(m => key(m) === E.shop) || mine[0], {s, town, w, pl, pay} = cur, sp = speedOf(town, true), st = (a, b) => `<div><small>${a}</small><span class="big">${b}</span></div>`;
  const worth = Math.round((w.cost + town.prosperity / 2 + s.capital) / 2);
  el.innerHTML += `<div class="card stats" style="margin-bottom:16px">${st("Workshops", mine.length)}${st("Paid to you today", num(mine.reduce((n, m) => n + m.pay, 0)))}${st("Average per shop", num(Math.round(mine.reduce((n, m) => n + m.pay, 0) / mine.length)))}${st("Cash held in shops", num(mine.reduce((n, m) => n + m.s.capital, 0)))}</div>
    <div class="shops"><div class="card"><h2>My workshops</h2><div class="list" id="sl">${mine.map(m => `<div class="slot ${m === cur ? "on" : ""}" data-shop="${esc(key(m))}" role="button" tabindex="0" style="display:block;margin-bottom:6px"><div class="row sp"><b>${esc(m.w.name)}</b><span class="num ${m.pay ? "good" : "bad"}">${num(m.pay)} a day</span></div><small>${esc(m.town.name)}</small></div>`).join("")}</div></div>
    <div><div class="pair" style="margin-bottom:16px"><div class="card"><h2>${esc(w.name)} in ${settLink(town.id)}</h2>${kv([["Paid to you today", `<b class="${pay ? "good" : "bad"}">${num(pay)}</b>`], ["Expected at today's prices", `${num(expect(pl.net, w.id))} a day`], pl.could > pl.net && ["If inputs never ran out", `${num(expect(pl.could, w.id))} a day`], ["Cash in the shop", num(s.capital)], ["Wages, already deducted", `${WAGE} a day`], ["Last produced", s.idle_days == null ? "Never" : s.idle_days < 1 ? "Within a day" : `${plural(Math.round(s.idle_days), "day")} ago`], ["Working speed", `${Math.round(sp.k * 100)}%`], ["Inputs come from", s.from_store ? "Warehouse first, then market" : "Town market"], ["Output kept in warehouse", `${Math.round(s.to_store * 100)}%`], ["Would sell for about", num(worth)], ["Realm", realm(town.kingdom)]])}${sp.parts.map(p => `<span class="chip">${esc(p[0])} ${p[1] > 0 ? "+" : ""}${Math.round(p[1] * 100)}%</span>`).join("")}</div>
      <div class="card"><h2>Tips to earn more here</h2>${tipList(shopTips(s, town, w, pl))}</div></div>
      <div class="card" style="margin-bottom:16px"><h2>What it makes</h2>${plain([["Turns"], ["Into"], ["Input cost", 1], ["Sells for", 1], ["Runs a day", 1], ["Earns a day", 1], ["Input in town", 1], ["State"]], [...pl.rows].sort((a, b) => b.day - a.day).map(r => [r.p.inputs.map(([c, n]) => `${n} ${goodLabel(c)}`).join(", ") || "Nothing", r.p.outputs.map(([c, n]) => `${n} ${goodLabel(c)}`).join(", "), goldText(r.cost), goldText(r.gain), num(Math.round(r.rate * 100) / 100), goldText(r.day), num(Math.min(...r.p.inputs.map(([c]) => town.market?.[c]?.[1] || 0))), r.why ? `<span class="bad">${esc(r.why)}</span>` : `<span class="good">Running</span>`]))}<p class="mute" style="margin:14px 0 0">Earnings per recipe assume steady inputs and prices. ${trust(w.id) < .85 ? `Workshops of this kind in your save really earn about ${Math.round(trust(w.id) * 100)}% of that, because they run short of inputs and fill their own market. The expected income above allows for it.` : "In your save, workshops of this kind really do earn about that much."}</p></div>
      <div class="card"><h2>Warehouse in ${esc(town.name)}</h2>${s.stock?.length ? s.stock.map(i => `<div class="row sp"><span>${itemLink(i.id, i.name)}</span><span class="num">${num(i.count)}</span></div>`).join("") : `<p class="mute">Empty. Goods you store here can feed the shop, and its output can be kept here for you to sell elsewhere.</p>`}</div></div></div>`;
  const pickShop = e => { const b = e.target.closest("[data-shop]"); if (b && (e.type === "click" || e.key === "Enter")) { E.shop = b.dataset.shop; markView(); route(); } };
  $("#sl").onclick = pickShop; $("#sl").onkeydown = pickShop;
  if ($("#more")) $("#more").ontoggle = e => E.more = e.target.open;
};

/* ---- Cities ---- */
function cityGoods(town) {
  const all = towns(), from = mainParty();
  return [...new Set(S.st.items.filter(i => (i.type === "Goods" || LIVESTOCK.has(i.category)) && i.value > 0).map(i => i.category))].map(c => {
    const pay = sellsFor(town, c), ask = priceIn(town, c); if (pay == null || ask == null) return null;
    const sells = all.map(t => sellsFor(t, c)).filter(v => v != null), avg = sells.reduce((n, v) => n + v, 0) / sells.length;
    const buy = all.filter(t => t.id !== town.id && (t.market?.[c]?.[1] || 0) >= 5).map(t => ({t, p: priceIn(t, c)})).filter(x => x.p != null).sort((a, b) => a.p - b.p)[0], sell = all.filter(t => t.id !== town.id).map(t => ({t, p: sellsFor(t, c)})).filter(x => x.p != null).sort((a, b) => b.p - a.p)[0];
    return {c, pay, ask, avg, over: Math.round((pay / avg - 1) * 100), stock: town.market[c][1], buy, sell, profit: buy ? pay - buy.p : -1e9, resale: sell ? sell.p - ask : -1e9};
  }).filter(Boolean);
}
VIEWS["economy/cities"] = async el => {
  el.innerHTML = head("Economy", EC_TABS, "economy/cities"); if (!S.w) { el.innerHTML += needSave(); return; }
  const me = mainParty(), all = towns().sort((a, b) => a.name.localeCompare(b.name)), near = [...all].filter(t => t.x != null).sort((a, b) => gap(me, a) - gap(me, b));
  const town = all.find(t => t.sid === E.city) || near[0] || all[0], own = uniq(S.w.summary.workshops.map(s => s.settlement)).map(sett).filter(Boolean), goods = cityGoods(town), st = (a, b) => `<div><small>${a}</small><span class="big">${b}</span></div>`;
  const top = [...goods].filter(g => E.by === "price" || g.profit > 0).sort((a, b) => E.by === "price" ? b.pay - a.pay : b.profit - a.profit).slice(0, 10), buys = goods.filter(g => g.stock > 0 && g.resale > 0).sort((a, b) => b.resale - a.resale).slice(0, 10), best = bestFor(town).slice(0, 5), vill = S.w.settlements.filter(s => s.bound === town.id && s.type === "Village");
  const pct = v => `<span class="${v > 0 ? "good" : v < 0 ? "bad" : "mute"}">${v > 0 ? "+" : ""}${v}%</span>`;
  el.innerHTML += `<div class="filters"><select id="cy" aria-label="City" style="width:230px">${options(all.map(t => [t.sid, t.name]), town.sid)}</select><span class="mute">Nearest to you:</span>${near.slice(0, 4).map(t => `<button class="chip ${t === town ? "on" : ""}" data-c="${esc(t.sid)}">${esc(t.name)}</button>`).join("")}${own.length ? `<span class="mute">Your workshops:</span>${own.map(t => `<button class="chip ${t === town ? "on" : ""}" data-c="${esc(t.sid)}">${esc(t.name)}</button>`).join("")}` : ""}</div>
    <div class="card stats" style="margin-bottom:16px">${st("Gold to spend", num(town.gold))}${st("Prosperity", num(town.prosperity))}${st("Loyalty", num(town.loyalty))}${st("Security", num(town.security))}${st("Food stocks", num(town.food))}<div><small>Owner</small>${clanLink(town.clan)}<br>${realm(town.kingdom)}</div><div><small>Details</small>${settLink(town.id)}</div></div>
    <div class="pair"><div class="card"><div class="row sp" style="margin-bottom:10px"><h2 style="margin:0">Top 10 goods to sell here</h2><div class="tabs" id="cb"><a data-b="profit" class="${E.by === "profit" ? "on" : ""}" style="cursor:pointer">Most profit</a><a data-b="price" class="${E.by === "price" ? "on" : ""}" style="cursor:pointer">Highest price</a></div></div>${plain([["Good"], ["Sells for", 1], ["Against average", 1], ["Buy it in"], ["For", 1], ["Profit each", 1]], top.map(g => [`<b style="font-weight:500">${goodLabel(g.c)}</b>`, goldText(g.pay), pct(g.over), g.buy ? settLink(g.buy.t.id) : "–", goldText(g.buy?.p), g.buy ? `<span class="${g.profit > 0 ? "good" : "bad"}">${goldText(g.profit)}</span>` : "–"]), "Nothing sells at a profit here today.")}</div>
    <div class="card"><h2 style="margin:4px 0 14px">Top 10 goods to buy here</h2>${plain([["Good"], ["Costs", 1], ["In stock", 1], ["Sell it in"], ["For", 1], ["Profit each", 1]], buys.map(g => [`<b style="font-weight:500">${goodLabel(g.c)}</b>`, goldText(g.ask), num(g.stock), settLink(g.sell.t.id), goldText(g.sell.p), `<span class="good">${goldText(g.resale)}</span>`]), "Nothing here is cheaper than elsewhere today.")}</div>
    <div class="card"><h2>What you carry that sells here</h2><div id="cv"><p class="mute">Looking through your inventory…</p></div></div>
    <div class="card"><h2>Workshops</h2>${plain([["In town now"], ["Owner"], ["Pays its owner a day", 1]], (town.shops || []).map(s => [esc(shopName(s.type)), s.owner === S.w.summary.player ? `<b class="good">You</b>` : heroLink(s.owner), num(payout(s))]), "None")}<h3>Would earn the most here</h3>${best.map(b => `<div class="row sp"><span>${esc(b.w.name)} <small class="mute">uses ${esc(b.needs.map(goodName).join(", "))}${b.local ? ", made nearby" : ""}</small></span><span class="num ${b.net > 0 ? "good" : "bad"}">${num(b.net)} a day</span></div>`).join("")}</div>
    <div class="card"><h2>Villages supplying ${esc(town.name)}</h2>${vill.map(v => `<div class="row sp" style="padding:3px 0"><span>${settLink(v.id)}${v.state && v.state !== "Normal" ? ` <small class="bad">${esc(words(v.state))}</small>` : ""}</span><small class="mute">${(S.by.villages.get(v.village_type)?.makes || []).slice(0, 3).map(m => `${esc(m.name)} ${m.per_day}/day`).join(", ") || "Unknown"}</small></div>`).join("") || `<p class="mute">No villages.</p>`}</div></div>
    <p class="mute" style="margin-top:14px">Prices are for the first piece, before your own Trade perks. Each piece you sell lowers the price a little, so spread large loads over several towns.</p>`;
  $("#cy").onchange = e => { E.city = e.target.value; e.target.blur(); markView(); route(); };
  $(".filters", el).onclick = e => { if (e.target.dataset.c) { E.city = e.target.dataset.c; markView(); route(); } };
  $("#cb").onclick = e => { if (e.target.dataset.b) { E.city = town.sid; E.by = e.target.dataset.b; route(); } };
  const bag = me && !String(me.id).startsWith("live:") ? (await call("party", {id: me.id})).items : [];
  if (!$("#cv", el)) return;
  const rows = bag.map(i => {
    const it = S.by.items.get(i.id), f = t => t.market?.[it.category]?.[0]; if (!it || !/^(Goods|Animal|Horse)$/.test(it.type) || f(town) == null) return null;
    const prices = all.filter(t => f(t) != null).map(t => ({t, p: it.value * f(t) * it.sell})).sort((a, b) => b.p - a.p), pay = it.value * f(town) * it.sell;
    return {i, pay, best: prices[0], over: Math.round((pay / (prices.reduce((n, x) => n + x.p, 0) / prices.length) - 1) * 100)};
  }).filter(Boolean).sort((a, b) => b.over - a.over);
  $("#cv", el).innerHTML = plain([["Good"], ["You have", 1], ["Sells for", 1], ["Against average", 1], ["Best city"], ["There", 1]], rows.map(r => [itemLink(r.i.id, r.i.name), num(r.i.count), goldText(r.pay), pct(r.over), r.best.t !== town ? settLink(r.best.t.id) : `<span class="good">Here</span>`, goldText(r.best.p)]), "You carry no trade goods or horses.");
};

/* ---- Rankings ---- */
VIEWS["economy/best"] = el => {
  el.innerHTML = head("Economy", EC_TABS, "economy/best"); if (!S.w) { el.innerHTML += needSave(); return; }
  el.innerHTML += `<p class="mute">Expected income a day at the prices in your save, after wages, kept within what workshops of the same kind really earn in your save.</p><div id="ws"></div>`;
  const rows = towns().flatMap(t => kinds().map(w => { const p = plan(t, w); return {id: t.id + w.id, name: w.name, town: t, w, net: p.known ? forecast(t, w, p.net) : null, local: p.local, needs: p.needs, taken: (t.shops || []).filter(s => s.type === w.id).length, buy: w.cost + t.prosperity * 4 + 2000}; }));
  table($("#ws"), "ws", {rows, sort: "net", search: r => r.name + " " + r.town.name, filters: [{k: "w", t: "All workshops", o: kinds().map(w => [w.id, w.name]), f: (r, v) => r.w.id === v}, {k: "k", t: "All kingdoms", o: S.w.kingdoms.filter(k => !k.eliminated).map(k => [k.id, k.name]), f: (r, v) => r.town.kingdom == v}, {k: "l", t: "Any supply", o: [["y", "Villages supply the input"]], f: r => r.local > 0}], height: "calc(100vh - 250px)",
    cols: [{k: "name", t: "Workshop"}, {k: "town", t: "Town", v: r => r.town.name, h: r => settLink(r.town.id)}, {k: "k", t: "Kingdom", v: r => kingdom(r.town.kingdom)?.name, h: r => realm(r.town.kingdom)}, {k: "net", t: "Expected a day", r: 1}, {k: "buy", t: "Costs about", r: 1, tip: "Price for you to buy a workshop of this type in this town"}, {k: "local", t: "Village input a day", r: 1}, {k: "taken", t: "Same kind in town", r: 1}, {k: "needs", t: "Uses", v: r => r.needs.map(goodName).join(", ")}],
    open: r => { const p = plan(r.town, r.w); drawer(`<h1>${esc(r.name)}</h1><p class="mute">${settLink(r.town.id)}</p><p>${esc(r.w.text)}</p>${p.rows.map(x => `<h3>${esc(x.p.outputs.map(o => goodName(o[0])).join(", "))}</h3>${kv([["Uses", x.p.inputs.map(([c, n]) => `${n} ${goodLabel(c)}`).join(", ")], ["Input cost", goldText(x.cost)], ["Sells for", goldText(x.gain)], ["Runs a day", num(Math.round(x.rate * 100) / 100)], ["State", x.why ? `<span class="bad">${esc(x.why)}</span>` : `<span class="good">Would run</span>`]])}`).join("")}`); }});
};
VIEWS["economy/goods"] = el => {
  el.innerHTML = head("Economy", EC_TABS, "economy/goods"); if (!S.w) { el.innerHTML += needSave(); return; }
  const all = towns(), rows = [];
  basePrice("");
  for (const cat of Object.keys(S.catPrice)) {
    const p = all.map(t => ({t, p: priceIn(t, cat), n: t.market?.[cat]?.[1] || 0})).filter(x => x.p != null);
    if (!p.length || !p.some(x => x.n)) continue;
    const buy = p.filter(x => x.n > 0).sort((a, b) => a.p - b.p)[0], sell = [...p].sort((a, b) => b.p - a.p)[0];
    rows.push({id: cat, name: goodName(cat), base: basePrice(cat), buy, sell, spread: Math.round(sell.p - buy.p), dist: gap(sell.t, buy.t), all: p});
  }
  el.innerHTML += `<p class="mute">Prices in every town in your save. Click a good to see all towns.</p><div id="gd"></div>`;
  table($("#gd"), "goods", {rows, sort: "spread", height: "calc(100vh - 250px)", cols: [{k: "name", t: "Good", h: r => goodLabel(r.id)}, {k: "base", t: "Base price", r: 1}, {k: "b", t: "Cheapest in", v: r => r.buy.t.name, h: r => settLink(r.buy.t.id)}, {k: "bp", t: "Price", r: 1, v: r => Math.round(r.buy.p)}, {k: "bn", t: "In stock", r: 1, v: r => r.buy.n}, {k: "s", t: "Dearest in", v: r => r.sell.t.name, h: r => settLink(r.sell.t.id)}, {k: "sp", t: "Price", r: 1, v: r => Math.round(r.sell.p)}, {k: "spread", t: "Difference", r: 1}, {k: "dist", t: "Distance", r: 1, v: r => r.dist == null ? null : Math.round(r.dist)}],
    open: r => drawer(`<h1>${esc(r.name)}</h1><p class="mute">Base price ${num(r.base)}</p>${[...r.all].sort((a, b) => a.p - b.p).map(x => `<div class="row sp"><span>${settLink(x.t.id)}</span><span class="num">${num(Math.round(x.p))} <small class="mute">${num(x.n)} in stock</small></span></div>`).join("")}`)});
};
