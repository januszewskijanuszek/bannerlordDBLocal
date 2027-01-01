"""Where the gold comes from and where it goes, from the record the live link keeps of every payment.

Buying is spending. Selling the same goods first takes that spending back, on the day they were bought; only what is left over is income."""
import json
import re
from collections import defaultdict

# group -> (side, name, kinds). The order also decides the colours on the page, so new ones go at the end.
GROUPS = {
    "business": ("in", "Businesses", {"shop": "Workshops", "caravan": "Caravans and parties", "alley": "Alleys"}),
    "realm": ("in", "Fiefs and kingdom", {"tax": "Taxes of my fiefs", "mercenary": "Mercenary pay", "tribute_in": "Tribute received", "realm_in": "Money from the kingdom"}),
    "trade": ("in", "Trading and smithing", {"profit": "Trading profit", "loot": "Loot and own goods sold", "forged": "Forged weapons sold"}),
    "deeds": ("in", "Fighting and quests", {"ransom": "Ransoms and prisoners", "battle": "Battles and raids", "arena_in": "Tournaments and bets won", "quest_in": "Quest rewards", "deal_in": "Deals and gifts received"}),
    "wages": ("out", "Wages", {"w_main": "My party", "w_garrison": "Garrisons", "w_party": "Other clan parties", "w_caravan": "Caravans"}),
    "goods": ("out", "Merchants", {"food": "Food", "good": "Trade goods", "horse": "Horses and livestock", "gear": "Weapons and armour"}),
    "troops": ("out", "Troops", {"recruit": "Recruiting", "upgrade": "Upgrading", "companion": "Hiring companions"}),
    "estate": ("out", "Politics and property", {"tribute_out": "Tribute paid", "realm_out": "Payments to the kingdom", "deal_out": "Deals, bribes and fines", "property": "Workshops, caravans and parties", "project": "Building projects", "ship": "Ships", "quest_out": "Quest costs", "arena_out": "Tournaments and bets lost"}),
    "other_in": ("in", "Other", {"misc_in": "Everything else"}),
    "other_out": ("out", "Other", {"misc_out": "Everything else"}),
}
KEYS = set(GROUPS) | {k for _, _, kinds in GROUPS.values() for k in kinds}
SHOWN = ("own", "group", "other", "off")

# The game's function that moved the gold -> kind when received, kind when paid. The first that fits counts.
CALLERS = [(re.compile(p), a, b) for p, a, b in (
    (r"^PartyScreenLogic|^PartyUpgrader", "ransom", "upgrade"),
    (r"Issue|Quest|Incident|^TutorialPhase|StoryMode", "quest_in", "quest_out"),
    (r"^Recruitment", "misc_in", "recruit"),
    (r"companion_hire|FindCompanion", "misc_in", "companion"),
    (r"^SellPrisoners|RansomOffer|PlayerCaptivity|took_prisoner|[Rr]ansom", "ransom", "deal_out"),
    (r"^Tournament|^ArenaMaster|^BoardGame", "arena_in", "arena_out"),
    (r"^MapEventParty|^RaidEvent|looted|surrender|^SiegeAftermath|Wreckage|force_supplies", "battle", "deal_out"),
    (r"^CraftingCampaign", "forged", "misc_out"),
    (r"^BuildingHelper", "misc_in", "project"),
    (r"Ship", "misc_in", "ship"),
    (r"Workshop|^CaravanConversations|ClanParty|ClanParties|CompanionRoles", "property_in", "property"),
    (r"^VillagerCampaign", "misc_in", "good"),
    (r"Barter|^Alliance|[Bb]ribe|^PayForCrime|escape_lord|^LordConversations|^Execution|Supporter|PrisonBreak", "deal_in", "deal_out"),
)]
DAILY = {  # lines of the game's daily list -> kind when positive, kind when negative
    "settlementIncome": ("tax", "misc_out"), "shopIncomeText": ("shop", "property"), "shopExpenseText": ("misc_in", "property"), "caravanAndPartyIncome": ("caravan", "w_party"),
    "alleyText": ("alley", "misc_out"), "mercenaryText": ("mercenary", "misc_out"), "tributeIncomes": ("tribute_in", "tribute_out"), "tributeExpensesText": ("tribute_in", "tribute_out"),
    "callToWarIncomes": ("realm_in", "realm_out"), "callToWarExpenses": ("realm_in", "realm_out"), "kingdomSupportText": ("realm_in", "realm_out"), "kingdomBudgetText": ("realm_in", "realm_out"),
    "mercenaryExpensesText": ("realm_in", "realm_out"), "debtText": ("realm_in", "realm_out"), "mainPartywageText": ("misc_in", "w_main"),
    "garrisonAndPartyExpenses": ("misc_in", "w_party"), "autoRecruitmentText": ("misc_in", "recruit")}
