"use strict";
/* ---- Home ---- */
VIEWS.home = el => {
  if (!S.w) { el.innerHTML = head("Welcome") + `<div class="empty">Pick a save at the top to see your campaign.<br>The smithy, encyclopedia and planners work without one.</div>`; return; }
  const m = S.w.summary, me = hero(m.player), lv = S.live?.player, k = kingdom(m.kingdom), party = S.wb.parties.get(m.party), fiefs = S.w.settlements.filter(s => s.clan === m.clan && s.type !== "Village");
  const st = (a, b) => `<div><small>${a}</small><span class="big">${b}</span></div>`;
  el.innerHTML = head(me.name) + `<div class="card stats" style="margin-bottom:14px">${st("Date", esc(m.date))}${st("Gold", num(me.gold))}${st("Influence", num(clan(m.clan).influence))}${st("Renown", num(lv ? Math.round(lv.renown) : m.renown))}${st("Clan tier", m.tier)}${st("Troops", num(lv ? lv.troops : party?.troops))}${st("Food", num(lv ? Math.round(lv.food) : m.food))}${lv ? st("Morale", num(Math.round(lv.morale))) + st("Health", lv.health) : ""}</div>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(340px,1fr))">
    <div class="card"><h2>You</h2>${kv([["Character", heroLink(me.id)], ["Clan", clanLink(m.clan)], ["Kingdom", realm(m.kingdom)], ["Where", esc(me.where || "–")], ["Party", link("party", m.party, "Show troops and inventory")], ["Crafted weapons in this save", `<a href="#/smith/library">${num(m.crafted)}</a>`]])}</div>
    <div class="card"><h2>Family</h2><div class="list">${m.family.filter(i => i !== m.player).map(hero).map(h => `<a data-open="hero" data-id="${h.id}"><b>${esc(h.name)}</b><small>${h.id === me.spouse ? "Spouse" : me.children.includes(h.id) ? "Child" : "Relative"}, ${h.age}${h.dead ? ", dead" : ""}${h.pregnant ? `, expecting${h.due != null ? " in " + plural(h.due, "day") : ""}` : ""}</small></a>`).join("") || `<p class="mute">No family yet.</p>`}</div></div>
    <div class="card"><h2>${k ? esc(k.name) + " at war with" : "Wars"}</h2>${k ? k.wars.map(w => `<div class="row sp" style="padding:4px 0"><span>${realm(w.with)}</span><small class="mute">${plural(w.days, "day")}, lost ${num(w.lost)}, killed ${num(w.killed)}</small></div>`).join("") || `<p class="mute">At peace.</p>` : `<p class="mute">You are not in a kingdom.</p>`}</div>
    <div class="card"><h2>Your fiefs (${fiefs.length})</h2><div class="list">${fiefs.map(s => `<a data-open="settlement" data-id="${s.id}"><b>${esc(s.name)}</b><small>${num(s.prosperity)} prosperity, <span class="${s.loyalty < 30 ? "bad" : ""}">${num(s.loyalty)} loyalty</span></small></a>`).join("") || `<p class="mute">None yet.</p>`}</div></div>
    <div class="card"><h2>Your workshops (${m.workshops.length})</h2><div class="list">${m.workshops.map(w => `<a data-open="settlement" data-id="${w.settlement}"><b>${esc(S.by.workshops.get(w.type)?.name || words(w.type))}</b><small>${esc(sett(w.settlement)?.name)}, capital ${num(w.capital)}</small></a>`).join("") || `<p class="mute">None yet.</p>`}</div></div>
    <div class="card"><h2>Lately</h2>${S.w.log.filter(l => l.kind !== "prisoner").slice(0, 9).map(l => `<p>${esc(l.text)}<br><small class="mute">${esc(l.date)}</small></p>`).join("")}<a href="#/chronicle">All events</a></div>
    <div class="card"><h2>Live link</h2><p class="mute">Tracking follows every new save, including autosaves. For values that update every 3 seconds while you play, install the live link: a small read-only game module, compiled on this PC for your game version.</p><p>${S.st.live_installed ? "Installed. Tick <b>Calradia Companion Live Link</b> in the game launcher, then press Track game." : "Not installed."}</p><button id="ll">${S.st.live_installed ? "Remove live link" : "Install live link"}</button></div></div>`;
  $("#ll").onclick = () => S.st.live_installed ? ask("Remove the live link?", `<p class="mute">Deletes the CalradiaLive folder from the game's Modules. Your saves are not affected.</p>`, "Remove", () => live(false)) :
    ask("Install the live link?", `<p class="mute">Adds a folder named CalradiaLive to the game's Modules. It only reads the campaign and writes one file in your Documents. Close the game first.</p>`, "Install", () => live(true));
  const live = async on => { S.st.live_installed = await call("install_live", {on}); toast(on ? "Installed. Enable it in the launcher." : "Removed"); route(); };
};

