"use strict";
/* Politics: how the realms stand to each other, their wars and pacts, the clans of a realm, and its laws.
   P.realm is the realm being looked at (its save id text, which survives a newer save); P.on is the law plan, null until it is changed. */
const P = {realm: null, on: null, q: "", lean: "", show: "", name: "", vote: ""};
const POL = [["politics", "Overview"], ["politics/wars", "Wars and pacts"], ["politics/council", "Council"], ["politics/laws", "Laws"]];
const IDEAS = ["authoritarian", "oligarchic", "egalitarian"];
const alive = () => S.w.kingdoms.filter(k => !k.eliminated);
const men = k => (k.field || 0) + (k.garrisons || 0);
const myRealm = () => S.w && kingdom(S.w.summary.kingdom);
const iRule = k => !!k && k.ruling_clan === S.w.summary.clan;
function focus() {
  const all = alive();
  return all.find(k => k.sid === P.realm) || all.find(k => k === myRealm()) || all.slice().sort((a, b) => men(b) - men(a))[0];
}
const the = k => k ? (/Empire$/.test(k.name) ? "the " : "") + k.name : "nobody";
const cap = s => s.replace(/^./, c => c.toUpperCase());
const and = a => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a.at(-1);
const share = (a, b) => a + b ? a / (a + b) : .5;
const days = n => n < 1 ? "less than a day" : plural(n, "day");

/* Flags are drawn by the backend the first time; pictures asking for one get it as soon as it is there. */
const flag = (clanId, cls = "") => { const c = clan(clanId); return `<img class="flag ${cls}" alt="" data-flag="${esc(c?.sid || "")}"${M.flags?.get(c?.sid) ? ` src="${M.flags.get(c.sid).src}"` : ""}>`; };
/* The large banner at the top of a clan's or kingdom's page in the side window. */
const bigFlag = (sid, color) => { if (!sid) return ""; flags(); const f = M.flags?.get(sid); return `<div class="banner" style="--c:${esc(color || "#3a414d")}"><img class="flag xxl" alt="" data-flag="${esc(sid)}"${f ? ` src="${f.src}"` : ""}></div>`; };
const realmFlag = k => bigFlag(clan(k.ruling_clan)?.sid || "kingdom:" + k.sid, k.color);   // a fallen realm has no ruling clan left, only its own banner
function fillFlags() { for (const i of $$("[data-flag]")) { const f = M.flags?.get(i.dataset.flag); if (f) i.setAttribute(i.tagName === "IMG" ? "src" : "href", f.src); } }

/* Everything between realm k and the others, seen from k. Tribute is what k receives a day, less than 0 when it pays. */
function dealings(k) {
  const p = S.w.politics, out = new Map(alive().filter(o => o !== k).map(o => [o.id, {o, war: null, tribute: 0, tribute_days: 0, peace: null, deals: []}]));
  for (const s of p.pairs) {
    const me = s.a === k.id ? 0 : s.b === k.id ? 1 : -1; if (me < 0) continue;
    const d = out.get(me ? s.a : s.b); if (!d) continue;
    d.peace = s.peace; d.tribute = me ? s.tribute : -s.tribute; d.tribute_days = s.tribute_days;
    if (s.war) d.war = warOf(s, me);
  }
  for (const t of p.treaties) { const me = t.a === k.id ? 0 : t.b === k.id ? 1 : -1; if (me >= 0) out.get(me ? t.a : t.b)?.deals.push({...t, me}); }
  return [...out.values()];
}
/* One war seen from side `me`: each line is [name, ours, theirs], where more is better. */
function warOf(s, me) {
  const o = 1 - me, a = kingdom(me ? s.b : s.a), b = kingdom(me ? s.a : s.b), x = s.exhaustion;
  const rows = [["Enemies killed", s.lost[o], s.lost[me], 2], (s.sieges[0] || s.sieges[1]) && ["Strongholds taken", s.sieges[me], s.sieges[o], 2], (s.raids[0] || s.raids[1]) && ["Villages raided", s.raids[me], s.raids[o], 1],
    (s.ships[0] || s.ships[1]) && ["Ships sunk", s.ships[o], s.ships[me], 1], x && ["Will to fight", Math.max(0, 100 - x[me]), Math.max(0, 100 - x[o]), 2], ["Soldiers left", men(a), men(b), 1]].filter(Boolean);
  const score = rows.reduce((n, [, u, v, w]) => n + share(u, v) * w, 0) / rows.reduce((n, r) => n + r[3], 0);
  return {a, b, days: s.days, rows, score, tired: x && x[me], theirs: x && x[o], lost: s.lost[me], killed: s.lost[o]};
}
const verdict = w => w.score > .57 ? ["winning", "good"] : w.score < .43 ? ["losing", "bad"] : ["evenly matched", "mute"];
const allWars = () => S.w.politics.pairs.filter(s => s.war);

/* How a clan feels about its ruler. The game keeps no such value, so this weighs what makes lords leave. */
function mood(c) {
  const p = S.w.politics.clans[c.id], k = kingdom(c.kingdom);
  if (!p || !k || c.id === k.ruling_clan || p.ruler == null) return null;
  const why = [], landless = !c.fiefs && !c.minor && !c.mercenary;
  let n = p.ruler;
  why.push(p.ruler >= 30 ? "likes the ruler" : p.ruler <= -10 ? "dislikes the ruler" : p.ruler < 10 ? "indifferent to the ruler" : "on fair terms with the ruler");
  if (landless) { n -= 20; why.push("holds no land"); }
  if (c.influence < 0) { n -= 10; why.push("influence in debt"); }
  if (S.w.politics.plots.some(x => x.clans.includes(c.id))) { n -= 30; why.push("in a plot"); }
  const [name, color] = n >= 40 ? ["Loyal", "var(--good)"] : n >= 10 ? ["Content", "#b9b46a"] : n >= -10 ? ["Uneasy", "var(--accent)"] : ["Hostile", "var(--bad)"];
  return {n, name, color, why};
}
/* The game's own rule for how a clan votes on a law: its rank and its leader's politics against the leanings of the law,
   and as many votes as its influence buys. It leaves out who sponsors the law, which shifts votes a little. */
