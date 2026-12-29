"use strict";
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
