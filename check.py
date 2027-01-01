"""Checks the whole app in about a minute: python check.py

Reads the game and a few saves, opens every page with and without a save, and says what is broken. Run it before each push and after a
game update. It uses a throwaway folder, so settings, designs and pictures stay as they are. Ends with code 1 when something is broken."""
import json
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
LAST = ROOT / "userdata" / "check.json"
BAD = []


def say(ok, name, note=""):
    print("%s  %-28s %s" % ({True: "ok    ", False: "BROKEN", None: "skip  "}[ok], name, note), flush=True)
    if ok is False:
        BAD.append(name)


def code():
    """Mistakes that can be seen without running anything."""
    import ast
    wrong = []
    for f in [*ROOT.glob("*.py"), *ROOT.glob("bdb/*.py")]:
        try:
            for c in ast.parse(f.read_text("utf-8")).body:
                names = [m.name for m in getattr(c, "body", ()) if isinstance(c, ast.ClassDef) and isinstance(m, ast.FunctionDef)]
                wrong += ["%s has two functions named %s" % (c.name, n) for n in sorted({n for n in names if names.count(n) > 1})]
        except SyntaxError as e:
            wrong.append("%s line %s: %s" % (f.name, e.lineno, e.msg))
    seen = {}
    for f in sorted(ROOT.glob("ui/*.js")):      # all pages share one space for names
        for n in re.findall(r"^(?:async function|function|const|let) (\w+)", f.read_text("utf-8"), re.M):
            if n in seen:
                wrong.append("%s is defined in both %s and %s" % (n, seen[n], f.name))
            seen[n] = f.name
        if shutil.which("node"):
            r = subprocess.run(["node", "--check", str(f)], capture_output=True, text=True)
            if r.returncode:
                wrong.append(f.name + ": " + next((x for x in r.stderr.splitlines() if "Error" in x), "syntax error"))
    looks = {}
    for i, part in enumerate(re.split(r"^/\* .*? \*/", (ROOT / "ui/style.css").read_text("utf-8"), flags=re.M)):   # each feature has its own part
        for n in set(re.findall(r"(?:^|\})\.([\w-]+)(?=\{)", part, re.M)):
            if n in looks:
                wrong.append("the style .%s is set by two features" % n)
            looks[n] = i
    say(not wrong, "Code", "; ".join(wrong) or "no syntax errors or name clashes")


def game():
    """The part that runs on its own beside the pages: everything read from the game."""
    from bdb import health, paths
    from bdb.api import Backend
    paths.USERDATA = Path(tempfile.mkdtemp())
    b = Backend()
    b.boot()
    if b.error:
        return print(json.dumps({"name": "Game", "ok": False, "note": b.error}))
    before = json.loads(LAST.read_text("utf-8")) if LAST.exists() else {}
    print(json.dumps({"version": b._version, "was": before.get("version")}), flush=True)
    rows = health.run(b, before.get("counts"), lambda r: print(json.dumps(r), flush=True))
    if all(r["ok"] is not False for r in rows):
        LAST.parent.mkdir(exist_ok=True)
        LAST.write_text(json.dumps({"version": b._version, "counts": health.counts(b.static)}), "utf-8")
    b.close()
    shutil.rmtree(paths.USERDATA, ignore_errors=True)