function voteOn(c, law, repeal) {
  const t = S.w.politics.clans[c.id]?.traits || {}, E = t.Egalitarian || 0, O = t.Oligarchic || 0, A = t.Authoritarian || 0;
  let e = .1, o = .1, a = .1;
  if (c.id === kingdom(c.kingdom)?.ruling_clan) { a += 1; o -= 1.5; e -= .4; }
  else if (c.minor) { e += 1; o -= 1.5; a -= .3; }
  else if (c.tier >= 3) { e -= 1.3; o += c.tier * .2; a -= 1.3; }
  else if (c.tier === 2) { a -= .1; o += .4; e -= .5; }
  e += .6 * E - .9 * O; o += .6 * O - .9 * E - .5 * A; a += .8 * A - 1.3 * O;
  const m = (law.egalitarian * e + law.oligarchic * o + law.authoritarian * a) * (repeal ? -1 : 1);
  let x = m > 0 ? m * 110 : -m * 130;
  if (c.influence < x * 2) { x *= .5; if (x > c.influence * .7) x = c.influence * .7; } else if (c.influence > x * 10) x *= 1.5;
  let n = x > 150 ? 3 : x > 60 ? 2 : x > 20 ? 1 : 0;
  while (n && c.influence < [0, 20, 60, 150][n]) n--;
  return m > 0 ? n : -n;
}
const council = k => S.w.clans.filter(c => c.kingdom === k.id && !c.eliminated);
const voters = k => council(k).filter(c => !c.mercenary && c.id !== k.ruling_clan && c.id !== S.w.summary.clan);
function lawVote(k, law, repeal) {
  const v = voters(k).map(c => [c, voteOn(c, law, repeal)]);
  return {v, yes: v.reduce((n, x) => n + Math.max(0, x[1]), 0), no: v.reduce((n, x) => n - Math.min(0, x[1]), 0)};
}
const voteBar = f => f.yes + f.no ? `<div class="vbar" title="${f.yes} votes for, ${f.no} against"><b style="width:${share(f.yes, f.no) * 100}%"></b></div><small>${f.yes} for, ${f.no} against</small>` : `<div class="vbar none"></div><small>Nobody cares to vote</small>`;

function voteText(v) {
  const k = kingdom(v.kingdom), c = clan(v.target), s = sett(v.settlement), p = S.by.policies.get(v.policy);
  if (/^DeclareWar/.test(v.kind)) return `Declare war on ${the(k)}`;
  if (/^MakePeace/.test(v.kind)) return `Make peace with ${the(k)}`;
  if (/^TradeAgreement/.test(v.kind)) return `Sign a trade agreement with ${the(k)}`;
  if (/^StartAlliance/.test(v.kind)) return `Form an alliance with ${the(k)}`;
  if (/CallToWar/.test(v.kind)) return /^Accept/.test(v.kind) ? "Answer an ally's call to war" : "Call an ally to war";
  if (/^Policy/.test(v.kind)) return `${v.repeal ? "Repeal" : "Adopt"} ${p ? p.name : "a law"}`;
  if (/^SettlementClaimant/.test(v.kind)) return `Who gets ${s ? s.name : "a fief"}`;
  if (/^ExpelClan/.test(v.kind)) return `Expel ${c ? c.name : "a clan"}`;
  if (/^KingSelection/.test(v.kind)) return "Choose a new ruler";
  return words(v.kind);
}

