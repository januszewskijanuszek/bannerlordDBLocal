"use strict";
/* What the smithy can do right now: weapons from the materials at hand, and what to smelt. */
const Y = {smith: null, stash: false, above: false, w: null, view: null, made: null};
const MAT_ORDER = ["Iron1", "Iron2", "Iron3", "Iron4", "Iron5", "Iron6", "Wood", "Charcoal"];
const pct = v => v > 0 && v < .01 ? "<1%" : Math.round(v * 100) + "%";
const matChips = (need, have) => MAT_ORDER.filter(m => need[m]).map(m => `<span class="chip${have && have[m] < need[m] ? " bad" : ""}"${have ? ` title="You have ${num(have[m])}"` : ""}>${need[m]} × ${esc(MATERIAL[m])}</span>`).join("");
const matText = need => MAT_ORDER.filter(m => need[m]).map(m => `${need[m]} ${MATERIAL[m].toLowerCase()}`).join(", ");
const smithArgs = () => ({smith: Y.smith, stash: Y.stash});
async function smithyView() {                    // kept until another save, smith or bag is chosen
  const key = JSON.stringify([Y.smith, Y.stash]);
  if (Y.w !== S.w) Object.assign(Y, {w: S.w, view: null, made: null, smith: null});
  if (!Y.view || Y.key !== key) { const w = S.w, v = await call("smithy", smithArgs()); if (S.w !== w) return smithyView(); Object.assign(Y, {view: v, smith: v.smith, key: JSON.stringify([v.smith, Y.stash])}); }
  return Y.view;
}

function smithyTop(v, above) {
  const s = v.smiths.find(x => x.id === v.smith), h = v.have, slow = s.skill > s.limit;
  return `<div class="card"><div class="row sp"><label class="row">Smith <select id="ysm">${options(v.smiths.map(x => [x.id, `${x.name}, smithing ${x.skill}`]), v.smith)}</select></label><div class="row">
      ${v.stash ? `<label><input type="checkbox" id="yst" ${Y.stash ? "checked" : ""}>Count my stashes too</label>` : ""}${above ? `<label title="Harder weapons can be made too, but come out worse more often"><input type="checkbox" id="yab" ${Y.above ? "checked" : ""}>Also weapons above this level</label>` : ""}</div></div>
    <div class="stats" style="margin:12px 0"><div><small>Smithing</small><span class="big">${num(s.skill)}</span></div><div><small>Stamina, of ${num(s.stamina_max)}</small><span class="big">${num(s.stamina)}</span></div><div><small>Learning rate</small><span class="big">×${num(s.rate)}</span></div></div>
    <div>${MAT_ORDER.map(m => `<span class="chip${h[m] ? "" : " mute"}">${num(h[m])} × ${esc(MATERIAL[m])}</span>`).join("")}</div>
    ${h.Charcoal ? "" : `<p class="heed">You have no charcoal. Forging and smelting take 1 each time. Refine it from hardwood at the smithy, or buy it.</p>`}
    ${s.rate ? slow ? `<p class="heed">${esc(s.name)} is past the learning limit of ${s.limit}, so smithing grows slowly. Focus points and Endurance raise the limit.</p>` : ""
      : `<p class="heed">${esc(s.name)} can't get better at smithing now: the learning limit is ${s.limit}. Add focus points to Smithing or raise Endurance, or let someone else smith.</p>`}</div>`;
}
function smithyPage(el, route_, body, above) {
  if (!S.w) { el.innerHTML = head("Smithing", SMITH_TABS, route_) + needSave(); return; }
  el.innerHTML = head("Smithing", SMITH_TABS, route_) + `<div id="ytop"></div><div id="ybody" style="margin-top:14px"><div class="empty">Looking through your bags…</div></div>`;
  const fill = guard(async () => {
    const v = await smithyView();
    if (!$("#ytop", el)) return;
    $("#ytop", el).innerHTML = smithyTop(v, above);
    await body(v);
  });
  $("#ytop", el).onchange = e => {
    if (e.target.id === "ysm") Y.smith = +e.target.value;
    if (e.target.id === "yst") Y.stash = e.target.checked;
    if (e.target.id === "yab") Y.above = e.target.checked;
    Y.made = null; fill();
  };
  return fill();
}
const gainCols = [{k: "xp", t: "XP", r: 1, tip: "Experience from one weapon, before the learning rate"}, {k: "gain", t: "To smithing", r: 1, tip: "What reaches the smithing skill, after the learning rate"}];

