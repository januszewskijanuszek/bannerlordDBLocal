"""What a campaign looked like on earlier days: one entry per in-game day, taken from its saves and from the live link.

Every entry also keeps the real time it was made. A player who loads an older save plays the same days again, so a day only
counts while no entry made later has the same day or an earlier one: what was played after the loaded save did not happen."""
import datetime
import json
import os
import threading
import time

from .world import TICKS_PER_DAY, date

VALUES = ("gold", "influence", "renown", "troops", "food")
SNAPS = 12   # saves whose people are remembered, to tell what changed


def made(meta, fallback):
    """When a save was written, in seconds. The file's own date changes when it is copied."""
    try:
        return (datetime.datetime(1, 1, 1) + datetime.timedelta(microseconds=int(meta["CreationTime"]) // 10)).timestamp()
    except (KeyError, TypeError, ValueError, OverflowError, OSError):
        return fallback


def chain(entries):
    """The entries that led to the newest one, oldest first."""
    out = []
    for e in sorted(entries, key=lambda e: e["at"]):
        while out and out[-1]["day"] >= e["day"]:
            if out[-1]["day"] == e["day"] and out[-1]["file"] and not e["file"]:
                break   # a save says more than live values of the same day
            out.pop()
        else:
            out.append(e)
    return out


def entry(w, file, at):
    """A save as one day of history."""
    m, sid = w.summary(), lambda table, i: table.get(i, {}).get("sid")
    forts = {s["sid"]: sid(w.kingdoms, s["kingdom"]) for s in w.settlements.values() if s["type"] in ("Town", "Castle")}
    return {"day": int(w.now // TICKS_PER_DAY), "at": at, "file": file, "gold": m["gold"], "influence": round(m["influence"] or 0), "renown": round(m["renown"] or 0),
            "troops": w.parties[m["party"]]["troops"] if m["party"] in w.parties else None, "food": m["food"], "realm": sid(w.kingdoms, m["kingdom"]),
            "fiefs": {s["sid"]: [s["prosperity"], s["loyalty"]] for s in w.settlements.values() if s["clan"] == m["clan"] and s["type"] in ("Town", "Castle")}}, forts


def live_entry(d, clan):
    """The live link's values as one day of history."""
    p, realm = d["player"], {c[0]: c[1] for c in d["clans"]}
    return {"day": int(d["days"]), "at": time.time(), "file": None, **{k: round(p[k]) for k in VALUES}, "realm": realm.get(clan),
            "fiefs": {s[0]: [round(s[2]), round(s[3])] for s in d["settlements"] if s[1] == clan}}, {s[0]: realm.get(s[1]) for s in d["settlements"]}


def snapshot(w):
    """Who is where in a save: enough to tell later what happened to them."""
    m, c, k = w.summary(), lambda i: w.clans.get(i, {}).get("sid"), lambda i: w.kingdoms.get(i, {}).get("sid")
    return {"clan": c(m["clan"]), "realm": k(m["kingdom"]), "tier": m["tier"],
            "heroes": {h["sid"]: [h["name"], "Dead" if h["dead"] else h["state"], c(h["clan"]), w.heroes.get(h["spouse"], {}).get("sid"), int(h["pregnant"])]
                       for h in w.heroes.values() if h["occupation"] == "Lord" or h["clan"] == m["clan"]},
            "clans": {x["sid"]: [x["name"], k(x["kingdom"])] for x in w.clans.values() if not x["eliminated"] and not x["bandit"]},
            "forts": {s["sid"]: [s["name"], c(s["clan"]), k(s["kingdom"])] for s in w.settlements.values() if s["type"] in ("Town", "Castle")},
            "realms": {x["sid"]: x["name"] for x in w.kingdoms.values()},
            "wars": sorted(filter(None, (k(r["with"]) for r in w.kingdoms.get(m["kingdom"], {}).get("wars", ()))))}


def changes(a, b):
    """What happened between two snapshots, most personal first: {tone, who: [kind, sid, name], text}."""
    out, mine, realm = [], b["clan"], b["realm"]

    def add(tone, kind, sid, name, text):
        out.append({"tone": tone, "who": [kind, sid, name], "text": text})
    name_of = lambda s: b["realms"].get(s) or a["realms"].get(s) or "no kingdom"
    clan_of = lambda s: (b["clans"].get(s) or a["clans"].get(s) or ["nobody"])[0]
    people = lambda s: (b["heroes"].get(s) or a["heroes"].get(s) or ["someone"])[0]
    if a["realm"] != realm:
        if realm:
            add("", "kingdom", realm, name_of(realm), "is your kingdom now")
        else:
            add("", "kingdom", a["realm"], name_of(a["realm"]), "is no longer your kingdom")
    if a["tier"] != b["tier"]:
        add("good" if b["tier"] > a["tier"] else "bad", "clan", mine, clan_of(mine), "is now tier %d" % b["tier"])
    caught, died = {}, []
    for sid, (name, state, clan, spouse, expecting) in b["heroes"].items():
        was = a["heroes"].get(sid)
        if clan == mine:
            if was is None:
                if state != "Dead":
                    add("good", "hero", sid, name, "is new in your clan")
                continue
            if was[2] != mine:
                add("good", "hero", sid, name, "joined your clan")
            if state == "Dead" != was[1]:
                add("bad", "hero", sid, name, "died")
                continue
            if state == "Prisoner" != was[1]:
                add("bad", "hero", sid, name, "was taken prisoner")
            elif was[1] == "Prisoner" != state:
                add("good", "hero", sid, name, "is free again")
            if spouse and spouse != was[3] and not (b["heroes"].get(spouse, [0, 0, None])[2] == mine and spouse < sid):   # say it once for a couple
                add("good", "hero", sid, name, "married " + people(spouse))
            if expecting and not was[4]:
                add("good", "hero", sid, name, "is expecting a child")
        elif was:
            if was[2] == mine and state != "Dead":
                add("bad", "hero", sid, name, "left your clan")
            side = b["clans"].get(clan, [0, None])[1]
            if state == "Dead" != was[1]:
                died.append((side, sid, name))
            elif state == "Prisoner" != was[1]:
                caught.setdefault(side, []).append((sid, name))
    for sid, (name, clan, k) in b["forts"].items():
        was = a["forts"].get(sid)
        if was is None or (was[1] == clan and was[2] == k):
            continue
        if clan == mine:
            add("good", "settlement", sid, name, "is yours now")
        elif was[1] == mine:
            add("bad", "settlement", sid, name, "was lost to " + clan_of(clan))
        elif was[2] != k:
            tone = "good" if realm and k == realm else "bad" if realm and was[2] == realm == a["realm"] else ""
            add(tone, "settlement", sid, name, "passed from %s to %s" % (name_of(was[2]), name_of(k)))
    if realm and a["realm"] == realm:
        for s in b["wars"]:
            if s not in a["wars"]:
                add("bad", "kingdom", s, name_of(s), "is at war with you")
        for s in a["wars"]:
            if s not in b["wars"]:
                add("good", "kingdom", s, name_of(s), "is no longer at war with you")
    for sid, (name, k) in b["clans"].items():
        was = a["clans"].get(sid)
        if was and was[1] != k and realm and sid != mine and realm in (k, was[1]):
            add("good" if k == realm else "bad", "clan", sid, name, "joined your kingdom" if k == realm else "left your kingdom")
    for side, tone, text in [(realm, "bad", "of your kingdom")] + [(s, "good", "of " + name_of(s)) for s in b["wars"]]:
        rows = caught.get(side) if side else None
        if rows:
            add(tone, "hero", *rows[0], ("and %s %s %s were taken prisoner" % (len(rows) - 1, "other" if len(rows) == 2 else "others", text)) if len(rows) > 1 else "%s was taken prisoner" % text)
    for side, sid, name in died:
        add("bad" if realm and side == realm else "", "hero", sid, name, "died")
    return out


class History:
    def __init__(self, folder):
        self.dir = folder
        self.lock = threading.Lock()
        self._game = self._data = None

    def _open(self, game):
        """The campaign's record. Call with the lock held."""
        if self._game != game:
            p, d = self._file(game), None
            try:
                d = json.loads(p.read_text("utf-8"))
                if d["v"] != 1:
                    d = None
            except FileNotFoundError:
                pass
            except (ValueError, KeyError, TypeError):
                p.replace(p.with_suffix(".damaged-%d" % time.time()))
            self._game, self._data = game, d or {"v": 1, "forts": [], "realms": [], "looks": {}, "days": [], "snaps": {}, "broken": []}
        return self._data

    def _file(self, game):
        return self.dir / ("".join(c for c in str(game) if c.isalnum())[:64] + ".json")

    def _write(self, have):
        """Save the record, without the days that were undone and can no longer be opened either."""
        d = self._data
        keep = {id(e) for e in chain(d["days"])}
        d["days"] = sorted((e for e in d["days"] if id(e) in keep or (e["file"] and (have is None or e["file"] in have))), key=lambda e: e["at"])
        files = [e["file"] for e in d["days"] if e["file"]][-SNAPS:]
        d["snaps"] = {f: s for f, s in d["snaps"].items() if f in files}
        self.dir.mkdir(parents=True, exist_ok=True)
        p = self._file(self._game)
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")), "utf-8")
        os.replace(tmp, p)

    @staticmethod
    def _owners(d, forts):
        """Who holds each town and castle, as one character per place."""
        for sid in forts:
            if sid not in d["forts"]:
                d["forts"].append(sid)
        for sid in forts.values():
            if sid and sid not in d["realms"]:
                d["realms"].append(sid)
        return "".join(chr(49 + d["realms"].index(forts[f])) if forts.get(f) else "0" for f in d["forts"])

    def add(self, game, w, key, at, have=None):
        """Remember a save that was read. key: its name and when it was made."""
        e, forts = entry(w, key, at)
        snap = snapshot(w)
        with self.lock:
            d = self._open(game)
            d["days"] = [x for x in d["days"] if x["file"] != key] + [{**e, "own": self._owners(d, forts)}]
            d["snaps"][key] = snap
            d["looks"].update({k["sid"]: [k["name"], k["color"]] for k in w.kingdoms.values()})
            self._write(have)

    def add_live(self, game, data, clan):
        e, forts = live_entry(data, clan)
        with self.lock:
            d = self._open(game)
            d["days"].append({**e, "own": self._owners(d, forts)})
            self._write(None)

    def skip(self, game, key):
        """A save that cannot be read: do not try it again."""
        with self.lock:
            d = self._open(game)
            d["broken"] = (d["broken"] + [key])[-50:]
            self._write(None)

    def known(self, game):
        with self.lock:
            d = self._open(game)
            return {e["file"] for e in d["days"] if e["file"]} | set(d["broken"])

    def view(self, game, key, since=None):
        """The days that led to the save `key`, and what changed between it and the one before. since: also live days from then on."""
        with self.lock:
            d = self._open(game)
            now = next(e for e in d["days"] if e["file"] == key)
            days = chain(e for e in d["days"] if e["at"] <= now["at"] or (since and not e["file"] and e["at"] >= since))
            old = [e for e in chain(e for e in d["days"] if e["file"] and e["at"] <= now["at"]) if e is not now and e["file"] in d["snaps"]]
            was = old[-1] if old else None
            return {"days": [{**{k: v for k, v in e.items() if k not in ("at", "file")}, "live": not e["file"], "date": date(e["day"] * TICKS_PER_DAY)} for e in days],
                    "forts": d["forts"], "realms": [[s, *d["looks"].get(s, [s, "#8b8f98"])] for s in d["realms"]],
                    "last": was and {"date": date(was["day"] * TICKS_PER_DAY), "days": now["day"] - was["day"], "values": [[k, was[k], now[k]] for k in VALUES],
                                     "rows": changes(d["snaps"][was["file"]], d["snaps"][key])}}