/* What a ruler should know now, most pressing first: [urgency, colour, title, text, page] */
function briefing(k) {
  const p = S.w.politics, own = k === myRealm(), rule = iRule(k), out = [], D = dealings(k), you = own ? "you" : the(k), We = own ? "Your realm" : cap(the(k));
  const add = (n, color, title, text, to) => out.push({n, color, title, text, to});
  for (const v of p.votes.filter(v => v.realm === k.id)) add(100, "--accent", `Vote: ${voteText(v)}`, `${v.clan ? `Proposed by ${clan(v.clan)?.name}. ` : ""}Decided in ${days(v.days)}.${rule ? " The last word is yours." : ""}`, "politics/council");
  for (const {o, war: w} of D.filter(d => d.war)) {
    const [t, c] = verdict(w), odds = `${num(w.killed)} killed, ${num(w.lost)} lost in ${days(w.days)}.`;
    if (w.tired >= 70) add(95, "--bad", `Worn out by the war with ${the(o)}`, `War exhaustion is ${Math.round(w.tired)} of 100. At 100 the realm is forced to make peace, on bad terms.`, "politics/wars");
    else if (w.theirs >= 50 && w.theirs - w.tired > 10) add(80, "--good", `${cap(the(o))} is tiring of war`, `War exhaustion ${Math.round(w.theirs)} of 100, against ${Math.round(w.tired)} for ${you}. ${odds} At 100 they have to give in.`, "politics/wars");
    else add(c === "bad" ? 90 : 60, c === "mute" ? "--accent" : `--${c}`, `War with ${the(o)}: ${t}`, odds, "politics/wars");
  }
  for (const x of p.plots.filter(x => x.realm === k.id)) add(85, "--bad", `${x.name}`, `${clan(x.leader).name} ${x.clans.length > 1 ? `and ${plural(x.clans.length - 1, "more clan")} are` : "is"} plotting against ${own ? "your ruler" : "the ruler"}${rule && own ? ", you" : ""}.`, "politics/council");
  const cs = council(k).filter(c => c.id !== k.ruling_clan && c.id !== S.w.summary.clan), M1 = cs.map(c => [c, mood(c)]).filter(x => x[1]);
  const foes = M1.filter(x => x[1].n < -10).sort((a, b) => b[0].influence - a[0].influence), weak = M1.filter(x => x[1].n >= -10 && x[1].n < 10 && x[0].influence >= 500).sort((a, b) => b[0].influence - a[0].influence);
  if (foes.length) add(75, "--bad", `${plural(foes.length, "clan")} could turn on the ruler`, `${and(foes.slice(0, 3).map(x => x[0].name))}${foes.length > 3 ? " and others" : ""}. Relation, land and plots decide who stays.`, "politics/council");
  if (weak.length) add(65, "--accent", `${weak[0][0].name} is powerful and not on ${rule && own ? "your" : "the ruler's"} side`, `${num(weak[0][0].influence)} influence, and ${and(weak[0][1].why)}. A clan like this can swing a vote.`, "politics/council");
  const poor = cs.filter(c => !c.fiefs && !c.minor && !c.mercenary && c.noble);
  if (poor.length) add(55, "--accent", `${plural(poor.length, "noble clan")} without land`, `${and(poor.slice(0, 3).map(c => c.name))}${poor.length > 3 ? " and others" : ""}. The next fief could buy ${poor.length > 1 ? "one of them" : "them"}.`, "politics/council");
  for (const d of D) {
    for (const t of d.deals.filter(t => t.days != null && t.days <= 15)) add(70, "--accent", `${DEAL[t.kind][0]} with ${the(d.o)} ends soon`, `${days(t.days)} left.`, "politics/wars");
    if (d.tribute && d.tribute_days <= 20) add(58, "--accent", `Tribute ${d.tribute > 0 ? "from" : "to"} ${the(d.o)} ends soon`, `${num(Math.abs(d.tribute))} denars a day, ${days(d.tribute_days)} left.`, "politics/wars");
  }
  const got = D.reduce((n, d) => n + d.tribute, 0);
  if (got) add(20, got > 0 ? "--good" : "--bad", `${We} ${got > 0 ? "earns" : "pays"} ${num(Math.abs(got))} denars a day in tribute`, and(D.filter(d => d.tribute).map(d => `${cap(the(d.o))} ${d.tribute > 0 ? "pays" : "gets"} ${num(Math.abs(d.tribute))}`)) + ".", "politics/wars");
  const torn = D.map(d => [d.o, new Set(p.plots.filter(x => x.realm === d.o.id).flatMap(x => x.clans)).size]).sort((a, b) => b[1] - a[1])[0];
  if (own && torn && torn[1] > 1) add(30, "--blue", `${cap(the(torn[0]))} may break apart`, `${torn[1]} of its ${council(torn[0]).length} clans are in plots against their ruler.`, "politics/council|" + torn[0].sid);
  if (!D.some(d => d.war)) add(40, "--good", `${We} is at peace`, "Nobody is fighting this realm.", "politics/wars");
  return out.sort((a, b) => b.n - a.n);
}
const DEAL = {trade: ["Trade agreement", "var(--accent)"], pact: ["Non-aggression pact", "var(--blue)"], alliance: ["Alliance", "var(--good)"], call: ["Call to war", "var(--good)"]};

/* Page top: the pages, and the realm they are about */
function polHead(cur) {
  const k = focus();
  return head("Politics", POL, cur) + `<div class="realms" role="group" aria-label="Realm">${alive().sort((a, b) => (b === myRealm()) - (a === myRealm()) || men(b) - men(a)).map(r => `<button data-realm="${esc(r.sid)}" aria-pressed="${r === k}" style="--c:${esc(r.color)}">${flag(r.ruling_clan)}<span>${esc(r.name)}${r === myRealm() ? `<small>Your realm</small>` : ""}</span></button>`).join("")}</div>`;
}
function polWire(el, draw) {
  flags();
  el.addEventListener("click", e => {
    if (e.target.closest("[data-open]")) return;
    const r = e.target.closest("[data-realm]"), g = e.target.closest("[data-go]");
    if (r) { P.realm = r.dataset.realm; P.on = null; P.vote = ""; markView(); draw(el); }
    else if (g) { const [to, sid] = g.dataset.go.split("|"); if (sid) P.realm = sid; if (location.hash === "#/" + to) { markView(); draw(el); } else location.hash = "#/" + to; }
  });
}
const polView = fn => el => { if (!S.w) { el.innerHTML = head("Politics", POL, location.hash.slice(2)) + needSave(); return; } if (!focus()) { el.innerHTML = head("Politics", POL, location.hash.slice(2)) + `<div class="empty">No kingdom is left in this save.</div>`; return; } fn(el); if (!el.wired) { el.wired = 1; polWire(el, fn); } };

