"""Searches part and size combinations for the best weapon under the user's goals."""
import heapq
import random
import time

GOALS = {  # stat -> value that counts as 1.0 when goals are combined
    "swing_damage": 120, "thrust_damage": 80, "swing_speed": 100, "thrust_speed": 100,
    "length": 150, "handling": 100, "value": 60000, "tier": 6, "missile_speed": 60, "stack": 8}
SIZES = (90, 95, 100, 105, 110)
SLOTS = ("Blade", "Guard", "Handle", "Pommel")


WEIGHT = {"Blade": 100, "Guard": 20, "Handle": 60, "Pommel": 20}


def difficulty(parts):
    """How hard a weapon is to make, by the game's own rule. parts: the catalog rows of the pieces used."""
    used = [p for p in parts if not p["empty"]]
    total = sum(WEIGHT[p["slot"]] for p in used)
    return round(sum(WEIGHT[p["slot"]] * p["tier"] * 50 for p in used) / total) if total else 0


def optimize(engine, pieces, templates, req, cancelled=lambda: False, budget=25.0):
    """req: template, goals {stat: weight}, limits {stat: [min, max]}, max_tier, unlocked [ids]|None,
    locked {slot: piece}, resize bool, count int, have {material: amount}|None (charcoal is not looked at),
    max_difficulty int|None."""
    tpl = next((t for t in templates if t["id"] == req.get("template")), None)
    if tpl is None:
        raise ValueError("Pick a weapon type first")
    goals = {k: float(v) for k, v in (req.get("goals") or {}).items() if k in GOALS and float(v) > 0}
    if not goals:
        raise ValueError("Pick at least one goal")
    limits = [(k, lo, hi) for k, (lo, hi) in (req.get("limits") or {}).items()
              if (k in GOALS or k == "weight") and (lo is not None or hi is not None)]
    unlocked = set(req["unlocked"]) if req.get("unlocked") is not None else None
    locked = req.get("locked") or {}
    max_tier = int(req.get("max_tier") or 6)
    count = max(1, min(50, int(req.get("count") or 12)))
    allowed = set(tpl["pieces"])
    have, hardest = req.get("have"), req.get("max_difficulty")
    part = {p["id"]: p for p in pieces if p["id"] in allowed}
    short = lambda need: sum(max(0, n - have.get(m, 0)) for m, n in need.items()) if have is not None else 0
    pool = []
    for slot in SLOTS:
        if slot not in tpl["slots"]:
            pool.append([None])
            continue
        c = [p["id"] for p in pieces if p["id"] in allowed and p["slot"] == slot and p["tier"] <= max_tier
             and (unlocked is None or p["given"] or p["id"] in unlocked) and not short(p["materials"])]
        if locked.get(slot):
            c = [locked[slot]] if locked[slot] in allowed else []
        if not c:
            raise ValueError("No %s parts match these filters" % slot.lower())
        pool.append(c)

    def beyond(design):
        """How far the parts are from what the materials and the smith's skill allow. 0: fine."""
        used = [part[p] for p, _ in design if p]
        need = {}
        for p in used:
            for m, n in p["materials"].items():
                need[m] = need.get(m, 0) + n
        hard = difficulty(used) if hardest else 0
        return short(need) + max(0, hard - (hardest or 0)) / 10

    held = have is not None or bool(hardest)
    seen = {}
    start = time.monotonic()

    def score(design):
        key = tuple(design)
        if key in seen:
            return seen[key][0]
        far = beyond(design) if held else 0
        q = None if far else engine.quick(tpl["id"], design)
        if far:
            v = -1e6 - far
        elif q is None:
            v = float("-inf")
        else:
            v = sum(w * q[k] / GOALS[k] for k, w in goals.items())
            for k, lo, hi in limits:
                scale = GOALS.get(k, 3)
                miss = max(0, (lo - q[k]) if lo is not None else 0, (q[k] - hi) if hi is not None else 0)
                if miss:
                    v -= 50 + 100 * miss / scale
        seen[key] = (v, q)
        return v

    def climb(blade, best):
        """Improve one slot at a time until nothing helps."""
        cur = list(best)
        cur[0] = (blade, 100)
        val = score(cur)
        for _ in range(4):
            before = val
            for slot in (2, 1, 3):
                for pid in pool[slot]:
                    trial = list(cur)
                    trial[slot] = (pid, cur[slot][1] if pid else 100)
                    v = score(trial)
                    if v > val:
                        val, cur = v, trial
            if req.get("resize", True):
                for slot in range(4):
                    if cur[slot][0]:
                        for size in SIZES:
                            trial = list(cur)
                            trial[slot] = (cur[slot][0], size)
                            v = score(trial)
                            if v > val:
                                val, cur = v, trial
            if val <= before:
                break
        if req.get("resize", True) and val > float("-inf"):  # settle on exact sizes
            for slot in range(4):
                pid, size = cur[slot]
                if pid:
                    for d in (-4, -3, -2, -1, 1, 2, 3, 4):
                        if 90 <= size + d <= 110:
                            trial = list(cur)
                            trial[slot] = (pid, size + d)
                            v = score(trial)
                            if v > val:
                                val, cur = v, trial
        return cur

    with engine.lock:
        engine._use_culture()
        base = [(c[0], 100) for c in pool]
        done = 0
        for blade in pool[0]:
            if cancelled() or time.monotonic() - start > budget:
                break
            climb(blade, base)
            done += 1
        # Part choices interact, so retry the leading blades from random starting points.
        rng = random.Random(7)
        top = {}
        for k, (v, _) in seen.items():
            top[k[0][0]] = max(v, top.get(k[0][0], float("-inf")))
        for blade in sorted(top, key=top.get, reverse=True)[:40 if held else 8]:
            for _ in range(20 if held else 5):
                if cancelled() or time.monotonic() - start > budget:
                    break
                climb(blade, [(rng.choice(c), rng.choice(SIZES) if held and req.get("resize", True) else 100) for c in pool])

    # Best designs, at most two per blade so the list shows real alternatives.
    ok = [(v, k) for k, (v, q) in seen.items() if q is not None and all(
        (lo is None or q[s] >= lo) and (hi is None or q[s] <= hi) for s, lo, hi in limits)]
    out, per_blade, combos = [], {}, set()
    cap = count if len(pool[0]) == 1 else 2
    for v, k in heapq.nlargest(min(len(ok), 20000), ok):
        parts = tuple(p for p, _ in k)
        if parts in combos or per_blade.get(parts[0], 0) >= cap:
            continue
        combos.add(parts)
        per_blade[parts[0]] = per_blade.get(parts[0], 0) + 1
        out.append({"score": round(v, 3), "design": [list(x) for x in k], "stats": seen[k][1]})
        if len(out) >= count:
            break
    return {"template": tpl["id"], "results": out, "tested": len(seen), "blades": done, "of": len(pool[0]),
            "seconds": round(time.monotonic() - start, 1)}
