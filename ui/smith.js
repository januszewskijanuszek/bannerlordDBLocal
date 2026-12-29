"use strict";
const SLOT = ["Blade", "Guard", "Handle", "Pommel"], SMITH_TABS = [["smith", "Generator"], ["smith/forge", "Forge"], ["smith/parts", "Parts"], ["smith/library", "Library"]];
const F = {template: "TwoHandedSword", design: null, slot: 0, name: "", id: null, usage: null, pinned: null, out: null};
const STAT = [["swing_damage", "Swing damage", 200], ["swing_speed", "Swing speed", 130], ["thrust_damage", "Thrust damage", 150], ["thrust_speed", "Thrust speed", 130], ["length", "Reach", 300], ["handling", "Handling", 130]];
const MATERIAL = {Iron1: "Crude iron", Iron2: "Wrought iron", Iron3: "Iron", Iron4: "Steel", Iron5: "Fine steel", Iron6: "Thamaskene steel", Wood: "Hardwood"};
const tpl = id => S.by.templates.get(id), piece = id => S.by.pieces.get(id);
const slotName = (t, i) => i === 0 && /Axe|Mace/.test(t) ? "Head" : i === 2 ? "Grip / shaft" : SLOT[i];
const partsFor = (t, i) => tpl(t).pieces.map(piece).filter(p => p && p.slot === SLOT[i]).sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
const isOpen = (t, p) => p.given || !S.w || (S.w.summary.unlocked[t] || []).includes(p.id);
const freshDesign = t => SLOT.map((s, i) => tpl(t).slots.includes(s) ? [partsFor(t, i)[0]?.id || null, 100] : [null, 100]);
const describeDesign = d => `${tpl(d.template)?.name || d.template}`;

/* A plain side view of the weapon, drawn from the positions the game computed. */
function drawWeapon(template, geo, design) {
  if (!geo?.length) return "";
  const lo = Math.min(...geo.map(g => g.from)), hi = Math.max(...geo.map(g => g.to)), len = Math.max(.3, hi - lo), k = 860 / Math.max(len, 1.1), x = v => 20 + (v - lo) * k;
  const g = Object.fromEntries(geo.map(p => [p.slot, p])), axe = /Axe/.test(template), mace = /Mace/.test(template), pole = /Polearm|Pike|Javelin/.test(template);
  let s = "";
  const h = g.Handle, b = g.Blade;
  if (h) s += `<rect x="${x(h.from)}" y="${60 - (pole ? 3 : 5)}" width="${Math.max(4, (h.to - h.from) * k)}" height="${pole ? 6 : 10}" rx="3" fill="#7a5c3e"/>`;
  if (b) {
    const a = x(b.from), z = x(b.to), w = z - a;
    if (axe) { const c = z - Math.min(w, 50); s += `<path d="M${c} 54 Q${c + 8} 24 ${c - 6} 12 Q${z + 14} 26 ${z} 60 L${c} 66Z" fill="#b9bec8"/>`; }
    else if (mace) s += `<rect x="${z - Math.min(w, 46)}" y="42" width="${Math.min(w, 46)}" height="36" rx="8" fill="#b9bec8"/>`;
    else { const t = pole ? 9 : 10, tip = Math.min(w * .3, 60); s += `<path d="M${a} ${60 - t} L${z - tip} ${60 - t * .85} L${z} 60 L${z - tip} ${60 + t * .85} L${a} ${60 + t}Z" fill="#b9bec8"/><path d="M${a} 60 L${z - tip} 60" stroke="#8a909c" stroke-width="2"/>`; }
  }
  if (g.Guard) s += `<rect x="${(x(g.Guard.from) + x(g.Guard.to)) / 2 - 5}" y="${pole ? 48 : 30}" width="10" height="${pole ? 24 : 60}" rx="4" fill="#dca54c"/>`;
  if (g.Pommel && design[3][0]) s += `<circle cx="${x((g.Pommel.from + g.Pommel.to) / 2)}" cy="60" r="${pole ? 6 : 10}" fill="#dca54c"/>`;
  return `<svg class="blade" viewBox="0 0 900 120" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Side view of the weapon">${s}</svg>`;
}

function loadDesign(d, go = true) {
  Object.assign(F, {template: d.template, design: d.design.map(x => [...x]), name: d.name || "", usage: null, slot: 0});
  if (go) location.hash = "#/smith/forge";
}

