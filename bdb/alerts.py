"""What needs the player's attention, and what just happened. Both come from comparing plain pictures of the campaign,
made from a save or from the live link."""
import threading

from .world import TICKS_PER_DAY, date

GROUPS = (
    ("War and sieges", (("siege", "One of my fiefs is under siege"), ("raid", "One of my villages is raided"), ("realm_siege", "A town or castle of my kingdom is under siege"),
                        ("war", "War is declared on my kingdom"), ("peace", "A war of my kingdom ends"), ("realm_land", "My kingdom wins or loses a town or castle"))),
    ("My fiefs", (("land", "I win or lose a fief"), ("loyalty", "Loyalty of a fief falls below 30"), ("hunger", "A fief runs out of food"))),
    ("My people", (("captured", "Someone of my clan is taken prisoner"), ("freed", "Someone of my clan is free again"), ("died", "Someone of my clan dies"), ("joined", "Someone is born or joins my clan"))),
    ("Money and supplies", (("food", "My party has food for less than 3 days"), ("gold", "I have less than 1,000 gold"), ("shop", "A workshop stands idle or runs out of cash"))),
)
KINDS = {k for _, rows in GROUPS for k, _ in rows}
QUIET_DAYS = 3   # the same thing is not told again within this many in-game days


def from_save(w, shops):
    """shops: workshop type -> name."""
    m, sid = w.summary(), lambda table, i: table.get(i, {}).get("sid")
    home = w.kingdoms.get(m["kingdom"])
    towns = [s for s in w.settlements.values() if s["type"] in ("Town", "Castle")]
    return {"day": w.now / TICKS_PER_DAY, "gold": m["gold"], "food": m["food"], "troops": (w.parties.get(m["party"]) or {}).get("troops"),
            "clan": sid(w.clans, m["clan"]), "me": w.heroes[w.main]["sid"], "realm": home and home["sid"], "wars": {sid(w.kingdoms, r["with"]) for r in home["wars"]} - {None} if home else None,
            "forts": {s["sid"]: (s["name"], sid(w.clans, s["clan"]), sid(w.kingdoms, s["kingdom"]), s["loyalty"], s["food"], s["besieged"]) for s in towns},
            "raids": {s["sid"]: s["name"] for s in w.settlements.values() if s["type"] == "Village" and s["clan"] == m["clan"] and s["state"] == "BeingRaided"},
            "people": {h["sid"]: (h["name"], "Dead" if h["dead"] else h["state"]) for h in w.heroes.values() if h["clan"] == m["clan"] and h["id"] != w.main},
            "shops": {(sid(w.settlements, s["settlement"]), s["tag"]): (shops.get(s["type"], "workshop"), s["idle_days"], s["capital"]) for s in m["workshops"]}}


def from_live(d, was, shops):
    """was: the picture before, for what the live link does not send."""
    p, realms = d["player"], {c[0]: c[1] for c in d["clans"]}
    clan = was["clan"]
    people = {h[0]: (h[9], h[1]) for h in d["heroes"] if h[2] == clan and h[0] != was["me"]}
    alive = {h[0] for h in d["heroes"]}
    for sid, (name, state) in was["people"].items():   # everyone alive is listed, except those who are not in the world yet
        if sid not in people and sid not in alive:
            people[sid] = (name, state if state in ("Disabled", "NotSpawned") or len(alive) < 100 else "Dead")
    return {"day": d["days"], "gold": p["gold"], "food": p["food"], "troops": p["troops"], "clan": clan, "realm": realms.get(clan), "me": was["me"],
            "wars": set(d["wars"]) if "wars" in d else was["wars"],
            "forts": {s[0]: (s[7], s[1], realms.get(s[1]), s[3], s[5], bool(s[6])) for s in d["settlements"]},
            "raids": dict(d["raids"]) if "raids" in d else was["raids"], "people": people,
            "shops": {(s[0], s[1]): (shops.get(s[2], "workshop"), s[4], s[3]) for s in d["workshops"]}}