PARTS = {"settlementIncome": {"fief": "tax"}, "caravanAndPartyIncome": {"caravan": "caravan", "party": "caravan"}, "garrisonAndPartyExpenses": {"garrison": "w_garrison", "party": "w_party", "caravan": "w_caravan"}}


def load(path):
    """The record, oldest first, without what was undone by loading an older save."""
    out = []
    try:
        lines = path.read_text("utf-8").splitlines()
    except OSError:
        return out
    for line in lines:
        try:
            e = json.loads(line)
            e["t"], e["g"], e["k"]
        except (ValueError, KeyError, TypeError):
            continue   # the last line may be half written
        if e["k"] == "start":
            rewind(out, e["t"], e["g"])
            if out:
                e["gap"] = e["g"] - out[-1]["g"]
        out.append(e)
    return out


def rewind(rows, t, gold):
    """Drop what came after a save made at time t with that much gold. Time stands still in towns, so the gold decides there."""
    while rows and rows[-1]["t"] > t + 2e-4:
        rows.pop()
    same = [i for i, e in enumerate(rows) if e["t"] >= t - 2e-4]
    fits = [i for i in same if rows[i]["g"] == gold]
    if fits:   # a trade is written right after its payment, with the same gold
        del rows[fits[-1] + 1:]
    elif same and same[0] and rows[same[0] - 1]["g"] == gold:
        del rows[same[0]:]