VIEWS["smith/forge"] = async el => {
  F.design ||= freshDesign(F.template);
  el.innerHTML = head("Smithing", SMITH_TABS, "smith/forge") + `<div class="two"><div><div class="card">
    <label class="field"><span>Weapon type</span><select id="ft">${options(S.st.templates.map(t => [t.id, t.name]), F.template)}</select></label><div id="fslots"></div></div>
    <div id="flib" style="margin-top:14px"></div></div><div><div class="card" id="fout"></div><div id="fparts" style="margin-top:14px"></div></div></div>`;
  const slots = () => $("#fslots").innerHTML = F.design.map(([id, size], i) => !tpl(F.template).slots.includes(SLOT[i]) ? "" :
    `<div class="slot ${F.slot === i ? "on" : ""}" data-slot="${i}"><div class="row sp"><small>${esc(slotName(F.template, i))}</small><small>Tier ${piece(id)?.tier ?? "–"}</small></div>${esc(piece(id)?.name || "Choose a part")}
     <div class="row" style="flex-wrap:nowrap;margin-top:4px"><input type="range" min="90" max="110" value="${size}" data-size="${i}" aria-label="${SLOT[i]} size"><span class="num" style="width:44px;text-align:right">${size}%</span></div></div>`).join("");
  let ticket = 0;
  const update = async () => {
    const mine = ++ticket;
    let r, err;
    try { r = await call("forge", {template: F.template, design: F.design, name: F.name || "Crafted weapon"}); } catch (e) { err = e.message; }
    if (mine !== ticket || !$("#fout")) return;
    F.out = r;
    if (err) { $("#fout").innerHTML = `<p class="err">${esc(err)}</p>`; return; }
    const ui = F.usage != null && r.usages[F.usage] ? F.usage : r.main, u = r.usages[ui], p = F.pinned, d = (k, v) => p && p[k] != null && v !== p[k] ? ` <small class="${v > p[k] ? "good" : "bad"}">${v > p[k] ? "+" : ""}${num(v - p[k])}</small>` : "";
    const rows = STAT.filter(([k]) => u[k] > 0);
    $("#fout").innerHTML = `<div class="row sp"><h2 style="margin:0">${esc(F.name || "Unnamed " + tpl(F.template).name.toLowerCase())}</h2><div class="row"><button data-a="pin">${p ? "Pin this instead" : "Pin to compare"}</button>${p ? `<button data-a="unpin">Unpin</button>` : ""}<button data-a="copy">Copy design</button><button data-a="paste">Paste design</button></div></div>
      ${drawWeapon(F.template, r.geometry, F.design)}
      ${r.usages.length > 1 ? `<div class="tabs" style="display:inline-flex;margin-bottom:10px">${r.usages.map((x, i) => `<a data-use="${i}" class="${i === ui ? "on" : ""}">${esc(words(x.class))}${x.flags.includes("NotUsableWithOneHand") ? " (two hands)" : ""}</a>`).join("")}</div>` : ""}
      <div class="stats" style="margin:6px 0 14px"><div><small>Tier</small><span class="big">${num(r.tier)}</span>${d("tier", r.tier)}</div><div><small>Value</small><span class="big">${num(r.value)}</span>${d("value", r.value)}</div><div><small>Weight</small><span class="big">${num(r.weight)}</span>${d("weight", r.weight)}</div>
      ${u.missile_speed ? `<div><small>Missile speed</small><span class="big">${u.missile_speed}</span></div><div><small>Stack</small><span class="big">${u.stack}</span></div>` : ""}</div>
      ${rows.map(([k, t, m]) => bar(t, u[k], m, num(u[k]) + d(k, u[k]) + (k.endsWith("damage") ? ` <small class="mute">${esc(u[k.replace("damage", "type")])}</small>` : ""))).join("")}
      <h3>Materials</h3>${Object.entries(r.materials).map(([m, n]) => `<span class="chip">${n} × ${esc(MATERIAL[m] || words(m))}</span>`).join("")}`;
  };
  const parts = () => {
    const i = F.slot, rows = partsFor(F.template, i);
    table($("#fparts"), "fparts" + i, {rows, sort: "tier", height: "44vh", cols: [{k: "name", t: slotName(F.template, i) + " part", h: p => (p.id === F.design[i][0] ? "<b class='good'>● </b>" : "") + esc(p.name)}, {k: "tier", t: "Tier", r: 1}, ...(i === 0 ? [{k: "swing", t: "Swing ×", r: 1}, {k: "thrust", t: "Thrust ×", r: 1}] : []),
      {k: "length", t: "Length", r: 1}, {k: "weight", t: "Weight", r: 1}, {k: "culture", t: "Culture", v: p => cultureName(p.culture)}, ...(S.w ? [{k: "open", t: "Unlocked", v: p => isOpen(F.template, p) ? "Yes" : "No", h: p => isOpen(F.template, p) ? "Yes" : `<span class="mute">No</span>`}] : [])],
      open: p => { F.design[i] = [p.id, F.design[i][1]]; slots(); update(); parts(); }});
  };
  const all = () => { slots(); parts(); update(); };
  $("#ft").onchange = e => { Object.assign(F, {template: e.target.value, slot: 0, name: "", usage: null}); F.design = freshDesign(F.template); all(); };
  $("#fslots").onclick = e => { const s = e.target.closest("[data-slot]"); if (s && e.target.type !== "range") { F.slot = +s.dataset.slot; slots(); parts(); } };
  $("#fslots").oninput = e => { const i = e.target.dataset.size; F.design[i][1] = +e.target.value; e.target.nextElementSibling.textContent = e.target.value + "%"; update(); };
  $("#fout").onclick = guard(async e => {
    const a = e.target.dataset.a;
    if (e.target.dataset.use) { F.usage = +e.target.dataset.use; update(); }
    if (a === "pin") { const r = F.out, u = r.usages[F.usage ?? r.main]; F.pinned = {...u, tier: r.tier, value: r.value, weight: r.weight}; toast("Pinned. Changes now show against this version."); update(); }
    if (a === "unpin") { F.pinned = null; update(); }
    if (a === "copy") copy(F.out.code, "Design copied");
    if (a === "paste") pasteDesign(d => { loadDesign(d, false); route(); });
  });
  all();
  savedList($("#flib"), "designs", {title: "My designs", empty: "Nothing saved yet. Save the current weapon to load it back any time.", describe: describeDesign,
    current: () => ({name: F.name, template: F.template, design: F.design}), load: d => { loadDesign(d, false); route(); }}).catch(e => toast(e.message));
};
function pasteDesign(then) {
  ask("Paste a design", `<p class="mute">Paste design text copied from this app or from a friend. It starts with &lt;CraftedItem.</p><textarea aria-label="Design text"></textarea>`, "Load", async d => then(await call("parse_code", {text: $("textarea", d).value})));
}