/* The realm in the middle, all others around it, and a line for each thing between them. */
function web(k) {
  const W = 720, H = 500, cx = W / 2, cy = H / 2 - 4, others = alive().filter(o => o !== k).sort((a, b) => a.sid.localeCompare(b.sid)), D = new Map(dealings(k).map(d => [d.o.id, d])), max = Math.max(1, ...alive().map(men));
  const R = r => 24 + 16 * Math.sqrt(men(r) / max), at = new Map([[k.id, [cx, cy]]]);
  others.forEach((o, i) => { const a = -Math.PI / 2 + (i + .5) / others.length * 2 * Math.PI; at.set(o.id, [cx + Math.cos(a) * 270, cy + Math.sin(a) * 178]); });
  const line = (a, b, off, color, cls, w = 3) => {
    const [x, y] = at.get(a.id), [u, v] = at.get(b.id), l = Math.hypot(u - x, v - y) || 1, dx = (u - x) / l, dy = (v - y) / l, p = R(a) + 5, q = R(b) + 5;
    return `<line x1="${x + dx * p - dy * off}" y1="${y + dy * p + dx * off}" x2="${u - dx * q - dy * off}" y2="${v - dy * q + dx * off}" stroke="${color}" stroke-width="${w}" class="${cls}"/>`;
  };
  let faint = "", main = "", tags = "";
  for (const s of S.w.politics.pairs) if (s.war && s.a !== k.id && s.b !== k.id) faint += line(kingdom(s.a), kingdom(s.b), 0, "var(--bad)", "far", 2);
  for (const t of S.w.politics.treaties) if (t.a !== k.id && t.b !== k.id && t.kind !== "call") faint += line(kingdom(t.a), kingdom(t.b), {trade: 5, pact: -5, alliance: 9}[t.kind], DEAL[t.kind][1], "far", 2);
  for (const o of others) {
    const d = D.get(o.id), L = [], [x, y] = at.get(o.id), near = y < cy - 40 ? .42 : y > cy + 40 ? .6 : .5;   // clear of the names below the circles
    if (d.war) L.push(["var(--bad)", "", `War, ${days(d.war.days)}`]);
    for (const t of d.deals) if (t.kind !== "call") L.push([DEAL[t.kind][1], "", {trade: "Trade", pact: "Non-aggression", alliance: "Allied"}[t.kind]]);
    if (d.tribute) L.push(["#ffd97a", d.tribute > 0 ? "flow in" : "flow", d.tribute > 0 ? `Pays ${num(d.tribute)} a day` : `Gets ${num(-d.tribute)} a day`]);
    if (!L.length) main += line(k, o, 0, "var(--line)", "", 1.5);
    L.forEach((l, i) => { main += line(k, o, (i - (L.length - 1) / 2) * 7, l[0], l[1]); });
    if (L.length) tags += `<g transform="translate(${cx + (x - cx) * near},${cy + (y - cy) * near - (L.length - 1) * 9})">${L.map((l, i) => `<g transform="translate(0,${i * 19})"><rect x="${-l[2].length * 3.3 - 8}" y="-9" width="${l[2].length * 6.6 + 16}" height="18" rx="4"/><text y="4" fill="${l[0]}">${esc(l[2])}</text></g>`).join("")}</g>`;
  }
  const node = r => {
    const [x, y] = at.get(r.id), q = R(r), h = q * 1.25, w = h * 72 / 92;
    return `<g class="node" data-realm="${esc(r.sid)}" transform="translate(${x},${y})" role="button" tabindex="0" aria-label="${esc(r.name)}"><title>${esc(r.name)}: ${num(men(r))} soldiers. Click to put it in the middle.</title><circle r="${q}" fill="${esc(r.color)}" stroke="${r === k ? "var(--accent)" : "var(--text)"}" stroke-width="${r === k ? 3 : 1.2}"/><image data-flag="${esc(clan(r.ruling_clan)?.sid || "")}"${M.flags?.get(clan(r.ruling_clan)?.sid) ? ` href="${M.flags.get(clan(r.ruling_clan).sid).src}"` : ""} x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" clip-path="inset(0 round 3px 3px 40% 40%)"/><text y="${q + 17}">${esc(r.name)}</text><text y="${q + 31}" class="sub">${num(men(r))} men</text></g>`;
  };
  return `<svg class="web" viewBox="0 0 ${W} ${H}" aria-label="How the realms stand to ${esc(k.name)}">${faint}${main}${others.map(node).join("")}${node(k)}${tags}</svg>
    <div class="key"><span style="--c:var(--bad)">War</span><span style="--c:var(--good)">Alliance</span><span style="--c:var(--blue)">Non-aggression pact</span><span style="--c:var(--accent)">Trade agreement</span><span style="--c:#ffd97a" class="dash">Tribute, flowing to who gets it</span></div>`;
}
const RANK = ["strongest", "second strongest", "third strongest"];
function situation(k) {
  const w = dealings(k).filter(d => d.war), n = alive().slice().sort((a, b) => men(b) - men(a)).indexOf(k), total = alive().length, plots = S.w.politics.plots.filter(p => p.realm === k.id);
  const s = [w.length ? `At war with ${and(w.map(d => `${the(d.o)} (${verdict(d.war)[0]})`))}.` : "At peace with everyone.", `${RANK[n] ? `The ${RANK[n]}` : n === total - 1 ? "The weakest" : `Number ${n + 1} in strength`} of ${total} realms.`];
  if (plots.length) s.push(`${new Set(plots.flatMap(p => p.clans)).size} of its clans plot against the ruler.`);
  return s.join(" ");
}

VIEWS.politics = polView(el => {
  const k = focus(), p = S.w.politics, c = clan(k.ruling_clan), r = p.realms[k.id], max = Math.max(1, ...alive().map(men));
  const news = S.w.log.filter(l => /^(war|peace|vote|clan)$/.test(l.kind) || (l.kind === "fief" && !/claimed/.test(l.text))).filter((l, i, a) => a.findIndex(x => x.text === l.text && x.date === l.date) === i).slice(0, 12), list = briefing(k), icon = {war: "--bad", peace: "--good", vote: "--accent", clan: "--blue", fief: "--mute"};
  el.innerHTML = polHead("politics") + `${myRealm() ? "" : `<p class="mute">You serve no kingdom yet. Pick any realm to see how it stands.</p>`}
    <section class="crown" style="--c:${esc(k.color)}">${flag(k.ruling_clan, "xl")}<div><h2>${esc(r.formal)}</h2><p>${esc(r.title)} ${heroLink(c?.leader)} of ${clanLink(k.ruling_clan)}${iRule(k) ? ", that is you" : ""}</p><p class="say">${esc(situation(k))}</p></div>
      <div class="stats">${[["Soldiers in the field", num(k.field || 0)], ["In garrisons", num(k.garrisons || 0)], ["Towns and castles", `${k.towns || 0} + ${k.castles || 0}`], ["Clans", council(k).length], ["Treasury", num(k.treasury)]].map(([t, v]) => `<div><span class="big">${v}</span><small>${t}</small></div>`).join("")}</div></section>
    <div class="polo"><div class="card"><div class="row sp"><h2>Who stands where</h2><small class="mute">Faint lines are between other realms. Click a realm to put it in the middle.</small></div>${web(k)}</div>
      <div class="card"><h2>${k === myRealm() ? iRule(k) ? "Needs your attention" : "What matters in your realm" : `What matters to ${esc(the(k))}`}</h2><div class="brief">${list.map(b => `<a data-go="${esc(b.to)}" style="--c:var(${b.color})"><b>${esc(b.title)}</b><span>${esc(b.text)}</span></a>`).join("")}</div></div></div>
    <div class="polo"><div class="card"><h2>Balance of power</h2><table class="power"><thead><tr><th>Realm</th><th>Soldiers <small>field, then garrisons</small></th><th class="r">Fiefs</th><th class="r">Treasury</th><th>At war with</th></tr></thead><tbody>${alive().sort((a, b) => men(b) - men(a)).map(x => `<tr class="${x === k ? "sel" : ""}"><td>${realm(x.id)}</td><td><div class="pw"><i style="width:${(x.field || 0) / max * 70}%"></i><i style="width:${(x.garrisons || 0) / max * 70}%"></i><span>${num(men(x))}</span></div></td><td class="r">${(x.towns || 0) + (x.castles || 0)}</td><td class="r">${num(x.treasury)}</td><td>${x.wars.map(w => `<span class="sw" title="${esc(kingdom(w.with)?.name)}" style="background:${esc(kingdom(w.with)?.color)}"></span>${esc(kingdom(w.with)?.name)}`).join("<br>") || `<span class="mute">Nobody</span>`}</td></tr>`).join("")}</tbody></table></div>
      <div class="card"><h2>Latest in the realms</h2><div class="news">${news.map(l => `<p style="--c:var(${icon[l.kind]})">${esc(l.text)}<small>${esc(l.date)}</small></p>`).join("") || `<p class="mute">Nothing yet.</p>`}</div></div></div>`;
});