/* ---- People ---- */
const single = h => !h.spouse || hero(h.spouse)?.dead;
VIEWS.people = el => {
  el.innerHTML = head("Characters");
  if (!S.w) { el.innerHTML += needSave(); return; }
  const me = hero(S.w.summary.player), ks = S.w.kingdoms.filter(k => !k.eliminated).map(k => [k.id, k.name]);
  const sets = {all: h => true, lords: h => h.occupation === "Lord" && !h.dead && h.age >= 18, match: h => h.occupation === "Lord" && !h.dead && h.age >= 18 && h.female !== me.female && single(h) && h.id !== me.id && h.clan !== me.clan, mine: h => h.clan === me.clan && !h.dead, notables: h => h.notable && !h.dead, free: h => h.occupation === "Wanderer" && !h.dead, kids: h => h.age < 18 && !h.dead, preg: h => h.pregnant && !h.dead, jail: h => h.state === "Prisoner", dead: h => h.dead};
  const names = {lords: "Nobles", mine: "My clan", match: "Unmarried nobles for me", free: "Wanderers", notables: "Notables", kids: "Children", preg: "Expecting", jail: "Prisoners", dead: "Dead", all: "Everyone"};
  S.people ||= "lords";
  el.innerHTML += `<div style="margin-bottom:10px">${Object.entries(names).map(([k, t]) => `<button class="chip ${S.people === k ? "on" : ""}" data-set="${k}">${t} ${num(S.w.heroes.filter(sets[k]).length)}</button>`).join("")}</div><div id="pp"></div>`;
  $("#view > div:nth-of-type(2)").onclick = e => { if (e.target.dataset.set) { S.people = e.target.dataset.set; route(); } };
  table($("#pp"), "people", {rows: S.w.heroes.filter(sets[S.people]), height: "calc(100vh - 250px)", search: h => `${h.name} ${clan(h.clan)?.name || ""} ${h.where}`,
    filters: [{k: "k", t: "All kingdoms", o: ks, f: (h, v) => kingdomOf(h) == v}, {k: "c", t: "All cultures", o: uniq(S.w.heroes.map(h => h.culture)).map(c => [c, cultureName(c)]), f: (h, v) => h.culture === v}, {k: "g", t: "Any gender", o: ["Female", "Male"], f: (h, v) => h.female === (v === "Female")}, {k: "m", t: "Married or not", o: ["Married", "Unmarried"], f: (h, v) => single(h) === (v === "Unmarried")}, {k: "r", t: "Any relation", o: [["f", "Friends (10+)"], ["e", "Enemies (-10 or less)"]], f: (h, v) => v === "f" ? h.relation >= 10 : h.relation <= -10}],
    cols: [{k: "name", t: "Name"}, {k: "age", t: "Age", r: 1}, {k: "occupation", t: "Role", v: h => words(h.occupation)}, {k: "clan", t: "Clan", v: h => clan(h.clan)?.name, h: h => clanLink(h.clan)}, {k: "kingdom", t: "Kingdom", v: h => kingdom(kingdomOf(h))?.name, h: h => realm(kingdomOf(h))}, {k: "spouse", t: "Spouse", v: h => hero(h.spouse)?.name, h: h => heroLink(h.spouse)}, {k: "children", t: "Children", r: 1, v: h => h.children.length}, {k: "relation", t: "Relation", r: 1, h: h => rel(h.relation)}, {k: "level", t: "Level", r: 1}, {k: "gold", t: "Gold", r: 1}, {k: "where", t: S.people === "dead" ? "Died" : "Where", v: h => h.dead ? h.died : h.where}], open: h => guard(OPEN.hero)(h.id)});
};
const RL_TABS = [["realms", "Kingdoms"], ["realms/clans", "Clans"], ["realms/fiefs", "Settlements"], ["realms/parties", "Parties"]];
VIEWS.realms = el => {
  el.innerHTML = head("Realms", RL_TABS, "realms"); if (!S.w) { el.innerHTML += needSave(); return; }
  const ks = S.w.kingdoms.filter(k => !k.eliminated).sort((a, b) => (b.field || 0) + (b.garrisons || 0) - (a.field || 0) - (a.garrisons || 0)), max = Math.max(...ks.map(k => (k.field || 0) + (k.garrisons || 0)));
  el.innerHTML += `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(340px,1fr))">${ks.map(k => `<div class="card"><h2>${realm(k.id)}</h2>${kv([["Ruler", heroLink(clan(k.ruling_clan)?.leader)], ["Towns / castles", `${k.towns || 0} / ${k.castles || 0}`], ["Clans", S.w.clans.filter(c => c.kingdom === k.id && !c.eliminated).length], ["Treasury", num(k.treasury)]])}${bar("In the field", k.field || 0, max)}${bar("Garrisons", k.garrisons || 0, max)}<h3>At war with</h3>${k.wars.map(w => realm(w.with)).join("<br>") || `<span class="mute">Nobody</span>`}</div>`).join("")}</div>`;
};
VIEWS["realms/clans"] = el => {
  el.innerHTML = head("Realms", RL_TABS, "realms/clans"); if (!S.w) { el.innerHTML += needSave(); return; }
  el.innerHTML += `<div id="cl"></div>`;
  table($("#cl"), "clans", {rows: S.w.clans.filter(c => !c.bandit && !c.eliminated), sort: "renown", filters: [{k: "k", t: "All kingdoms", o: S.w.kingdoms.filter(k => !k.eliminated).map(k => [k.id, k.name]), f: (c, v) => c.kingdom == v}, {k: "t", t: "All kinds", o: [["n", "Noble"], ["m", "Minor"]], f: (c, v) => c.minor === (v === "m")}], cols: [{k: "name", t: "Clan"}, {k: "k", t: "Kingdom", v: c => kingdom(c.kingdom)?.name, h: c => realm(c.kingdom)}, {k: "l", t: "Leader", v: c => hero(c.leader)?.name, h: c => heroLink(c.leader)}, {k: "r", t: "Relation", r: 1, v: c => hero(c.leader)?.relation, h: c => rel(hero(c.leader)?.relation)}, {k: "tier", t: "Tier", r: 1}, {k: "renown", t: "Renown", r: 1}, {k: "influence", t: "Influence", r: 1}, {k: "fiefs", t: "Fiefs", r: 1}, {k: "members", t: "Members", r: 1}], open: c => OPEN.clan(c.id)});
};
VIEWS["realms/fiefs"] = el => {
  el.innerHTML = head("Realms", RL_TABS, "realms/fiefs"); if (!S.w) { el.innerHTML += needSave(); return; }
  el.innerHTML += `<div id="fi"></div>`;
  table($("#fi"), "fiefs", {rows: S.w.settlements.filter(s => s.type !== "Hideout"), sort: "prosperity", filters: [{k: "t", t: "All types", o: ["Town", "Castle", "Village"], f: (s, v) => s.type === v}, {k: "k", t: "All kingdoms", o: S.w.kingdoms.filter(k => !k.eliminated).map(k => [k.id, k.name]), f: (s, v) => s.kingdom == v}, {k: "x", t: "Any state", o: [["m", "Mine"], ["s", "Under siege"], ["l", "Loyalty under 30"], ["w", "Garrison under 150"]], f: (s, v) => v === "m" ? s.clan === S.w.summary.clan : v === "s" ? s.besieged : v === "l" ? s.loyalty < 30 : s.garrison < 150}],
    cols: [{k: "name", t: "Settlement"}, {k: "type", t: "Type"}, {k: "k", t: "Kingdom", v: s => kingdom(s.kingdom)?.name, h: s => realm(s.kingdom)}, {k: "c", t: "Owner", v: s => clan(s.clan)?.name, h: s => clanLink(s.clan)}, {k: "prosperity", t: "Prosperity", r: 1}, {k: "loyalty", t: "Loyalty", r: 1}, {k: "security", t: "Security", r: 1}, {k: "food", t: "Food", r: 1}, {k: "garrison", t: "Garrison", r: 1}, {k: "militia", t: "Militia", r: 1}, {k: "hearth", t: "Hearths", r: 1}], open: s => guard(OPEN.settlement)(s.id)});
};
VIEWS["realms/parties"] = el => {
  el.innerHTML = head("Realms", RL_TABS, "realms/parties"); if (!S.w) { el.innerHTML += needSave(); return; }
  el.innerHTML += `<div id="pa"></div>`;
  table($("#pa"), "parties", {rows: S.w.parties, sort: "troops", search: partyName, filters: [{k: "t", t: "All kinds", o: uniq(S.w.parties.map(p => p.kind)), f: (p, v) => p.kind === v}, {k: "k", t: "All kingdoms", o: S.w.kingdoms.filter(k => !k.eliminated).map(k => [k.id, k.name]), f: (p, v) => clan(p.clan)?.kingdom == v}], cols: [{k: "n", t: "Party", v: partyName}, {k: "kind", t: "Kind"}, {k: "k", t: "Kingdom", v: p => kingdom(clan(p.clan)?.kingdom)?.name, h: p => realm(clan(p.clan)?.kingdom)}, {k: "troops", t: "Troops", r: 1}, {k: "wounded", t: "Wounded", r: 1}, {k: "in", t: "At", v: p => sett(p.in)?.name, h: p => settLink(p.in)}, {k: "target", t: "Heading to", v: p => sett(p.target)?.name, h: p => settLink(p.target)}, {k: "army", t: "Army", v: p => p.army ? "Yes" : ""}], open: p => guard(OPEN.party)(p.id)});
};
VIEWS.chronicle = el => {
  el.innerHTML = head("Chronicle"); if (!S.w) { el.innerHTML += needSave(); return; }
  el.innerHTML += `<div id="ch"></div>`;
  table($("#ch"), "log", {rows: S.w.log, sort: "t", search: l => l.text, filters: [{k: "k", t: "All events", o: uniq(S.w.log.map(l => l.kind)).map(k => [k, words(k)]), f: (l, v) => l.kind === v}], cols: [{k: "t", t: "Date", r: 0, v: l => -l.t, h: l => esc(l.date)}, {k: "text", t: "Event"}, {k: "kind", t: "Kind", v: l => words(l.kind)}]});
};

