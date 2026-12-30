"use strict";
/* ---- Character builder. Rules from the game's character development model:
   limit = (attribute - 1) * 10 + focus * 30, rate = 1.25 * (1 + 0.4 * attribute + focus), falling past the limit. */
const ATTR = ["vigor", "control", "endurance", "cunning", "social", "intelligence"];
const B = {name: "", level: 1, extra: [0, 0], attrs: null, focus: {}, skills: {}, perks: [], open: "OneHanded"};
const blankBuild = () => Object.assign(B, {name: "", level: 1, extra: [0, 0], attrs: Object.fromEntries(ATTR.map(a => [a, 2])), focus: {}, skills: {}, perks: []});
function buildFrom(h) {
  Object.assign(B, {name: h.name, level: h.level || 1, attrs: Object.fromEntries(ATTR.map(a => [a, h.attributes[a] || 0])), focus: {...h.focus}, skills: {...h.skills}, perks: [...h.perks], extra: [0, 0]});
  const s = spent(); B.extra = [Math.max(0, s.a + h.unspent[0] - budget().a), Math.max(0, s.f + h.unspent[1] - budget().f)];
}
const spent = () => ({a: ATTR.reduce((n, a) => n + B.attrs[a], 0), f: Object.values(B.focus).reduce((n, v) => n + v, 0)});
const budget = () => ({a: 21 + Math.floor(B.level / 4) + B.extra[0], f: 16 + B.level - 1 + B.extra[1]});
const limitOf = s => Math.max(0, (B.attrs[s.attribute] - 1) * 10) + (B.focus[s.id] || 0) * 30;
const rateOf = s => { const over = (B.skills[s.id] || 0) - limitOf(s); return Math.max(0, 1.25 * (1 + .4 * B.attrs[s.attribute] + (B.focus[s.id] || 0) - (over > 0 ? 1 + .1 * over : 0))); };
VIEWS.character = el => {
  if (!B.attrs) blankBuild();
  const s = S.by.skills.get(B.open), sp = spent(), bg = budget(), over = (a, b) => a > b ? "bad" : "good";
  const step = (k, id, v, lo, hi) => `<span class="row" style="flex-wrap:nowrap;gap:4px"><button data-st="${k}" data-id="${id}" data-d="-1" ${v <= lo ? "disabled" : ""} aria-label="Less">−</button><b class="num" style="width:22px;text-align:center">${v}</b><button data-st="${k}" data-id="${id}" data-d="1" ${v >= hi ? "disabled" : ""} aria-label="More">+</button></span>`;
  const levels = uniq(S.st.perks.filter(p => p.skill === s.id).map(p => p.level)).sort((a, b) => a - b);
  el.innerHTML = head("Character builder") + `<div class="three"><div><div class="card"><div class="row sp"><div class="stats"><div><small>Level</small><input type="number" min="1" max="62" value="${B.level}" id="bl" aria-label="Level"></div>
    <div><small>Attribute points</small><span class="big ${over(sp.a, bg.a)}">${sp.a} / ${bg.a}</span></div><div><small>Focus points</small><span class="big ${over(sp.f, bg.f)}">${sp.f} / ${bg.f}</span></div>
    <div><small>Extra points (attribute, focus)</small><input type="number" id="ea" min="0" value="${B.extra[0]}" aria-label="Extra attribute points"> <input type="number" id="ef" min="0" value="${B.extra[1]}" aria-label="Extra focus points"></div></div><div class="row">${S.w ? `<button id="bme">Load my character</button>` : ""}<button id="bnew">Start over</button></div></div></div>
    <div class="grid" style="margin-top:14px;grid-template-columns:repeat(auto-fill,minmax(270px,1fr))">${ATTR.map(a => { const sk = S.st.skills.filter(x => x.attribute === a); return `<div class="card"><div class="row sp"><h2 style="margin:0">${words(a)}</h2>${step("attr", a, B.attrs[a], 0, 10)}</div>${sk.map(x => `<div style="margin-top:12px;border-top:1px solid var(--line);padding-top:8px"><div class="row sp"><a data-skill="${x.id}" ${x.id === B.open ? `style="font-weight:600"` : ""}>${esc(x.name)}</a><input type="number" min="0" max="1023" value="${B.skills[x.id] || 0}" data-sk="${x.id}" aria-label="${esc(x.name)} level"></div><div class="row sp" style="margin-top:4px"><small class="mute">Limit ${limitOf(x)}, learns ×${rateOf(x).toFixed(2)}</small>${step("focus", x.id, B.focus[x.id] || 0, 0, 5)}</div></div>`).join("")}</div>`; }).join("")}</div>
    <div class="card" style="margin-top:14px"><div class="row sp"><h2 style="margin:0">${esc(s.name)} perks</h2><small class="mute">Dimmed perks need a higher skill</small></div><p class="mute">${esc(s.text)}</p><div class="perks">${levels.map(l => { const p = S.st.perks.filter(x => x.skill === s.id && x.level === l); return `<span class="num">${l}</span>${p.slice(0, 2).map(x => `<button class="perk ${B.perks.includes(x.id) ? "on" : ""} ${(B.skills[s.id] || 0) < l ? "no" : ""}" data-perk="${esc(x.id)}" ${p.length === 1 ? `style="grid-column:span 2"` : ""}><b>${esc(x.name)}</b><small>${esc(words(x.primary_role))}: ${esc(x.primary)}</small>${x.secondary ? `<small>${esc(words(x.secondary_role))}: ${esc(x.secondary)}</small>` : ""}</button>`).join("")}`; }).join("")}</div></div></div>
    <div><div id="blist"></div><div class="card" style="margin-top:14px"><h2>Chosen perks (${B.perks.length})</h2><input type="search" id="bq" placeholder="Search effects" style="width:100%;margin-bottom:8px" aria-label="Search effects"><div id="bsum" style="max-height:50vh;overflow:auto"></div></div></div></div>`;
  const sum = q => $("#bsum").innerHTML = B.perks.map(p => S.by.perks.get(p)).filter(p => p && (!q || (p.name + p.primary + p.secondary).toLowerCase().includes(q.toLowerCase()))).map(p => `<p><b>${esc(p.name)}</b> <small class="mute">${esc(skillName(p.skill))} ${p.level}</small><br><small>${esc(p.primary)} ${esc(p.secondary)}</small></p>`).join("") || `<p class="mute">None yet.</p>`;
  sum("");
  const again = () => { const y = $("#view").scrollTop; VIEWS.character(el); $("#view").scrollTop = y; };
  $("#bq").oninput = e => sum(e.target.value);
  el.onchange = e => { const t = e.target, v = Math.max(0, +t.value || 0); if (t.id === "bl") B.level = Math.max(1, Math.min(62, v)); else if (t.id === "ea") B.extra[0] = v; else if (t.id === "ef") B.extra[1] = v; else if (t.dataset.sk) B.skills[t.dataset.sk] = Math.min(1023, v); else return; again(); };
  el.onclick = guard(async e => {
    const t = e.target.closest("[data-st],[data-skill],[data-perk],#bme,#bnew"); if (!t) return;
    if (t.dataset.st) { const o = t.dataset.st === "attr" ? B.attrs : B.focus; o[t.dataset.id] = (o[t.dataset.id] || 0) + +t.dataset.d; }
    else if (t.dataset.skill) B.open = t.dataset.skill;
    else if (t.dataset.perk) { const p = S.by.perks.get(t.dataset.perk); B.perks = B.perks.includes(p.id) ? B.perks.filter(x => x !== p.id) : [...B.perks.filter(x => x !== p.alt), p.id]; }
    else if (t.id === "bnew") blankBuild();
    else buildFrom(await call("hero", {id: S.w.summary.player}));
    again();
  });
  savedList($("#blist"), "builds", {title: "My builds", empty: "Save a build to come back to it.", describe: b => "level " + b.level, current: () => ({...pick(B, ["name", "level", "extra", "attrs", "focus", "skills", "perks"])}), load: b => { Object.assign(B, structuredClone(pick(b, ["name", "level", "extra", "attrs", "focus", "skills", "perks"]))); again(); }}).catch(e => toast(e.message));
};

