"use strict";
/* The menu on the left. Its sections can be added, named and dragged about, tabs can be dragged between them, and the whole menu can be put away.
   Tab names are fixed. */
const TABS = {home: "Overview", people: "Characters", realms: "Realms", chronicle: "Chronicle", smith: "Smithing", character: "Character builder", equipment: "Equipment", troops: "Troops", heroes: "Heroes", economy: "Economy", politics: "Politics", quests: "Quests", map: "Map", encyclopedia: "Encyclopedia", community: "Community"};
const SECTIONS = [["My campaign", ["home", "people", "realms", "chronicle"]], ["Player", ["smith", "character", "equipment"]], ["Army", ["troops", "heroes"]], ["Campaign", ["economy", "politics", "quests"]], ["World", ["map", "encyclopedia", "community"]]];
const NAV = {list: null, hidden: false, edit: -1, fresh: false, drag: null, moved: false};
const ICON = {pen: `<path d="M4 20h4L19 9l-4-4L4 16z"/>`, bin: `<path d="M6 6l12 12M18 6 6 18"/>`, plus: `<path d="M12 5v14M5 12h14"/>`};
const menuIcon = k => `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

/* The saved menu, less tabs that no longer exist and with any new ones added where they belong. */
function loadMenu() {
  const s = S.st.settings.menu || {}, seen = new Set();
  const list = (Array.isArray(s.sections) ? s.sections : SECTIONS).filter(x => Array.isArray(x) && Array.isArray(x[1])).map(([n, t]) => [String(n), t.filter(k => TABS[k] && !seen.has(k) && seen.add(k))]);
  for (const [n, t] of SECTIONS) for (const k of t) if (!seen.has(k)) {
    let to = list.find(x => x[0] === n) || list.at(-1);
    if (!to) list.push(to = [n, []]);
    to[1].push(k);
  }
  NAV.list = list; showNav(!s.hidden);
}
const saveMenu = () => { const value = {sections: NAV.list, hidden: NAV.hidden}; S.st.settings.menu = value; call("menu_settings", {value}).catch(e => toast(`The menu could not be saved: ${e.message}`)); };
function showNav(on) {
  NAV.hidden = !on; document.body.classList.toggle("nonav", !on);
  const b = $("#burger"), t = on ? "Hide the menu (Ctrl+B)" : "Show the menu (Ctrl+B)";
  b.title = t; b.setAttribute("aria-label", t); b.setAttribute("aria-expanded", on);
}
const toggleNav = () => { if (!S.st || !NAV.list) return; showNav(NAV.hidden); saveMenu(); };

function drawMenu() {
  if (!NAV.list) loadMenu();
  if (NAV.drag?.on || NAV.edit >= 0 && $("#menu input")) return;   // not while a section is being dragged or named
  const now = (location.hash.slice(2) || "home").split("/")[0], m = $("#menu"), y = m.scrollTop;
  m.innerHTML = NAV.list.map(([n, t], i) => `<section data-s="${i}"><header>${i === NAV.edit ? `<input type="text" maxlength="40" value="${esc(n)}" aria-label="Section name">` :
      `<h4 title="Drag to move this section">${esc(n)}</h4><button data-edit="${i}" title="Rename section" aria-label="Rename ${esc(n)}">${menuIcon("pen")}</button>${t.length ? "" : `<button data-drop="${i}" title="Remove empty section" aria-label="Remove ${esc(n)}">${menuIcon("bin")}</button>`}`}</header>
    ${t.map(k => `<a href="#/${k}" draggable="false" data-tab="${k}" class="${now === k ? "on" : ""}">${TABS[k]}${k === "home" && AL.list.length ? `<i class="cnt${AL.list.some(r => r.urgent) ? " bad" : ""}" title="${plural(AL.list.length, "thing needs", "things need")} attention">${AL.list.length}</i>` : ""}</a>`).join("")}<p>Drag tabs here</p></section>`).join("") + `<button id="madd" title="Add a section">${menuIcon("plus")}Add section</button>`;
  m.scrollTop = y;
  const f = $("input", m); if (f) { f.focus(); f.select(); f.scrollIntoView({block: "nearest"}); }
}
/* Finish naming a section: keep the text, or with `keep` off leave it as it was. A new section given up on goes away again. */
function endEdit(keep) {
  const f = $("#menu input"), i = NAV.edit; if (i < 0) return;
  NAV.edit = -1;
  if (keep) { const v = f.value.trim(); if (v) NAV.list[i][0] = v; saveMenu(); } else if (NAV.fresh) NAV.list.splice(i, 1);
  NAV.fresh = false; drawMenu();
}
const readMenu = () => { NAV.list = $$("#menu section").map(s => [NAV.list[s.dataset.s][0], $$("a", s).map(a => a.dataset.tab)]); };

/* Put what is being dragged where the pointer is. */
function dragTo(y) {
  const {el} = NAV.drag, mid = e => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; }, all = $$("#menu section");
  let box, next;
  if (el.matches("section")) { box = $("#menu"); next = all.find(s => s !== el && mid(s) > y) || $("#madd"); }
  else { box = all.filter(s => s.getBoundingClientRect().top <= y).at(-1) || all[0]; next = $$("a", box).find(a => a !== el && mid(a) > y) || $("p", box); }
  if (el.nextElementSibling !== next || el.parentNode !== box) box.insertBefore(el, next);
}
function endDrag(keep) {
  const d = NAV.drag; NAV.drag = null; if (!d) return;
  clearInterval(d.roll); document.body.classList.remove("dragging");
  if (d.on) { if (keep) { readMenu(); saveMenu(); } drawMenu(); }
}
{
  const m = $("#menu");
  m.addEventListener("pointerdown", e => {
    NAV.moved = false;
    if (e.button || e.target.closest("button,input")) return;
    const el = e.target.closest("a") || e.target.closest("header")?.parentNode;
    if (el && NAV.edit < 0) NAV.drag = {el, x: e.clientX, y: e.clientY, on: false};
  });
  addEventListener("pointermove", e => {
    const d = NAV.drag; if (!d) return;
    if (!e.buttons) return endDrag(true);   // the button was let go outside the window
    if (!d.on) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
      if (!d.el.isConnected) { NAV.drag = null; return; }   // the menu was redrawn since
      d.on = NAV.moved = true; d.el.classList.add("held"); document.body.classList.add("dragging");
      d.roll = setInterval(() => { const r = m.getBoundingClientRect(), by = d.y < r.top + 30 ? -8 : d.y > r.bottom - 30 ? 8 : 0; if (by) { m.scrollTop += by; dragTo(d.y); } }, 30);
    }
    d.y = e.clientY; dragTo(d.y);
  });
  addEventListener("pointerup", () => endDrag(true));
  addEventListener("pointercancel", () => endDrag(false));
  m.addEventListener("click", e => {
    if (NAV.moved) { NAV.moved = false; e.preventDefault(); e.stopPropagation(); return; }   // the end of a drag, not a click
    const b = e.target.closest("button"); if (!b) return;
    if (b.id === "madd") { NAV.list.push(["New section", []]); NAV.edit = NAV.list.length - 1; NAV.fresh = true; }
    else if (b.dataset.edit) NAV.edit = +b.dataset.edit;
    else if (b.dataset.drop) { NAV.list.splice(b.dataset.drop, 1); saveMenu(); }
    drawMenu();
  }, true);
  m.addEventListener("focusout", e => { if (e.target.matches("input")) endEdit(true); });
  m.addEventListener("keydown", e => {
    if (e.target.matches("input")) { if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); e.stopPropagation(); endEdit(e.key === "Enter"); } return; }
    // Alt with the arrows moves the tab, or the section whose rename button has the focus
    const by = e.altKey && {ArrowUp: -1, ArrowDown: 1}[e.key], tab = e.target.dataset.tab, sec = e.target.dataset.edit; if (!by || !(tab || sec)) return;
    e.preventDefault();
    const L = NAV.list, i = sec ? +sec : L.findIndex(x => x[1].includes(tab)), t = L[i][1], j = t.indexOf(tab), o = L[i + by];
    if (sec) { if (!o) return; L[i + by] = L[i]; L[i] = o; }
    else if (t[j + by]) { t[j] = t[j + by]; t[j + by] = tab; }
    else if (o) { t.splice(j, 1); by > 0 ? o[1].unshift(tab) : o[1].push(tab); } else return;
    saveMenu(); drawMenu(); $(sec ? `[data-edit="${i + by}"]` : `[data-tab="${tab}"]`, m).focus();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && NAV.drag?.on) { e.stopPropagation(); endDrag(false); }
    if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "b") { e.preventDefault(); toggleNav(); }
  }, true);
  $("#burger").onclick = toggleNav;
}
