"use strict";
let track = false;
function route() {
  if (!S.st) return;
  const r = location.hash.slice(2) || "home", v = VIEWS[r] || VIEWS.home, old = $("#view"), el = old.cloneNode(false);  // a fresh node drops the last view's handlers
  $$("main.old").forEach(x => x.remove());
  old.replaceWith(el);
  drawMenu();
  Promise.resolve().then(() => v(el)).catch(e => { console.error(e); el.innerHTML = `<div class="empty err">${esc(e.message)}</div>`; });
}
/* Build the open page again behind the one on screen, then either carry the differences over (live values) or swap the two in one go (a new save). */
async function renew(live) {
  const stale = $$("main.old"); if (stale.length && live) return;               // still busy with the last one
  stale.forEach(x => x.remove());
  const v = VIEWS[location.hash.slice(2) || "home"] || VIEWS.home, old = $("#view"), el = old.cloneNode(false), y = old.scrollTop, t = $(".tw", old)?.scrollTop;
  old.classList.add("old"); old.before(el);                                      // first in the document, so the page's own code finds its new parts
  let ok = true; try { await Promise.resolve().then(() => v(el)); } catch (e) { ok = false; console.error(e); }
  if (!el.isConnected || !old.isConnected) return old.remove();                 // the user went elsewhere meanwhile
  if (live || !ok) { if (ok) patch(old, el); el.remove(); old.classList.remove("old"); return; }
  const pics = new Map($$(".pic[data-pic] > img", old).map(i => [i.src, i]));    // pictures already on screen need no loading
  for (const i of $$(".pic[data-pic] > img", el)) { const p = pics.get(i.src); if (p) { pics.delete(i.src); i.replaceWith(p); } }
  el.scrollTop = old.scrollTop || y; if (t && $(".tw", el)) $(".tw", el).scrollTop = t;
  old.remove();
}
/* Back for the main page. A view is its address plus what was picked on it; each entry also keeps how far it was scrolled. */
const PICKS = {"politics": {get: () => [S.w && focus()?.sid, P.vote], set: ([r, v]) => { if (r !== (S.w && focus()?.sid)) P.on = null; P.realm = r; P.vote = v; }},
  "encyclopedia": {get: () => [EN.kind], set: ([k]) => { EN.kind = k; }}, "economy": {get: () => [E.shop], set: ([s]) => { E.shop = s; }}, "economy/cities": {get: () => [E.city], set: ([c]) => { E.city = c; }}, "equipment": {get: () => [EQ.type], set: ([t]) => { EQ.type = t; }}, "troops/tree": {get: () => [A.culture], set: ([c]) => { A.culture = c; }}};