def needs(s, old=()):
    """Everything that is wrong right now. old: what was wrong before; that only counts as solved once it is clearly better."""
    out = []

    def add(kind, where, sid, name, text, urgent=False):
        out.append({"id": "%s:%s" % (kind, sid), "kind": kind, "who": [where, sid, name], "text": text, "urgent": urgent})
    worse = lambda kind, sid, v, low, high: v is not None and v < (high if "%s:%s" % (kind, sid) in old else low)
    mine = {k: f for k, f in s["forts"].items() if f[1] == s["clan"]}
    for sid, f in mine.items():
        if f[5]:
            add("siege", "settlement", sid, f[0], "is under siege", True)
    for sid, name in s["raids"].items():
        add("raid", "settlement", sid, name, "is being raided", True)
    for sid, (name, state) in s["people"].items():
        if state == "Prisoner":
            add("captured", "hero", sid, name, "is held prisoner", True)
    eats = (s["troops"] or 0) / 20   # a day, as in the game
    if eats and worse("food", "party", s["food"] / eats, 3, 5):
        days = int(s["food"] / eats)
        add("food", "page", "party", "Your party", "has food for %s" % ("about %d day%s" % (days, "" if days == 1 else "s") if days else "less than a day"))
    for sid, f in mine.items():
        if worse("loyalty", sid, f[3], 30, 33):
            add("loyalty", "settlement", sid, f[0], "has only %d loyalty" % f[3])
        if worse("hunger", sid, f[4], 1, 10):
            add("hunger", "settlement", sid, f[0], "has run out of food")
    if worse("gold", "economy", s["gold"], 1000, 1500):
        add("gold", "page", "economy", "You", "have only {:,} gold".format(s["gold"]))
    for (town, tag), (name, idle, cash) in s["shops"].items():
        where, key = s["forts"].get(town, ("a town",))[0], "%s|%s" % (town, tag)
        if idle is not None and idle >= 2:
            add("shop", "shop", key, "%s in %s" % (name, where), "has stood idle for %d days" % idle)
        elif worse("shop", key, cash, 5000, 6000):
            add("shop", "shop", key, "%s in %s" % (name, where), "is almost out of cash")
    for sid, f in s["forts"].items():
        if f[5] and s["realm"] and f[2] == s["realm"] and f[1] != s["clan"]:
            add("realm_siege", "settlement", sid, f[0], "of your kingdom is under siege")
    return out


def happened(a, b, names):
    """What changed from one picture to the next, besides new needs. names: kingdom -> name."""
    out = []

    def add(kind, where, sid, name, text, urgent=False):
        out.append({"id": "%s:%s:%s" % (kind, sid, text), "kind": kind, "who": [where, sid, name], "text": text, "urgent": urgent})
    who = lambda s: names.get(s, "another kingdom")
    for sid, f in b["forts"].items():
        was = a["forts"].get(sid)
        if not was or was[1] == f[1] and was[2] == f[2]:
            continue
        if f[1] == b["clan"] and was[1] != a["clan"]:
            add("land", "settlement", sid, f[0], "is yours now")
        elif was[1] == a["clan"] and f[1] != b["clan"]:
            add("land", "settlement", sid, f[0], "was lost to %s" % who(f[2]), True)
        elif b["realm"] and a["realm"] == b["realm"] and was[2] != f[2] and b["realm"] in (was[2], f[2]):
            add("realm_land", "settlement", sid, f[0], "was won by your kingdom" if f[2] == b["realm"] else "was lost to %s" % who(f[2]))
    if a["realm"] == b["realm"] and a["wars"] is not None and b["wars"] is not None:
        for s in sorted(b["wars"] - a["wars"]):
            add("war", "kingdom", s, who(s), "is now at war with you")
        for s in sorted(a["wars"] - b["wars"]):
            add("peace", "kingdom", s, who(s), "is no longer at war with you")
    for sid, (name, state) in b["people"].items():
        was = a["people"].get(sid)
        if was is None:
            if state != "Dead":
                add("joined", "hero", sid, name, "is new in your clan")
        elif state == "Dead" != was[1]:
            add("died", "hero", sid, name, "has died", True)
        elif was[1] == "Prisoner" != state:
            add("freed", "hero", sid, name, "is free again")
    return out


class Alerts:
    def __init__(self):
        self.lock = threading.Lock()
        self.now = None
        self.list, self.recent, self._told = [], [], {}

    def look(self, game, s, names, tell):
        """Take in a new picture. Returns what should be told, each thing once, and whether the list changed.
        Nothing is told for the first picture, or after the player went back to an older save."""
        with self.lock:
            a, same = self.now, self.now is not None and self.now[0] == game
            if not same:
                self.recent, self._told = [], {}
            back = same and s["day"] < a[1]["day"]
            if back and tell and s["day"] > a[1]["day"] - 1:
                return [], False   # a save that is read a moment later than the live values: they know better
            if back:
                self.recent, self._told = [r for r in self.recent if r["day"] <= s["day"]], {}
            old = {n["id"] for n in self.list} if same and not back else set()
            self.now, rows = (game, s), needs(s, old)
            changed, self.list = rows != self.list, rows
            if not same or back or not tell:
                return [], True
            new = []
            for r in [n for n in rows if n["id"] not in old] + happened(a[1], s, names):
                last = self._told.get(r["id"])
                if last is None or s["day"] - last >= QUIET_DAYS:
                    new.append({**r, "day": s["day"], "date": date(s["day"] * TICKS_PER_DAY)})
                    self._told[r["id"]] = s["day"]
            new.sort(key=lambda r: not r["urgent"])
            self.recent = (new + self.recent)[:30]
            return new, changed or bool(new)

    def view(self):
        with self.lock:
            return {"list": self.list, "recent": self.recent}