VIEWS["politics/wars"] = polView(el => {
  const k = focus(), p = S.w.politics, wars = allWars().map(s => warOf(s, s.b === k.id ? 1 : 0)).sort((a, b) => (b.a === k) - (a.a === k) || b.lost + b.killed - a.lost - a.killed);
  const side = (x, right) => `<div class="side${right ? " right" : ""}">${flag(x.ruling_clan, "lg")}<div><b>${link("kingdom", x.id, x.name)}</b><small>${esc(hero(clan(x.ruling_clan)?.leader)?.name || "")}</small></div></div>`;
  const deals = p.treaties.slice().sort((a, b) => (b.a === k.id || b.b === k.id) - (a.a === k.id || a.b === k.id) || (a.days ?? 1e9) - (b.days ?? 1e9)), pay = p.pairs.filter(s => s.tribute).map(s => s.tribute > 0 ? [s.a, s.b, s.tribute, s.tribute_days] : [s.b, s.a, -s.tribute, s.tribute_days]).sort((a, b) => b[2] - a[2]), mine = x => x.includes(k.id) ? ` class="sel"` : "";
  const grow = Object.entries(p.growth).map(([id, v]) => [kingdom(+id), v]).filter(x => x[0]).sort((a, b) => b[1] - a[1]);
  el.innerHTML = polHead("politics/wars") + `<div class="warlist">${wars.map(w => { const [t, c] = verdict(w), up = w.score >= .5 ? w.a : w.b;
    return `<section class="card war" style="--a:${esc(w.a.color)};--b:${esc(w.b.color)}"><div class="vs">${side(w.a)}<div class="mid"><small>${days(w.days)} of war</small><b>${t === "evenly matched" ? "Evenly matched" : `${esc(cap(the(up)))} is winning`}</b></div>${side(w.b, 1)}</div>
      ${w.rows.map(([n, a, b]) => `<div class="tug"><span class="${a > b ? "win" : ""}">${num(Math.round(a))}</span><div><small>${n}</small><i><b style="width:${share(a, b) * 100}%"></b></i></div><span class="${b > a ? "win" : ""}">${num(Math.round(b))}</span></div>`).join("")}</section>`; }).join("") || `<div class="card empty">No realm is at war.</div>`}</div>
    ${wars.length ? `<p class="mute">Who is winning is worked out from the lines above.${wars.some(w => w.tired != null) ? " Will to fight is 100 less the war exhaustion of the Diplomacy mod: at 0 a realm must make peace." : ""}</p>` : ""}
    <div class="polo even"><div class="card"><h2>Pacts and agreements</h2>${deals.length ? `<table><thead><tr><th>Between</th><th>What</th><th class="r">Ends in</th><th class="r">Earned so far</th></tr></thead><tbody>${deals.map(t => `<tr${mine([t.a, t.b])}><td>${realm(t.a)}<br>${realm(t.b)}</td><td><span style="color:${DEAL[t.kind][1]}">${DEAL[t.kind][0]}</span>${t.against ? `<br><small class="mute">against ${esc(kingdom(t.against)?.name)}</small>` : ""}</td><td class="r">${t.days == null ? "–" : days(t.days)}</td><td class="r">${t.gold ? `${num(t.gold[0])}<br>${num(t.gold[1])}` : "–"}</td></tr>`).join("")}</tbody></table>` : `<p class="mute">No realm is bound to another.</p>`}</div>
      <div class="card"><h2>Tribute</h2>${pay.length ? `<table><thead><tr><th>Pays</th><th>To</th><th class="r">A day</th><th class="r">Days left</th></tr></thead><tbody>${pay.map(x => `<tr${mine([x[0], x[1]])}><td>${realm(x[0])}</td><td>${realm(x[1])}</td><td class="r">${num(x[2])}</td><td class="r">${num(x[3])}</td></tr>`).join("")}</tbody></table>` : `<p class="mute">Nobody pays tribute.</p>`}
        ${grow.length ? `<h2 style="margin-top:22px">Feared for growing</h2><p class="mute">Expansionism from the Diplomacy mod. It rises when a realm takes land, and others turn against realms that grow too fast.</p>${grow.map(([x, v]) => bar(x.name, v, Math.max(100, grow[0][1]))).join("")}` : ""}</div></div>`;
});