def pages():
    import webview

    import app
    from bdb import paths
    from bdb.api import Backend
    paths.USERDATA = Path(tempfile.mkdtemp())
    b, calls = Backend(), []

    class Bridge(app.Bridge):
        def call(self, name, args=None):
            r = super().call(name, args)
            if "error" in r:
                calls.append("%s: %s" % (name, r["error"]))
            return r
    w = webview.create_window("Calradia Companion, checking", str(paths.UI / "index.html"), js_api=Bridge(b), width=1440, height=900, background_color="#15171b")
    b.push = lambda *a: None
    js, out = w.evaluate_js, {}

    def until(test, limit):
        t = time.time()
        while time.time() - t < limit:
            if js(test):
                return True
            time.sleep(.1)
        return False

    def visit(routes, label):
        wrong = []
        for r in routes:
            js("window.__e.length=0;location.hash=%s;0" % json.dumps("#/" + r))
            time.sleep(.3)
            until("!document.querySelector('main.old')&&document.querySelector('#view').childNodes.length>0", 3)
            e = json.loads(js("JSON.stringify([...__e,...($('#view').innerText.match(/.{0,20}(undefined|NaN|\\[object).{0,20}/g)||[]),...$$('#view .empty.err').map(x=>x.innerText)])"))
            if e:
                wrong.append("%s (%s)" % (r, e[0][:160]))
        say(not wrong, label, "; ".join(wrong) or "%d pages" % len(routes))

    def go():
        try:
            w.events.loaded.wait(20)
            js("window.__e=[];addEventListener('error',e=>__e.push(e.message));addEventListener('unhandledrejection',e=>__e.push(String(e.reason&&e.reason.message||e.reason)));const ce=console.error;console.error=(...a)=>{__e.push(a.map(String).join(' '));ce(...a)};0")
            if not until("typeof S!=='undefined'&&typeof VIEWS!=='undefined'&&typeof F3!=='undefined'&&!!S.st", 30):
                return say(False, "Start", js("document.querySelector('#view').innerText") or "the app did not start")
            opened = until("!!S.w||/^No saves/.test($('#save').options[0].text)", 25)
            say(opened, "Start", js("S.w?'opened '+$('#save').value:'no save to open'") if opened else "the save did not open")
            js("PIC.rest=[];drawAhead=()=>{};0")
            routes = json.loads(js("JSON.stringify(Object.keys(VIEWS))"))
            if js("!!S.w"):
                visit(routes, "Pages with a save")
                wrong = []
                for kind, pick in (("hero", "S.w.summary.player"), ("clan", "S.w.summary.clan"), ("kingdom", "S.w.kingdoms[0].id"), ("settlement", "S.w.settlements[0].id"), ("party", "S.w.summary.party"), ("item", "S.st.items[200].id"), ("troop", "S.st.troops[20].id")):
                    js("closeDrawer();__e.length=0;Promise.resolve(OPEN.%s(%s)).catch(e=>__e.push(e.message));0" % (kind, pick))
                    if not until("!$('#drawer').hidden&&!!$('#dbody h1')", 4) or js("__e.length||/undefined|NaN|\\[object/.test($('#dbody').innerText)"):
                        wrong.append("%s %s" % (kind, js("__e[0]||''")))
                say(not wrong, "Side window", ", ".join(wrong) or "7 kinds")
                ok = until("PIC.have.get('hero:'+S.w.summary.player)||(OPEN.hero(S.w.summary.player),0)", 6)
                js("closeDrawer();location.hash='#/encyclopedia';0")
                say(bool(ok and until("$$('#view .pic img').length>5", 6)), "Drawing pictures", "portrait and icons")
                js("location.hash='#/smith/forge';0")
                say(until("F3.on.length>1&&F3.on.every(r=>r.m.parts.length)", 6), "3D Forge", "weapon put together")
            js("closeDrawer();S.w=null;S.wb={};S.sid={};0")
            visit(routes, "Pages without a save")
            say(not calls, "Calls to the app", "; ".join(dict.fromkeys(calls)) or "none failed")
        except Exception as e:
            say(False, "Pages", "%s: %s" % (type(e).__name__, str(e)[:300]))
        finally:
            out["done"] = True
            w.destroy()
    threading.Thread(target=b.boot, daemon=True).start()
    webview.start(go)
    b.close()
    if not out:
        say(False, "Pages", "the window was closed")
    shutil.rmtree(paths.USERDATA, ignore_errors=True)


def main():
    start = time.time()
    side = subprocess.Popen([sys.executable, "-X", "utf8", str(ROOT / "check.py"), "--game"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8")
    code()
    pages()
    rows, rest = [], []
    for line in side.communicate(timeout=180)[0].splitlines():
        try:
            rows.append(json.loads(line))
        except ValueError:
            rest.append(line)
    head = next((r for r in rows if "version" in r), {})
    if head:
        print("\nBannerlord %s%s" % (head["version"], ", last checked with %s" % head["was"] if head.get("was") not in (None, head["version"]) else ""))
    for r in rows:
        if "name" in r:
            say(r["ok"], r["name"], r["note"])
    if side.returncode or not head:
        say(False, "Reading the game", " ".join(rest[-3:])[:400])
    print("\n%s in %d seconds" % ("BROKEN: " + ", ".join(BAD) if BAD else "Everything works", time.time() - start))
    sys.exit(bool(BAD))


if __name__ == "__main__":
    game() if "--game" in sys.argv else main()