class Book:
    """Turns the record into rows: {(day, kind, label, place): amount}."""

    def __init__(self, names):
        self.names = names            # settlement id -> name
        self.rows = defaultdict(float)
        self.flow = defaultdict(int)  # real change of gold by day
        self.gaps = defaultdict(int)
        self.lots = defaultdict(list)   # item -> [count, paid each, row it was booked in]

    def put(self, day, kind, label, place, amount):
        if amount:
            self.rows[day, kind, label, place] += amount

    def either(self, day, kinds, amount, label, place=""):
        """Book an amount under the first kind when it came in, under the second when it went out."""
        kind = kinds[0] if amount > 0 else kinds[1]
        self.put(day, "misc_in" if kind == "property_in" else kind, "Workshops and parties sold" if kind == "property_in" else label, place, abs(amount))

    def gap(self, day, amount):
        if amount:
            self.gaps[day] += amount

    def read(self, entries):
        waiting = None   # the payment of a trade comes just before its goods
        for e in entries:
            day, d, place = int(e["t"]), e.get("d", 0), self.names.get(e.get("at"), "")
            if e["k"] == "start":
                self.gap(day, e.get("gap", 0))
                continue
            self.flow[day] += d
            if waiting and e["k"] != "trade":
                self.either(waiting[0], ("misc_in", "misc_out"), waiting[1], "Trades", waiting[2])
                waiting = None
            if e["k"] == "trade":
                self.trade(day, e, place, waiting[1] if waiting else 0)
                waiting = None
            elif e["k"] == "pay" and "sum" in e:
                self.daily(day, e)
            elif e["k"] == "pay" and any(c.startswith("InventoryLogic.") for c in e["by"][:1]):
                waiting = (day, d, place)
            elif e["k"] == "pay":
                self.either(day, self.kind(e["by"]), d, e.get("who") or place or "Unknown", place)
            else:
                self.either(day, ("misc_in", "misc_out"), d, "Not announced by the game", place)
        if waiting:
            self.either(waiting[0], ("misc_in", "misc_out"), waiting[1], "Trades", waiting[2])

    @staticmethod
    def kind(callers):
        for c in callers:
            for pattern, a, b in CALLERS:
                if pattern.search(c):
                    return a, b
        return "misc_in", "misc_out"

    def daily(self, day, e):
        """The day's wages and income. Lines that name a fief or a party split their total; what does not add up goes to Other."""
        left = e["d"]
        for key, amount in e["sum"]:
            amount = round(amount)
            left -= amount
            kinds = DAILY.get(key, ("misc_in", "misc_out"))
            rest = amount
            if key == "shopIncomeText":
                for town, shop, pay in e["shops"]:
                    self.put(day, "shop", self.names.get(shop, shop), self.names.get(town, town), pay)
                    rest -= pay
            for name, v, tag, sid in e["parts"]:
                kind = PARTS.get(key, {}).get(tag)
                if kind and (v > 0) == (amount > 0):
                    self.put(day, kind, self.names.get(sid, name) if tag in ("fief", "garrison") else name, "", abs(round(v)))
                    rest -= round(v)
            if rest:
                self.either(day, kinds, rest, {"mainPartywageText": "Your party"}.get(key) or ("The rest" if rest != amount else "All" if key in DAILY else key))
        if left:
            self.either(day, ("misc_in", "misc_out"), left, "Rounding and small differences")

    def trade(self, day, e, place, paid):
        buy, sell = ([[i, n, kind, count, total, have] for i, n, kind, count, total, have in e[k]] for k in ("buy", "sell"))
        net = lambda each: sum(r[4] * (r[3] if each else 1) for r in sell) - sum(r[4] * (r[3] if each else 1) for r in buy)
        if net(False) != paid and net(True) == paid:   # the prices were for one piece
            for r in buy + sell:
                r[4] *= r[3]
        off = paid - net(False)
        sold = sum(r[4] for r in sell)
        if off and sold + off > 0:   # the merchant could not pay it all, or paid extra
            for r in sell:
                r[4] *= (sold + off) / sold
        elif off:
            self.either(day, ("misc_in", "misc_out"), off, "Trades", place)
        change = defaultdict(int)
        for r in buy:
            change[r[0]] += r[3]
        for r in sell:
            change[r[0]] -= r[3]
        for i, n, kind, count, total, have in buy + sell:   # what was eaten or given away since can no longer be sold
            extra = sum(l[0] for l in self.lots[i]) - max(0, have - change[i])
            while extra > 0 and self.lots[i]:
                take = min(extra, self.lots[i][0][0])
                self.lots[i][0][0] -= take
                extra -= take
                if not self.lots[i][0][0]:
                    self.lots[i].pop(0)
        for i, n, kind, count, total, have in buy:
            if count <= 0:
                continue
            key = (day, "gear" if kind == "forged" else kind, n, place)
            self.put(*key, total)
            self.lots[i].append([count, total / count, key])
        for i, n, kind, count, total, have in sell:
            each = total / count if count > 0 else 0
            while count > 0 and self.lots[i]:
                lot = self.lots[i][0]
                take = min(count, lot[0])
                self.rows[lot[2]] -= take * min(lot[1], each)
                self.put(day, "profit", n, place, take * max(0, each - lot[1]))
                lot[0] -= take
                count -= take
                if not lot[0]:
                    self.lots[i].pop(0)
            self.put(day, "forged" if kind == "forged" else "loot", n, place, count * each)

    def result(self):
        return [[*k, round(v)] for k, v in sorted(self.rows.items()) if round(v) > 0]


def view(path, names, end, gold, before=()):
    """Everything the Gold page shows. end: show nothing later than this day (None: all). gold: what the player has at that time.
    before: [(day, gold)] from saves, for the time when nothing was recorded yet."""
    entries = load(path)
    if end is not None:
        entries = [e for e in entries if e["t"] <= end + 2e-4]
        rewind(entries, end, gold)
    book = Book(names)
    known = [(d, g) for d, g in before if not entries or d < int(entries[0]["t"])]
    for (_, a), (d, b) in zip(known, known[1:]):
        book.gap(d, b - a)
    if known and entries:
        book.gap(int(entries[0]["t"]), entries[0]["g"] - known[-1][1])
    book.read(entries)
    last = entries[-1]["g"] if entries else known[-1][1] if known else gold
    now = int(end if end is not None else entries[-1]["t"] if entries else known[-1][0] if known else 0)
    if gold is not None:
        book.gap(now, gold - last)
    return {"rows": book.result(), "flow": sorted(book.flow.items()), "gaps": sorted((d, v) for d, v in book.gaps.items() if v), "now": now,
            "gold": last if gold is None else gold, "since": int(entries[0]["t"]) if entries else None}
