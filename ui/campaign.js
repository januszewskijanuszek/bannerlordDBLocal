"use strict";
VIEWS.quests = el => {
  const now = {};
  for (const i of S.w?.issues || []) (now[i.type] ||= []).push(i);
  el.innerHTML = head("Quests") + `<p class="mute">‹Marked› words are filled in by the game.${S.w ? " “Open now” counts the people offering it in your save." : ""}</p><div id="qs"></div>`;
  table($("#qs"), "quests", {rows: S.st.quests.map(q => ({...q, name: q.title, now: (now[q.id] || []).length})), sort: S.w ? "now" : "name", search: q => q.title + q.code + q.text, filters: [{k: "k", t: "All quests", o: ["Issue", "Story"], f: (q, v) => q.kind === v}], height: "calc(100vh - 250px)",
    cols: [{k: "name", t: "Quest"}, {k: "kind", t: "Kind"}, ...(S.w ? [{k: "now", t: "Open now", r: 1}] : []), {k: "text", t: "What it is about", wrap: 1}],
    open: q => drawer(`<h1>${esc(q.title)}</h1><p class="mute">${esc(q.code)}</p>${(now[q.id] || []).length ? `<h3>Open now</h3>${now[q.id].map(i => `<div class="row sp"><span>${heroLink(i.giver)} <small class="mute">${esc(i.where)}</small></span><small class="mute">${i.active ? "Taken" : i.days != null ? plural(i.days, "day") + " left" : ""}</small></div>`).join("")}` : ""}${[["Summary", q.text], ["What they say", q.brief], ["What they ask", q.solution], ["Sending a companion", q.alternative]].filter(x => x[1]).map(([t, x]) => `<h3>${t}</h3><p>${esc(x)}</p>`).join("")}`)});
};
