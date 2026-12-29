"use strict";
const MENU = [["My campaign", [["home", "Overview"], ["people", "Characters"], ["realms", "Realms"], ["chronicle", "Chronicle"]]], ["Player", [["smith", "Smithing"], ["character", "Character builder"], ["equipment", "Equipment"]]], ["Army", [["troops", "Troops"], ["heroes", "Heroes"]]], ["Campaign", [["trade", "Trade"], ["politics", "Politics"], ["quests", "Quests"]]], ["World", [["map", "Map"], ["encyclopedia", "Encyclopedia"], ["community", "Community"]]]];
let track = false;
function route() {
  if (!S.st) return;
  const r = location.hash.slice(2) || "home", v = VIEWS[r] || VIEWS.home, old = $("#view"), el = old.cloneNode(false);  // a fresh node drops the last view's handlers
  old.replaceWith(el);
  $("#menu").innerHTML = MENU.map(([t, l]) => `<h4>${t}</h4>${l.map(([k, n]) => `<a href="#/${k}" class="${r.split("/")[0] === k ? "on" : ""}">${n}</a>`).join("")}`).join("");
  Promise.resolve().then(() => v(el)).catch(e => { console.error(e); el.innerHTML = `<div class="empty err">${esc(e.message)}</div>`; });
}
function setWorld(w) {
  S.w = w; S.live = null;
  S.wb = Object.fromEntries(["heroes", "clans", "kingdoms", "settlements", "parties"].map(k => [k, index(w[k])]));
  S.sid = Object.fromEntries(["heroes", "clans", "kingdoms", "settlements"].map(k => [k, new Map(w[k].map(x => [x.sid, x]))]));
}
const status = t => $("#status").textContent = t;
async function openSave(file) {
  if (!file) return;
  status("Reading save…");
  try { setWorld(await call("open_save", {file})); status(`${S.w.summary.date}`); closeDrawer(); route(); }
  catch (e) { status(""); toast(e.message); }
}
async function listSaves(sel) {
  const l = await call("saves");
  $("#save").innerHTML = l.length ? `<option value="">Choose a save…</option>` + l.map(s => `<option value="${esc(s.file)}">${esc(s.character)}, day ${num(s.day)} (${esc(s.file.replace(/\.sav$/, ""))}, ${esc(new Date(s.saved * 1000).toLocaleString([], {dateStyle: "short", timeStyle: "short"}))})</option>`).join("") : `<option value="">No saves from this game version</option>`;
  if (sel && l.some(s => s.file === sel)) $("#save").value = sel;
  return l;
}
/* Live values from the in-game module, laid over the tables of the open save. */
function applyLive(d) {
  const by = S.sid, id = (k, s) => s == null ? null : by[k].get(s)?.id ?? null;
  for (const [s, name, k, inf] of d.clans.map(c => [c[0], null, c[1], c[2]])) { const c = by.clans.get(s); if (c) { c.kingdom = id("kingdoms", k); c.influence = Math.round(inf); } }
  for (const [s, state, cl, at, gold, relation, spouse, preg, inParty] of d.heroes) { const h = by.heroes.get(s); if (!h) continue; Object.assign(h, {state, clan: id("clans", cl) ?? h.clan, gold, relation: h.id === S.w.summary.player ? null : relation, spouse: id("heroes", spouse), pregnant: !!preg}); h.where = at ? by.settlements.get(at)?.name || h.where : state === "Prisoner" ? "Prisoner" : inParty ? "Travelling" : h.where; }
  for (const [s, cl, p, l, sec, f, siege, name] of d.settlements) { const x = by.settlements.get(s); if (!x) continue; x.clan = id("clans", cl); Object.assign(x, {kingdom: clan(x.clan)?.kingdom ?? null, prosperity: Math.round(p), loyalty: Math.round(l), security: Math.round(sec), food: Math.round(f), besieged: !!siege, name}); }
  const main = S.w.parties.find(p => p.main), lords = new Map(S.w.parties.filter(p => p.leader).map(p => [p.leader, p]));
  for (const [s, x, y, n, lead, cl, kind, me] of d.parties) { const p = me ? main : lead && lords.get(id("heroes", lead)); if (p) Object.assign(p, {x, y, troops: n}); }
  S.live = d;
}
window.onPush = (ev, d) => {
  if (!S.w) return;
  if (ev === "world") { const l = S.live; setWorld(d); if (l) S.live = l; status(`New save loaded: ${S.w.summary.date}`); listSaves(d.file); refresh(); }
  if (ev === "live") { applyLive(d); $("#track").classList.add("live"); clearTimeout(window.liveT); window.liveT = setTimeout(() => $("#track").classList.remove("live"), 12000); status(`Live: ${new Date().toLocaleTimeString()}`); refresh(true); }
  if (ev === "track_error") status("Could not read the newest save yet, trying again");
};
/* Redraw views that show save data, unless the user is in the middle of something. */
function refresh(live) {
  const r = location.hash.slice(2) || "home", a = document.activeElement;
  if (/^(smith|character|equipment|troops|heroes|encyclopedia|community|politics)/.test(r) || $("dialog") || (a && a.closest?.("#view") && /INPUT|SELECT/.test(a.tagName))) return;
  if (live && !/^(home|map|people|realms)/.test(r)) return;
  const y = $("#view").scrollTop, t = $(".tw")?.scrollTop; route();
  setTimeout(() => { $("#view").scrollTop = y; if (t && $(".tw")) $(".tw").scrollTop = t; }, 0);
}
/* Search across everything */
function find(q) {
  q = q.trim().toLowerCase(); const box = $("#found");
  if (q.length < 2) { box.hidden = true; return; }
  const hit = [], add = (rows, kind, label) => { for (const r of rows) { const n = r.name.toLowerCase(), i = n.indexOf(q); if (i >= 0) hit.push([i ? n[i - 1] === " " ? 1 : 2 : 0, n.length, kind, r.id, r.name, label(r)]); } };
  if (S.w) { add(S.w.heroes, "hero", h => `${words(h.occupation)}, ${h.dead ? "dead" : h.age}`); add(S.w.settlements.filter(s => s.type !== "Hideout"), "settlement", s => s.type); add(S.w.clans.filter(c => !c.eliminated), "clan", () => "Clan"); add(S.w.kingdoms, "kingdom", () => "Kingdom"); }
  else { add(S.st.lords, "lord", () => "Lord"); add(S.st.settlements.filter(s => s.type !== "Hideout"), "place", s => s.type); }
  add(S.st.items, "item", i => words(i.type)); add(S.st.troops, "troop", t => `Tier ${t.tier} troop`); add(S.st.perks, "perk", p => skillName(p.skill)); add(S.st.policies, "policy", () => "Policy"); add(S.st.wanderers, "lord", () => "Wanderer");
  hit.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  box.innerHTML = hit.slice(0, 40).map(([, , k, id, n, l], i) => `<a class="${i ? "" : "on"}" data-open="${k}" data-id="${esc(id)}"><span>${esc(n)}</span><small>${esc(l)}</small></a>`).join("") || `<p class="mute" style="padding:8px">Nothing found.</p>`;
  box.hidden = false;
}
$("#find").oninput = e => S.st && find(e.target.value);
$("#find").onkeydown = e => {
  const all = $$("#found a"), i = all.findIndex(a => a.classList.contains("on"));
  if (e.key === "Enter" && all[i]) { all[i].click(); $("#found").hidden = true; }
  if (/Arrow(Up|Down)/.test(e.key) && all.length) { e.preventDefault(); all[i]?.classList.remove("on"); const n = all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]; n.classList.add("on"); n.scrollIntoView({block: "nearest"}); }
};
document.addEventListener("click", e => { if (!e.target.closest("#find")) $("#found").hidden = true; });
document.addEventListener("keydown", e => { if (e.key === "Escape") { if (!$("#found").hidden) $("#found").hidden = true; else if (!$("dialog")) closeDrawer(); } if (e.ctrlKey && e.key.toLowerCase() === "k") { e.preventDefault(); $("#find").select(); } });
$("#dclose").onclick = closeDrawer;
$("#save").onchange = e => openSave(e.target.value);
$("#reload").onclick = guard(async () => { const f = $("#save").value; await listSaves(f); await openSave(f); });
$("#track").onclick = guard(async () => {
  if (!S.w) return toast("Pick a save to follow first");
  track = !track; const r = await call("track", {on: track});
  $("#track").setAttribute("aria-pressed", track); $("#track").classList.remove("live");
  status(track ? r.live ? "Following new saves and the live link" : "Following new saves of this campaign" : S.w.summary.date);
});
window.addEventListener("hashchange", () => { closeDrawer(); route(); });
async function start() {
  try {
    const st = await call("static_data"), avg = s => Object.values(s).reduce((n, i) => { const x = S.by.items.get(i); return n + (x && x.type !== "HorseHarness" ? x.armor || 0 : 0); }, 0);
    S.st = st;
    for (const k of ["items", "pieces", "templates", "skills", "perks", "policies", "buildings", "villages", "cultures", "troops", "wanderers", "lords", "settlements", "workshops"]) S.by[k] = index(st[k]);
    S.by.sclans = index(st.clans); S.by.skingdoms = index(st.kingdoms);
    for (const t of st.troops) t.armor = t.sets.length ? Math.round(t.sets.reduce((n, s) => n + avg(s), 0) / t.sets.length) : 0;
    $("#ver").textContent = `Bannerlord ${st.version}`;
    if (st.warnings.length) console.warn(st.warnings);
    route();
    const l = await listSaves(), want = l.find(s => s.file === st.settings.save) || l[0];
    if (want) { $("#save").value = want.file; await openSave(want.file); }
  } catch (e) { $("#view").innerHTML = `<div class="empty err">${esc(e.message)}</div>`; }
}
if (window.pywebview?.api?.call) start(); else window.addEventListener("pywebviewready", start);