const G = {template: "TwoHandedSword", goals: {swing_damage: 2, swing_speed: 1, length: 1}, limits: {}, max_tier: 5, count: 15, open: false, resize: true, res: null, busy: false};
const GOAL = [["swing_damage", "Swing damage"], ["swing_speed", "Swing speed"], ["thrust_damage", "Thrust damage"], ["thrust_speed", "Thrust speed"], ["length", "Reach"], ["handling", "Handling"], ["value", "Sale value"], ["missile_speed", "Missile speed"], ["stack", "Stack size"]];
VIEWS.smith = el => {
  const thrown = /Throwing|Javelin/.test(G.template), goals = GOAL.filter(([k]) => thrown || !/missile|stack/.test(k));
  el.innerHTML = head("Smithing", SMITH_TABS, "smith") + `<div class="two"><div class="card" id="gset">
    <label class="field"><span>Weapon type</span><select id="gt">${options(S.st.templates.map(t => [t.id, t.name]), G.template)}</select></label>
    <h3>What matters</h3>${goals.map(([k, t]) => `<label class="field"><span>${t}<b>${["Ignore", "Some", "Important", "Most"][G.goals[k] || 0]}</b></span><input type="range" min="0" max="3" value="${G.goals[k] || 0}" data-g="${k}"></label>`).join("")}
    <details><summary>Limits</summary>${[...goals, ["weight", "Weight"]].map(([k, t]) => `<div class="row sp" style="margin-top:6px"><span class="mute">${t}</span><span class="row"><input type="number" placeholder="min" data-lim="${k}" data-e="0" value="${G.limits[k]?.[0] ?? ""}" aria-label="${t} minimum"><input type="number" placeholder="max" data-lim="${k}" data-e="1" value="${G.limits[k]?.[1] ?? ""}" aria-label="${t} maximum"></span></div>`).join("")}</details>
    <h3>Parts</h3><label class="field"><span>Highest part tier</span><select id="gm">${options([1, 2, 3, 4, 5], G.max_tier)}</select></label>
    <p><label><input type="checkbox" id="gs" ${G.resize ? "checked" : ""}>Resize parts</label></p>
    <p><label class="${S.w ? "" : "mute"}"><input type="checkbox" id="go" ${G.open && S.w ? "checked" : ""} ${S.w ? "" : "disabled"}>Only parts unlocked in my save</label></p>
    <button class="pri" id="gg" style="width:100%">${G.busy ? "Forging…" : "Find best weapons"}</button></div><div id="gres"></div></div>`;
  const show = () => {
    const r = G.res;
    if (!$("#gres")) return;
    if (!r) { $("#gres").innerHTML = `<div class="empty">Set your priorities, then find the best weapons.<br>Every candidate is forged with the game's own code, so the numbers match the smithy.</div>`; return; }
    if (!r.results.length) { $("#gres").innerHTML = `<div class="empty">No weapon fits those limits. Loosen one and try again.</div>`; return; }
    table($("#gres"), "gres", {rows: r.results, search: x => x.design.map(d => piece(d[0])?.name).join(" "), sort: "score", extra: `<span class="mute">${num(r.tested)} weapons forged in ${r.seconds} s</span>`,
      cols: [{k: "score", t: "Score", r: 1}, {k: "b", t: slotName(r.template, 0), v: x => piece(x.design[0][0])?.name}, ...[["swing_damage", "Swing"], ["swing_speed", "Speed"], ["thrust_damage", "Thrust"], ["thrust_speed", "Speed"], ["length", "Reach"], ["handling", "Handling"], ["weight", "Weight"], ["tier", "Tier"], ["value", "Value"]].map(([k, t]) => ({k, t, r: 1, v: x => x.stats[k]}))],
      open: x => drawer(`<h1>${esc(piece(x.design[0][0])?.name)}</h1><p class="mute">${esc(tpl(r.template).name)}</p>${kv(x.design.map(([id, z], i) => id && [slotName(r.template, i), `${esc(piece(id).name)} <span class="mute">${z}%</span>`]))}<div class="row"><button class="pri" data-gen="forge">Open in forge</button><button data-gen="save">Save</button><button data-gen="copy">Copy design</button></div>`) || ($("#dbody").onclick = guard(async e => {
        const d = {template: r.template, design: x.design, name: ""};
        if (e.target.dataset.gen === "forge") loadDesign(d);
        if (e.target.dataset.gen === "save") askName("Save as", piece(x.design[0][0])?.name, async name => { await call("save_entry", {kind: "designs", entry: {...d, name}}); toast("Saved to your library"); });
        if (e.target.dataset.gen === "copy") copy((await call("forge", {...d, name: "Crafted weapon"})).code, "Design copied");
      }))});
  };
  $("#gset").oninput = e => { const k = e.target.dataset.g; if (k) { G.goals[k] = +e.target.value; $("b", e.target.parentNode).textContent = ["Ignore", "Some", "Important", "Most"][+e.target.value]; } };
  $("#gset").onchange = e => {
    const t = e.target;
    if (t.id === "gt") { G.template = t.value; G.res = null; return route(); }
    if (t.id === "gm") G.max_tier = +t.value;
    if (t.id === "gs") G.resize = t.checked;
    if (t.id === "go") G.open = t.checked;
    if (t.dataset.lim) { const l = G.limits[t.dataset.lim] ||= [null, null]; l[t.dataset.e] = t.value === "" ? null : +t.value; }
  };
  $("#gg").onclick = guard(async () => {
    if (G.busy) return;
    G.busy = true; $("#gg").textContent = "Forging…"; $("#gg").disabled = true;
    try { G.res = await call("optimize", {request: {template: G.template, goals: G.goals, limits: G.limits, max_tier: G.max_tier, resize: G.resize, count: G.count, unlocked: G.open && S.w ? S.w.summary.unlocked[G.template] || [] : null}}); }
    finally { G.busy = false; const b = $("#gg"); if (b) { b.textContent = "Find best weapons"; b.disabled = false; } }
    show();
  });
  show();
};

