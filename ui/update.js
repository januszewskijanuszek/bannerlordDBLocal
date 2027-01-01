"use strict";
/* New versions of the app, and taking your own designs and settings along. */
const UP = {info: null, busy: false};
const megabytes = b => b < 100000 ? `${Math.max(1, Math.round(b / 1000))} KB` : `${(b / 1e6).toFixed(1)} MB`;
async function lookForUpdate(tell) {
  try { UP.info = await call("update_check"); } catch (e) { if (tell) toast(e.message); return; }
  const n = UP.info.new, b = $("#newer");
  b.hidden = !n; if (n) { b.textContent = "New version is available"; b.title = `${megabytes(n.size)} to download`; }
  if (tell && !n) toast("You have the newest version.");
}
function askUpdate() {
  const n = UP.info?.new; if (!n || UP.busy) return;
  ask("New version is available", `<p>It downloads ${megabytes(n.size)}, then the app closes and opens again. Your designs, builds and settings stay as they are.</p>`, "Update", async () => {
    UP.busy = true; $("#newer").disabled = true; $("#newer").textContent = "Downloading…";
    call("update_install").then(() => $("#newer").textContent = "Starting again…").catch(e => { UP.busy = false; $("#newer").disabled = false; $("#newer").textContent = "New version is available"; toast(e.message); });
  });
}
const updateProgress = d => { if (UP.busy && d.all) $("#newer").textContent = `Downloading ${Math.round(d.done / d.all * 100)}%`; };
function aboutApp() {
  const i = UP.info;
  drawer(`<h1>Calradia Companion</h1>${kv([["Bannerlord", esc(S.st.version)], ["App version", i?.installed === false ? "From the source folder" : esc(i?.version || "–")]])}
    <h3>Updates</h3><p>${i?.installed === false ? "This copy runs from its source folder, so it does not update itself. Use the installer to get updates." : i?.new ? "New version is available." : "The app looks for a new version each time it opens."}</p>
    ${i?.installed === false ? "" : `<div class="row"><button data-up="${i?.new ? "go" : "look"}" ${i?.new ? 'class="pri"' : ""}>${i?.new ? "Update" : "Look now"}</button></div>`}
    <h3>Your designs, builds and settings</h3><p>Save them to a file to keep a copy or take them to another computer. Importing adds to what you have here and replaces only the settings.</p>
    <div class="row"><button data-up="out">Export</button><button data-up="in">Import</button></div>`);
  $("#dbody").onclick = guard(async e => {
    const a = e.target.dataset.up;
    if (a === "go") askUpdate();
    if (a === "look") { await lookForUpdate(true); if (UP.info?.new) { closeDrawer(); aboutApp(); } }
    if (a === "out") { const r = await call("export_data"); if (r) toast(`Saved to ${r.file}`); }
    if (a === "in") { const r = await call("import_data"); if (r) { toast(`Imported ${plural(r.saved, "saved entry", "saved entries")}${r.history ? ` and the history of ${plural(r.history, "campaign")}` : ""}. Reloading…`); setTimeout(() => location.reload(), 1800); } }
  });
}
$("#newer").onclick = askUpdate;
$("#ver").onclick = aboutApp;
