"""Plans a trading trip through a few towns.

Prices follow the game's own model (DefaultTradeItemPriceFactorModel): every piece bought makes the next one dearer, every
piece sold makes the next one cheaper. Loads, skills and perks count as in the game; distances are its own road distances.
"""
import heapq
import math
import struct

MARGIN = 0.1        # a piece has to earn at least this share of its price, because prices move while travelling
LOT = 5             # goods are looked at in lots of this many
SPEED = 5.0         # map units an hour, when the party's real speed is not known
ROUTES = 8          # how many routes are offered
LONGEST = 10        # days; prices further ahead than this are anyone's guess
BEAM = 150          # how many unfinished routes are kept while searching
TRIED = 60          # how many finished routes are worked out in full
NOT_GOODS = {"trash", "stolen_goods"}
FOREMAN = {"pottery", "tools", "jewelry", "cotton"}
RAPID = {"clay", "iron", "silver", "cotton"}


def roads(path):
    """The game's table of land distances: {(settlement, settlement): distance}."""
    b = path.read_bytes()
    at = 8                                  # two checksums of the map
    out = {}

    def text():
        nonlocal at
        n = shift = 0
        while True:
            c = b[at]
            at += 1
            n |= (c & 127) << shift
            shift += 7
            if c < 128:
                break
        at += n
        return b[at - n:at].decode("utf-8")

    count, = struct.unpack_from("<i", b, at)
    at += 4
    for _ in range(count):
        a, port = text(), b[at]
        n, = struct.unpack_from("<i", b, at + 1)
        at += 5
        for _ in range(n):
            c, port2 = text(), b[at]
            d, = struct.unpack_from("<f", b, at + 1)
            at += 5
            if not port and not port2 and a.startswith("town") and c.startswith("town"):
                out[a, c] = out[c, a] = d
    return out


def factor(value, supply, demand, animal=False):
    f = (demand / (0.1 * supply + 0.04 * value + 2)) ** (0.3 if animal else 0.6)
    return max(0.1, min(10.0, f))


class Trader:
    """The player's party as a trader: what it can carry and how close to the market price it deals."""
    def __init__(self, world, static, bonus):
        main = next(p for p in world.parties.values() if p["main"])
        party = world.party(main["id"])
        me = world.hero(world.main)
        items = {i["id"]: i for i in static["items"]}
        self.at, self.kingdom, self.gold = (main["x"], main["y"]), me["kingdom"], me["gold"]
        self.sid = world.settlements[main["in"]]["sid"] if main["in"] in world.settlements else None
        self.bag, perks = party["items"], set(me["perks"])
        has = lambda perk, k=0: bonus(perk)[k] if perk in perks else 0.0
        self.deal = 1 / (1 + 0.002 * (me["skills"].get("Trade") or 0))
        self.home = has("ScoutingRumourNetwork")
        self.perk = {"sell": has("TradeWholeSeller"), "sell_food": has("TradeGranaryAccountant"), "sell_made": has("TradeTradeyardForeman"),
                     "buy_food": has("TradeInsurancePlans", 1), "buy_raw": has("TradeRapidDevelopment", 1)}
        self.feat = -0.1 if me["culture"] == "aserai" else 0.0
        mounts = packs = weight = 0
        for r in self.bag:
            i = items.get(r["id"])
            if i and i["type"] in ("Horse", "Animal"):
                if i.get("carries") and not r["modifier"]:
                    packs += r["count"]
                elif i.get("ridden") and not r["modifier"]:
                    mounts += r["count"]
            else:
                weight += r["count"] * (i["weight"] if i else 2)
        men = main["troops"] - main["wounded"]
        men += round(men * has("StewardArenicosHorses"))
        if "StewardForcedLabor" in perks:
            men += sum(r["count"] - r["wounded"] for r in party["prisoners"])
        pack = packs * 100 * (1 + has("ScoutingBeastWhisperer", 1) + has("RidingDeeperSacks") + has("StewardArenicosMules"))
        self.capacity = round((10 + men * 20 + mounts * 20 + pack) * (1 + has("TradeCaravanMaster")))
        self.load = round(weight)

    def penalty(self, good, town, selling):
        k = 1 + self.feat + (self.home if town["kingdom"] == self.kingdom and self.kingdom is not None else 0)
        if selling:
            k += self.perk["sell"] + (self.perk["sell_food"] if good["food"] else 0) + (self.perk["sell_made"] if good["category"] in FOREMAN else 0)
        else:
            k += (self.perk["buy_food"] if good["food"] else 0) + (self.perk["buy_raw"] if good["category"] in RAPID else 0)
        return 0.06 * self.deal * max(0.0, k)