/* ---- Map ---- */
const M = {z: 1, x: 0, y: 0, show: {Town: 1, Castle: 1, Village: 1, Lord: 1, Caravan: 0, Bandit: 0}, fit: false};
VIEWS.map = el => {
  const places = S.w ? S.w.settlements.filter(s => s.x != null && s.type !== "Hideout") : S.st.settlements.filter(s => s.type !== "Hideout");
  const color = s => S.w ? kingdom(s.kingdom)?.color || "#8b8f98" : S.by.cultures.get(s.culture)?.color || "#8b8f98";
  el.innerHTML = head("Map") + `<div class="filters">${Object.keys(M.show).filter(k => S.w || /Town|Castle|Village/.test(k)).map(k => `<button class="chip ${M.show[k] ? "on" : ""}" data-s="${k}">${k === "Lord" ? "Lord parties" : k + "s"}</button>`).join("")}<button id="mr">Reset view</button><span class="n">${S.w ? "Colored by who owns it in your save" : "Colored by culture"}. Scroll to zoom, drag to move.</span></div><canvas id="map"></canvas><div id="mtip" hidden></div>`;
  const cv = $("#map"), g = cv.getContext("2d"), tip = $("#mtip"), xs = places.map(p => p.x), ys = places.map(p => p.y), x0 = Math.min(...xs) - 20, x1 = Math.max(...xs) + 20, y0 = Math.min(...ys) - 20, y1 = Math.max(...ys) + 20;
  let W, H, k;
  const px = p => [(p.x - x0) * k * M.z + M.x, (y1 - p.y) * k * M.z + M.y];
  const reset = () => { M.z = 1; M.x = (W - (x1 - x0) * k) / 2; M.y = (H - (y1 - y0) * k) / 2; };
  const parties = () => S.w ? S.w.parties.filter(p => p.main || (M.show[p.kind] && !p.in)) : [];
  const draw = () => {
    g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0); g.clearRect(0, 0, W, H);
    for (const p of places) if (p.type !== "Village") { const [x, y] = px(p), r = 46 * k * M.z, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, color(p) + "66"); gr.addColorStop(1, color(p) + "00"); g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r); }
    for (const p of places) { if (!M.show[p.type]) continue; const [x, y] = px(p), r = p.type === "Town" ? 6 : p.type === "Castle" ? 4 : 2; g.fillStyle = color(p); g.strokeStyle = p.besieged ? "#db7f70" : "#e9e7e2"; g.lineWidth = p.besieged ? 3 : 1; g.beginPath(); p.type === "Castle" ? g.rect(x - r, y - r, 2 * r, 2 * r) : g.arc(x, y, r, 0, 7); g.fill(); if (p.type !== "Village") g.stroke(); }
    for (const p of parties()) { if (p.main) continue; const [x, y] = px(p); g.fillStyle = kingdom(clan(p.clan)?.kingdom)?.color || (p.kind === "Bandit" ? "#db7f70" : "#cfd2d8"); g.strokeStyle = "#000"; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y - 5); g.lineTo(x + 4, y + 3); g.lineTo(x - 4, y + 3); g.closePath(); g.fill(); g.stroke(); }
    g.font = "12px Segoe UI"; g.textAlign = "center"; g.lineWidth = 3; g.strokeStyle = "#111318";
    for (const p of places) if (M.show[p.type] && (p.type === "Town" || (p.type === "Castle" && M.z > 2.2) || M.z > 4)) { const [x, y] = px(p); g.fillStyle = p.type === "Town" ? "#e9e7e2" : "#9b9ea7"; g.strokeText(p.name, x, y - 10); g.fillText(p.name, x, y - 10); }
    const me = S.w?.parties.find(p => p.main);
    if (me) { const [x, y] = px(me); g.strokeStyle = "#dca54c"; g.lineWidth = 3; g.beginPath(); g.arc(x, y, 11, 0, 7); g.stroke(); g.fillStyle = "#dca54c"; g.font = "600 13px Segoe UI"; g.strokeStyle = "#111318"; g.strokeText("You", x, y + 27); g.fillText("You", x, y + 27); }
  };
  const size = () => { if (!cv.isConnected) return; W = cv.clientWidth; H = cv.clientHeight; cv.width = W * devicePixelRatio; cv.height = H * devicePixelRatio; k = Math.min(W / (x1 - x0), H / (y1 - y0)); if (!M.fit) { reset(); M.fit = true; } draw(); };
  new ResizeObserver(size).observe(cv);
  const at = e => { const b = cv.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top; let best = null, d = 12; for (const p of [...parties(), ...places.filter(p => M.show[p.type])]) { const [x, y] = px(p), q = Math.hypot(x - mx, y - my); if (q < d) { d = q; best = p; } } return best; };
  let drag = null;
  cv.onpointerdown = e => { drag = {x: e.clientX, y: e.clientY, ox: M.x, oy: M.y, moved: false}; cv.setPointerCapture(e.pointerId); };
  cv.onpointermove = e => {
    if (drag) { M.x = drag.ox + e.clientX - drag.x; M.y = drag.oy + e.clientY - drag.y; if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) drag.moved = true; return draw(); }
    const p = at(e); tip.hidden = !p; cv.style.cursor = p ? "pointer" : "grab";
    if (p) { tip.innerHTML = p.troops != null && p.type == null ? `${esc(partyName(p))}<br><small class="mute">${num(p.troops)} troops</small>` : `${esc(p.name)}<br><small class="mute">${esc(p.type)}${S.w ? ", " + esc(clan(p.clan)?.name || "no owner") : ""}</small>`; tip.style.left = Math.min(innerWidth - 220, e.clientX + 14) + "px"; tip.style.top = e.clientY + 14 + "px"; }
  };
  cv.onpointerup = guard(async e => { const m = drag?.moved; drag = null; if (m) return; const p = at(e); if (p) await (p.type == null ? OPEN.party(p.id) : S.w ? OPEN.settlement(p.id) : OPEN.place(p.id)); });
  cv.onpointerleave = () => tip.hidden = true;
  cv.onwheel = e => { e.preventDefault(); const b = cv.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top, z = Math.max(.7, Math.min(12, M.z * Math.exp(-e.deltaY * .0015))), f = z / M.z; M.x = mx - (mx - M.x) * f; M.y = my - (my - M.y) * f; M.z = z; draw(); };
  $(".filters", el).onclick = e => { const s = e.target.dataset.s; if (s) { M.show[s] = !M.show[s]; e.target.classList.toggle("on"); draw(); } if (e.target.id === "mr") { reset(); draw(); } };
};

