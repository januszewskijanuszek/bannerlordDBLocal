"use strict";
const ARMOR = i => i.armor != null && `${i.head} / ${i.body} / ${i.arm} / ${i.leg}`;
const skillName = id => S.by.skills.get(id)?.name || words(id);
const skillBars = sk => S.st.skills.filter(s => sk[s.id] != null).map(s => bar(s.name, sk[s.id], 330)).join("");
const ideology = p => ["authoritarian", "oligarchic", "egalitarian"].map(k => `<span class="chip">${words(k)} ${p[k] > 0 ? "+" : ""}${p[k]}</span>`).join("");
const troopLink = id => S.by.troops.get(id) ? link("troop", id, S.by.troops.get(id).name) : esc(words(id));
const itemLink = (id, name) => S.by.items.get(id) ? `<a data-open="item" data-id="${esc(id)}">${withIcon(id, esc(name || itemName(id)))}</a>` : withIcon(id, esc(name || words(id)));
const itemCol = t => ({k: "name", t, h: i => withIcon(i.id, esc(i.name))});
const makesChips = list => list.map(m => `<span class="chip">${withIcon(m.item, `${esc(m.name)} ${m.per_day}/day`)}</span>`).join("");

const OPEN = {
  item(id) {
    const i = S.by.items.get(id); if (!i) return;
    const wears = S.st.troops.filter(t => t.sets.some(s => Object.values(s).includes(id)));
    drawer(`<h1>${esc(i.name)}</h1><p class="mute">${esc(words(i.type))} · ${esc(cultureName(i.culture))}</p>${picture("item", id, "show")}${kv([["Tier", i.tier || "–"], ["Value", num(i.value)], ["Weight", num(i.weight)], i.armor != null && ["Head / body / arm / leg", ARMOR(i)], i.material && ["Material", esc(i.material)],
      i.speed && ["Speed", i.speed], i.maneuver && ["Maneuver", i.maneuver], i.charge && ["Charge damage", i.charge], i.hp && ["Hit points", i.hp], ["Sold in markets", i.merch ? "Yes" : "No"], i.civilian && ["Civilian", "Yes"]])}
      ${(i.usages || []).map(u => `<h3>${esc(words(u.class))}</h3>${kv([u.swing_damage && ["Swing", `${u.swing_damage} ${esc(u.swing_type)}, speed ${u.swing_speed}`], u.thrust_damage && ["Thrust", `${u.thrust_damage} ${esc(u.thrust_type)}, speed ${u.thrust_speed}`], u.length && ["Reach", u.length], u.handling && ["Handling", u.handling], u.missile_speed && ["Missile speed", u.missile_speed], u.accuracy && ["Accuracy", u.accuracy], u.stack && ["Stack / hit points", u.stack]])}`).join("")}
      ${wears.length ? `<h3>Carried by</h3>${wears.slice(0, 30).map(t => `<div>${troopLink(t.id)} <small class="mute">tier ${t.tier}</small></div>`).join("")}` : ""}`);
  },
  troop(id) {
    const t = S.by.troops.get(id); if (!t) return;
    drawer(`<h1>${esc(t.name)}</h1><p class="mute">${esc(cultureName(t.culture))} · ${esc(t.group)}</p>${kv([["Tier", t.tier], ["Level", t.level], ["Daily wage", t.wage], ["Average armor", num(t.armor)], t.upgrade_needs && ["Upgrade needs", esc(words(t.upgrade_needs))]])}
      ${t.from ? `<h3>Upgrades from</h3>${t.from.map(troopLink).join(", ")}` : ""}${t.upgrades.length ? `<h3>Upgrades to</h3>${t.upgrades.map(troopLink).join(", ")}` : ""}<h3>Skills</h3>${skillBars(t.skills)}
      <h3>Equipment</h3>${t.sets.map((s, i) => `<details ${i ? "" : "open"}><summary>Set ${i + 1}</summary>${kv(Object.entries(s).map(([k, v]) => [words(k.replace("Item", "Weapon ").replace("HorseHarness", "Harness")).replace(/\d/, d => +d + 1), itemLink(v)]))}</details>`).join("")}`);
  },
  lord(id) {
    const l = S.by.lords.get(id) || S.by.wanderers.get(id); if (!l) return;
    const n = x => S.by.lords.get(x) ? link("lord", x, S.by.lords.get(x).name) : null, c = S.by.sclans.get(l.clan);
    drawer(`<h1>${esc(l.name)}</h1><p class="mute">At the start of a new campaign</p>${picture("hero", S.sid?.heroes.get(id)?.id, "show face")}${kv([["Culture", esc(cultureName(l.culture))], c && ["Clan", esc(c.name)], ["Age", l.age], ["Gender", l.female ? "Female" : "Male"], n(l.spouse) && ["Spouse", n(l.spouse)], n(l.father) && ["Father", n(l.father)], n(l.mother) && ["Mother", n(l.mother)]])}
      ${Object.entries(l.traits).filter(([k]) => /Mercy|Valor|Honor|Generosity|Calculating/.test(k)).map(([k, v]) => `<span class="chip">${k} ${v > 0 ? "+" : ""}${v}</span>`).join("")}<h3>Skills</h3>${skillBars(l.skills)}<h3>Starting equipment</h3>${kv(Object.entries(l.sets[0] || {}).map(([k, v]) => [words(k.replace("Item", "Weapon ")).replace(/\d/, d => +d + 1), itemLink(v)]))}${l.text ? `<h3>Story</h3><p>${esc(l.text)}</p>` : ""}`);
  },
  async hero(id) {
    const h = await call("hero", {id: +id}), live = hero(h.id);
    Object.assign(h, {relation: live.relation, where: live.where, gold: live.gold, state: live.state, dead: live.dead, party: live.party, spouse: live.spouse, pregnant: live.pregnant, clan: live.clan});
    const fam = (t, ids) => ids.length ? [[t, ids.map(heroLink).join(", ")]] : [], sib = S.w.heroes.filter(x => x.id !== h.id && ((h.father && x.father === h.father) || (h.mother && x.mother === h.mother))).map(x => x.id);
    drawer(`<h1 class="${stateClass(h)}">${esc(h.name)}</h1><p class="mute">${esc(words(h.occupation))}, ${h.age}${h.dead ? ", died " + esc(h.died || "") : ""}</p>${picture("hero", h.id, "show face")}${followButton("hero", h.sid, !!heroPlace(live))}
      ${kv([["Clan", clanLink(h.clan)], ["Kingdom", realm(kingdomOf(h))], ["Where", `<span class="${stateClass(h)}">${esc(h.where || "–")}</span>`], h.id !== S.w.summary.player && ["Relation with you", rel(h.relation)], ["Status", esc(words(h.state))], ["Level", h.level], ["Gold", num(h.gold)], ["Health", h.health], ["Culture", esc(cultureName(h.culture))], ["Born", esc(h.born)], h.governor && ["Governs", settLink(h.governor)], h.romance && h.romance !== "Untested" && ["Courtship with you", esc(words(h.romance))], h.party && ["Party", link("party", h.party, "Show party")]])}
      <h3>Family</h3>${kv([["Spouse", h.spouse ? heroLink(h.spouse) : "Unmarried"], ...fam("Former spouses", h.ex), ...fam("Father", h.father ? [h.father] : []), ...fam("Mother", h.mother ? [h.mother] : []), ...fam("Children", h.children), ...fam("Siblings", sib), h.pregnant && ["Expecting", h.due != null ? `in ${plural(h.due, "day")}` : "Yes"]])}
      ${Object.keys(h.traits).length ? `<h3>Personality</h3>${Object.entries(h.traits).map(([k, v]) => `<span class="chip">${esc(k)} ${v > 0 ? "+" : ""}${v}</span>`).join("")}` : ""}
      <h3>Attributes</h3>${Object.entries(h.attributes).map(([k, v]) => `<span class="chip">${esc(words(k))} ${v}</span>`).join("")}<h3>Skills</h3>${skillBars(h.skills)}
      ${["battle", "civilian"].map(k => h.gear[k].length ? `<h3>${words(k)} equipment</h3>${kv(h.gear[k].map(g => [g.slot, itemLink(g.id, g.name)]))}` : "").join("")}
      ${h.workshops.length ? `<h3>Workshops</h3>${h.workshops.map(w => `<div>${esc(S.by.workshops.get(w.type)?.name || words(w.type))} in ${settLink(w.settlement)}</div>`).join("")}` : ""}
      ${h.perks.length ? `<details style="margin-top:14px"><summary>${plural(h.perks.length, "perk")}</summary>${h.perks.map(p => S.by.perks.get(p)).filter(Boolean).map(p => `<div>${esc(p.name)} <small class="mute">${esc(skillName(p.skill))} ${p.level}</small></div>`).join("")}</details>` : ""}
      <div class="row" style="margin-top:16px"><button data-h="build">Open in character builder</button><button data-h="gear">Open gear as loadout</button></div>`);
    $("#dbody").onclick = e => {
      if (e.target.dataset.h === "build") { buildFrom(h); location.hash = "#/character"; if (location.hash === "#/character") route(); }
      if (e.target.dataset.h === "gear") { L.items = Object.fromEntries(h.gear.battle.filter(g => S.by.items.has(g.id)).map(g => [g.slot, g.id])); L.name = h.name; const lost = h.gear.battle.length - Object.keys(L.items).length; location.hash = "#/equipment/loadout"; if (lost) toast(`${plural(lost, "item")} could not be copied (crafted or from a mod)`); }
    };
  },
  clan(id) {
    const c = clan(+id); if (!c) return;
    const m = S.w.heroes.filter(h => h.clan === c.id && !h.dead).sort((a, b) => b.level - a.level), f = S.w.settlements.filter(s => s.clan === c.id && s.type !== "Village");
    drawer(`<h1>${esc(c.name)}</h1><p class="mute">${c.minor ? "Minor clan" : "Noble clan"}${c.mercenary ? ", under mercenary contract" : ""}</p>${bigFlag(c.sid, kingdom(c.kingdom)?.color)}${kv([["Kingdom", realm(c.kingdom)], ["Leader", heroLink(c.leader)], ["Tier", c.tier], ["Renown", num(c.renown)], ["Influence", num(c.influence)], ["Culture", esc(cultureName(c.culture))]])}
      <h3>Fiefs</h3>${f.map(s => settLink(s.id)).join(", ") || "None"}<h3>Members</h3>${m.map(h => `<div class="row sp"><span>${heroLink(h.id)} <small class="mute">${h.age}</small></span><small class="mute">${esc(h.where)}</small></div>`).join("")}`);
  },
  kingdom(id) {
    const k = kingdom(+id); if (!k) return;
    const cs = S.w.clans.filter(c => c.kingdom === k.id && !c.eliminated).sort((a, b) => b.renown - a.renown);
    drawer(`<h1>${esc(k.name)}</h1>${realmFlag(k)}${kv([["Ruler", heroLink(clan(k.ruling_clan)?.leader)], ["Towns / castles", `${k.towns || 0} / ${k.castles || 0}`], ["Troops in the field", num(k.field || 0)], ["Garrisons", num(k.garrisons || 0)], ["Treasury", num(k.treasury)]])}
      <h3>At war with</h3>${k.wars.map(w => `<div class="row sp"><span>${realm(w.with)}</span><small class="mute">${plural(w.days, "day")}, lost ${num(w.lost)}, killed ${num(w.killed)}</small></div>`).join("") || "Nobody"}
      <h3>Policies</h3>${k.policies.map(p => link("policy", p, S.by.policies.get(p)?.name || words(p))).join(", ") || "None"}<h3>Clans</h3>${cs.map(c => `<div class="row sp">${clanLink(c.id)}<small class="mute">tier ${c.tier}, ${plural(c.fiefs, "fief")}</small></div>`).join("")}<p style="margin-top:14px">${esc(k.text)}</p>`);
  },
  async settlement(id) {
    const s = {...await call("settlement", {id: +id}), ...pick(sett(+id), ["clan", "kingdom", "prosperity", "loyalty", "security", "food", "besieged", "name"])}, st = S.by.settlements.get(s.sid);
    const v = S.by.villages.get(s.village_type);
    drawer(`<h1>${esc(s.name)}</h1><p class="mute">${esc(s.type)}${s.besieged ? ", <span class='bad'>under siege</span>" : ""}${s.state && s.state !== "Normal" ? ", " + esc(words(s.state)) : ""}</p>${pinButton(s.sid, sett(+id)?.x)}
      ${kv([["Owner", clanLink(s.clan)], ["Kingdom", realm(s.kingdom)], s.bound && ["Belongs to", settLink(s.bound)], s.prosperity != null && ["Prosperity", num(s.prosperity)], s.loyalty != null && ["Loyalty", num(s.loyalty)], s.security != null && ["Security", num(s.security)], s.food != null && ["Food stocks", num(s.food)], s.garrison != null && ["Garrison", num(s.garrison)], ["Militia", num(s.militia)], s.hearth != null && ["Hearths", num(s.hearth)], s.governor !== undefined && ["Governor", heroLink(s.governor)]])}
      ${v ? `<h3>Produces (${esc(v.name)})</h3>${makesChips(v.makes)}` : ""}${s.villages.length ? `<h3>Villages</h3>${s.villages.map(settLink).join(", ")}` : ""}
      ${s.notables.length ? `<h3>Notables</h3>${s.notables.map(n => `<div class="row sp"><span>${heroLink(n)} <small class="mute">${esc(words(hero(n).occupation))}</small></span>${rel(hero(n).relation)}</div>`).join("")}` : ""}
      ${s.workshops.length ? `<h3>Workshops</h3>${s.workshops.map(w => `<div class="row sp"><span>${esc(S.by.workshops.get(w.type)?.name || words(w.type))}</span>${heroLink(w.owner)}</div>`).join("")}` : ""}
      ${s.buildings.length ? `<h3>Buildings</h3>${kv(s.buildings.filter(b => !/daily/.test(b.id)).map(b => [S.by.buildings.get(b.id)?.name || words(b.id), `Level ${b.level}`]))}` : ""}${st?.text ? `<p style="margin-top:14px">${esc(st.text)}</p>` : ""}`);
  },
  async party(id) {
    const q = S.wb.parties.get(String(id).startsWith("live:") ? id : +id), p = String(id).startsWith("live:") ? {...q, members: [], prisoners: [], items: []} : {...await call("party", {id: +id}), ...pick(q || {}, ["troops", "in", "target", "leader", "clan"])}, rows = r => r.map(x => `<div class="row sp"><span>${x.hero ? heroLink(x.hero) : x.troop ? troopLink(x.troop) : esc(x.name)}</span><span class="num">${num(x.count)}${x.wounded ? ` <small class="bad">${x.wounded} wounded</small>` : ""}</span></div>`).join("");
    drawer(`<h1>${esc(partyName(p))}</h1><p class="mute">${esc(p.kind)}</p>${followButton(p.leader && hero(p.leader) ? "hero" : "party", hero(p.leader)?.sid || p.sid)}${kv([["Leader", heroLink(p.leader)], ["Clan", clanLink(p.clan)], ["Troops", num(p.troops)], ["Wounded", num(p.wounded)], ["At", settLink(p.in)], ["Heading to", settLink(p.target)], ["Orders", esc(p.behavior || "–")], ["In an army", p.army ? "Yes" : "No"]])}
      ${p.members.length ? `<h3>Troops</h3>${rows(p.members)}` : `<p class="mute">This party appeared after the last save. Its troops show once the game saves.</p>`}${p.prisoners.length ? `<h3>Prisoners</h3>${rows(p.prisoners)}` : ""}${p.items.length ? `<h3>Inventory</h3>${p.items.map(i => `<div class="row sp"><span>${itemLink(i.id, i.name)}</span><span class="num">${num(i.count)}</span></div>`).join("")}` : ""}
      <div class="row" style="margin-top:14px"><button data-army>Open in army planner</button></div>`);
    $("#dbody").onclick = e => { if (e.target.dataset.army == null) return; const known = p.members.filter(m => m.troop); if (!known.length) return toast("This party only has heroes or troops from mods"); A.plan = Object.fromEntries(known.map(m => [m.troop, m.count])); location.hash = "#/troops/planner"; };
  },
  policy(id) { const p = S.by.policies.get(id); if (p) drawer(`<h1>${esc(p.name)}</h1><p style="margin-top:10px">${esc(p.text)}</p><h3>Effects</h3>${p.effects.map(x => `<p>${esc(x)}</p>`).join("")}<h3>Ideology</h3>${ideology(p)}`); },
  perk(id) { const p = S.by.perks.get(id); if (p) drawer(`<h1>${esc(p.name)}</h1><p class="mute">${esc(skillName(p.skill))} ${p.level}</p><h3>${esc(words(p.primary_role))}</h3><p>${esc(p.primary)}</p>${p.secondary ? `<h3>${esc(words(p.secondary_role))}</h3><p>${esc(p.secondary)}</p>` : ""}${p.alt ? `<h3>Alternative</h3>${link("perk", p.alt, S.by.perks.get(p.alt)?.name)}` : ""}`); },
  place(id) { const s = S.by.settlements.get(id); if (!s) return; const v = S.by.villages.get(s.village_type); drawer(`<h1>${esc(s.name)}</h1><p class="mute">${esc(s.type)}, ${esc(cultureName(s.culture))}</p>${pinButton(s.id, s.x)}${v ? `<h3>Produces</h3>${makesChips(v.makes)}` : ""}<p style="margin-top:12px">${esc(s.text)}</p>`); },
  text(id) { const [k, i] = id.split("|"), x = S.by[k].get(i), c = k === "sclans" && S.sid?.clans.get(i), r = k === "skingdoms" ? S.sid?.kingdoms.get(i) : c && kingdom(c.kingdom); if (x) drawer(`<h1>${esc(x.name)}</h1>${c ? bigFlag(c.sid, r?.color) : r ? realmFlag(r) : ""}<p style="margin-top:12px">${esc(x.text || "")}</p>${x.makes ? makesChips(x.makes) : ""}`); },
};
const pick = (o, ks) => Object.fromEntries(ks.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
const kingdomOf = h => clan(h.clan)?.kingdom ?? null;
const partyName = p => p.main ? "Your party" : p.leader && hero(p.leader) ? `${hero(p.leader).name}'s ${p.kind === "Caravan" ? "caravan" : "party"}` : `${words(p.kind)} party`;
document.addEventListener("click", guard(async e => { const a = e.target.closest("[data-open]"); if (a) { e.preventDefault(); await OPEN[a.dataset.open](a.dataset.id); } }));