VIEWS["smith/parts"] = el => {
  el.innerHTML = head("Smithing", SMITH_TABS, "smith/parts") + `<div id="pt"></div>`;
  const inT = {};
  for (const t of S.st.templates) for (const p of t.pieces) (inT[p] ||= []).push(t.id);
  table($("#pt"), "parts", {rows: S.st.pieces.filter(p => inT[p.id]), sort: "name", filters: [{k: "t", t: "All weapon types", o: S.st.templates.map(t => [t.id, t.name]), f: (p, v) => inT[p.id].includes(v)}, {k: "s", t: "All slots", o: SLOT, f: (p, v) => p.slot === v}, {k: "tier", t: "All tiers", o: [1, 2, 3, 4, 5], f: (p, v) => p.tier == v}, {k: "c", t: "All cultures", o: uniq(S.st.pieces.map(p => p.culture)).map(c => [c, cultureName(c)]), f: (p, v) => p.culture === v},
    ...(S.w ? [{k: "o", t: "Locked and unlocked", o: [["y", "Unlocked"], ["n", "Locked"]], f: (p, v) => (inT[p.id].some(t => isOpen(t, p))) === (v === "y")}] : [])],
    cols: [{k: "name", t: "Part"}, {k: "slot", t: "Slot"}, {k: "tier", t: "Tier", r: 1}, {k: "swing", t: "Swing ×", r: 1}, {k: "thrust", t: "Thrust ×", r: 1}, {k: "length", t: "Length", r: 1}, {k: "weight", t: "Weight", r: 1}, {k: "culture", t: "Culture", v: p => cultureName(p.culture)}, {k: "m", t: "Materials", v: p => Object.entries(p.materials).map(([m, n]) => `${n} ${MATERIAL[m] || m}`).join(", ")}],
    open: p => drawer(`<h1>${esc(p.name)}</h1>${kv([["Slot", p.slot], ["Tier", p.tier], ["Length", num(p.length)], ["Weight", num(p.weight)], p.swing && ["Swing", `×${p.swing} ${esc(p.swing_type)}`], p.thrust && ["Thrust", `×${p.thrust} ${esc(p.thrust_type)}`], ["Culture", esc(cultureName(p.culture))]])}<h3>Fits</h3>${inT[p.id].map(t => `<span class="chip">${esc(tpl(t).name)}${S.w ? isOpen(t, p) ? " · unlocked" : " · locked" : ""}</span>`).join("")}`)});
};