class Planner:
    def __init__(self, world, static, bonus, distances, speed=None, gold=None):
        self.me = Trader(world, static, bonus)
        self.speed, self.far = (speed or SPEED) * 24, distances
        self.gold = self.me.gold if gold is None else max(0, min(gold, self.me.gold))
        self.room = max(0, self.me.capacity - self.me.load)
        self.goods = {i["id"]: i for i in static["items"] if i["type"] == "Goods" and i["value"] > 0 and i["id"] not in NOT_GOODS and i.get("category") not in (None, "unassigned")}
        foes = set(next((k["wars"] for k in world.kingdoms.values() if k["id"] == self.me.kingdom), None) or ())
        self.towns = [t for t in world.settlements.values() if t["type"] == "Town" and t["x"] is not None and world.trade.get(t["id"])
                      and t["kingdom"] not in foes and not t["besieged"] and not t["rebellious"]]
        self.skipped = sum(t["type"] == "Town" for t in world.settlements.values()) - len(self.towns)
        self.market = {t["id"]: {c: list(v) for c, v in world.trade[t["id"]].items()} for t in self.towns}
        self.stock = {t["id"]: {g: n for g, n in world.stock(t["id"]).items() if g in self.goods} for t in self.towns}
        self.fee = {(t["id"], g, s): self.me.penalty(i, t, s) for t in self.towns for g, i in self.goods.items() for s in (False, True)}

    # --- prices ----------------------------------------------------------------
    def price(self, market, town, good, selling):
        m = market[town].get(self.goods[good]["category"])
        if m is None:
            return None
        fee, value = 1 + self.fee[town, good, selling], self.goods[good]["value"]
        f = factor(m[0] + value if selling else m[0], m[1], m[2])      # a piece sold is paid as if it already lay in the store
        return max(1, math.floor(value * f / fee) if selling else math.ceil(value * f * fee))

    def lot(self, market, town, good, n, selling):
        """What n pieces cost or bring together, one after the other. The market is left as it was."""
        m = market[town].get(self.goods[good]["category"])
        if m is None:
            return None
        was, value, total = m[0], self.goods[good]["value"], 0
        for _ in range(n):
            total += self.price(market, town, good, selling)
            m[0] += value if selling else -value
        m[0] = was
        return total

    # --- distances ---------------------------------------------------------------
    def days(self, a, b):
        d = self.far.get((a["sid"], b["sid"]))
        return (d if d is not None else 1.25 * math.hypot(a["x"] - b["x"], a["y"] - b["y"])) / self.speed

    def first(self):
        """Days from where the party is to each town."""
        x, y = self.me.at
        near = sorted((math.hypot(t["x"] - x, t["y"] - y), t["sid"], t) for t in self.towns)[:3]
        return {t["id"]: 0.0 if t["sid"] == self.me.sid else min(d / self.speed + (self.days(n, t) if n is not t else 0) for d, _, n in near) for t in self.towns}

    # --- search -------------------------------------------------------------------
    def _pairs(self):
        """A quick guess of what a full load earns between every two towns."""
        ask, bid = {}, {}
        for t in self.towns:
            i = t["id"]
            for g, good in self.goods.items():
                m = self.market[i].get(good["category"])
                if m is None:
                    continue
                v, s, d = m
                n = min(40, self.stock[i].get(g, 0) // LOT)
                buy, sell = 1 + self.fee[i, g, False], 1 + self.fee[i, g, True]
                mid = [(k * LOT + LOT / 2) * good["value"] for k in range(40)]
                ask[i, g] = [good["value"] * factor(max(0, v - x), s, d) * buy for x in mid[:n]]
                bid[i, g] = [good["value"] * factor(v + good["value"] + x, s, d) / sell for x in mid]
        out = {}
        for a in self.towns:
            sold = [(g, ask[a["id"], g]) for g in self.goods if ask.get((a["id"], g))]
            for b in self.towns:
                if a is b:
                    continue
                lots = []
                for g, cost in sold:
                    w = self.goods[g]["weight"]
                    for c, p in zip(cost, bid.get((b["id"], g), ())):
                        if p - c < MARGIN * c:
                            break
                        lots.append(((p - c) / w, p - c, c, w))
                lots.sort(reverse=True)
                room, gold, purse, gain = self.room, self.gold, b["gold"], 0
                for _, win, c, w in lots:
                    if w * LOT <= room and c * LOT <= gold and (c + win) * LOT <= purse:
                        room, gold, purse, gain = room - w * LOT, gold - c * LOT, purse - (c + win) * LOT, gain + win * LOT
                out[a["id"], b["id"]] = gain
        return out

    def work_out(self, route, way):
        """Fill the bags for this route, best lots first. way: what counts as best."""
        ids = [t["id"] for t in route]
        market = {i: {c: list(v) for c, v in self.market[i].items()} for i in ids}
        stock = {i: dict(self.stock[i]) for i in ids}
        room = [self.room] * (len(ids) - 1)
        spent, earned, deals = [0] * len(ids), [0] * len(ids), {}

        def offer(g, i, j, n):
            if stock[ids[i]].get(g, 0) < n:
                return None
            cost, gain = self.lot(market, ids[i], g, n, False), self.lot(market, ids[j], g, n, True)
            return None if cost is None or gain is None or gain - cost < MARGIN * cost else (cost, gain)

        def rank(g, i, j, n, cost, gain):
            return (gain - cost) / (1 if way == "profit" else self.goods[g]["weight"] * n * (j - i) if way == "room" else cost)

        heap = []
        for g in self.goods:
            for i in range(len(ids) - 1):
                for j in range(i + 1, len(ids)):
                    n = min(LOT, stock[ids[i]].get(g, 0))
                    o = offer(g, i, j, n) if n else None
                    if o:
                        heapq.heappush(heap, (-rank(g, i, j, n, *o), g, i, j, n))
        while heap:
            r, g, i, j, n = heapq.heappop(heap)
            o = offer(g, i, j, n)
            if o is None:
                if n > 1:
                    o = offer(g, i, j, 1)
                    if o:
                        heapq.heappush(heap, (-rank(g, i, j, 1, *o), g, i, j, 1))
                continue
            now = -rank(g, i, j, n, *o)
            if heap and now > heap[0][0] + 1e-9 and now > r + 1e-9:     # got worse since it was listed
                heapq.heappush(heap, (now, g, i, j, n))
                continue
            cost, gain = o
            weight = self.goods[g]["weight"] * n
            fits = all(room[k] >= weight for k in range(i, j)) and earned[j] + gain <= route[j]["gold"]
            purse = self.gold
            for k in range(len(ids)):                                  # never short of gold on the way
                purse += (earned[k] + (gain if k == j else 0)) - (spent[k] + (cost if k == i else 0))
                fits = fits and purse >= 0
            if not fits:
                if n > 1:
                    o = offer(g, i, j, 1)
                    if o:
                        heapq.heappush(heap, (-rank(g, i, j, 1, *o), g, i, j, 1))
                continue
            value, cat = self.goods[g]["value"] * n, self.goods[g]["category"]
            market[ids[i]][cat][0] -= value
            market[ids[j]][cat][0] += value
            stock[ids[i]][g] -= n
            spent[i] += cost
            earned[j] += gain
            for k in range(i, j):
                room[k] -= weight
            d = deals.setdefault((g, i, j), [0, 0, 0])
            d[0], d[1], d[2] = d[0] + n, d[1] + cost, d[2] + gain
            heapq.heappush(heap, (now, g, i, j, n))
        return sum(earned) - sum(spent), deals, room

    def plan(self, stops=None, per="day", cancelled=lambda: False):
        """stops: 3 to 5, or None for whichever pays best. per: day or trip."""
        pairs, first = self._pairs(), self.first()
        longest = stops or 5
        road = {(a["id"], b["id"]): self.days(a, b) for a in self.towns for b in self.towns if a is not b}
        worth = (lambda gain, days: gain / max(days, 0.5)) if per == "day" else (lambda gain, days: gain - days)
        beam, done = [(0, first[t["id"]], (t,)) for t in self.towns], []
        for size in range(2, longest + 1):
            grown = []
            for gain, days, way in beam:
                if cancelled():
                    return {"routes": []}
                last = way[-1]["id"]
                for t in self.towns:
                    win = pairs.get((last, t["id"]), 0)
                    if win > 0 and t not in way and days + road[last, t["id"]] <= LONGEST:
                        grown.append((gain + win, days + road[last, t["id"]], way + (t,)))
            # some of the best on their own, and some of each start, so one rich pair does not crowd out the rest
            grown.sort(key=lambda r: -worth(r[0], r[1]))
            beam, each = [], {}
            for r in grown:
                k = r[2][0]["id"]
                if len(beam) < BEAM // 2 or each.get(k, 0) < 8:
                    beam.append(r)
                    each[k] = each.get(k, 0) + 1
                if len(beam) >= BEAM:
                    break
            if size >= (stops or 3):
                done += beam
        done.sort(key=lambda r: -worth(r[0], r[1]))
        full = []
        for _, days, way in done[:TRIED]:
            if cancelled():
                return {"routes": []}
            gain, deals, room = max((self.work_out(way, k) for k in ("room", "profit", "gold")), key=lambda r: r[0])
            used = {i for g, i, j in deals} | {j for g, i, j in deals}
            if gain > 0 and len(used) == len(way):
                full.append((worth(gain, days), gain, days, way, deals, room))
        full.sort(key=lambda r: -r[0])
        picked, seen = [], {}
        for r in full:
            k = frozenset(t["id"] for t in r[3])
            if any(len(k & s) >= min(len(k), len(s)) for s in seen):     # the same towns again, or a part of them
                continue
            seen[k] = 1
            picked.append(self._tell(r, first, road))
            if len(picked) >= ROUTES:
                break
        return {"routes": picked, "capacity": self.me.capacity, "load": self.me.load, "gold": self.gold, "speed": round(self.speed / 24, 2),
                "towns": len(self.towns), "skipped": self.skipped}

    def _tell(self, r, first, road):
        _, gain, days, way, deals, room = r
        stops, purse = [], self.gold
        for n, t in enumerate(way):
            sell = [{"id": g, "count": d[0], "sum": d[2], "from": way[i]["id"]} for (g, i, j), d in deals.items() if j == n]
            buy = [{"id": g, "count": d[0], "sum": d[1], "to": way[j]["id"]} for (g, i, j), d in deals.items() if i == n]
            purse += sum(x["sum"] for x in sell) - sum(x["sum"] for x in buy)
            stops.append({"town": t["id"], "days": round(first[t["id"]] if n == 0 else road[way[n - 1]["id"], t["id"]], 2), "sell": sorted(sell, key=lambda x: -x["sum"]),
                          "buy": sorted(buy, key=lambda x: -x["sum"]), "gold": purse, "weight": self.room - room[n] if n < len(room) else 0})
        return {"gain": gain, "days": round(days, 2), "stops": stops}