/* ---- Equipment ---- */
const EQ_TABS = [["equipment", "Ranking"], ["equipment/compare", "Compare"], ["equipment/loadout", "Loadout"]];
const WEAPONS = ["OneHandedWeapon", "TwoHandedWeapon", "Polearm", "Thrown", "Bow", "Crossbow", "Arrows", "Bolts", "Shield"], ARMORS = ["HeadArmor", "BodyArmor", "LegArmor", "HandArmor", "Cape", "HorseHarness"];
const EQ = {type: "OneHandedWeapon", cmp: []};
const c_ = (k, t) => ({k, t, r: 1});
const eqCols = t => t === "Horse" ? [c_("speed", "Speed"), c_("maneuver", "Maneuver"), c_("charge", "Charge"), c_("hp", "Hit points")] : ARMORS.includes(t) ? [c_("armor", "Total armor"), c_("head", "Head"), c_("body", "Body"), c_("arm", "Arm"), c_("leg", "Leg")] :
  t === "Shield" ? [c_("stack", "Hit points"), c_("length", "Size"), c_("tspeed", "Speed")] : /Bow|Crossbow/.test(t) ? [c_("thrust", "Damage"), c_("mspeed", "Missile speed"), c_("accuracy", "Accuracy"), c_("tspeed", "Draw speed")] : /Arrows|Bolts/.test(t) ? [c_("thrust", "Damage"), c_("stack", "Stack")] :
  [c_("swing", "Swing"), c_("sspeed", "Swing speed"), c_("thrust", "Thrust"), c_("tspeed", "Thrust speed"), c_("length", "Reach"), c_("handling", "Handling"), ...(t === "Thrown" ? [c_("mspeed", "Missile speed"), c_("stack", "Stack")] : [])];
