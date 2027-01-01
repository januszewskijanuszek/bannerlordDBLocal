"use strict";
/* What needs attention: the card on the overview, the count in the menu, and which alerts Windows shows. */
const AL = {list: [], recent: []};
function setAlerts(d) {
  Object.assign(AL, d); drawMenu();
}
const alertRow = (r, date) => {
  const [kind, sid, name] = r.who, id = kind === "hero" ? S.sid.heroes.get(sid)?.id : S.sid[kind + "s"]?.get(sid)?.id;
  const who = kind === "shop" ? `<a data-shop="${esc(sid.replace("|", ""))}">${esc(name)}</a>` : kind === "page" && sid === "economy" ? `<a href="#/economy">${esc(name)}</a>` : kind === "page" ? link("party", S.w.summary.party, name) : id == null ? esc(name) : link(kind, id, name);
  return `<p><i class="tone ${r.urgent ? "bad" : date ? "" : "warn"}"></i>${who} ${esc(r.text)}${date ? `<br><small class="mute">${esc(r.date)}</small>` : ""}</p>`;
};
function alertCard() {
  const few = AL.list.slice(0, 8), rest = AL.list.slice(8);
  return `<div class="since" style="margin:0">${few.map(r => alertRow(r)).join("") || `<p class="mute">All is well: nothing needs you right now.</p>`}${rest.length ? `<details><summary>${num(rest.length)} more</summary>${rest.map(r => alertRow(r)).join("")}</details>` : ""}</div>
    ${AL.recent.length ? `<h3>Just happened</h3><div class="since">${AL.recent.slice(0, 5).map(r => alertRow(r, true)).join("")}</div>` : ""}<a data-alerts>Choose notifications</a>`;
}
async function alertSettings() {
  const {groups, on, sound, off} = await call("alert_settings"), box = (k, v, t, sub) => `<label class="opt"><span>${esc(t)}${sub ? `<small>${esc(sub)}</small>` : ""}</span><input type="checkbox" role="switch" data-k="${k}"${v ? " checked" : ""}></label>`;
  drawer(`<div id="aset"><h1>Notifications</h1><p class="mute">Windows shows these while Track game is on. The list on the overview always shows everything.</p>${box("on", on, "Windows notifications")}${box("sound", sound, "Sound for urgent ones", "A siege or raid on your fiefs, a fief lost, someone of your clan captured or dead")}
    ${groups.map(([name, rows]) => `<h3>${esc(name)}</h3>${rows.map(([k, t]) => box(k, !off.includes(k), t)).join("")}`).join("")}
    <p style="margin-top:16px"><button id="atry">Show a test notification</button></p><p class="mute">Nothing appears? Windows holds notifications back while a game is full screen. You can allow them under Settings > System > Notifications > Do not disturb. The sound is played either way.</p></div>`);
  $("#aset").onchange = guard(async () => { const v = k => $(`#aset [data-k="${k}"]`).checked; await call("alert_settings", {value: {on: v("on"), sound: v("sound"), off: groups.flatMap(g => g[1]).map(r => r[0]).filter(k => !v(k))}}); });
  $("#atry").onclick = guard(async () => { if (!await call("alert_test")) toast("Windows refused to show the notification"); });
}
document.addEventListener("click", guard(async e => { if (e.target.closest("[data-alerts]")) await alertSettings(); }));