const picksOf = r => PICKS[r] || (r.startsWith("politics/") ? PICKS.politics : null);
const V = {now: null, past: []};
const viewNow = () => { const r = location.hash.slice(2) || "home"; return {r, picks: picksOf(r)?.get() || []}; };
/* Call when the page is about to change, while the old one is still on screen. */
function markView() {
  const n = viewNow(), o = V.now;
  if (o && o.r === n.r && String(o.picks) === String(n.picks)) return;
  if (o) V.past = [...V.past, {...o, y: $("#view").scrollTop, t: $("#view .tw")?.scrollTop}].slice(-50);
  V.now = n; $("#back").disabled = !V.past.length;
}
function goBack() {
  const p = V.past.pop(); if (!p || !S.st) return;
  picksOf(p.r)?.set(p.picks);
  V.now = {r: p.r, picks: p.picks}; $("#back").disabled = !V.past.length;
  history.replaceState(null, "", "#/" + p.r); closeDrawer(); route();
  setTimeout(() => { $("#view").scrollTop = p.y; const t = $("#view .tw"); if (t && p.t) t.scrollTop = p.t; }, 0);
}
$("#back").onclick = goBack;
document.addEventListener("keydown", e => { if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); goBack(); } });
for (const k of ["mousedown", "mouseup"]) addEventListener(k, e => { if (e.button === 3) { e.preventDefault(); if (k === "mouseup") goBack(); } });   // the mouse's own back button
function setWorld(w, same) {
  if (!same) HY.data = null;
  forgetPictures(same && w.heroes); S.w = w; S.live = null; $("#switch").hidden = true;
  S.wb = Object.fromEntries(["heroes", "clans", "kingdoms", "settlements", "parties"].map(k => [k, index(w[k])]));
  S.sid = Object.fromEntries(["heroes", "clans", "kingdoms", "settlements"].map(k => [k, new Map(w[k].map(x => [x.sid, x]))]));
  setAlerts(w.alerts);
}
/* What is going on: shown on the tracking dot, and with `loud` also for a moment at the bottom. */
const status = (t, loud) => { $("#status").textContent = t; $("#tinfo").title = t ? `Tracking status: ${t}` : "Tracking status"; if (loud) toast(t); };
async function openSave(file) {
  if (!file) return;
  status("Reading save…"); $("#top").classList.add("busy");
  try { setWorld(await call("open_save", {file})); status(`${S.w.summary.date}`); closeDrawer(); route(); }
  catch (e) { status(""); toast(e.message); }
  $("#top").classList.remove("busy");
}
async function listSaves(sel) {
  const l = await call("saves");
  $("#save").innerHTML = l.length ? `<option value="">Choose a save…</option>` + l.map(s => `<option value="${esc(s.file)}">${esc(s.character)}, day ${num(s.day)} · ${esc(s.file.replace(/\.sav$/, ""))}</option>`).join("") : `<option value="">No saves from this game version</option>`;
  if (sel && l.some(s => s.file === sel)) $("#save").value = sel;
  const when = new Map(l.map(s => [s.file, `Saved ${new Date(s.saved * 1000).toLocaleString([], {dateStyle: "medium", timeStyle: "short"})}`]));
  for (const o of $("#save").options) o.title = when.get(o.value) || "";
  return l;
}
/* Live values from the in-game module, laid over the tables of the open save. Fields after index 9 (people) and
   7 (parties) only exist from module version 1.1 on. */
