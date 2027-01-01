"""What the smithy can do for the player right now: materials, smiths, experience and quality odds.

The rules are the game's own (DefaultSmithingModel, DefaultCharacterDevelopmentModel, CraftingCampaignBehavior in v1.5).
"""
import math

from .optimizer import difficulty, optimize

MATERIALS = ("IronOre", "Iron1", "Iron2", "Iron3", "Iron4", "Iron5", "Iron6", "Wood", "Charcoal")
ITEMS = dict(zip(("iron", "ironIngot1", "ironIngot2", "ironIngot3", "ironIngot4", "ironIngot5", "ironIngot6", "hardwood", "charcoal"), MATERIALS))
EASIEST = 50           # no weapon is easier than this: 50 for each tier of its parts
TIRED = 10             # with this much stamina or less a smith stops
XP = 0.02              # of the weapon's value, for forging and for smelting alike


def learning(skill, focus, attribute):
    """How much of the experience reaches the skill, and the level where learning slows down."""
    limit = max(0, (attribute - 1) * 10) + focus * 30
    over = -1 - 0.1 * (skill - limit) if skill > limit else 0
    return max(0.0, 1.25 * (1 + 0.4 * attribute + focus + over)), limit


def xp(value):
    return round(XP * value)


def needs(parts):
    """The materials of one weapon, and the charcoal every weapon takes."""
    out = {"Charcoal": 1}
    for p in parts:
        for m, n in p["materials"].items():
            if n:
                out[m] = out.get(m, 0) + n
    return out


def smelted(materials):
    """What smelting gives back: one unit of the best metal comes out a grade lower, and a charcoal is burnt."""
    out = {m: n for m, n in materials.items() if n and m != "Charcoal"}
    for k in (6, 5, 4, 3, 2):
        if out.get("Iron%d" % k, 0) > 0:
            out["Iron%d" % k] -= 1
            out["Iron%d" % (k - 1)] = out.get("Iron%d" % (k - 1), 0) + 1
            break
    return {m: n for m, n in out.items() if n}


def odds(skill, hard, tier, perks=()):
    """Chance of each quality: poor, inferior, common, fine, masterwork, legendary. tier: the average of the parts."""
    spare = max(-300, min(300, skill - hard))
    s = lambda at: 1 / (1 + math.exp(-0.018 * (spare - at)))
    p = [0.36 * (1 - s(-70)), 0.45 * (1 - s(-55)), s(25), 0.36 * s(40), 0.27 * s(70), 0.18 * s(115)]
    p = [x / sum(p) for x in p]
    fine, master, legend = ("Crafting%sSmith" % k in perks for k in ("Experienced", "Master", "Legendary"))
    for has, to, by, keep in ((fine, 3, 0.1, {4, 5}), (master, 4, 0.075, {5} | ({3} if fine else set())),
                              (legend, 5, 0.05 + max(0, skill - 275) / 5 * 0.01, ({3} if fine else set()) | ({4} if master else set()))):
        if not has:
            continue
        less, debt = by / (6 - len(keep) - 1), 0.0
        for k in range(6):
            if k == to:
                p[k] += by
            elif k not in keep:
                left = p[k] - (less + debt)
                p[k], debt = (left, 0.0) if left >= 0 else (0.0, -left)
        p = [x / sum(p) for x in p]
    best = 5 if tier >= 4.5 else 4 if tier >= 3.5 else 3   # weapons of simple parts never turn out better than this
    p[best] += sum(p[best + 1:])
    return p[:best + 1] + [0.0] * (5 - best)


def times(stamina, cost, most):
    """How many pieces of work in a row before the smith is tired."""
    n = 0
    while n < most and stamina > TIRED:
        stamina -= cost
        n += 1
    return n


