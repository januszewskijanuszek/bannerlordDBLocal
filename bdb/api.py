"""Everything the interface can ask for. Each public name in API is one call."""
import json
import struct
import threading
import time
from pathlib import Path

import requests

from . import alerts, gold, health, livelink, paths, update
from .banners import Banners
from .engine import Engine
from .gamedata import GameData
from .history import History, made
from .mapart import MapArt
from .notify import Notifier, to_front
from .optimizer import optimize
from .smithy import EASIEST, Smithy
from .trade import Planner, roads
from .pictures import UNDYED, Pictures
from .save import SaveError, read_metadata
from .store import Store
from .world import TICKS_PER_DAY, World

COMMUNITY = "https://bannerlorddb.com/api/community/posts"


class Backend:
    def __init__(self):
        self.store = Store(paths.USERDATA)
        self.past = History(paths.USERDATA / "history")
        self._past_lock = threading.Lock()
        self.alerts, self._fresh = alerts.Alerts(), False
        self._notes = Notifier("Calradia Companion", self._clicked)
        self._since = self._day = None   # when tracking began, and the last day it wrote down
        self.push = lambda event, data: None
        self.window = None
        self._updater = update.Updater()
        self.engine = self.static = self.schema = self.world = None
        self.save_path = None
        self.error = None
        self.ready = threading.Event()
        self._world_lock = threading.Lock()
        self._map_lock = threading.Lock()
        self._search = 0
        self._roads = None
        self.tracking = False
        self._trouble = self._followed = self._live_game = None
        self._stop = threading.Event()
        self._heard = None
        self._paid = 0   # size of the gold record when the page last heard of it
        self._version = ""

    # --- start-up ----------------------------------------------------------
    def boot(self):
        try:
            self.game = paths.find_game(self.store.settings().get("game_dir"))
            if self.game is None:
                raise RuntimeError("Bannerlord was not found in your Steam libraries. Add \"game_dir\" to userdata/settings.json.")
            import xml.etree.ElementTree as ET
            v = ET.parse(self.game / "Modules/Native/SubModule.xml").getroot().find("Version")
            self._version = v.get("value")
            self.engine = Engine(self.game)
            self.static = {**self.engine.catalog(), **GameData(self.game / "Modules").build()}
            ratios = self.engine.sell_ratios()
            for i in self.static["items"]:
                i["sell"] = ratios.get(i["id"], 0.943)
            self.schema = self.engine.schema()
            self._pictures = Pictures(self.game, paths.USERDATA / "pictures")
        except Exception as e:
            self.error = "%s" % e
        self.ready.set()
        threading.Thread(target=self._watch, daemon=True).start()
        if not self.error:
            threading.Thread(target=self._pictures.warm, daemon=True).start()
            threading.Thread(target=self._after_update, daemon=True).start()

    def _after_update(self):
        """When the game has another version than last time, find out what no longer works and tell the page."""
        last = self.store.settings().get("checked") or {}
        if last.get("version") == self._version or self._stop.wait(8):
            return
        rows = health.run(self, last.get("counts")) if last else []
        good = all(r["ok"] is not False for r in rows)
        self.store.settings({"checked": {"version": self._version, "counts": health.counts(self.static) if good else last.get("counts")}})
        if rows:
            self.push("health", {"version": self._version, "was": last["version"], "rows": rows})

    def close(self):
        self._stop.set()
        self._notes.close()

    # --- calls -------------------------------------------------------------
    def static_data(self):
        self.ready.wait()
        if self.error:
            raise RuntimeError(self.error)
        return {**self.static, "version": self._version, "warnings": self.engine.warnings,
                "settings": self.store.settings(), "live_installed": livelink.installed(self.game), "live_outdated": livelink.outdated(self.game)}

    def map_art(self):
        """The campaign map drawn from the game's terrain; made once per game version, then cached."""
        self.ready.wait()
        with self._map_lock:
            return MapArt(self.game, paths.USERDATA / "map").get()

    def banners(self):
        """The flag of every clan in the open save: {clan: picture}."""
        self.ready.wait()
        w = self.world
        if not w:
            return {}
        with self._map_lock:
            return Banners(self.game, paths.USERDATA / "banners").urls(w.banners())

    def _look(self, key):
        """What has to be drawn for a picture: "item:<id>", "piece:<id>" or "hero:<id>", with "icon:" in
        front for the little one used in lists; None when there is nothing to draw."""
        kind, _, id = str(key).removeprefix("icon:").partition(":")
        w = self.world
        if kind == "item":
            look = self.engine.looks.get(id)
            craft = w.crafted.get(id) if w and not look else None
            if craft:
                try:
                    look = self.engine.crafted_look(craft["template"], craft["design"])
                except (ValueError, KeyError):
                    look = None
            return look if look and look["meshes"] else None
        if kind == "piece":
            return self.engine.piece_look(id)
        face = w.face(int(id)) if w and kind == "hero" else None
        if not face:
            return None
        wear = [self.engine.looks[x] for x in face["wear"] if x in self.engine.looks]
        if len(wear) < 1 or wear[0]["kind"] != "BodyArmor":  # nothing in the save for them, as for children
            wear.insert(0, self.engine.looks.get("plain_dress" if face["female"] else "cloth_tunic") or {"meshes": []})
        return {"person": {**face, "wear": wear, "dyes": face["dyes"] or list(UNDYED)}}

    def pictures(self, keys):
        """{key: {"url", ...}} as Pictures.get has it; null when it still has to be drawn, an empty url when it cannot be."""
        self.ready.wait()
        out = {}
        for k in list(keys)[:200]:
            look = self._look(k)
            out[k] = self._pictures.get(look, str(k).startswith("icon:")) if look else {"url": ""}
        return out

    def pictures_missing(self):
        """The little icons of the game's own items and parts that were never drawn."""
        self.ready.wait()
        keys = ["icon:item:" + i["id"] for i in self.static["items"]] + ["icon:piece:" + p["id"] for p in self.static["pieces"]]
        return self._pictures.missing({k: s for k, s in ((k, self._look(k)) for k in keys) if s})

    def picture_model(self, key):
        """The game's model behind a picture, for the page to draw."""
        look = self._look(key)
        return self._pictures.model(look, str(key).startswith("icon:")) if look else None

    def picture_save(self, file, picture):
        """Keep a drawn picture, so it is drawn only once."""
        self._pictures.keep(file, picture)

    def forge_settings(self, ruler, spin):
        """Remember how the forge shows weapons."""
        self.store.settings({"forge": {"ruler": bool(ruler), "spin": bool(spin)}})

    def drawer_settings(self, width):
        """Remember how wide the side window is."""
        self.store.settings({"drawer": max(320, min(1000, int(width)))})

    def map_settings(self, value):
        """Remember what the map shows."""
        if not isinstance(value, dict) or len(str(value)) > 2000:
            raise ValueError("Not map settings")
        self.store.settings({"map": value})

    def home_settings(self, value):
        """Remember which cards the overview shows, and in what order."""
        rows = [value.get(k) for k in ("order", "away")] if isinstance(value, dict) else [None]
        if not all(isinstance(r, list) and len(r) <= 100 and all(isinstance(k, str) for k in r) for r in rows):
            raise ValueError("Not overview settings")
        self.store.settings({"home": {"order": rows[0], "away": rows[1]}})

    def menu_settings(self, value):
        """Remember how the menu is arranged: its sections with their tabs, and whether it is put away."""
        rows = value.get("sections") if isinstance(value, dict) else None
        if not isinstance(rows, list) or len(rows) > 100 or not all(
                isinstance(r, list) and len(r) == 2 and isinstance(r[0], str) and isinstance(r[1], list) and all(isinstance(t, str) for t in r[1]) for r in rows):
            raise ValueError("Not menu settings")
        self.store.settings({"menu": {"sections": [[n[:40], t] for n, t in rows], "hidden": bool(value.get("hidden"))}})

    def saves(self):
        """Saves of the installed game's version line (e.g. every v1.5.x)."""
        self.ready.wait()
        line = ".".join(self._version.split(".")[:2]) + "."
        out = []
        folder = paths.saves_dir()
        for p in folder.glob("*.sav") if folder.exists() else ():
            try:
                m = read_metadata(p)
                if not (m.get("ApplicationVersion") or "").startswith(line):
                    continue
                out.append({"file": p.name, "character": m.get("CharacterName"), "level": m.get("MainHeroLevel"),
                            "day": round(float(m.get("DayLong") or 0)), "gold": m.get("MainHeroGold"), "game": m.get("UniqueGameId"),
                            "saved": int(p.stat().st_mtime)})
            except (OSError, SaveError, ValueError):
                continue
        return sorted(out, key=lambda r: -r["saved"])

    def open_save(self, file, follow=False):
        """follow: it was made while tracking, so what is new in it is told."""
        self.ready.wait()
        p = paths.saves_dir() / Path(file).name
        if p.suffix != ".sav" or not p.exists():
            raise ValueError("That save no longer exists")
        with self._world_lock:
            w = World(p, self.schema, self.static, self.engine.price_factors)
            self._real_names(w)
            self.world, self.save_path = w, p
            self._stamp = p.stat().st_mtime_ns
            self.store.settings({"save": p.name})
            self._attend(alerts.from_save(w, self._shops()), follow)
            self._fresh = self._fresh or not follow
            return {"file": p.name, **w.tables(), "alerts": self.alerts.view()}

    # --- alerts ----------------------------------------------------------------
    def _shops(self):
        return {s["id"]: s["name"] for s in self.static["workshops"]}

    def _attend(self, picture, tell):
        """Bring the alerts up to date, and show what is new. True when the list on the page is out of date."""
        new, changed = self.alerts.look(self._game(), picture, {k["sid"]: k["name"] for k in self.world.kingdoms.values()}, tell)
        have = self._alert_choice()
        rows = [r for r in new if r["kind"] not in have["off"]]
        if rows and have["on"]:
            lines = ["%s %s" % (r["who"][2], r["text"]) for r in rows]
            urgent = rows[0]["urgent"]
            if len(rows) == 1:
                title, text = lines[0], rows[0]["date"]
            else:
                title, text = "%d things happened" % len(rows), "\n".join(lines[:3] + (["and %d more" % (len(rows) - 3)] if len(rows) > 3 else []))
            self._notes.show(title, text, urgent, urgent and have["sound"])
        return changed

    # --- gold ------------------------------------------------------------------
    def _gold_file(self):
        return paths.live_file().parent / "gold" / ("".join(c for c in self._game() if c.isalnum()) + ".jsonl")

    def gold(self):
        """Income and spending of the open campaign, up to the open save, or up to now while tracking its game."""
        days = self.history()["days"]
        w, p = self._w(), self._gold_file()
        live = self.tracking and self._live_game == self._game() and self._heard and time.time() - self._heard < 30
        m = w.summary()
        v = gold.view(p, {s["sid"]: s["name"] for s in w.settlements.values()} | {s["id"]: s["name"] for s in self.static["workshops"]},
                      None if live else w.now / TICKS_PER_DAY, None if live else m["gold"], [(d["day"], d["gold"]) for d in days if not d["live"]])
        return {**v, "groups": gold.GROUPS, "show": self._gold_choice(), "live": bool(live)}

    def _gold_choice(self):
        have = self.store.settings().get("gold", {})
        return {k: v for k, v in have.items() if k in gold.KEYS and v in gold.SHOWN}

    def gold_settings(self, value):
        """How each kind of income and spending is shown: its own slice, in its group, in Other, or not at all."""
        if not isinstance(value, dict) or not all(k in gold.KEYS and v in gold.SHOWN for k, v in value.items()):
            raise ValueError("Not gold settings")
        self.store.settings({"gold": value})

    def _clicked(self):
        to_front("Calradia Companion")
        self.push("home", {})

    def _alert_choice(self):
        return {"on": True, "sound": True, "off": [], **self.store.settings().get("alerts", {})}

    def alert_settings(self, value=None):
        """Which alerts Windows shows. Without a value: only read them."""
        if value is not None:
            off = value.get("off") if isinstance(value, dict) else None
            if not isinstance(off, list) or not all(k in alerts.KINDS for k in off):
                raise ValueError("Not alert settings")
            self.store.settings({"alerts": {"on": bool(value.get("on")), "sound": bool(value.get("sound")), "off": off}})
        return {"groups": alerts.GROUPS, **self._alert_choice()}

    def alert_test(self):
        return self._notes.show("This is a test", "Alerts from Calradia Companion look like this.", True, self._alert_choice()["sound"])

    @staticmethod
    def _save_key(name, meta, stamp):
        at = made(meta, stamp / 1e9)
        return "%s|%d" % (name, at), at

    def history(self):
        """The days that led to the open save. The first time, the campaign's older saves are read for it: about a second each."""
        with self._past_lock:
            w, p, stamp = self._w(), self.save_path, self._stamp
            game, (key, at) = w.s.meta.get("UniqueGameId"), self._save_key(p.name, w.s.meta, stamp)
            todo, have, known = [], {key}, self.past.known(game)
            for f in paths.saves_dir().glob("*.sav"):
                try:
                    meta = read_metadata(f)
                    if meta.get("UniqueGameId") != game:
                        continue
                    k, t = self._save_key(f.name, meta, f.stat().st_mtime_ns)
                except (OSError, SaveError, ValueError):
                    continue
                have.add(k)
                if k not in known and k != key and t <= at:
                    todo.append((t, k, f))
            for t, k, f in sorted(todo, key=lambda r: r[0]):
                try:
                    self.past.add(game, World(f, self.schema, self.static), k, t, have)
                except Exception:   # one bad file must not take the rest of the history with it
                    self.past.skip(game, k)
            if key not in known or key not in self.past.known(game):
                self.past.add(game, w, key, at, have)
            return self.past.view(game, key, self._since if self.tracking else None)

    @staticmethod
    def _real_names(w):
        """Settlements added by mods have no name in the save; the live link knows it, even from an earlier session."""
        try:
            d = json.loads(paths.live_file().read_text("utf-8"))
            if d.get("game") != w.s.meta.get("UniqueGameId"):
                return
            names = {s[0]: s[7] for s in d["settlements"]}
        except (OSError, ValueError, KeyError, IndexError, TypeError):
            return
        for r in w.settlements.values():
            if r["added"] and names.get(r["sid"]):
                for h in w.heroes.values():
                    if h["where"].endswith(r["name"]):
                        h["where"] = h["where"][:-len(r["name"])] + names[r["sid"]]
                r["name"] = names[r["sid"]]

    def _w(self):
        if self.world is None:
            raise ValueError("Open a save first")
        return self.world

    def hero(self, id):
        return self._w().hero(id)

    def party(self, id):
        return self._w().party(id)

    def settlement(self, id):
        return self._w().settlement(id)

    def save_designs(self):
        return self._w().designs()

    def forge(self, template, design, name="Crafted weapon"):
        return self.engine.forge(template, design, name)

    def parse_code(self, text):
        d = self.engine.parse_code(text)
        return d

    def optimize(self, request):
        self._search += 1
        mine = self._search
        now = request.get("now")
        if now:                                # only what can be made at this moment
            who, have, _ = self._smithy().pick(now.get("smith"), now.get("stash"))
            request = dict(request, have=have, max_difficulty=None if now.get("above") else max(EASIEST, who["skill"]))
        return optimize(self.engine, self.static["pieces"], self.static["templates"], request, lambda: self._search != mine)

    def _smithy(self):
        return Smithy(self.engine, self.static, self._w())

    def smithy(self, smith=None, stash=False):
        return self._smithy().view(smith, stash)

    def makeable(self, smith=None, stash=False, above=False):
        self._search += 1
        mine = self._search
        return self._smithy().make(smith, stash, above, lambda: self._search != mine)

    def trade_routes(self, stops=None, per="day", gold=None, speed=None):
        self._search += 1
        mine = self._search
        if self._roads is None:
            f = self.game / "Modules/SandBox/ModuleData/DistanceCaches/settlements_distance_cache_Default.bin"
            try:
                self._roads = roads(f)
            except (OSError, ValueError, IndexError, struct.error):    # another game version: straight lines have to do
                self._roads = {}
        return Planner(self._w(), self.static, self.engine.perk_bonus, self._roads, speed, gold).plan(stops, per, lambda: self._search != mine)

    # --- the app itself ----------------------------------------------------------
    def update_check(self):
        try:
            return self._updater.check()
        except (requests.RequestException, KeyError, TypeError, AttributeError):
            raise ValueError("Could not reach GitHub to look for a new version") from None

    def update_install(self):
        """Fetch the update and start again with it."""
        try:
            self._updater.download(lambda done, all: self.push("update", {"done": done, "all": all}))
        except requests.RequestException:
            raise ValueError("The download broke off. The version you have stays. Try again.") from None
        self._updater.restart()
        threading.Timer(0.3, self.window.destroy).start()
        return True

    def _ask_file(self, save):
        import webview
        kinds = ("Calradia Companion (*.zip)",)
        r = self.window.create_file_dialog(webview.FileDialog.SAVE if save else webview.FileDialog.OPEN, save_filename="Calradia Companion backup.zip" if save else "", file_types=kinds)
        return (r if isinstance(r, str) else r[0]) if r else None

    def export_data(self):
        to = self._ask_file(True)
        return to and {"file": Path(to).name, "count": update.pack_up(paths.USERDATA, to)}

    def import_data(self):
        source = self._ask_file(False)
        if not source:
            return None
        with self.store.lock:
            return update.unpack(source, paths.USERDATA)

    def cancel_optimize(self):
        self._search += 1

    def list_saved(self, kind):
        return self.store.list(kind)

    def save_entry(self, kind, entry):
        if kind == "designs":
            entry = dict(entry, design=[list(x) for x in self.engine.validate(entry.get("template"), entry.get("design") or [])])
        return self.store.save(kind, entry)

    def delete_entry(self, kind, id):
        self.store.delete(kind, id)

    def community(self):
        """Public posts of the original site, read live and without any account."""
        r = requests.get(COMMUNITY, params={"profile": "vanilla"}, timeout=12, headers={"Accept": "application/json"})
        r.raise_for_status()
        return [{k: p.get(k) for k in ("id", "kind", "name", "description", "payload", "author", "score", "saves", "created_at")}
                for p in r.json().get("posts", [])]

    # --- tracking ------------------------------------------------------------
    def track(self, on):
        self.tracking = bool(on)
        self._live_stamp = self._told = None
        self._heard = time.time()
        self._trouble = self._followed = None
        self._since, self._day = time.time(), None
        self._fresh = True   # the first live values only show where things stand
        return {"on": self.tracking, "live": livelink.installed(self.game)}

    def install_live(self, on):
        if on:
            livelink.install(self.game)
        else:
            livelink.uninstall(self.game)
        return {"installed": livelink.installed(self.game), "outdated": livelink.outdated(self.game)}

    def track_info(self):
        """Everything that decides whether tracking works, for the status panel. Ages are in seconds."""
        self.ready.wait()
        now, live = time.time(), paths.live_file()

        def age(f):
            try:
                return max(0, round(now - f.stat().st_mtime))
            except OSError:
                return None
        values, broke = age(live), age(live.with_name("error.txt"))
        built = age(livelink.target(self.game) / "bin/Win64_Shipping_Client" / (livelink.NAME + ".dll"))
        fault = None
        if broke is not None and (values is None or broke < values) and (built is None or broke < built):  # no values and no update came after it
            try:
                fault = {"age": broke, "text": (live.with_name("error.txt").read_text("utf-8", "replace").splitlines() or [""])[0][:200]}
            except OSError:
                pass
        t = self._trouble
        return {"on": self.tracking, "open": self.world is not None, "game": livelink.game_state(),
                "installed": livelink.installed(self.game), "outdated": livelink.outdated(self.game), "ticked": livelink.ticked(),
                "values": values, "fault": fault, "same": self.world is not None and self._live_game == self._game(),
                "save": self.save_path and {"file": self.save_path.name, "age": age(self.save_path)},
                "followed": self._followed and round(now - self._followed),
                "trouble": t and {"age": round(now - t["at"]), "text": t["text"][:200]}}

    def _watch(self):
        """While tracking: follow new saves of the open campaign, and the live link if it is running."""
        pending, tries = None, 0
        while not self._stop.wait(1.0):
            if not self.tracking or self.world is None:
                pending = None
                continue
            try:
                self._poll_live()
                files = [(p.stat().st_mtime_ns, p.stat().st_size, p) for p in paths.saves_dir().glob("*.sav")]
                stamp, size, newest = max(files, key=lambda f: f[0])
                if stamp <= self._stamp:
                    tries = 0
                    continue
                if pending != (stamp, size, newest):  # still being written; look again next second
                    pending = (stamp, size, newest)
                    continue
                pending, tries = None, tries + 1
                if tries > 5:  # unreadable for good: wait for the next one
                    self._stamp = stamp
                    continue
                game = read_metadata(newest).get("UniqueGameId")
                if game != self._game():
                    self._stamp = stamp
                    self._other(game)
                    continue
                self.push("world", self.open_save(newest.name, True))
                self._trouble, self._followed = None, time.time()
            except (OSError, ValueError, SaveError) as e:
                self._trouble = {"at": time.time(), "text": str(e)}
                self.push("track_error", str(e))

    def _poll_live(self):
        p = paths.live_file()
        st = p.stat() if p.exists() else None
        if st is None or time.time() - st.st_mtime > 20:
            if self._heard and time.time() - self._heard > 15 and livelink.installed(self.game):
                self._heard = None  # say it once, until values arrive again
                if not self._told:
                    self.push("quiet", {})
            return
        self._heard = time.time()
        if st.st_mtime_ns == self._live_stamp:
            return
        self._live_stamp = st.st_mtime_ns
        d = json.loads(p.read_text("utf-8"))
        self._live_game = d.get("game")
        if d.get("game") == self._game():
            self._told = None
            self.push("live", d)
            if self._attend(alerts.from_live(d, self.alerts.now[1], self._shops()), not self._fresh):
                self.push("alerts", self.alerts.view())
            self._fresh = False
            f = self._gold_file()
            size = f.stat().st_size if f.exists() else 0
            if size != self._paid:
                self._paid = size
                self.push("gold", {})
            if int(d["days"]) != self._day:
                self._day = int(d["days"])
                self.past.add_live(d["game"], d, self.world.clans[self.world.summary()["clan"]]["sid"])
                self.push("day", {})
        elif d.get("game"):
            self._other(d["game"])

    def _game(self):
        return self.world.s.meta.get("UniqueGameId")

    def _other(self, game):
        """The player is in another campaign than the one open here: offer its newest save, once."""
        s = next((s for s in self.saves() if s["game"] == game), None)
        told = (self._game(), game, bool(s))
        if self._told != told:
            self._told = told
            self.push("other", s and {k: s[k] for k in ("file", "character", "day")})


API = ("static_data", "saves", "open_save", "history", "gold", "gold_settings", "alert_settings", "alert_test", "hero", "party", "settlement", "save_designs", "forge", "parse_code", "optimize",
       "cancel_optimize", "smithy", "makeable", "trade_routes", "update_check", "update_install", "export_data", "import_data", "list_saved", "save_entry", "delete_entry", "community", "track", "track_info", "install_live", "map_art", "banners", "map_settings", "menu_settings", "home_settings",
       "pictures", "pictures_missing", "picture_model", "picture_save", "drawer_settings", "forge_settings")