const eqBase = [{k: "tier", t: "Tier", r: 1}, {k: "weight", t: "Weight", r: 1}, {k: "value", t: "Value", r: 1}, {k: "culture", t: "Culture", v: i => cultureName(i.culture)}];
const eqFilters = () => [{k: "tier", t: "All tiers", o: [1, 2, 3, 4, 5, 6], f: (i, v) => i.tier == v}, {k: "c", t: "All cultures", o: S.st.cultures.filter(c => c.main).map(c => [c.id, c.name]), f: (i, v) => i.culture === v}, {k: "m", t: "Any source", o: [["y", "Sold in markets"], ["n", "Not sold"]], f: (i, v) => i.merch === (v === "y")}];
VIEWS.equipment = el => {
  el.innerHTML = head("Equipment", EQ_TABS, "equipment") + `<div style="margin-bottom:10px">${[...WEAPONS, ...ARMORS, "Horse"].map(t => `<button class="chip ${t === EQ.type ? "on" : ""}" data-t="${t}">${words(t).replace("Cape", "Shoulders").replace("Hand Armor", "Gloves")}</button>`).join("")}</div><div id="eq"></div>`;
  el.onclick = e => { if (e.target.dataset.t) { EQ.type = e.target.dataset.t; markView(); VIEWS.equipment(el); } };
  const cols = eqCols(EQ.type);
  table($("#eq"), "eq" + EQ.type, {rows: S.st.items.filter(i => i.type === EQ.type), sort: cols[0].k, filters: eqFilters(), height: "calc(100vh - 250px)", cols: [itemCol("Item"), ...cols, ...eqBase, {k: "id", t: "", h: i => `<button data-cmp="${esc(i.id)}">Compare</button>`}], open: i => OPEN.item(i.id)});
  $("#eq").addEventListener("click", e => { const id = e.target.dataset.cmp; if (!id) return; if (!EQ.cmp.includes(id)) EQ.cmp = [...EQ.cmp, id].slice(-5); toast(`${itemName(id)} added. ${plural(EQ.cmp.length, "item")} to compare.`); });
};
const compareTable = (rows, cols, kind) => `<div class="tw"><table><thead><tr><th></th>${rows.map(r => `<th class="r">${kind === "item" ? itemLink(r.id, r.name) : link(kind, r.id, r.name)} <button class="ghost" data-rm="${esc(r.id)}" title="Remove">×</button></th>`).join("")}</tr></thead><tbody>${cols.map(c => { const v = rows.map(r => c.v ? c.v(r) : r[c.k]), n = v.filter(x => typeof x === "number"); if (!n.length && v.every(x => x == null)) return ""; const best = c.low ? Math.min(...n) : Math.max(...n); return `<tr><td class="mute">${esc(c.t)}</td>${v.map(x => `<td class="r ${n.length > 1 && x === best && new Set(n).size > 1 ? "good" : ""}">${typeof x === "number" ? num(x) : esc(x ?? "–")}</td>`).join("")}</tr>`; }).join("")}</tbody></table></div>`;
function adder(el, rows, add, text) {
  el.innerHTML = `<input type="search" list="addl" placeholder="${esc(text)}" style="width:320px" aria-label="${esc(text)}"><datalist id="addl">${rows.map(r => `<option value="${esc(r.name)}">`).join("")}</datalist>`;
  $("input", el).onchange = e => { const r = rows.find(x => x.name === e.target.value); if (r) add(r); };
}
VIEWS["equipment/compare"] = el => {
  el.innerHTML = head("Equipment", EQ_TABS, "equipment/compare") + `<div id="ca" class="filters"></div><div id="ct"></div>`;
  adder($("#ca"), S.st.items, i => { EQ.cmp = [...new Set([...EQ.cmp, i.id])].slice(-5); VIEWS["equipment/compare"](el); }, "Add an item by name");
  const rows = EQ.cmp.map(i => S.by.items.get(i)), cols = [{k: "type", t: "Type", v: i => words(i.type)}, {k: "tier", t: "Tier"}, ...[["swing", "Swing damage"], ["sspeed", "Swing speed"], ["thrust", "Thrust / missile damage"], ["tspeed", "Thrust speed"], ["length", "Reach"], ["handling", "Handling"], ["mspeed", "Missile speed"], ["accuracy", "Accuracy"], ["stack", "Stack / hit points"], ["armor", "Total armor"], ["head", "Head"], ["body", "Body"], ["arm", "Arm"], ["leg", "Leg"], ["speed", "Speed"], ["maneuver", "Maneuver"], ["charge", "Charge"], ["hp", "Hit points"]].map(([k, t]) => ({k, t})), {k: "weight", t: "Weight", low: 1}, {k: "value", t: "Value", low: 1}];
  $("#ct").innerHTML = rows.length ? compareTable(rows, cols, "item") : `<div class="empty">Add up to five items here, or press Compare in the ranking.</div>`;
  el.onclick = e => { if (e.target.dataset.rm) { EQ.cmp = EQ.cmp.filter(x => x !== e.target.dataset.rm); VIEWS["equipment/compare"](el); } };
};
const L = {items: {}, name: "", slot: "Head"};
const LSLOT = {"Weapon 1": WEAPONS, "Weapon 2": WEAPONS, "Weapon 3": WEAPONS, "Weapon 4": WEAPONS, Head: ["HeadArmor"], Cape: ["Cape"], Body: ["BodyArmor"], Gloves: ["HandArmor"], Leg: ["LegArmor"], Horse: ["Horse"], Harness: ["HorseHarness"]};
VIEWS["equipment/loadout"] = el => {
  const its = Object.entries(L.items).map(([s, i]) => [s, S.by.items.get(i)]).filter(x => x[1]), worn = its.filter(([s]) => !/Horse|Harness/.test(s)), t = k => worn.reduce((n, [s, i]) => n + (/Weapon/.test(s) ? 0 : i[k] || 0), 0);
  el.innerHTML = head("Equipment", EQ_TABS, "equipment/loadout") + `<div class="three"><div><div class="card stats" style="margin-bottom:14px">${[["Head", t("head")], ["Body", t("body")], ["Arm", t("arm")], ["Leg", t("leg")], ["Weight", worn.reduce((n, [, i]) => n + i.weight, 0)], ["Value", its.reduce((n, [, i]) => n + i.value, 0)], ["Horse armor", L.items.Harness ? S.by.items.get(L.items.Harness).body : 0]].map(([a, b]) => `<div><small>${a}</small><span class="big">${num(b)}</span></div>`).join("")}</div><div id="lp"></div></div>
    <div><div class="card">${Object.keys(LSLOT).map(s => `<div class="slot ${s === L.slot ? "on" : ""}" data-s="${s}" style="margin-bottom:5px;padding:6px 10px"><div class="row sp"><small>${s === "Cape" ? "Shoulders" : s}</small>${L.items[s] ? `<button class="ghost" data-clear="${s}" title="Empty this slot" style="padding:0 4px">×</button>` : ""}</div>${L.items[s] ? withIcon(L.items[s], esc(itemName(L.items[s]))) : "Empty"}</div>`).join("")}</div><div id="ll" style="margin-top:14px"></div></div></div>`;
  const again = () => VIEWS["equipment/loadout"](el);
  el.onclick = e => { const c = e.target.dataset.clear, s = e.target.closest("[data-s]"); if (c) delete L.items[c]; else if (s) L.slot = s.dataset.s; else return; again(); };
  const types = LSLOT[L.slot], cols = types === WEAPONS ? [{k: "type", t: "Type", v: i => words(i.type)}, c_("swing", "Swing"), c_("thrust", "Thrust"), c_("length", "Reach")] : eqCols(types[0]);
  table($("#lp"), "lp" + types[0], {rows: S.st.items.filter(i => types.includes(i.type)), sort: cols.find(c => c.r).k, filters: [...(types === WEAPONS ? [{k: "ty", t: "All weapons", o: WEAPONS.map(w => [w, words(w)]), f: (i, v) => i.type === v}] : []), ...eqFilters()], height: "calc(100vh - 320px)", cols: [itemCol(L.slot === "Cape" ? "Shoulders" : L.slot), ...cols, ...eqBase], open: i => { L.items[L.slot] = i.id; again(); }});
  savedList($("#ll"), "loadouts", {title: "My loadouts", empty: "Save a set of gear to load it later.", describe: x => plural(Object.keys(x.items).length, "item"), current: () => ({name: L.name, items: L.items}), load: x => { L.items = {...x.items}; L.name = x.name; again(); }}).catch(e => toast(e.message));
};