function applyLive(d) {
  const by = S.sid, id = (k, s) => s == null ? null : by[k].get(s)?.id ?? null, now = performance.now();
  for (const [s, k, inf] of d.clans) { const c = by.clans.get(s); if (c) { c.kingdom = id("kingdoms", k); c.influence = Math.round(inf); } }
  for (const [s, cl, p, l, sec, f, siege, name] of d.settlements) { const x = by.settlements.get(s); if (!x) continue; x.clan = id("clans", cl); Object.assign(x, {kingdom: clan(x.clan)?.kingdom ?? null, prosperity: Math.round(p), loyalty: Math.round(l), security: Math.round(sec), food: Math.round(f), besieged: !!siege, name}); }
  const old = new Map(S.w.parties.map(p => [p.sid, p])), at = new Map(d.heroes.map(h => [h[0], h[3]]));
  S.w.parties = d.parties.map(([s, x, y, n, lead, cl, kind, me, inside, target, army]) => {
    const p = old.get(s) || {id: "live:" + s, sid: s, kind, wounded: 0, behavior: "", army: null, target: null, main: !!me};
    if (p.x != null && Math.hypot(p.x - x, p.y - y) > .01) {
      const from = partyPos(p), a = partyAngle(p), d = [x - p.x, y - p.y];
      M.move.set(s, {x: from.x, y: from.y, t: now});
      if (a != null) M.turn.set(s, {a, t: now});
      p.dir = d;
    }
    Object.assign(p, {x, y, troops: n, leader: id("heroes", lead) ?? (lead ? p.leader : null), clan: id("clans", cl) ?? p.clan ?? null, in: id("settlements", inside === undefined ? at.get(lead) : inside)});
    if (target !== undefined) Object.assign(p, {target: id("settlements", target), army: army ? p.army || 1 : null});
    return p;
  }).filter(p => p.troops);
  S.wb.parties = index(S.w.parties); M.until = now + STEP + 100;
  const party = new Map(S.w.parties.map(p => [p.sid, p])), alive = new Set();
  for (const [s, state, cl, stay, gold, relation, spouse, preg, inParty, , pid, jail, jailer, last] of d.heroes) {
    alive.add(s);
    const h = by.heroes.get(s); if (!h) continue;
    const was = h.state;
    Object.assign(h, {state, clan: id("clans", cl) ?? h.clan, gold, relation: h.id === S.w.summary.player ? null : relation, spouse: id("heroes", spouse), pregnant: !!preg, at: id("settlements", stay)});
    h.party = pid !== undefined ? party.get(pid)?.id ?? null : inParty ? S.w.parties.find(p => p.leader === h.id)?.id ?? h.party : null;
    if (jail !== undefined) Object.assign(h, {captor_at: id("settlements", jail), captor_party: party.get(jailer)?.id ?? null, last: id("settlements", last) ?? h.last});
    const held = h.captor_at ? sett(h.captor_at)?.name : S.wb.parties.has(h.captor_party) ? partyName(S.wb.parties.get(h.captor_party)).replace("Your", "your") : null, seen = sett(h.last)?.name;
    h.where = state === "Prisoner" ? held ? `Prisoner: ${held}` : was === state ? h.where : "Prisoner" : h.at ? sett(h.at).name : inParty ? "Travelling" : was === state && !/^Trav/.test(h.where) && h.where ? h.where : [({Fugitive: "On the run", Released: "Just released", Traveling: "Travelling"})[state], seen && `last seen near ${seen}`].filter(Boolean).join(", ");
  }
  // the module lists everyone alive, so anybody missing has died since the save
  if (d.heroes.length > 100) for (const h of S.w.heroes) if (!h.dead && h.state !== "Disabled" && !alive.has(h.sid)) Object.assign(h, {dead: true, state: "Dead", died: "since the last save", party: null, at: null});
  for (const [town, tag, type, capital, idle] of d.workshops || []) { const w = S.w.summary.workshops.find(w => w.settlement === id("settlements", town) && w.tag === tag); if (w) Object.assign(w, {type, capital, idle_days: idle}); }
  for (const [town, gold, market] of d.market || []) { const t = by.settlements.get(town); if (t) Object.assign(t, {gold, market: {...t.market, ...market}}); }
  S.live = d;
}
/* After a game update: a short word when all is well, otherwise a list of what no longer works. */
function showHealth({version, was, rows}) {
  const bad = rows.filter(r => r.ok === false);
  if (!bad.length) return toast(`Bannerlord was updated to ${version}. Everything in this app still works.`);
  ask(`Bannerlord was updated to ${version}`, `<p>These parts of the app do not work with it yet (your last version was ${esc(was)}):</p>${bad.map(r => `<div class="row sp" style="padding:4px 0;align-items:start;flex-wrap:nowrap"><b class="bad" style="white-space:nowrap">${esc(r.name)}</b><small class="mute" style="text-align:right">${esc(r.note)}</small></div>`).join("")}<p class="mute" style="margin-top:12px">Everything else still works: ${rows.filter(r => r.ok).map(r => esc(r.name)).join(", ") || "nothing could be confirmed"}.</p>`, "OK", () => {});
  $("dialog [data-x]").remove();
}
window.onPush = (ev, d) => {
  if (ev === "health") return showHealth(d);
  if (ev === "update") return updateProgress(d);
  if (!S.w) return;
  if (ev === "world") { const l = S.live, old = S.wb; setWorld(d, true); relinkDrawer(old); if (l) S.live = l; status(`New save loaded: ${S.w.summary.date}`, true); listSaves(d.file); refresh(); }
  if (ev === "live") { applyLive(d); $("#track").classList.add("live"); clearTimeout(window.liveT); window.liveT = setTimeout(() => $("#track").classList.remove("live"), 12000); $("#tinfo").title = `Tracking status: live values at ${new Date().toLocaleTimeString()}`; refresh(true, d); }
  if (ev === "home") { HM.edit = false; location.hash = "#/home"; }
  if (ev === "alerts") { setAlerts(d); if (/^(#\/home)?$/.test(location.hash)) refresh(true, {}); }
  if (ev === "gold") goldChanged();
  if (ev === "day") { HY.stale = true; past(); }
  if (ev === "quiet") status("Following new saves. No live values: the game is closed or its live link is off");
  if (ev === "other") {
    if (!d) return status("The game is running a new campaign. Save it once in the game to follow it here", true);
    status("The game is running another campaign"); const b = $("#switch"); b.textContent = `Switch to ${d.character}, day ${num(d.day)}`; b.title = "The game is running this campaign"; b.hidden = false;
    b.onclick = guard(async () => { await listSaves(d.file); await openSave(d.file); });
    toast(`The game is running another campaign: ${d.character}. Use the Switch button at the top to follow it.`); listSaves($("#save").value);
  }
  if (ev === "track_error") status("Could not read the newest save yet, trying again");
};
/* Redraw views that show save data, unless the user is in the middle of something. */
function refresh(live, d) {
  const r = location.hash.slice(2) || "home", a = document.activeElement;
  if ((r === "home" && HM.edit) || /^(smith|character|equipment|troops|heroes|encyclopedia|community)/.test(r) || $("dialog") || (a && a.closest?.("#view") && /INPUT|SELECT/.test(a.tagName))) return;
  if (r === "map") { if (!live) flags(); return M.update?.(); }
  if (live && !/^(home|people|realms)/.test(r) && !(r === "economy" && d.workshops) && !(/^economy/.test(r) && d.market)) return;
  renew(live);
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
  box.innerHTML = hit.slice(0, 40).map(([, , k, id, n, l], i) => `<a class="${i ? "" : "on"}" data-open="${k}" data-id="${esc(id)}"><span>${k === "item" ? withIcon(id, esc(n)) : esc(n)}</span><small>${esc(l)}</small></a>`).join("") || `<p class="mute" style="padding:8px">Nothing found.</p>`;
  box.hidden = false;
}
$("#find").oninput = e => S.st && find(e.target.value);
$("#find").onkeydown = e => {
  const all = $$("#found a"), i = all.findIndex(a => a.classList.contains("on"));
  if (e.key === "Enter" && all[i]) { all[i].click(); $("#found").hidden = true; }
  if (/Arrow(Up|Down)/.test(e.key) && all.length) { e.preventDefault(); all[i]?.classList.remove("on"); const n = all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]; n.classList.add("on"); n.scrollIntoView({block: "nearest"}); }
};
document.addEventListener("click", e => { if (!e.target.closest("#find")) $("#found").hidden = true; });
document.addEventListener("keydown", e => { if (e.key === "Escape") { if (!$("#found").hidden) $("#found").hidden = true; else if (!$("#tpanel").hidden) showTrack(false); else if (!$("dialog")) closeDrawer(); } if (e.ctrlKey && e.key.toLowerCase() === "k") { e.preventDefault(); $("#find").select(); } });
$("#dclose").onclick = closeDrawer;
$("#dback").onclick = drawerBack;
$("#save").onchange = e => openSave(e.target.value);
$("#reload").onclick = guard(async () => { const f = $("#save").value; await listSaves(f); await openSave(f); });
$("#track").onclick = guard(() => S.w ? setTrack(!track) : toast("Pick a save to follow first"));
async function setTrack(on) {
  const r = await call("track", {on}); track = on;
  $("#track").setAttribute("aria-pressed", track); $("#track").classList.remove("live");
  status(track ? r.live ? "Following new saves and the live link" : "Following new saves of this campaign" : S.w.summary.date);
  if (!$("#tpanel").hidden) drawTrack();
  if (location.hash === "#/map") M.update?.();
}
/* The status panel: one sentence on whether tracking works and why not, then the facts behind it. */
const ago = s => s == null ? "never" : s < 5 ? "just now" : s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
function trackVerdict(i) {
  const fresh = i.values != null && i.values < 20;
  if (!i.open) return ["", "No save is open", "Pick the save you want to follow."];
  if (!i.on) return ["", "Tracking is off", i.game === "running" ? "The game is running. Press Track game to follow it." : "Press Track game to follow your campaign."];
  if (fresh && i.same) return ["good", "Tracking works", "Live values arrive every few seconds."];
  if (fresh) return ["warn", "The game is running another campaign", "Open a save of that campaign to follow it. A new campaign has to be saved once first."];
  if (i.game === "closed") return ["warn", "Waiting for the game", "Bannerlord is closed. New saves and live values are picked up once you play."];
  if (i.game === "launcher") return ["warn", "Waiting for the game", i.installed && i.ticked === false ? "Tick Calradia Companion Live Link in the launcher before you press Play." : "The launcher is open, but the game has not started yet."];
  if (!i.installed) return ["warn", "Following saves only", "For live values, install the live link on the overview page."];
  if (i.ticked === false) return ["bad", "The live link is switched off", "Close the game, tick Calradia Companion Live Link in the launcher and start again. New saves are still followed."];
  if (i.outdated) return ["bad", "The live link is out of date", "Close the game and update the link on the overview page. New saves are still followed."];
  if (i.fault) return ["bad", "The live link ran into a problem", "It tries again by itself within a minute. If nothing changes, restart the game. New saves are still followed."];
  return ["warn", "No live values right now", "Normal in the main menu and while a save loads. If you are on the map, restart the game. New saves are still followed."];
}
let panelT;
async function drawTrack() {
  const box = $("#tpanel"), i = await call("track_info"); if (box.hidden) return;
  const [tone, title, text] = trackVerdict(i), row = (name, value, tone = "") => `<dt>${name}</dt><dd class="${tone}">${value}</dd>`;
  const html = `<h2 class="${tone === "warn" ? "amber" : tone}">${title}</h2><p class="mute">${text}</p><dl>` +
    row("Game", {running: "Running", launcher: "Only the launcher", closed: "Closed"}[i.game], i.game === "running" ? "good" : "") +
    row("Live link", !i.installed ? "Not installed" : i.outdated ? "Out of date" : i.ticked === false ? "Installed, not ticked in the launcher" : "Installed and up to date", i.installed && !i.outdated && i.ticked !== false ? "good" : "bad") +
    row("Last live values", ago(i.values), i.values != null && i.values < 20 ? "good" : "") +
    (i.save ? row("Open save", `${esc(i.save.file.replace(/\.sav$/, ""))}, saved ${ago(i.save.age)}`) : "") +
    (i.followed != null ? row("Last new save loaded", ago(i.followed)) : "") +
    row("Last problem", i.trouble ? `Save not readable, ${ago(i.trouble.age)}:<br>${esc(i.trouble.text)}` : i.fault ? `Live link, ${ago(i.fault.age)}:<br>${esc(i.fault.text)}` : "None", i.trouble || i.fault ? "bad" : "") +
    `</dl>${!i.installed || i.outdated ? `<div class="row"><button id="tfix">Go to the live link</button></div>` : ""}`;
  if (box._html !== html) { box.innerHTML = box._html = html; if ($("#tfix")) $("#tfix").onclick = () => { showTrack(false); HM.link = true; if (/^(#\/home)?$/.test(location.hash)) route(); else location.hash = "#/home"; setTimeout(() => $("#ll")?.scrollIntoView({block: "center"}), 100); }; }
}
function showTrack(on) {
  const box = $("#tpanel"); clearInterval(panelT); box.hidden = !on; $("#tinfo").setAttribute("aria-expanded", on);
  if (on) { box._html = null; box.innerHTML = `<p class="mute">Checking…</p>`; box.style.left = $("#tracker").offsetLeft + "px"; drawTrack(); panelT = setInterval(drawTrack, 2000); }
}
$("#tinfo").onclick = () => showTrack($("#tpanel").hidden);
document.addEventListener("click", e => { if (!$("#tpanel").hidden && !e.target.closest("#tpanel, #tracker") && e.target.isConnected) showTrack(false); });
window.addEventListener("hashchange", () => { markView(); closeDrawer(); route(); });
async function start() {
  try {
    const st = await call("static_data"), avg = s => Object.values(s).reduce((n, i) => { const x = S.by.items.get(i); return n + (x && x.type !== "HorseHarness" ? x.armor || 0 : 0); }, 0);
    S.st = st; drawerWidth(st.settings.drawer || 400); Object.assign(F3, st.settings.forge);
    for (const k of ["items", "pieces", "templates", "skills", "perks", "policies", "buildings", "villages", "cultures", "troops", "wanderers", "lords", "settlements", "workshops"]) S.by[k] = index(st[k]);
    S.by.sclans = index(st.clans); S.by.skingdoms = index(st.kingdoms);
    for (const t of st.troops) t.armor = t.sets.length ? Math.round(t.sets.reduce((n, s) => n + avg(s), 0) / t.sets.length) : 0;
    $("#ver").textContent = `Bannerlord ${st.version}`;
    lookForUpdate();
    if (st.warnings.length) console.warn(st.warnings);
    markView(); route();
    const l = await listSaves(), want = l.find(s => s.file === st.settings.save) || l[0];
    if (want) { $("#save").value = want.file; await openSave(want.file); }
    setTimeout(drawAhead, 3000);
  } catch (e) { $("#view").innerHTML = `<div class="empty err">${esc(e.message)}</div>`; }
}
if (window.pywebview?.api?.call) start(); else window.addEventListener("pywebviewready", start);