/* The council hall: the ruler below, the clans in rows around, from the left (against) to the right (for). */
function hall(k, seats) {
  const n = seats.length, W = 760, rows = n > 24 ? 3 : n > 9 ? 2 : 1, rad = [[250], [185, 285], [150, 225, 300]][rows - 1], sum = rad.reduce((a, b) => a + b), H = rad.at(-1) + 95, cx = W / 2, cy = H - 52, spots = [], most = Math.max(1, ...seats.map(s => s.c.influence));
  let left = n;
  rad.forEach((r, i) => { const m = i === rad.length - 1 ? left : Math.min(left, Math.round(n * r / sum)); left -= m; for (let j = 0; j < m; j++) { const a = Math.PI * (m === 1 ? .5 : .04 + .92 * j / (m - 1)); spots.push({a, x: cx - Math.cos(a) * r * 1.13, y: cy - Math.sin(a) * r}); } });
  spots.sort((a, b) => a.a - b.a || a.y - b.y);
  const seat = (c, x, y, h, color, tip, text) => { const w = h * 72 / 92; return `<g class="node" data-open="clan" data-id="${c.id}" transform="translate(${x},${y})"><title>${esc(tip)}</title><rect x="${-w / 2 - 4}" y="${-h / 2 - 4}" width="${w + 8}" height="${h + 8}" rx="7" fill="${color}"/><image data-flag="${esc(c.sid)}"${M.flags?.get(c.sid) ? ` href="${M.flags.get(c.sid).src}"` : ""} x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}"/><text y="${h / 2 + 18}">${esc(c.name.length > 14 ? c.name.slice(0, 13) + "…" : c.name)}</text>${text ? `<text y="${h / 2 + 31}" class="sub">${esc(text)}</text>` : ""}</g>`; };
  return `<svg class="hall" viewBox="0 0 ${W} ${H}" aria-label="The clans of ${esc(k.name)}">${rad.map(r => `<path d="M${cx - r * 1.13} ${cy} A${r * 1.13} ${r} 0 0 1 ${cx + r * 1.13} ${cy}"/>`).join("")}${seats.map((s, i) => seat(s.c, spots[i].x, spots[i].y, 30 + 20 * Math.sqrt(Math.max(0, s.c.influence) / most), s.color, s.tip, s.text)).join("")}${clan(k.ruling_clan) ? seat(clan(k.ruling_clan), cx, cy - 18, 62, "var(--accent)", `${clan(k.ruling_clan).name}, the ruling clan`) : ""}</svg>`;
}
const TRAIT = {Mercy: ["Cruel", "Merciful"], Valor: ["Cautious", "Daring"], Honor: ["Devious", "Honest"], Generosity: ["Closefisted", "Generous"], Calculating: ["Impulsive", "Calculating"], Egalitarian: ["Against equality", "Egalitarian"], Oligarchic: ["Against the nobles' rule", "Oligarchic"], Authoritarian: ["Against strong rulers", "Authoritarian"]};
VIEWS["politics/council"] = polView(el => {
  const k = focus(), p = S.w.politics, cs = council(k), you = S.w.summary.clan, troops = {};
  for (const x of S.w.parties) if (x.clan) troops[x.clan] = (troops[x.clan] || 0) + x.troops;
  const law = S.by.policies.get(P.vote), repeal = law && k.policies.includes(law.id), open = p.votes.filter(v => v.realm === k.id);
  let seats, side;
  if (law) {
    const f = lawVote(k, law, repeal), by = new Map(f.v.map(([c, n]) => [c.id, n]));
    seats = cs.filter(c => c.id !== k.ruling_clan).map(c => { const n = by.get(c.id); return {c, s: n ?? 0, color: n > 0 ? "var(--good)" : n < 0 ? "var(--bad)" : "#5c616c", text: n == null ? c.id === you ? "Your vote" : "No vote" : n ? `${Math.abs(n)} ${n > 0 ? "for" : "against"}` : "Abstains", tip: `${c.name}: ${n == null ? c.id === you ? "you decide" : "mercenaries do not vote" : n ? plural(Math.abs(n), "vote") + (n > 0 ? " for" : " against") : "abstains"}`}; });
    side = `<h2>${repeal ? "Repeal" : "Adopt"} ${esc(law.name)}</h2><div class="verdict ${f.yes > f.no ? "good" : f.no > f.yes ? "bad" : "mute"}">${f.yes > f.no ? "The council would back it" : f.no > f.yes ? "The council would oppose it" : "The council is split"}</div>${voteBar(f)}<h3>What the law does</h3>${law.effects.map(x => `<p>${esc(x)}</p>`).join("")}<h3>Good to know</h3><p>${iRule(k) && k === myRealm() ? "As the ruler you have the last word. Going against the council costs influence." : "The ruler has the last word, and pays influence to go against the council."}</p><p class="mute">A forecast from the game's voting rules. Who proposes a law also shifts votes a little.</p>`;
  } else {
    seats = cs.filter(c => c.id !== k.ruling_clan).map(c => { const m = mood(c); return {c, s: m ? m.n : 0, color: m?.color || "#5c616c", text: c.id === you ? "You" : m?.name, tip: `${c.name}: ${m ? `${m.name}, ${m.why.join(", ")}` : "unknown"}. Influence ${num(c.influence)}.`}; });
    const g = {}; for (const c of cs) { const m = c.id !== you && mood(c); if (m) (g[m.name] ||= {n: 0, inf: 0, color: m.color}), g[m.name].n++, g[m.name].inf += Math.max(0, c.influence); }
    const total = Object.values(g).reduce((n, x) => n + x.n, 0);
    side = `<h2>Mood toward the ruler</h2><div class="moods">${["Hostile", "Uneasy", "Content", "Loyal"].filter(x => g[x]).map(x => `<i style="flex:${g[x].n};background:${g[x].color}" title="${x}: ${g[x].n}"></i>`).join("")}</div>${["Loyal", "Content", "Uneasy", "Hostile"].map(x => `<div class="row sp mrow"><span><i class="sw" style="background:${g[x]?.color || "var(--line)"}"></i>${x}</span><span>${plural(g[x]?.n || 0, "clan")} <small class="mute">${num(g[x]?.inf || 0)} influence</small></span></div>`).join("")}${total ? "" : `<p class="mute">No clans besides the ruling one.</p>`}
      <p class="mute" style="margin-top:12px">An estimate from relation, land, influence and plots. Bigger flags hold more influence. The loyal sit on the right.</p>${open.length ? `<h3>Waiting for a vote</h3>${open.map(v => `<p>${v.policy ? `<a data-law="${esc(v.policy)}">${esc(voteText(v))}</a>` : `<b>${esc(voteText(v))}</b>`}<br><small class="mute">${v.clan ? `By ${esc(clan(v.clan)?.name)}, ` : ""}${days(v.days)} left</small></p>`).join("")}` : ""}`;
  }
  seats.sort((a, b) => a.s - b.s || a.c.influence - b.c.influence);
  const plots = p.plots.filter(x => x.realm === k.id), inside = new Set(cs.map(c => c.id)), ties = p.ties.filter(t => inside.has(t[0]) && inside.has(t[1])).sort((a, b) => b[2] - a[2]), tie = t => `<div class="row sp mrow"><span>${clanLink(t[0])} and ${clanLink(t[1])}</span>${rel(t[2])}</div>`;
  const good = ties.filter(t => t[2] > 0).slice(0, 6), bad = ties.filter(t => t[2] < 0).reverse().slice(0, 6), lawOpt = (t, l) => l.length ? `<optgroup label="${t}">${options(l.map(x => [x.id, x.name]), P.vote)}</optgroup>` : "";
  el.innerHTML = polHead("politics/council") + `<div class="polo"><div class="card"><div class="row sp"><h2 style="margin:0">Council of ${esc(the(k))}</h2><label class="row"><span class="mute">Show</span><select id="pvote"><option value="">Mood toward the ruler</option>${lawOpt("Vote: adopt", S.st.policies.filter(x => !k.policies.includes(x.id)))}${lawOpt("Vote: repeal", S.st.policies.filter(x => k.policies.includes(x.id)))}</select></label></div>${hall(k, seats)}</div><div class="card" id="pside">${side}</div></div>
    <div class="polo"><div><div class="tw" style="max-height:none"><table><thead><tr><th>Clan</th><th>Mood</th><th class="r">Relation</th><th class="r">Influence</th><th class="r">Troops</th><th class="r">Fiefs</th><th>Leader</th></tr></thead><tbody>${cs.sort((a, b) => b.influence - a.influence).map(c => { const m = mood(c), t = Object.entries(p.clans[c.id]?.traits || {}).map(([x, v]) => TRAIT[x][+(v > 0)]); return `<tr><td><span class="row" style="flex-wrap:nowrap">${flag(c.id)}<span>${clanLink(c.id)}<br><small class="mute">Tier ${c.tier}${c.mercenary ? ", mercenaries" : c.minor && c.id !== k.ruling_clan ? ", minor clan" : ""}</small></span></span></td><td class="wrap">${c.id === k.ruling_clan ? "Ruling clan" : c.id === you ? "Your clan" : m ? `<b style="color:${m.color}">${m.name}</b><br><small class="mute">${esc(cap(m.why.join(", ")))}</small>` : "–"}</td><td class="r">${rel(p.clans[c.id]?.ruler)}</td><td class="r${c.influence < 0 ? " bad" : ""}">${num(c.influence)}</td><td class="r">${num(troops[c.id] || 0)}</td><td class="r">${c.fiefs || 0}</td><td class="wrap lead">${heroLink(c.leader)}<br><small class="mute">${esc(t.join(", ") || "No strong traits")}</small></td></tr>`; }).join("")}</tbody></table></div></div>
      <div><div class="card"><h2>Plots against the ruler</h2>${plots.map(x => `<div class="plot"><b>${esc(x.name)}</b><small>${x.open ? "In open revolt" : "In secret"}${x.days != null ? `, ${days(x.days)}` : ""}</small><p>${x.clans.map(clanLink).join(", ")}</p></div>`).join("") || `<p class="mute">None known.</p>`}</div>
        <div class="card" style="margin-top:16px"><h2>Friends and feuds</h2>${good.length ? `<h3>Closest friends</h3>${good.map(tie).join("")}` : ""}${bad.length ? `<h3>Worst feuds</h3>${bad.map(tie).join("")}` : ""}${ties.length ? "" : `<p class="mute">The clans hold no strong feelings for each other.</p>`}</div></div></div>`;
  $("#pvote").onchange = e => { P.vote = e.target.value; markView(); VIEWS["politics/council"](el); };
  $("#pside").onclick = e => { if (e.target.dataset.law) { P.vote = e.target.dataset.law; markView(); VIEWS["politics/council"](el); } };
});