/* ---- Encyclopedia ---- */
const EN = {kind: "items"};
const KINDS = {
  items: ["Items", () => S.st.items, () => [{k: "name", t: "Item"}, {k: "type", t: "Type", v: i => words(i.type)}, {k: "tier", t: "Tier", r: 1}, {k: "value", t: "Value", r: 1}, {k: "weight", t: "Weight", r: 1}, {k: "culture", t: "Culture", v: i => cultureName(i.culture)}], i => OPEN.item(i.id), () => [{k: "t", t: "All types", o: uniq(S.st.items.map(i => i.type)).map(t => [t, words(t)]), f: (i, v) => i.type === v}]],
  troops: ["Troops", () => S.st.troops, () => [{k: "name", t: "Unit"}, {k: "culture", t: "Culture", v: t => cultureName(t.culture)}, {k: "group", t: "Formation"}, {k: "tier", t: "Tier", r: 1}], t => OPEN.troop(t.id)],
  settlements: ["Settlements", () => S.st.settlements, () => [{k: "name", t: "Settlement"}, {k: "type", t: "Type"}, {k: "culture", t: "Culture", v: t => cultureName(t.culture)}, {k: "v", t: "Produces", v: s => S.by.villages.get(s.village_type)?.name}], s => OPEN.place(s.id), () => [{k: "t", t: "All types", o: ["Town", "Castle", "Village", "Hideout"], f: (i, v) => i.type === v}]],
  clans: ["Clans", () => S.st.clans, () => [{k: "name", t: "Clan"}, {k: "kingdom", t: "Starts in", v: c => S.by.skingdoms.get(c.kingdom)?.name}, {k: "culture", t: "Culture", v: t => cultureName(t.culture)}, {k: "tier", t: "Tier", r: 1}], c => OPEN.text("sclans|" + c.id)],
  kingdoms: ["Kingdoms", () => S.st.kingdoms, () => [{k: "name", t: "Kingdom"}, {k: "culture", t: "Culture", v: t => cultureName(t.culture)}, {k: "text", t: "About", wrap: 1}], c => OPEN.text("skingdoms|" + c.id)],
  cultures: ["Cultures", () => S.st.cultures.filter(c => c.main), () => [{k: "name", t: "Culture"}, {k: "text", t: "About", wrap: 1}], c => OPEN.text("cultures|" + c.id)],
  skills: ["Skills", () => S.st.skills, () => [{k: "name", t: "Skill"}, {k: "attribute_name", t: "Attribute"}, {k: "text", t: "About", wrap: 1}], c => OPEN.text("skills|" + c.id)],
  perks: ["Perks", () => S.st.perks, () => [{k: "name", t: "Perk"}, {k: "skill", t: "Skill", v: p => skillName(p.skill)}, {k: "level", t: "Level", r: 1}, {k: "primary", t: "Effect", wrap: 1}], p => OPEN.perk(p.id), () => [{k: "s", t: "All skills", o: S.st.skills.map(s => [s.id, s.name]), f: (p, v) => p.skill === v}]],
  policies: ["Policies", () => S.st.policies, () => [{k: "name", t: "Policy"}, {k: "e", t: "Effects", v: p => p.effects.join(" "), wrap: 1}], p => OPEN.policy(p.id)],
  buildings: ["Buildings", () => S.st.buildings, () => [{k: "name", t: "Building"}, {k: "text", t: "About", wrap: 1}], b => OPEN.text("buildings|" + b.id)],
  modifiers: ["Item qualities", () => S.st.modifiers.map(m => ({...m, name: (m.name || m.id).replace(/\{.*?\}/g, "").trim()})), () => [{k: "name", t: "Quality"}, {k: "id", t: "Applies to", v: m => words(m.id)}, {k: "damage", t: "Damage", r: 1}, {k: "speed", t: "Speed", r: 1}, {k: "armor", t: "Armor", r: 1}, {k: "price", t: "Price ×", r: 1}]],
};
VIEWS.encyclopedia = el => {
  const [, rows, cols, open, filters] = KINDS[EN.kind];
  el.innerHTML = head("Encyclopedia") + `<div style="margin-bottom:10px" id="ek">${Object.entries(KINDS).map(([k, v]) => `<button class="chip ${k === EN.kind ? "on" : ""}" data-k="${k}">${v[0]}</button>`).join("")}</div><div id="en"></div>`;
  $("#ek").onclick = e => { if (e.target.dataset.k) { EN.kind = e.target.dataset.k; VIEWS.encyclopedia(el); } };
  table($("#en"), "en" + EN.kind, {rows: rows(), cols: cols(), open, filters: filters?.() || [], height: "calc(100vh - 250px)", search: r => `${r.name} ${r.primary || ""} ${(r.effects || []).join(" ")}`});
};

