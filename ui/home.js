"use strict";
/* ---- Overview ---- The cards can be dragged about, put away and brought back; what is chosen is kept in the settings. */
const HM = {edit: false, drag: null, link: false};
/* name: what the card is called when arranging. title and html get x: {m: the save's summary, me, k: kingdom, fiefs}. off: put away until asked for. */
const CARDS = {
  needs: {name: "Needs attention", title: () => `Needs attention${AL.list.length ? ` (${AL.list.length})` : ""}`, html: () => alertCard()},
  you: {name: "You", html: ({m, me}) => `${kv([["Character", heroLink(me.id)], ["Clan", clanLink(m.clan)], ["Kingdom", realm(m.kingdom)], ["Where", esc(me.where || "–")], ["Party", link("party", m.party, "Show troops and inventory")], ["Crafted weapons in this save", `<a href="#/smith/library">${num(m.crafted)}</a>`]])}`},
  since: {name: "Since the last save", html: () => lastCard()},
  trends: {name: "Trends", html: () => trendCard()},
  family: {name: "Family", html: ({m, me}) => `<div class="list">${m.family.filter(i => i !== m.player).map(hero).map(h => `<a data-open="hero" data-id="${h.id}"><b>${esc(h.name)}</b><small>${h.id === me.spouse ? "Spouse" : me.children.includes(h.id) ? "Child" : "Relative"}, ${h.age}${h.dead ? ", dead" : ""}${h.pregnant ? `, expecting${h.due != null ? " in " + plural(h.due, "day") : ""}` : ""}</small></a>`).join("") || `<p class="mute">No family yet.</p>`}</div>`},
  wars: {name: "Wars", title: ({k}) => k ? esc(k.name) + " at war with" : "Wars", html: ({k}) => `${k ? k.wars.map(w => `<div class="row sp" style="padding:4px 0"><span>${realm(w.with)}</span><small class="mute">${plural(w.days, "day")}, lost ${num(w.lost)}, killed ${num(w.killed)}</small></div>`).join("") || `<p class="mute">At peace.</p>` : `<p class="mute">You are not in a kingdom.</p>`}`},
  fiefs: {name: "Your fiefs", title: ({fiefs}) => `Your fiefs (${fiefs.length})`, html: ({fiefs}) => `<div class="list">${fiefs.map(s => `<a data-open="settlement" data-id="${s.id}"><b>${esc(s.name)}</b><small>${num(s.prosperity)} prosperity, <span class="${s.loyalty < 30 ? "bad" : ""}">${num(s.loyalty)} loyalty</span></small></a>`).join("") || `<p class="mute">None yet.</p>`}</div>`},
  shops: {name: "Workshops", html: ({m}) => `<div class="list">${m.workshops.map(s => [s, sett(s.settlement), S.by.workshops.get(s.type)]).filter(([, t, w]) => t && w).map(([s, t, w]) => `<a data-shop="${esc(t.sid + s.tag)}"><b>${esc(w.name)}</b><small>${esc(t.name)}, <span class="${payout(s) ? "good" : "bad"}">${num(payout(s))} a day</span></small></a>`).join("") || `<p class="mute">You own none. <a href="#/economy/best">See where one would earn the most</a>.</p>`}</div>`},
  lately: {name: "Lately", html: () => `${S.w.log.filter(l => l.kind !== "prisoner").slice(0, 9).map(l => `<p>${esc(l.text)}<br><small class="mute">${esc(l.date)}</small></p>`).join("")}<a href="#/chronicle">All events</a>`},
  parties: {name: "Clan parties", off: true, html: ({m}) => `<div class="list">${S.w.parties.filter(p => p.clan === m.clan && !p.main).sort((a, b) => b.troops - a.troops).map(p => `<a data-open="party" data-id="${esc(p.id)}"><b>${esc(partyName(p))}</b><small>${plural(p.troops, "troop")}${sett(p.in) ? `, in ${esc(sett(p.in).name)}` : ""}</small></a>`).join("") || `<p class="mute">No other parties or caravans.</p>`}</div>`},
  held: {name: "Clan members in jail", off: true, html: ({m}) => `<div class="list">${S.w.heroes.filter(h => h.clan === m.clan && !h.dead && h.state === "Prisoner").map(h => `<a data-open="hero" data-id="${h.id}"><b class="jailed">${esc(h.name)}</b><small>${esc(h.where.replace("Prisoner: ", ""))}</small></a>`).join("") || `<p class="mute">Nobody is held.</p>`}</div>`},
  link: {name: "Live link", html: () => `<p class="mute">Tracking follows every new save, including autosaves. For values that update every 3 seconds while you play, install the live link: a small read-only game module, compiled on this PC for your game version.</p><p>${S.st.live_outdated ? "An older version is installed. Update it with the game closed: the old one stops sending values after you load another save in the game." : S.st.live_installed ? "Installed. Tick <b>Calradia Companion Live Link</b> in the game launcher, then press Track game." : "Not installed."}</p>${S.st.live_outdated ? `<button id="lu" class="pri">Update live link</button> ` : ""}<button id="ll">${S.st.live_installed ? "Remove live link" : "Install live link"}</button>`},
};
/* Which cards are shown, in order, and which are put away. */
function homeCards() {
  const s = S.st.settings.home || {}, known = (s.order || []).filter(k => CARDS[k]), order = [...known], away = new Set(s.away || []);
  Object.keys(CARDS).forEach((k, i, all) => { if (!order.includes(k)) order.splice(i ? order.indexOf(all[i - 1]) + 1 : 0, 0, k); });   // a card that is new goes where it belongs
  for (const k of order) if (CARDS[k].off && !known.includes(k)) away.add(k);
  return {shown: order.filter(k => !away.has(k)), away: order.filter(k => away.has(k))};
}
function saveHome(shown, away) {
  const value = {order: [...shown, ...away], away}; S.st.settings.home = value;
  call("home_settings", {value}).catch(e => toast(`The overview could not be saved: ${e.message}`));
}
VIEWS.home = el => {
  if (!S.w) { el.innerHTML = head("Welcome") + `<div class="empty">Pick a save at the top to see your campaign.<br>The smithy, encyclopedia and planners work without one.</div>`; return; }
  const m = S.w.summary, me = hero(m.player), lv = S.live?.player, party = S.wb.parties.get(m.party), {shown, away} = homeCards(), ed = HM.edit;
  const x = {m, me, k: kingdom(m.kingdom), fiefs: S.w.settlements.filter(s => s.clan === m.clan && s.type !== "Village")};
  const st = (a, b, hot) => `<div><small>${a}</small><span class="big"${hot ? " data-hot" : ""}>${b}</span></div>`;
  if (HM.link && !shown.includes("link")) shown.push("link");                   // asked for from the status panel
  const tool = (act, k, label, path) => `<button data-act="${act}" data-k="${k}" title="${label}" aria-label="${label}: ${esc(CARDS[k].name)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg></button>`;
  el.innerHTML = `<div class="head"><h1>${esc(me.name)}</h1><span class="row hedit">${ed ? `<small class="mute">Drag the cards, or use their arrows.</small><button data-act="reset">Reset</button><button data-act="done" class="pri">Done</button>` : `<button data-act="edit" class="ghost">Arrange</button>`}</span></div><div class="card stats" style="margin-bottom:14px">${st("Date", esc(m.date))}${st("Gold", num(me.gold), 1)}${st("Influence", num(clan(m.clan).influence))}${st("Renown", num(lv ? Math.round(lv.renown) : m.renown))}${st("Clan tier", m.tier)}${st("Troops", num(lv ? lv.troops : party?.troops), 1)}${st("Food", num(lv ? Math.round(lv.food) : m.food), 1)}${lv ? st("Morale", num(Math.round(lv.morale))) + st("Health", lv.health) : ""}</div>
    ${ed && away.length ? `<div class="haway"><span class="mute">Put away:</span>${away.map(k => `<button class="chip" data-act="show" data-k="${k}">+ ${esc(CARDS[k].name)}</button>`).join("")}</div>` : ""}
    <div class="grid hcards${ed ? " edit" : ""}">${shown.map(k => `<div class="card" data-card="${k}">${ed ? `<div class="htools">${tool("left", k, "Move earlier", "M15 6l-6 6 6 6")}${tool("right", k, "Move later", "M9 6l6 6-6 6")}${tool("hide", k, "Put away", "M6 6l12 12M18 6 6 18")}</div>` : ""}<h2>${CARDS[k].title?.(x) ?? CARDS[k].name}</h2><div${ed ? " inert" : ""}>${CARDS[k].html(x)}</div></div>`).join("") || `<p class="mute">All cards are put away. Press Arrange to bring some back.</p>`}</div>`;
  el.onclick = e => {
    const shop = e.target.closest("[data-shop]"); if (shop && !HM.edit) { E.shop = shop.dataset.shop; location.hash = "#/economy"; return; }
    const b = e.target.closest("[data-act]"); if (!b) return;
    const {act, k} = b.dataset, now = homeCards(), i = now.shown.indexOf(k), to = act === "left" ? i - 1 : i + 1;
    if (act === "edit" || act === "done") HM.edit = act === "edit";
    if (act === "reset") saveHome(Object.keys(CARDS).filter(k => !CARDS[k].off), Object.keys(CARDS).filter(k => CARDS[k].off));
    if (act === "hide") { saveHome(now.shown.filter(c => c !== k), [...now.away, k]); if (k === "link") HM.link = false; }
    if (act === "show") saveHome([...now.shown, k], now.away.filter(c => c !== k));
    if (/left|right/.test(act) && now.shown[to]) { now.shown.splice(i, 1); now.shown.splice(to, 0, k); saveHome(now.shown, now.away); }
    renew().then(() => $(k ? `[data-act="${act}"][data-k="${k}"]` : act === "edit" ? `[data-act="done"]` : `[data-act="edit"]`)?.focus());
  };
  if (!$("#ll", el) || ed) return;
  $("#ll").onclick = () => S.st.live_installed ? ask("Remove the live link?", `<p class="mute">Deletes the CalradiaLive folder from the game's Modules. Your saves are not affected.</p>`, "Remove", () => live(false)) :
    ask("Install the live link?", `<p class="mute">Adds a folder named CalradiaLive to the game's Modules. It only reads the campaign and writes one file in your Documents. Close the game first.</p>`, "Install", () => live(true));
  const live = async on => { const r = await call("install_live", {on}); S.st.live_installed = r.installed; S.st.live_outdated = r.outdated; toast(on ? "Installed. Make sure it is ticked in the launcher." : "Removed"); route(); };
  if ($("#lu")) $("#lu").onclick = () => ask("Update the live link?", `<p class="mute">Replaces the two files of CalradiaLive in the game's Modules. Close the game first.</p>`, "Update", () => live(true));
};
/* Dragging a card: it takes the place of the one under the pointer. */
function homeDrop(keep) {
  const d = HM.drag; HM.drag = null; if (!d?.on) return;
  document.body.classList.remove("dragging"); d.el.classList.remove("held");
  if (keep && d.el.isConnected) { const shown = $$("[data-card]").map(c => c.dataset.card); saveHome(shown, homeCards().away.filter(k => !shown.includes(k))); }
  renew();
}
addEventListener("pointerdown", e => { const el = HM.edit && !e.button && !e.target.closest("button") && e.target.closest("[data-card]"); if (el) { e.preventDefault(); HM.drag = {el, x: e.clientX, y: e.clientY, on: false, last: null}; } });
addEventListener("pointermove", e => {
  const d = HM.drag; if (!d) return;
  if (!e.buttons) return homeDrop(true);
  if (!d.on) { if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return; d.on = true; d.el.classList.add("held"); document.body.classList.add("dragging"); }
  const t = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-card]"); if (t === d.last) return;
  d.last = t; if (!t || t === d.el) return;
  if (d.el.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) t.after(d.el); else t.before(d.el);
});
addEventListener("pointerup", () => homeDrop(true)); addEventListener("pointercancel", () => homeDrop(false));
addEventListener("keydown", e => { if (e.key === "Escape" && HM.drag?.on) { e.stopImmediatePropagation(); homeDrop(false); } }, true);
addEventListener("hashchange", () => { HM.edit = false; if (!/^(#\/home)?$/.test(location.hash)) HM.link = false; });
