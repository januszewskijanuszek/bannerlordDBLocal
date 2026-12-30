"use strict";
const TR_TABS = [["troops", "Ranking"], ["troops/tree", "Tree"], ["troops/compare", "Compare"], ["troops/planner", "Army planner"]];
const A = {culture: "empire", cmp: [], plan: {}, name: ""};
const COMBAT = ["OneHanded", "TwoHanded", "Polearm", "Bow", "Crossbow", "Throwing", "Riding", "Athletics"];
VIEWS.troops = el => {
  el.innerHTML = head("Troops", TR_TABS, "troops") + `<div id="tr"></div>`;
  table($("#tr"), "troops", {rows: S.st.troops, sort: "tier", filters: [{k: "c", t: "All cultures", o: uniq(S.st.troops.map(t => t.culture)).map(c => [c, cultureName(c)]).sort((a, b) => a[1].localeCompare(b[1])), f: (t, v) => t.culture === v}, {k: "g", t: "All formations", o: uniq(S.st.troops.map(t => t.group)), f: (t, v) => t.group === v}, {k: "t", t: "All tiers", o: [0, 1, 2, 3, 4, 5, 6], f: (t, v) => t.tier == v}, {k: "o", t: "All kinds", o: uniq(S.st.troops.map(t => t.occupation)).map(o => [o, words(o)]), f: (t, v) => t.occupation === v}],
    cols: [{k: "name", t: "Unit"}, {k: "culture", t: "Culture", v: t => cultureName(t.culture)}, {k: "group", t: "Formation"}, {k: "tier", t: "Tier", r: 1}, {k: "wage", t: "Wage", r: 1}, {k: "armor", t: "Armor", r: 1, tip: "Average total armor over its equipment sets"}, ...COMBAT.map(s => ({k: s, t: skillName(s), r: 1, v: t => t.skills[s] || 0}))], open: t => OPEN.troop(t.id)});
};
VIEWS["troops/tree"] = el => {
  const mine = S.st.troops.filter(t => t.culture === A.culture), roots = mine.filter(t => !t.from && t.upgrades.length);
  const node = (t, seen = new Set()) => { if (seen.has(t.id)) return ""; const s2 = new Set(seen).add(t.id); return `<div class="tn"><div class="unit" data-open="troop" data-id="${esc(t.id)}">${esc(t.name)}<small>Tier ${t.tier} · ${esc(t.group)} · ${t.wage}/day</small></div>${t.upgrades.length ? `<div class="kids">${t.upgrades.map(u => node(S.by.troops.get(u), s2)).join("")}</div>` : ""}</div>`; };
  el.innerHTML = head("Troops", TR_TABS, "troops/tree") + `<div class="filters"><select id="tc" aria-label="Culture">${options(uniq(S.st.troops.filter(t => t.upgrades.length).map(t => t.culture)).map(c => [c, cultureName(c)]).sort((a, b) => a[1].localeCompare(b[1])), A.culture)}</select></div><div class="tree">${roots.map(r => node(r)).join("")}</div>`;
  $("#tc").onchange = e => { A.culture = e.target.value; markView(); VIEWS["troops/tree"](el); };
};
VIEWS["troops/compare"] = el => {
  el.innerHTML = head("Troops", TR_TABS, "troops/compare") + `<div id="ca" class="filters"></div><div id="ct"></div>`;
  adder($("#ca"), S.st.troops, t => { A.cmp = [...new Set([...A.cmp, t.id])].slice(-5); VIEWS["troops/compare"](el); }, "Add a unit by name");
  const rows = A.cmp.map(i => S.by.troops.get(i));
  $("#ct").innerHTML = rows.length ? compareTable(rows, [{t: "Culture", v: t => cultureName(t.culture)}, {t: "Formation", v: t => t.group}, {k: "tier", t: "Tier"}, {k: "level", t: "Level"}, {k: "wage", t: "Wage", low: 1}, {k: "armor", t: "Average armor"}, ...COMBAT.map(s => ({t: skillName(s), v: t => t.skills[s] || 0}))], "troop") : `<div class="empty">Add up to five units to see them side by side.</div>`;
  el.onclick = e => { if (e.target.dataset.rm) { A.cmp = A.cmp.filter(x => x !== e.target.dataset.rm); VIEWS["troops/compare"](el); } };
};
VIEWS["troops/planner"] = el => {
  const rows = Object.entries(A.plan).map(([id, n]) => ({t: S.by.troops.get(id), n})).filter(r => r.t).sort((a, b) => b.t.tier - a.t.tier), total = rows.reduce((n, r) => n + r.n, 0), sum = f => rows.reduce((n, r) => n + r.n * f(r.t), 0), groups = ["Infantry", "Ranged", "Cavalry", "Horse Archer"];
  el.innerHTML = head("Troops", TR_TABS, "troops/planner") + `<div class="three"><div><div class="filters" id="ca"></div><div class="card stats" style="margin-bottom:14px">${[["Troops", total], ["Daily wages", sum(t => t.wage)], ["Average tier", total ? sum(t => t.tier) / total : 0], ["Average armor", total ? sum(t => t.armor) / total : 0]].map(([a, b]) => `<div><small>${a}</small><span class="big">${num(b)}</span></div>`).join("")}</div>
    ${rows.length ? `<div class="tw"><table><thead><tr><th>Unit</th><th>Formation</th><th class="r">Tier</th><th class="r">Count</th><th class="r">Wages</th><th></th></tr></thead><tbody>${rows.map(({t, n}) => `<tr><td>${troopLink(t.id)}</td><td>${esc(t.group)}</td><td class="r">${t.tier}</td><td class="r"><input type="number" min="0" value="${n}" data-n="${esc(t.id)}" aria-label="Number of ${esc(t.name)}"></td><td class="r">${num(n * t.wage)}</td><td><button class="ghost" data-rm="${esc(t.id)}">Remove</button></td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">Add units above to plan an army.</div>`}</div>
    <div><div class="card"><h2>Composition</h2>${groups.map(g => { const n = rows.filter(r => r.t.group === g).reduce((a, r) => a + r.n, 0); return bar(g, n, total || 1, total ? Math.round(n / total * 100) + "%" : "0%"); }).join("")}</div><div id="al" style="margin-top:14px"></div></div></div>`;
  const again = () => VIEWS["troops/planner"](el);
  adder($("#ca"), S.st.troops, t => { A.plan[t.id] = (A.plan[t.id] || 0) + 10; again(); }, "Add a unit by name (adds 10)");
  el.onchange = e => { const id = e.target.dataset.n; if (id) { A.plan[id] = Math.max(0, Math.round(+e.target.value) || 0); if (!A.plan[id]) delete A.plan[id]; again(); } };
  el.onclick = e => { if (e.target.dataset.rm) { delete A.plan[e.target.dataset.rm]; again(); } };
  savedList($("#al"), "armies", {title: "My armies", empty: "Save a plan to load it later.", describe: a => plural(Object.values(a.plan).reduce((x, y) => x + y, 0), "troop"), current: () => ({name: A.name, plan: A.plan}), load: a => { A.plan = {...a.plan}; A.name = a.name; again(); }}).catch(e => toast(e.message));
};
const topSkills = l => Object.entries(l.skills).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${skillName(k)} ${v}`).join(", ");
const heroView = (route, key) => el => {
  el.innerHTML = head("Heroes", [["heroes", "Wanderers"], ["heroes/lords", "Lords"]], route) + `<div id="hr"></div>`;
  table($("#hr"), route, {rows: S.st[key], filters: [{k: "c", t: "All cultures", o: uniq(S.st[key].map(t => t.culture)).map(c => [c, cultureName(c)]), f: (t, v) => t.culture === v}, {k: "g", t: "Any gender", o: ["Female", "Male"], f: (t, v) => t.female === (v === "Female")}, {k: "s", t: "Any skill focus", o: S.st.skills.map(s => [s.id, s.name + " 100+"]), f: (t, v) => (t.skills[v] || 0) >= 100}],
    cols: [{k: "name", t: "Name"}, {k: "culture", t: "Culture", v: t => cultureName(t.culture)}, ...(key === "lords" ? [{k: "clan", t: "Clan", v: l => S.by.sclans.get(l.clan)?.name}, {k: "spouse", t: "Spouse", v: l => S.by.lords.get(l.spouse)?.name}] : []), {k: "female", t: "Gender", v: t => t.female ? "Female" : "Male"}, {k: "age", t: "Age", r: 1}, {k: "top", t: "Best skills", v: topSkills}], open: t => OPEN.lord(t.id)});
};
VIEWS.heroes = heroView("heroes", "wanderers");
VIEWS["heroes/lords"] = heroView("heroes/lords", "lords");