class Smithy:
    def __init__(self, engine, static, world):
        self.engine, self.static, self.world = engine, static, world
        self.parts = {p["id"]: p for p in static["pieces"]}
        self.attribute = next((s["attribute"] for s in static["skills"] if s["id"] == "Crafting"), "endurance")
        state = world.smithy()
        self.smiths = [self._smith(s) for s in state["smiths"]]
        self.bags = state["party"], state["stash"]

    def _smith(self, s):
        rate, limit = learning(s["skill"], s["focus"], s["attributes"].get(self.attribute, 0))
        most = 100 + round(s["skill"] * 0.5)
        return {"id": s["id"], "name": s["name"], "skill": s["skill"], "focus": s["focus"], "perks": s["perks"], "limit": limit,
                "rate": round(rate * s["bonus"], 3), "stamina": most if s["stamina"] is None else s["stamina"], "stamina_max": most}

    def pick(self, smith, stash):
        who = next((s for s in self.smiths if s["id"] == smith), self.smiths[0])
        rows = {}
        for bag in self.bags if stash else self.bags[:1]:
            for r in bag:
                k = (r["id"], r["modifier"])
                rows[k] = dict(r, count=r["count"] + rows.get(k, {"count": 0})["count"])
        have = dict.fromkeys(MATERIALS, 0)
        for r in rows.values():
            if r["id"] in ITEMS:
                have[ITEMS[r["id"]]] += r["count"]
        return who, have, list(rows.values())

    def view(self, smith=None, stash=False):
        """The smiths, the materials, and the weapons that can be smelted."""
        who, have, rows = self.pick(smith, stash)
        cost = 5 if "CraftingPracticalSmelter" in who["perks"] else 10
        weapons = []
        for r in rows:
            made = self.world.crafted.get(r["id"])
            w = self.engine.weapon(r["id"], made)
            if w is None:
                continue
            n = xp(w["value"])
            weapons.append({**r, "name": r["name"], "value": w["value"], "template": w["template"], "xp": n, "gain": round(n * who["rate"], 1),
                            "gives": smelted(w["materials"]), "stamina": cost})
        return {"smiths": [{k: v for k, v in s.items() if k != "perks"} for s in self.smiths], "smith": who["id"], "have": have,
                "stash": bool(self.bags[1]), "weapons": weapons, "smelts": times(who["stamina"], cost, sum(r["count"] for r in weapons))}

    def make(self, smith=None, stash=False, above=False, cancelled=lambda: False):
        """The weapons worth the most experience, of every type, from the materials at hand."""
        who, have, _ = self.pick(smith, stash)
        cap = None if above else max(EASIEST, who["skill"])
        rows = []
        for t in self.static["templates"]:
            if cancelled():
                break
            try:
                r = optimize(self.engine, self.static["pieces"], self.static["templates"], {
                    "template": t["id"], "goals": {"value": 1}, "count": 8, "have": have, "max_difficulty": cap,
                    "unlocked": self.world.unlocked.get(t["id"], [])}, cancelled, 1.5)
            except ValueError:      # no part of some kind can be made from these materials
                continue
            rows += [self.about(t["id"], x, who, have) for x in r["results"]]
        rows.sort(key=lambda r: -r["xp"])
        return {"rows": rows, "level": cap}

    def about(self, template, x, who, have):
        parts = [self.parts[p] for p, _ in x["design"] if p]
        need, hard, s = needs(parts), difficulty(parts), x["stats"]
        cost = 10 + 5 * tier_step(s["tier"])
        if "CraftingPracticalSmith" in who["perks"]:
            cost = int(cost * 0.5)
        most = min(have[m] // n for m, n in need.items() if m != "Charcoal")
        p = odds(who["skill"], hard, sum(q["tier"] for q in parts) / len(parts), who["perks"])
        n = xp(s["value"])
        return {"template": template, "design": x["design"], "stats": s, "needs": need, "difficulty": hard, "count": most, "stamina": cost,
                "row": times(who["stamina"], cost, most), "xp": n, "gain": round(n * who["rate"], 1),
                "worse": round(p[0] + p[1], 3), "better": round(sum(p[3:]), 3)}


def tier_step(tierf):
    """The game's whole tier number (0 for tier 1) from its exact one."""
    return max(-1, min(5, round(tierf) - 1))