VIEWS["smith/make"] = el => smithyPage(el, "smith/make", async v => {
  const box = $("#ybody", el), key = JSON.stringify([v.smith, Y.stash, Y.above]);
  if (!Y.made || Y.made.key !== key) {
    box.innerHTML = `<div class="empty">Trying out weapons with your materials…</div>`;
    const w = S.w, r = await call("makeable", {...smithArgs(), above: Y.above});
    if (S.w !== w || key !== JSON.stringify([Y.smith, Y.stash, Y.above])) return;
    Y.made = {key, ...r};
  }
  if (!box.isConnected) return;
  const r = Y.made;
  if (!r.rows.length) { box.innerHTML = `<div class="empty">No weapon can be made from these materials with the parts you have unlocked${Y.above ? "" : " at this level"}.<br>Smelt some weapons or refine metal first.</div>`; return; }
  table(box, "ymake", {rows: r.rows, sort: "xp", search: x => x.design.map(d => piece(d[0])?.name).join(" ") + " " + tpl(x.template).name, height: "calc(100vh - 430px)",
    filters: [{k: "t", t: "All weapon types", o: S.st.templates.map(t => [t.id, t.name]), f: (x, t) => x.template === t}],
    cols: [{k: "type", t: "Weapon", v: x => tpl(x.template).name}, {k: "b", t: "Blade or head", v: x => piece(x.design[0][0])?.name, h: x => `<span class="it">${picture("piece", x.design[0][0], "part")}<span>${esc(piece(x.design[0][0])?.name)}</span></span>`},
      ...gainCols, {k: "count", t: "Can make", r: 1, tip: "How many your metal and wood are enough for. Each also takes 1 charcoal"}, {k: "value", t: "Value", r: 1, v: x => x.stats.value}, {k: "difficulty", t: "Difficulty", r: 1}, {k: "worse", t: "Worse", r: 1, tip: "Chance that it comes out worse than normal", h: x => pct(x.worse)}, {k: "better", t: "Better", r: 1, tip: "Chance that it comes out better than normal", h: x => pct(x.better)},
      {k: "needs", t: "Materials", wrap: 1, v: x => matText(x.needs)}],
    open: x => {
      const d = {template: x.template, design: x.design, name: ""};
      drawer(`<h1>${esc(piece(x.design[0][0])?.name)}</h1><p class="mute">${esc(tpl(x.template).name)}</p>${kv(x.design.map(([id, z], i) => id && [slotName(x.template, i), `${esc(piece(id).name)} <span class="mute">${z}%</span>`]))}
        <h3>Takes</h3>${matChips(x.needs, v.have)}<h3>Gives</h3>${kv([["XP for one", num(x.xp)], ["To smithing", num(x.gain)], ["Value", num(x.stats.value)], ["Comes out worse", pct(x.worse)], ["Comes out better", pct(x.better)]])}
        <h3>In one go</h3><p>${x.stamina} stamina each: ${!v.have.Charcoal ? "get charcoal first" : x.row ? `${plural(Math.min(x.row, v.have.Charcoal), "weapon")} before ${x.row < x.count && x.row <= v.have.Charcoal ? "the smith has to rest" : "your materials run out"}, ${num(Math.min(x.row, v.have.Charcoal) * x.xp)} XP` : "the smith has to rest first"}.</p>
        <div class="row"><button class="pri" data-y="forge">Open in the forge</button><button data-y="save">Save design</button></div>`);
      $("#dbody").onclick = guard(async e => {
        if (e.target.dataset.y === "forge") loadDesign(d);
        if (e.target.dataset.y === "save") askName("Save as", piece(x.design[0][0])?.name, async name => { await call("save_entry", {kind: "designs", entry: {...d, name}}); toast("Saved to your library"); });
      });
    }});
  box.insertAdjacentHTML("beforeend", `<p class="mute">The best weapons of each type by XP, as of this save. Set the same part sizes in the game to get the same XP. Town orders give five times as much XP for the same value.</p>`);
}, true);

VIEWS["smith/smelt"] = el => smithyPage(el, "smith/smelt", async v => {
  const box = $("#ybody", el);
  if (!v.weapons.length) { box.innerHTML = `<div class="empty">You carry no weapons that can be smelted.</div>`; return; }
  table(box, "ysmelt", {rows: v.weapons, sort: "xp", height: "calc(100vh - 430px)", filters: [{k: "t", t: "All weapon types", o: S.st.templates.map(t => [t.id, t.name]), f: (x, t) => x.template === t}],
    cols: [itemCol("Weapon"), {k: "count", t: "You have", r: 1}, ...gainCols, {k: "value", t: "Value", r: 1, tip: "Without its quality. Smelting ignores quality"}, {k: "gives", t: "You get back", wrap: 1, v: x => matText(x.gives)}]});
  box.insertAdjacentHTML("beforeend", `<p class="mute">${!v.have.Charcoal ? "Get charcoal first." : v.smelts ? `Enough stamina to smelt ${v.smelts} of these now.` : "The smith has to rest first."} Each takes 1 charcoal. Quality adds nothing when smelted, so sell the good ones. Worn weapons are not listed.</p>`);
});