/* Laws work without a save too: then there is no realm to compare with. */
VIEWS["politics/laws"] = el => {
  const k = S.w && focus(), now = new Set(k?.policies || []), plan = () => P.on || now, own = k && k === myRealm();
  el.innerHTML = (k ? polHead("politics/laws") : head("Politics", POL, "politics/laws")) + `<div class="three"><div><div class="filters"><input type="search" id="pq" placeholder="Search effects, e.g. loyalty" value="${esc(P.q)}" aria-label="Search effects"><select id="pl" aria-label="Who it favors">${options([["authoritarian", "Favors the ruler"], ["oligarchic", "Favors the nobles"], ["egalitarian", "Favors the people"]], P.lean, "Favors anyone")}</select>${k ? `<select id="pw" aria-label="Which laws">${options([["yes", "The council would back"], ["no", "The council would oppose"]], P.show, "All laws")}</select>` : ""}</div><div id="pg"></div></div><div><div class="card" id="ps"></div><div id="pv" style="margin-top:14px"></div></div></div>`;
  const F = new Map(k ? S.st.policies.map(p => [p.id, lawVote(k, p, now.has(p.id))]) : []), FOR = {authoritarian: "ruler", oligarchic: "nobles", egalitarian: "people"};
  const card = p => {
    const on = plan().has(p.id), f = F.get(p.id), who = k ? alive().filter(x => x !== k && x.policies.includes(p.id)) : [], d = on === now.has(p.id) ? "" : on ? "add" : "drop";
    return `<div class="slot law ${on ? "on" : ""} ${d}" data-p="${esc(p.id)}" role="checkbox" aria-checked="${on}" tabindex="0"><div class="row sp"><b>${esc(p.name)}</b>${d ? `<small class="${d === "add" ? "good" : "bad"}">${d === "add" ? "Adopt" : "Repeal"}</small>` : now.has(p.id) ? `<small class="good">In force</small>` : ""}</div>${p.effects.map(x => `<p>${esc(x)}</p>`).join("")}<div class="lean">${IDEAS.filter(i => p[i]).map(i => `<span class="${p[i] > 0 ? "good" : "bad"}">${p[i] > 0 ? "Favors" : "Hurts"} the ${FOR[i]}</span>`).join("")}</div>${f ? `<div class="lawv"><div>${voteBar(f)}</div><a data-vote="${esc(p.id)}">${now.has(p.id) ? "Repeal vote" : "See the vote"}</a></div>` : ""}${who.length ? `<div class="lawk" title="Also in force in ${esc(and(who.map(x => x.name)))}"><small>Also in</small>${who.map(x => flag(x.ruling_clan)).join("")}</div>` : ""}</div>`;
  };
  const draw = () => {
    const q = P.q.toLowerCase(), hit = S.st.policies.filter(p => (!q || (p.name + p.text + p.effects.join(" ")).toLowerCase().includes(q)) && (!P.lean || p[P.lean] > 0) && (!k || !P.show || (P.show === "yes" ? F.get(p.id).yes > F.get(p.id).no : F.get(p.id).no > F.get(p.id).yes)));
    const inForce = hit.filter(p => now.has(p.id)), rest = hit.filter(p => !now.has(p.id)), group = (t, l) => l.length ? `<h2 class="lawh">${t}</h2><div class="grid">${l.map(card).join("")}</div>` : "";
    $("#pg").innerHTML = (k ? group(`In force in ${esc(the(k))}`, inForce) + group("Not adopted", rest) : group("All laws", rest)) || `<div class="empty">No law matches.</div>`;
    const on = S.st.policies.filter(p => plan().has(p.id)), add = on.filter(p => !now.has(p.id)), drop = S.st.policies.filter(p => now.has(p.id) && !plan().has(p.id)), step = (p, w) => { const f = F.get(p.id); return `<div class="row sp mrow"><span><b class="${w === "Adopt" ? "good" : "bad"}">${w}</b> ${esc(p.name)}</span><small class="mute">${f.yes + f.no ? f.yes > f.no ? "Backed" : f.no > f.yes ? "Opposed" : "Split" : "No votes"}</small></div>`; };
    const sum = i => Math.round(on.reduce((n, p) => n + p[i], 0) * 100) / 100, most = Math.max(4, ...IDEAS.map(i => Math.abs(sum(i))));
    $("#ps").innerHTML = `<h2>${k ? "Your law plan" : "Selected laws"}</h2>${k ? add.length + drop.length ? `<div>${add.map(p => step(p, "Adopt")).join("")}${drop.map(p => step(p, "Repeal")).join("")}</div><p class="mute" style="margin-top:8px">${plural(add.length + drop.length, "vote")}, about ${num(100 * (add.length + drop.length))} influence to propose.</p>` : `<p class="mute">Click laws to plan changes. The plan starts from what ${own ? "your realm" : esc(the(k))} has now.</p>` : `<p class="mute">Click laws to try them together.</p>`}
      <div class="row"><button id="pc">Clear all</button>${k ? `<button id="pm"${P.on ? "" : " disabled"}>Back to current laws</button>` : ""}</div><h3>Who gains from ${plural(on.length, "law")}</h3>${IDEAS.map(i => { const v = sum(i), w = Math.abs(v) / most * 50; return `<div class="gain"><span>${cap(FOR[i])}</span><i><b class="${v < 0 ? "neg" : ""}" style="width:${w}%;left:${v < 0 ? 50 - w : 50}%"></b></i><span>${v > 0 ? "+" : ""}${v}</span></div>`; }).join("")}<h3>All effects together</h3>${on.map(p => `<p class="eff"><b>${esc(p.name)}</b>${p.effects.map(x => `<small>${esc(x)}</small>`).join("")}</p>`).join("") || `<p class="mute">None.</p>`}`;
  };
  draw();
  const flip = id => { P.on = new Set(plan()); P.on.has(id) ? P.on.delete(id) : P.on.add(id); if (k && P.on.size === now.size && [...now].every(x => P.on.has(x))) P.on = null; draw(); };
  $("#pq").oninput = e => { P.q = e.target.value; draw(); };
  $("#pl").onchange = e => { P.lean = e.target.value; draw(); };
  if (k) $("#pw").onchange = e => { P.show = e.target.value; draw(); };
  el.onclick = e => { const v = e.target.closest("[data-vote]"), p = e.target.closest("[data-p]"); if (v) { P.vote = v.dataset.vote; location.hash = "#/politics/council"; } else if (p) flip(p.dataset.p); else if (e.target.id === "pm") { P.on = null; draw(); } else if (e.target.id === "pc") { P.on = new Set(); draw(); } };
  el.onkeydown = e => { const p = (e.key === " " || e.key === "Enter") && e.target.matches("[data-p]") && e.target.dataset.p; if (p) { e.preventDefault(); flip(p); $(`[data-p="${CSS.escape(p)}"]`)?.focus(); } };
  if (k && !el.wired) { el.wired = 1; polWire(el, VIEWS["politics/laws"]); }
  savedList($("#pv"), "policies", {title: "My policy sets", empty: "Save a plan to load it later.", describe: x => plural(x.ids.length, "law"), current: () => ({name: P.name, ids: [...plan()]}), load: x => { P.on = new Set(x.ids); P.name = x.name; draw(); }}).catch(e => toast(e.message));
};
document.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".node[data-realm]")) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent("click", {bubbles: true})); } });