/* ---- Community ---- */
const SHARE = {designs: "Weapon design", builds: "Character build", loadouts: "Loadout", armies: "Army plan", policies: "Policy set"};
VIEWS.community = async el => {
  el.innerHTML = head("Community") + `<div class="three"><div class="card"><h2>Shared on bannerlorddb.com</h2><div id="cp"><p class="mute">Loading…</p></div></div><div class="card"><h2>Share with a friend</h2><p class="mute">Turn anything you saved into text you can send, or load text someone sent you.</p><label class="field"><span>Pick something to share</span><select id="cs"><option value="">Choose…</option></select></label><div class="row"><button id="cc">Copy share text</button><button id="ci" class="pri">Load share text</button></div></div></div>`;
  const mine = [];
  for (const k of Object.keys(SHARE)) for (const e of await call("list_saved", {kind: k})) mine.push({k, e});
  if (!$("#cs")) return;
  $("#cs").innerHTML += mine.map((m, i) => `<option value="${i}">${esc(SHARE[m.k])}: ${esc(m.e.name)}</option>`).join("");
  $("#cc").onclick = () => { const m = mine[$("#cs").value]; if (!m) return toast(mine.length ? "Pick something to share first" : "Save a design, build or loadout first"); const {id, updated, ...entry} = m.e; copy(JSON.stringify({calradia: 1, kind: m.k, entry}), "Share text copied"); };
  $("#ci").onclick = () => ask("Load share text", `<textarea aria-label="Share text"></textarea>`, "Load", async d => {
    const t = $("textarea", d).value.trim();
    let x; try { x = JSON.parse(t); } catch { x = null; }
    if (t.includes("<CraftedItem")) { const r = await call("parse_code", {text: t}); x = {calradia: 1, kind: "designs", entry: r}; }
    if (x?.calradia !== 1 || !SHARE[x.kind] || typeof x.entry !== "object") throw new Error("That is not share text from this app");
    await call("save_entry", {kind: x.kind, entry: cleanEntry(x.kind, x.entry)}); toast(`${SHARE[x.kind]} added to your saved list`);
  });
  try {
    const posts = await call("community");
    if (!$("#cp")) return;
    const map = {head: "Head", body: "Body", cape: "Cape", gloves: "Gloves", leg: "Leg", weapon0: "Weapon 1", weapon1: "Weapon 2", weapon2: "Weapon 3", weapon3: "Weapon 4", horse: "Horse", harness: "Harness"};
    $("#cp").innerHTML = posts.map((p, i) => { const eq = p.payload?.equipped; return `<div style="padding:10px 0;border-top:1px solid var(--line)"><div class="row sp"><b>${esc(p.name)}</b><small class="mute">by ${esc(p.author)}, score ${esc(p.score)}, saved ${esc(p.saves)} times</small></div>${p.description ? `<p>${esc(p.description)}</p>` : ""}<p class="mute">${esc(words(p.kind))}</p>${eq ? `<p>${Object.values(eq).map(x => itemLink(x)).join(", ")}</p><button data-i="${i}">Save to my loadouts</button>` : ""}</div>`; }).join("") || `<p class="mute">Nobody has shared a build for the base game yet.</p>`;
    $("#cp").onclick = guard(async e => { if (!e.target.dataset.i) return; const p = posts[e.target.dataset.i]; const items = Object.fromEntries(Object.entries(p.payload.equipped).filter(([k, v]) => map[k] && S.by.items.has(v)).map(([k, v]) => [map[k], v])); await call("save_entry", {kind: "loadouts", entry: {name: p.name, items}}); toast("Saved to your loadouts"); });
  } catch (e) { if ($("#cp")) $("#cp").innerHTML = `<p class="mute">Could not reach bannerlorddb.com. Everything else works offline.</p>`; }
};
/* Shared text comes from other people: keep only known fields of the right type. */
function cleanEntry(kind, e) {
  const n = v => Math.max(0, Math.min(100000, Math.round(+v) || 0)), nums = o => Object.fromEntries(Object.entries(o || {}).slice(0, 200).map(([k, v]) => [String(k), n(v)])), name = String(e.name || "Shared").slice(0, 80);
  if (kind === "designs") return {name, template: String(e.template), design: e.design};
  if (kind === "loadouts") return {name, items: Object.fromEntries(Object.entries(e.items || {}).filter(([k, v]) => LSLOT[k] && S.by.items.has(v)))};
  if (kind === "armies") return {name, plan: Object.fromEntries(Object.entries(nums(e.plan)).filter(([k]) => S.by.troops.has(k)))};
  if (kind === "policies") return {name, ids: (Array.isArray(e.ids) ? e.ids : []).filter(i => S.by.policies.has(i))};
  return {name, level: Math.max(1, n(e.level)), extra: [n(e.extra?.[0]), n(e.extra?.[1])], attrs: Object.fromEntries(ATTR.map(a => [a, Math.min(10, n(e.attrs?.[a]))])), focus: Object.fromEntries(Object.entries(nums(e.focus)).filter(([k]) => S.by.skills.has(k)).map(([k, v]) => [k, Math.min(5, v)])), skills: Object.fromEntries(Object.entries(nums(e.skills)).filter(([k]) => S.by.skills.has(k))), perks: (Array.isArray(e.perks) ? e.perks : []).filter(p => S.by.perks.has(p))};
}