VIEWS["smith/library"] = async el => {
  el.innerHTML = head("Smithing", SMITH_TABS, "smith/library") + `<div class="three"><div id="lsave">${S.w ? `<div class="empty">Reading crafted weapons…</div>` : `<div class="empty">Pick a save at the top to copy weapons you forged in the game.</div>`}</div><div id="lmine"></div></div>`;
  const mine = () => savedList($("#lmine"), "designs", {title: "My designs", empty: "Nothing saved yet.", describe: describeDesign, current: () => ({name: F.name, template: F.template, design: F.design || freshDesign(F.template)}), load: loadDesign});
  mine().catch(e => toast(e.message));
  if (!S.w) return;
  const rows = await call("save_designs");
  if (!$("#lsave")) return;
  table($("#lsave"), "lsave", {rows: rows.map((r, i) => ({...r, order: -i})), sort: "order", filters: [{k: "t", t: "All weapon types", o: S.st.templates.map(t => [t.id, t.name]), f: (r, v) => r.template === v}, {k: "m", t: "All in this save", o: [["u", "In use by someone"], ["m", "Recently forged or carried"]], f: (r, v) => v === "u" ? r.used_by.length : r.mine}],
    cols: [{k: "name", t: "Weapon"}, {k: "template", t: "Type", v: r => tpl(r.template)?.name}, {k: "blade", t: "Blade or head", v: r => piece(r.design[0][0])?.name}, {k: "used", t: "Carried by", v: r => r.used_by.join(", ")}, {k: "order", t: "", h: (r) => `<button data-keep="${esc(r.id)}">Copy to my designs</button>`}],
    open: r => loadDesign(r)});
  $("#lsave").addEventListener("click", guard(async e => { const id = e.target.dataset.keep; if (!id) return; const r = rows.find(x => x.id === id); await call("save_entry", {kind: "designs", entry: {name: r.name, template: r.template, design: r.design}}); toast(`${r.name} copied`); mine(); }));
};
