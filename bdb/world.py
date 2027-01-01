"""Turns a decoded save into the tables the UI shows."""
import re
import xml.etree.ElementTree as ET
from collections import defaultdict

from .save import Save

C = "TaleWorlds.CampaignSystem."
TICKS_PER_DAY = 864_000_000
DAYS_PER_YEAR = 84
FOREVER = 9_000_000_000_000_000_000
SEASONS = ("Spring", "Summer", "Autumn", "Winter")
FULL = 1528   # a banner is laid out on a square field this wide
EQUIP = ("Weapon 1", "Weapon 2", "Weapon 3", "Weapon 4", "Banner", "Head", "Body", "Leg", "Gloves", "Cape", "Horse", "Harness")
SLOTS = ("Blade", "Guard", "Handle", "Pommel")
NOTABLES = {"Merchant", "Artisan", "GangLeader", "RuralNotable", "Headman", "Preacher"}
TRAITS = ("Mercy", "Valor", "Honor", "Generosity", "Calculating", "Egalitarian", "Oligarchic", "Authoritarian")
LOGS = {
    "CharacterMarriedLogEntry": "marriage", "CharacterBornLogEntry": "birth", "CharacterKilledLogEntry": "death",
    "DeclareWarLogEntry": "war", "MakePeaceLogEntry": "peace", "ClanChangeKingdomLogEntry": "clan",
    "MercenaryClanChangedKingdomLogEntry": "clan", "BesiegeSettlementLogEntry": "siege", "PregnancyLogEntry": "birth",
    "SettlementClaimedLogEntry": "fief", "ChangeSettlementOwnerLogEntry": "fief", "KingdomDestroyedLogEntry": "war",
    "TournamentWonLogEntry": "tournament", "TakePrisonerLogEntry": "prisoner", "EndCaptivityLogEntry": "prisoner",
    "StartAllianceLogEntry": "peace", "EndAllianceLogEntry": "war", "TradeAgreementLogEntry": "peace",
    "KingdomDecisionConcludedLogEntry": "vote", "ArmyCreationLogEntry": "army", "CharacterBecameFugitiveLogEntry": "prisoner",
}


def date(ticks):
    days = ticks / TICKS_PER_DAY
    year, rest = divmod(days, DAYS_PER_YEAR)
    return "%s %d, %d" % (SEASONS[int(rest // 21)], int(rest % 21) + 1, year)


class World:
    def __init__(self, path, schema, static, prices=None):
        self.s = s = Save(path, schema)
        self.static = static
        self.items = {i["id"]: i for i in static["items"]}
        self.sett_static = {x["id"]: x for x in static["settlements"]}
        self.troops = {t["id"]: t for t in static["troops"]}
        self.modifiers = {m["id"]: m for m in static["modifiers"]}
        self.camp = s.all(C + "Campaign")[0]
        self.now = s.obj(self.camp["MapTimeTracker"])["_numTicks"]
        self.mgr = s.obj(self.camp["CampaignObjectManager"])
        self._read_built()
        self._read_custom()
        self._read_crafted()
        self._read_core(prices)

    # --- small helpers ---------------------------------------------------
    def _props(self, ref):
        """PropertyOwner (skills, traits, perks...) -> {id: value}."""
        o = self.s.obj(ref)
        if not o:
            return {}
        cont = next((v for v in o.values() if isinstance(v, tuple) and v[0] == "c"), None)
        return {self.s.obj(k).get("StringId"): v for k, v in self.s.items(cont) if k} if cont else {}

    def _sid(self, ref):
        o = self.s.obj(ref)
        return o.get("StringId") if o else None

    def _oid(self, ref):
        return ref[1] if ref else None

    def _behavior(self, name):
        if not hasattr(self, "_bstore"):
            self._bstore = {}
            for o in self.s.all(C + "CampaignBehaviorDataStore") or [
                    x for k in self.s._by_type if k.endswith("CampaignBehaviorDataStore") for x in self.s.all(k)]:
                self._bstore = dict(self.s.items(o.get("_behaviorDict")))
        o = self.s.obj(self._bstore.get(name))
        return dict(self.s.items(o.get("_records"))) if o else {}

    def _read_built(self):
        """Towns and villages built with the Player Settlement mod: it keeps their definitions, as XML, in the save."""
        self.built = {}
        todo = list(self._behavior("BannerlordPlayerSettlement.Behaviours.PlayerSettlementBehaviour").values())
        seen = set()
        ref = lambda v: v.split(".", 1)[-1] if v else None
        while todo:
            v = todo.pop()
            if isinstance(v, str) and v.startswith("<Settlement"):
                try:
                    root = ET.fromstring(v)
                except ET.ParseError:
                    continue
                for x in root.iter("Settlement"):
                    comp = next(iter(x.find("Components") if x.find("Components") is not None else ()), None)
                    if comp is None or comp.tag not in ("Town", "Village"):
                        continue
                    kind = "Castle" if comp.get("is_castle") == "true" else comp.tag
                    name = re.sub(r"\{=[^}]*\}", "", x.get("name") or "").strip()
                    self.built[x.get("id")] = {"id": x.get("id"), "name": name, "type": kind, "culture": ref(x.get("culture")),
                                               "x": float(x.get("posX") or 0), "y": float(x.get("posY") or 0), "village_type": ref(comp.get("village_type"))}
            elif isinstance(v, tuple) and v and v[0] in ("o", "c") and v not in seen:
                seen.add(v)
                if v[0] == "c":
                    todo += [y for e in self.s.items(v) for y in (e if isinstance(e, tuple) and len(e) == 2 and not isinstance(e[0], str) else (e,))]
                elif self.s.obj(v):
                    o = self.s.obj(v)
                    if not o.type.startswith("TaleWorlds."):
                        todo += list(o.values())

    def _read_custom(self):
        """Troops made with the Retinues mod: their own name, and what they are judging by the gear they carry."""
        self.custom = {}
        b = self._behavior("Retinues.Troops.FactionBehavior")
        todo, seen = [v for v in b.values()], set()
        while todo:
            v = todo.pop()
            if not (isinstance(v, tuple) and v and v[0] in ("o", "c")) or v in seen:
                continue
            seen.add(v)
            if v[0] == "c":
                todo += [y for e in self.s.items(v) for y in (e if isinstance(e, tuple) and len(e) == 2 and not isinstance(e[0], str) else (e,))]
                continue
            o = self.s.obj(v)
            if not o or o.type.startswith("TaleWorlds."):
                continue
            todo += list(o.values())
            sid = o.get("2:1")
            if not (isinstance(sid, str) and isinstance(o.get("2:3"), str)):
                continue
            gear, group = self.s.obj(o.get("2:8")), None
            sets = [x for x in self.s.items(gear.get("2:1")) if isinstance(x, str)] if gear and isinstance(gear.get("2:1"), tuple) else []
            if sets:
                slots = dict(re.findall(r"\+(\d+)-([^@+]*)-?@", sets[0]))
                bow = any(self.items.get((slots.get(str(i)) or "").rstrip("-"), {}).get("type") in ("Bow", "Crossbow", "Sling") for i in range(4))
                horse = bool((slots.get("10") or "").rstrip("-"))
                group = ("Horse Archer" if bow else "Cavalry") if horse else "Ranged" if bow else "Infantry"
            self.custom[sid] = {"name": o["2:3"], "group": group}

    def _troop_group(self, ch):
        sid, origin = ch.get("StringId"), self._sid(ch.get("_originCharacter"))
        return next((t["group"] for t in (self.troops.get(sid), self.custom.get(sid), self.troops.get(origin)) if t and t["group"]), None)

    # --- crafted weapons ---------------------------------------------------
    def _read_crafted(self):
        b = self._behavior("CraftingCampaignBehavior")
        self.crafted = {}
        self.crafted_order = []
        for k, v in self.s.items(b.get("_craftedItemDictionary")):
            item, data = self.s.obj(k), self.s.obj(v)
            wd = self.s.obj(data.get("CraftedData")) if data else None
            if not item or not wd:
                continue
            design = [[None, 100] for _ in SLOTS]
            for i, e in enumerate(self.s.items(wd.get("_usedPieces"))[:4]):
                e = self.s.obj(e)
                pid = self._sid(e.get("_craftingPiece")) if e else None
                design[i] = [pid, e.get("_scalePercentage") or 100] if pid else [None, 100]
            self.crafted[item["StringId"]] = {
                "id": item["StringId"], "template": self._sid(wd.get("Template")), "design": design,
                "name": self.s.text(data.get("ItemName")) or self.s.text(wd.get("WeaponName")) or "Unnamed weapon"}
        self.crafted_order = [self._sid(x) for x in self.s.items(b.get("_cratingItemsHistory"))]
        self.unlocked = {self._sid(k): [self._sid(p) for p in self.s.items(v)]
                         for k, v in self.s.items(b.get("_openedPartsDictionary"))}

    def item(self, element):
        """EquipmentElement struct -> display row."""
        if not element or not element.get("Item"):
            return None
        sid = self._sid(element["Item"])
        mod = self._sid(element.get("ItemModifier"))
        m = self.modifiers.get(mod)
        known, craft = self.items.get(sid), self.crafted.get(sid)
        name = known["name"] if known else craft["name"] if craft else re.sub(r"[_-]+", " ", sid or "?").title()
        if m and m["name"]:
            name = re.sub(r"\{ITEMNAME\}", "", m["name"]).strip() + " " + name
        return {"id": sid, "name": name, "modifier": mod, "crafted": bool(craft), "type": known["type"] if known else None,
                "tier": known["tier"] if known else None, "value": known["value"] if known else None}

    # --- main tables -------------------------------------------------------
    def _read_core(self, prices):
        s = self.s
        self.settlements, self.kingdoms, self.clans, self.heroes, self.parties = {}, {}, {}, {}, {}
        setts = [o for o in s.all(C + "Settlements.Settlement") if o.get("StringId")]
        comp_to_sett = {}
        for o in setts:
            if o.get("SettlementComponent"):
                comp_to_sett[o["SettlementComponent"][1]] = o.id
        self.comp_to_sett = comp_to_sett
        kings = {self._oid(k) for k in s.items(self.mgr.get("_kingdoms"))}
        for k in (s.obj(i) for i in kings):
            self.kingdoms[k.id] = {
                "id": k.id, "sid": k["StringId"], "name": s.text(k.get("Name")), "eliminated": bool(k.get("_isEliminated")),
                "culture": self._sid(k.get("Culture")), "color": "#%06X" % ((k.get("PrimaryBannerColor") or k.get("Color") or 0x888888) & 0xFFFFFF),
                "ruling_clan": self._oid(k.get("_rulingClan")), "policies": [self._sid(p) for p in s.items(k.get("_activePolicies"))],
                "armies": len(s.items(k.get("_armies"))), "treasury": k.get("_kingdomBudgetWallet") or 0, "wars": [],
                "text": s.text(k.get("EncyclopediaText"))}
        for c in s.all(C + "Clan"):
            self.clans[c.id] = {
                "id": c.id, "sid": c.get("StringId"), "name": s.text(c.get("Name")), "kingdom": self._oid(c.get("_kingdom")),
                "leader": self._oid(c.get("_leader")), "tier": c.get("_tier") or 0, "renown": round(c.get("Renown") or 0),
                "influence": round(c.get("_influence") or 0), "culture": self._sid(c.get("Culture")),
                "minor": bool(c.get("IsMinorFaction")), "bandit": bool(c.get("IsBanditFaction")), "noble": bool(c.get("IsNoble")),
                "mercenary": bool(c.get("IsUnderMercenaryService")), "eliminated": bool(c.get("_isEliminated")), "fiefs": 0, "members": 0}
        self._read_parties()
        self._read_settlements(setts, prices)
        self._read_heroes()
        self._read_stances()

    def _roster(self, ref):
        o = self.s.obj(ref)
        rows, total, wounded = [], 0, 0
        for e in self.s.items(o.get("data")) if o else ():
            e = self.s.obj(e) if isinstance(e, tuple) else e
            if not e or not e.get("Character") or not e.get("_number"):
                continue
            total += e["_number"]
            wounded += e.get("_woundedNumber") or 0
            rows.append((e["Character"][1], e["_number"], e.get("_woundedNumber") or 0))
        return rows, total, wounded

    def _roster_rows(self, ref):
        out = []
        for cid, n, w in self._roster(ref)[0]:
            ch = self.s.obj(cid)
            hero = self._oid(ch.get("_heroObject"))
            t = self.troops.get(ch.get("StringId"))
            name = (self.heroes[hero]["name"] if hero in self.heroes else t["name"] if t
                    else self.custom[ch["StringId"]]["name"] if ch.get("StringId") in self.custom
                    else self.s.text(ch.get("_basicName")) or (ch.get("StringId") or "?").replace("_", " ").title())
            out.append({"name": name, "hero": hero, "troop": t["id"] if t else None, "count": n, "wounded": w,
                        "tier": t["tier"] if t else None, "group": t["group"] if t else None})
        return sorted(out, key=lambda r: (r["hero"] is None, -(r["tier"] or 0), r["name"]))

    def _read_parties(self):
        s = self.s
        self._party_obj = {}
        self.garrison, self.militia, self.guard_pos, self.guard = {}, {}, {}, {}
        for p in s.all(C + "Party.MobileParty"):
            comp = s.obj(p.get("_partyComponent"))
            kind = comp.type.split(".")[-1].replace("PartyComponent", "") if comp else "Other"
            base = s.obj(p.get("Party"))
            if not base:
                continue
            rows, total, wounded = self._roster(base.get("MemberRoster"))
            pos = (p.get("_position") or {}).get("_position") or (0, 0)
            if kind in ("Garrison", "Militia"):
                home = self._oid(comp.get("Settlement") or comp.get("_settlement"))
                if home:
                    (self.garrison if kind == "Garrison" else self.militia)[home] = total
                    self.guard_pos[home] = pos
                    if kind == "Garrison":
                        g = self.guard[home] = {"foot": 0, "bow": 0, "horse": 0, "other": 0}
                        for cid, n, _ in rows:
                            g[{"Infantry": "foot", "Ranged": "bow", "Cavalry": "horse", "Horse Archer": "horse"}.get(self._troop_group(s.obj(cid)), "other")] += n
                continue
            leader = self._oid(comp.get("_leader") or comp.get("_owner") or comp.get("<Owner>k__BackingField") or comp.get("Owner")) if comp else None
            self._party_obj[p.id] = (p, base)
            face = p.get("Bearing") or (0, 0)
            self.parties[p.id] = {
                "id": p.id, "sid": p.get("StringId"), "kind": "Lord" if kind == "Lord" else kind, "x": round(pos[0], 1), "y": round(pos[1], 1), "troops": total,
                "wounded": wounded, "leader": leader, "clan": self._oid(p.get("_actualClan")),
                "in": self._oid(p.get("_currentSettlement")), "army": self._oid(p.get("_army")),
                "target": self._oid(p.get("_targetSettlement")), "behavior": re.sub(r"(?<=[a-z])(?=[A-Z])", " ", p.get("_defaultBehavior") or ""),
                "dir": [round(face[0], 2), round(face[1], 2)] if any(face) and all(abs(v) < 2 for v in face) else None, "main": p.id == self._oid(self.camp.get("MainParty"))}

    def _read_settlements(self, setts, prices):
        s = self.s
        rows, where = [], []
        self.trade = {}            # town -> category -> what the price follows from: value in store, supply, demand
        extra = 0
        for o in setts:
            comp = s.obj(o.get("SettlementComponent"))
            if not comp:
                continue
            kind = comp.type.split(".")[-1]
            if kind not in ("Town", "Village", "Hideout"):
                continue
            built = self.built.get(o["StringId"])
            st = self.sett_static.get(o["StringId"]) or (built if built and built["name"] else None)
            if kind == "Town" and (st["type"] == "Castle" if st else "castle" in o["StringId"]):
                kind = "Castle"
            pos = (st["x"], st["y"]) if st else self.guard_pos.get(o.id)
            if st:
                name = st["name"]
            else:
                extra += 1
                name = "Player-built %s %d" % (kind.lower(), extra)
            r = {"id": o.id, "sid": o["StringId"], "name": name, "type": kind, "x": pos and round(pos[0], 1), "y": pos and round(pos[1], 1),
                 "culture": st["culture"] if st else None, "visited": bool(o.get("HasVisited")), "besieged": bool(o.get("SiegeEvent")),
                 "militia": self.militia.get(o.id, 0), "bound": None, "clan": None, "added": o["StringId"] not in self.sett_static}
            if kind in ("Town", "Castle"):
                r.update(clan=self._oid(comp.get("_ownerClan")), prosperity=round(comp.get("_prosperity") or 0),
                         loyalty=round(comp.get("_loyalty") or 0), security=round(comp.get("_security") or 0),
                         food=round(comp.get("FoodStocks") or 0), garrison=self.garrison.get(o.id, 0), guard=self.guard.get(o.id),
                         governor=self._oid(comp.get("_governor")), gold=comp.get("Gold") or 0,
                         rebellious=bool(comp.get("InRebelliousState")))
                if r["clan"] in self.clans:
                    self.clans[r["clan"]]["fiefs"] += 1
                if kind == "Town":
                    md = s.obj(comp.get("_marketData"))
                    r["market"], self.trade[o.id] = {}, {}
                    for k, v in s.items(md.get("_itemDict")) if md else ():
                        cat = self._sid(k)
                        rows.append((cat, v.get("InStoreValue") or 0, v.get("Supply") or 0, v.get("Demand") or 0))
                        where.append((r, cat, v.get("InStore") or 0))
                        self.trade[o.id][cat] = rows[-1][1:]
            elif kind == "Village":
                r.update(hearth=round(comp.get("Hearth") or 0), state=comp.get("_villageState") or "Normal",
                         bound=self._oid(comp.get("_bound")), village_type=st["village_type"] if st else None)
            self.settlements[o.id] = r
        for r in self.settlements.values():
            if r["bound"] in self.settlements:
                r["clan"] = self.settlements[r["bound"]]["clan"]
        for (r, cat, stock), f in zip(where, prices(rows) if prices else [None] * len(rows)):
            r["market"][cat] = [round(f, 3) if f is not None else None, stock]

    def _settlement_of(self, comp_ref):
        return self.comp_to_sett.get(self._oid(comp_ref)) if comp_ref else None

    def _read_heroes(self):
        s = self.s
        self._hero_obj = {h.id: h for h in s.all(C + "Hero")}
        self.main = next(h.id for h in self._hero_obj.values() if h.get("StringId") == "main_hero")
        rel = s.obj(self.camp.get("CharacterRelationManager"))
        rel = s.obj(rel.get("_heroRelations")) if rel else None
        self._rel = {}
        for a, sub in s.items(rel.get("_relations")) if rel else ():
            for b, v in s.items(sub):
                self._rel[frozenset((a & 0xFFFFFFFF, b & 0xFFFFFFFF))] = v
        due = {}
        for p in s.items(self._behavior("PregnancyCampaignBehavior").get("_heroPregnancies")):
            p = s.obj(p)
            if p:
                due[self._oid(p.get("Mother"))] = (p.get("DueDate") or {}).get("_numTicks")
        romance = {}
        r = s.obj(self.camp.get("Romance"))
        for x in s.items(r.get("_romanticStateList")) if r else ():
            x = s.obj(x)
            pair = {self._oid(x.get("Person1")), self._oid(x.get("Person2"))}
            if self.main in pair and len(pair) == 2:
                romance[(pair - {self.main}).pop()] = x.get("Level")
        shops = defaultdict(list)
        for w in s.all(C + "Settlements.Workshops.Workshop"):
            t = self._sid(w.get("WorkshopType"))
            owner = self._oid(w.get("_owner"))
            if t and t != "artisans" and owner:
                ran = (w.get("LastRunCampaignTime") or {}).get("_numTicks")
                shops[owner].append({"id": w.id, "tag": w.get("_tag"), "type": t, "settlement": self._oid(w.get("_settlement")),
                                     "capital": w.get("Capital") or 0, "start": w.get("InitialCapital") or 10000,
                                     "idle_days": round((self.now - ran) / TICKS_PER_DAY, 1) if ran else None})
        self.shops = shops
        for i, h in self._hero_obj.items():
            born = (h.get("_birthDay") or {}).get("_numTicks") or 0
            died = (h.get("_deathDay") or {}).get("_numTicks") or FOREVER
            state = h.get("_heroState") or "Active"
            dead = state == "Dead"
            end = min(died, self.now) if dead else self.now
            clan = self._oid(h.get("_clan"))
            companion = self._oid(h.get("_companionOf"))
            party = self._oid(h.get("_partyBelongedTo"))
            prison = s.obj(h.get("PartyBelongedToAsPrisoner"))
            at = self._oid(h.get("_stayingInSettlement"))
            captor = captor_at = captor_party = None
            if prison:
                captor_at = self._oid(prison.get("Settlement"))
                captor_party = self._oid(prison.get("MobileParty"))
                if captor_at in self.settlements:
                    captor = self.settlements[captor_at]["name"]
                elif captor_party in self.parties:
                    captor = "a mobile party"
                else:
                    captor = "unknown"
            occ = h.get("Occupation") or ""
            self.heroes[i] = {
                "id": i, "sid": h.get("StringId"), "name": s.text(h.get("_name")) or s.text(h.get("_firstName")) or "?",
                "female": bool(h.get("IsFemale")), "age": int((end - born) / TICKS_PER_DAY / DAYS_PER_YEAR) if born else 0,
                "state": state, "dead": dead, "occupation": "Companion" if companion else occ, "culture": self._sid(h.get("Culture")),
                "clan": clan or companion, "kingdom": self.clans.get(clan or companion, {}).get("kingdom"), "level": h.get("Level") or 0,
                "gold": h.get("_gold") or 0, "health": h.get("_health") or 0, "spouse": self._oid(h.get("_spouse")),
                "father": self._oid(h.get("_father")), "mother": self._oid(h.get("_mother")),
                "children": [self._oid(x) for x in s.items(h.get("_children"))], "ex": [self._oid(x) for x in s.items(h.get("_exSpouses"))],
                "pregnant": bool(h.get("IsPregnant")), "due": round((due[i] - self.now) / TICKS_PER_DAY) if due.get(i) else None,
                "party": party if party in self.parties else None, "at": at, "captor": captor,
                "captor_at": captor_at, "captor_party": captor_party, "last": self._oid(h.get("LastKnownClosestSettlement")),
                "governor": self._settlement_of(h.get("_governorOf")), "met": bool(h.get("_hasMet")), "romance": romance.get(i),
                "traits": {k: v for k, v in self._props(h.get("_heroTraits")).items() if v and k in ("Mercy", "Valor", "Honor", "Generosity", "Calculating")},
                "died": date(died) if dead and died < FOREVER else None, "notable": occ in NOTABLES, "hidden": bool(h.get("HiddenInEncyclopedia"))}
            if clan in self.clans and not dead:
                self.clans[clan]["members"] += 1
        for i, h in self.heroes.items():
            h["relation"] = self._relation(i)
            loc = h["at"]
            p = self.parties.get(h["party"])
            if loc is None and p:
                loc = p["in"]
            h["where"] = (self.settlements[loc]["name"] if loc in self.settlements else
                          "Travelling" if p else "Prisoner: %s" % h["captor"] if h["captor"] else self._whereabouts(h))
            if p and p["leader"] is None:
                p["leader"] = i
        for h in self.heroes.values():
            p = self.parties.get(h["captor_party"])
            if p and p["leader"] in self.heroes:
                h["where"] = "Prisoner: %s's party" % self.heroes[p["leader"]]["name"]
        self._read_own_shops()
        self.family = self._family()

    def _whereabouts(self, h):
        """For someone who is neither in a party nor in a settlement."""
        what = {"NotSpawned": "Not in the world yet", "Fugitive": "On the run", "Released": "Just released", "Traveling": "Travelling"}.get(h["state"], "")
        seen = self.settlements.get(h["last"], {}).get("name")
        if h["dead"] or h["state"] == "NotSpawned" or not seen:
            return what
        return "%s near %s" % (what + ", last seen" if what else "Last seen", seen)

    def _read_own_shops(self):
        """Warehouse switches and stock behind the player's workshops, and who runs their towns."""
        b, s = self._behavior("WorkshopsCampaignBehavior"), self.s
        data = {}
        for d in s.items(b.get("_workshopData")):
            d = s.obj(d) if d else None
            if d:
                data[self._oid(d.get("Workshop"))] = d
        stock = {}
        for e in s.items(b.get("_warehouseRosterPerSettlement")):
            e = s.obj(e) if isinstance(e, tuple) else e
            at, roster = (list(e.values()) + [None, None])[:2] if e else (None, None)
            if at and roster:
                rows = []
                for x in s.items((s.obj(roster) or {}).get("_data")):
                    x = s.obj(x) if isinstance(x, tuple) else x
                    r = self.item(x.get("EquipmentElement")) if x and x.get("_amount") else None
                    if r:
                        rows.append({"id": r["id"], "name": r["name"], "count": x["_amount"]})
                stock[self._oid(at)] = rows
        for w in self.shops.get(self.main, []):
            d = data.get(w["id"]) or {}
            w.update(from_store=bool(d.get("IsGettingInputsFromWarehouse")), to_store=round(d.get("StockProductionInWarehouseRatio") or 0, 2),
                     stock=stock.get(w["settlement"], []))
        for r in self.settlements.values():
            if r["type"] != "Town":
                continue
            comp = s.obj(s.obj(r["id"])["SettlementComponent"])
            r["shops"] = [dict(w, owner=o) for o, ws in self.shops.items() for w in ws if w["settlement"] == r["id"]]
            r["warehouse"] = next((x["_currentLevel"] for x in map(s.obj, s.items(comp.get("Buildings")))
                                   if x and x.get("_currentLevel") and self._sid(x.get("_buildingType")) == "building_settlement_warehouse"), 0)
            g = self._hero_obj.get(r["governor"])
            r["governor_merc"] = bool(g and self._props(g.get("_heroPerks")).get("TradeMercenaryConnections"))

    def _relation(self, i):
        """The game compares clan leaders for nobles, and the people themselves otherwise."""
        def effective(x):
            leader = self.clans.get(self._oid(self._hero_obj[x].get("_clan")), {}).get("leader")
            return leader if leader in self._hero_obj else x
        if i == self.main:
            return None
        a, b = effective(self.main), effective(i)
        if a == b:
            a, b = self.main, i
        gid = lambda x: (self._hero_obj[x].get("Id") or 0) & 0xFFFFFFFF
        return self._rel.get(frozenset((gid(a), gid(b))), 0)

    def _family(self):
        m = self.heroes[self.main]
        ids = {self.main, m["spouse"], m["father"], m["mother"], *m["children"], *m["ex"]}
        ids |= {i for i, h in self.heroes.items() if (m["father"] and h["father"] == m["father"]) or (m["mother"] and h["mother"] == m["mother"])}
        for c in list(m["children"]):
            if c in self.heroes:
                ids |= {self.heroes[c]["spouse"], *self.heroes[c]["children"]}
        return [i for i in ids if i in self.heroes]

    def _read_stances(self):
        for l in self.s.all(C + "StanceLink"):
            if l.get("_stanceType") != "War":
                continue
            a, b = self._oid(l.get("Faction1")), self._oid(l.get("Faction2"))
            if a in self.kingdoms and b in self.kingdoms and not (self.kingdoms[a]["eliminated"] or self.kingdoms[b]["eliminated"]):
                started = (l.get("_warStartDate") or {}).get("_numTicks") or self.now
                days = max(0, round((self.now - started) / TICKS_PER_DAY))
                l1, l2 = l.get("_troopCasualties1") or 0, l.get("_troopCasualties2") or 0
                self.kingdoms[a]["wars"].append({"with": b, "days": days, "lost": l1, "killed": l2})
                self.kingdoms[b]["wars"].append({"with": a, "days": days, "lost": l2, "killed": l1})
        for p in self.parties.values():
            k = self.clans.get(p["clan"], {}).get("kingdom")
            p["kingdom"] = k
            if k in self.kingdoms and p["kind"] == "Lord":
                self.kingdoms[k]["field"] = self.kingdoms[k].get("field", 0) + p["troops"]
        for x in self.settlements.values():
            x["kingdom"] = self.clans.get(x["clan"], {}).get("kingdom")
            k = self.kingdoms.get(x["kingdom"])
            if k and x["type"] in ("Town", "Castle"):
                k[x["type"].lower() + "s"] = k.get(x["type"].lower() + "s", 0) + 1
                k["garrisons"] = k.get("garrisons", 0) + x["garrison"]

    # --- what the UI asks for ------------------------------------------------
    def summary(self):
        m = self.heroes[self.main]
        clan = self.clans.get(m["clan"], {})
        party = next((p for p in self.parties.values() if p["main"]), None)
        meta = self.s.meta
        return {"player": self.main, "clan": m["clan"], "kingdom": m["kingdom"], "date": date(self.now), "day": round(float(meta.get("DayLong") or 0)),
                "gold": m["gold"], "influence": clan.get("influence", 0), "renown": clan.get("renown", 0), "tier": clan.get("tier", 0),
                "version": meta.get("ApplicationVersion"), "party": party and party["id"], "family": self.family,
                "food": round(float(meta.get("MainPartyFood") or 0)),
                "workshops": self.shops.get(self.main, []), "unlocked": self.unlocked, "crafted": len(self.crafted),
                "sweatshops": bool(self._props(self._hero_obj[self.main].get("_heroPerks")).get("StewardSweatshops"))}

    def tables(self):
        return {"summary": self.summary(), "heroes": list(self.heroes.values()), "clans": list(self.clans.values()),
                "kingdoms": list(self.kingdoms.values()), "settlements": list(self.settlements.values()),
                "parties": [p for p in self.parties.values() if p["troops"]], "log": self.log(), "issues": self.issues(),
                "politics": self.politics()}

    # --- politics --------------------------------------------------------------
    def politics(self):
        """What the realms are up to: dealings between them, votes to come, plots, and how clans get along.
        War exhaustion, non-aggression pacts, expansionism and plots come from the Diplomacy mod and are left out without it."""
        s, ks = self.s, {i: k for i, k in self.kingdoms.items() if not k["eliminated"]}
        left = lambda t: round((t - self.now) / TICKS_PER_DAY) if t and t < FOREVER else None
        ticks = lambda v: v.get("_numTicks") if isinstance(v, dict) else None
        rows = lambda v: s.items(v) if isinstance(v, tuple) and v[0] == "c" else ()
        record = lambda v: (s.obj(v) if isinstance(v, tuple) else v if isinstance(v, dict) else None) or {}
        mod = lambda name, field: record(self._behavior("Diplomacy.CampaignBehaviors." + name).get(field))
        realms, number = {}, {}
        for i in ks:
            o = s.obj(i)
            number[str(o.get("Id"))] = i
            realms[i] = {"formal": s.text(o.get("FormalName")) or ks[i]["name"], "title": s.text(o.get("EncyclopediaRulerTitle")) or "Ruler"}

        pairs = {}
        for l in s.all(C + "StanceLink"):
            a, b = self._oid(l.get("Faction1")), self._oid(l.get("Faction2"))
            if a not in ks or b not in ks or a == b:
                continue
            war, peace, tribute = l.get("_stanceType") == "War", ticks(l.get("_peaceDeclarationDate")), l.get("_dailyTributeFrom1To2") or 0
            # it runs until so many days' worth is paid, however long that takes
            days = max(0, int(((l.get("_dailyTributeInstallments") or 0) * tribute - (l.get("_totalTributePaidFrom1To2") or 0)) / tribute)) if tribute else 0
            two = lambda f: [l.get(f + "1") or 0, l.get(f + "2") or 0]
            began = ticks(l.get("_warStartDate"))
            pairs[a, b] = {"a": a, "b": b, "war": war, "days": max(0, -left(began)) if war and left(began) is not None else None,
                           "peace": -left(peace) if not war and peace and left(peace) is not None else None,
                           "lost": two("_troopCasualties"), "sieges": two("_successfulSieges"), "raids": two("_successfulRaids"), "ships": two("ShipCasualties"),
                           "tribute": tribute if days > 0 and not war else 0, "tribute_days": days, "exhaustion": None}
        for k, v in rows(mod("WarExhaustionBehavior", "_warExhaustionManager").get("2:1")):
            a, b = (number.get(x) for x in (str(k).split("+") + [None])[:2])
            v = record(v)
            for x, y, c, d in ((a, b, "1:1", "1:2"), (b, a, "1:2", "1:1")):
                if (x, y) in pairs and pairs[x, y]["war"]:
                    pairs[x, y]["exhaustion"] = [round(v.get(c) or 0, 1), round(v.get(d) or 0, 1)]

        treaties = []
        def treaty(kind, a, b, end, gold=None, against=None):
            if a in ks and b in ks and a != b and (left(end) is None or end > self.now):
                treaties.append({"kind": kind, "a": a, "b": b, "days": left(end), "gold": gold, "against": against})
        for behavior, field, kind in (("TradeAgreementsCampaignBehavior", "_tradeAgreements", "trade"), ("AllianceCampaignBehavior", "_alliances", "alliance"),
                                      ("AllianceCampaignBehavior", "_callToWarAgreements", "call")):
            for e in rows(self._behavior(behavior).get(field)):
                o = record(e[1] if isinstance(e, tuple) and len(e) == 2 and not isinstance(e[0], str) else e)
                who = [v[1] for v in o.values() if isinstance(v, tuple) and v[0] == "o" and v[1] in ks]
                if len(who) >= 2:
                    end = next((ticks(v) for k, v in o.items() if "end" in k.lower() and ticks(v)), None)
                    treaty(kind, who[0], who[1], end, [o.get("Kingdom1GoldGainedTotal") or 0, o.get("Kingdom2GoldGainedTotal") or 0] if kind == "trade" else None,
                           who[2] if len(who) > 2 else None)
        for k, v in rows(mod("DiplomaticAgreementBehavior", "_diplomaticAgreementManager").get("2:1")):
            for x in rows(v) or (v,):
                o = record(x)
                pair = record(o.get("2:3")) or record(k)
                treaty("pact", self._oid(pair.get("1:1")), self._oid(pair.get("1:2")), ticks(o.get("2:2")))

        # Only the player's realm votes over time (two days), the others decide at once. Decided proposals stay on the list for a while.
        votes, mine = [], self.heroes[self.main]["kingdom"]
        for e in rows(self._behavior("KingdomDecisionProposalBehavior").get("_kingdomDecisionsList")):
            o = record(e)
            realm = self._oid(o.get("_kingdom"))
            due = ticks(o.get("TriggerTime")) or 0
            if realm not in ks or realm != mine or due <= self.now:
                continue
            v = {"due": due, "realm": realm, "kind": o.type.split(".")[-1].replace("KingdomDecision", "").replace("Decision", ""), "clan": self._oid(o.get("ProposerClan")),
                 "days": left(due), "repeal": bool(o.get("_isInvertedDecision")), "kingdom": None, "target": None, "settlement": None, "policy": None}
            for k, x in o.items():
                x = x if isinstance(x, tuple) and x[0] == "o" else None
                if x is None or k in ("_kingdom", "ProposerClan"):
                    continue
                if x[1] in self.kingdoms:
                    v["kingdom"] = x[1]
                elif x[1] in self.clans:
                    v["target"] = x[1]
                elif x[1] in self.settlements:
                    v["settlement"] = x[1]
                elif s.obj(x) and s.obj(x).type.endswith("PolicyObject"):
                    v["policy"] = self._sid(x)
            votes.append(v)
        votes.sort(key=lambda v: v["due"])
        if votes:
            asked = votes[0]["due"] - 2 * TICKS_PER_DAY
            votes = votes[sum(self._oid(e.get("Kingdom")) == mine and (ticks(e.get("GameTime")) or 0) > asked for e in s.all(C + "LogEntries.KingdomDecisionConcludedLogEntry")):]

        plots = []
        for k, v in rows(mod("CivilWarBehavior", "_rebelFactionManager").get("2:1")):
            for f in rows(v):
                o = record(f)
                realm, lead = self._oid(k), self._oid(o.get("2:1"))
                if realm in ks and lead in self.clans:
                    members = [self._oid(c) for c in rows(o.get("2:2")) if isinstance(c, tuple)]
                    began = left(ticks(o.get("2:6")))
                    plots.append({"realm": realm, "leader": lead, "clans": [c for c in dict.fromkeys([lead, *members]) if c in self.clans],
                                  "name": s.text(o.get("2:7")) or "Plot", "days": -began if began is not None else None, "open": bool(o.get("2:5"))})
        growth = {self._oid(k): round(v) for k, v in rows(mod("ExpansionismBehavior", "_expansionismManager").get("2:1"))
                  if isinstance(k, tuple) and k[1] in ks and isinstance(v, (int, float))}

        gid = lambda x: (self._hero_obj[x].get("Id") or 0) & 0xFFFFFFFF
        clans, ties, homes = {}, [], defaultdict(list)
        for i, c in self.clans.items():
            if c["kingdom"] in ks and not c["eliminated"] and c["leader"] in self._hero_obj:
                homes[c["kingdom"]].append(i)
        for realm, ids in homes.items():
            rel = lambda a, b: self._rel.get(frozenset((gid(self.clans[a]["leader"]), gid(self.clans[b]["leader"]))), 0)
            crown = ks[realm]["ruling_clan"]
            for n, i in enumerate(ids):
                traits = self._props(self._hero_obj[self.clans[i]["leader"]].get("_heroTraits"))
                clans[i] = {"ruler": rel(i, crown) if crown in ids and i != crown else None, "traits": {t: traits[t] for t in TRAITS if traits.get(t)}}
                ties += [[i, j, r] for j in ids[n + 1:] if crown not in (i, j) and abs(r := rel(i, j)) >= 20]
        return {"realms": realms, "pairs": list(pairs.values()), "treaties": treaties, "votes": votes, "plots": plots, "growth": growth, "clans": clans, "ties": ties}

    def banners(self):
        """{clan, or "kingdom:" and a kingdom: its banner's layers}, the background first."""
        s, out = self.s, {}
        for key, c, b in [*(("", c, c.get("_banner")) for c in s.all(C + "Clan")), *(("kingdom:", k, k.get("Banner")) for k in s.all(C + "Kingdom"))]:
            b = s.obj(b) if b else None
            rows = [s.obj(x) for x in s.items(b.get("_bannerDataList"))] if b and b.get("_bannerDataList") else []
            if rows and c.get("StringId"):
                out[key + c["StringId"]] = [{"mesh": r.get("_meshId") or 0, "color": r.get("_colorId") or 0, "color2": r.get("_colorId2") or 0,
                                       "size": tuple(r.get("_size") or (FULL, FULL)), "pos": tuple(r.get("_position") or (FULL / 2, FULL / 2)),
                                       "stroke": bool(r.get("_drawStroke")), "mirror": bool(r.get("_mirror")), "turn": round(r.get("_rotationValue") or 0, 4)} for r in rows]
        return out

    def face(self, i):
        """What a character looks like: face code, build, age, clothes and the colours those are dyed in."""
        h, me = self._hero_obj.get(i), self.heroes.get(i)
        code = h and h.get("StaticBodyProperties")
        if not code:
            return None
        gear = self.hero(i)["gear"]
        wear = [next((g["id"] for k in ("civilian", "battle") for g in gear[k] if g["slot"] == slot), None) for slot in ("Body", "Cape")]
        side = self.s.obj(self._hero_obj[i].get("_clan")) or self.s.obj(h.get("_companionOf"))
        side = side and (self.s.obj(side.get("_kingdom")) or side)
        return {"code": [code.get("KeyPart%d" % n) or 0 for n in range(1, 9)], "weight": round(h.get("Weight") or 0, 2), "build": round(h.get("Build") or 0, 2),
                "age": me["age"], "female": me["female"], "wear": [x for x in wear if x],
                "dyes": ["#%06x" % ((side.get(k) or 0xCCC3AB) & 0xFFFFFF) for k in ("Color", "Color2")] if side else None}

    def hero(self, i):
        h = self._hero_obj.get(i)
        if h is None:
            raise KeyError("No such character")
        dev = self.s.obj(h.get("_heroDeveloper")) or {}
        gear = {}
        for k, f in (("battle", "_battleEquipment"), ("civilian", "_civilianEquipment")):
            e = self.s.obj(h.get(f))
            rows = [self.item(self.s.obj(x) if isinstance(x, tuple) else x) for x in self.s.items(e.get("_itemSlots"))] if e else []
            gear[k] = [dict(r, slot=EQUIP[n]) for n, r in enumerate(rows) if r and n < len(EQUIP)]
        return {**self.heroes[i], "skills": self._props(h.get("_heroSkills")), "attributes": self._props(h.get("_characterAttributes")),
                "focus": self._props(dev.get("_newFocuses")), "perks": sorted(k for k, v in self._props(h.get("_heroPerks")).items() if v and k),
                "unspent": [dev.get("UnspentAttributePoints") or 0, dev.get("UnspentFocusPoints") or 0], "gear": gear,
                "text": self.s.text(h.get("EncyclopediaText")), "workshops": self.shops.get(i, []),
                "born": date((h.get("_birthDay") or {}).get("_numTicks") or 0)}

    def party(self, i):
        if i not in self._party_obj:
            raise KeyError("No such party")
        _, base = self._party_obj[i]
        return {**self.parties[i], "members": self._roster_rows(base.get("MemberRoster")),
                "prisoners": self._roster_rows(base.get("PrisonRoster")), "items": self._bag(base.get("ItemRoster"))}

    def _bag(self, ref):
        """ItemRoster -> display rows with their count."""
        out, roster = [], self.s.obj(ref)
        for e in self.s.items(roster.get("_data")) if roster else ():
            e = self.s.obj(e) if isinstance(e, tuple) else e
            r = self.item(e.get("EquipmentElement")) if e and e.get("_amount") else None
            if r:
                out.append(dict(r, count=e["_amount"]))
        return out

    def stock(self, town):
        """{item id: how many a town has for sale}"""
        out = {}
        for r in self._bag((self.s.obj(self.s.obj(town).get("Party")) or {}).get("ItemRoster")):
            out[r["id"]] = out.get(r["id"], 0) + r["count"]
        return out

    def smithy(self):
        """Who can smith (the player and the heroes along), and what lies in the party's bags and the clan's stashes."""
        main = next((p for p in self.parties.values() if p["main"]), None)
        base = self._party_obj[main["id"]][1] if main else {}
        mine = self.heroes[self.main]
        tired = {self._oid(k): (self.s.obj(v) or {}).get("CraftingStamina") or 0
                 for k, v in self.s.items(self._behavior("CraftingCampaignBehavior").get("_heroCraftingRecordsNew"))}
        leader = self._props(self._hero_obj[self.main].get("_heroPerks")).get("CharmNaturalLeader")
        ids = [self.main] + [r["hero"] for r in self._roster_rows(base.get("MemberRoster")) if r["hero"] is not None and r["hero"] != self.main]
        smiths = []
        for i in ids:
            h = self.hero(i)
            smiths.append({"id": i, "name": h["name"], "skill": h["skills"].get("Crafting") or 0, "focus": h["focus"].get("Crafting") or 0,
                           "attributes": h["attributes"], "perks": h["perks"], "stamina": tired.get(i),
                           "bonus": 1.2 if leader and h["occupation"] == "Companion" else 1.0})
        stash = [r for x in self.settlements.values() if x.get("clan") == mine["clan"] and mine["clan"] is not None
                 for r in self._bag(self.s.obj(x["id"]).get("Stash"))]
        return {"smiths": smiths, "party": self._bag(base.get("ItemRoster")), "stash": stash}

    def settlement(self, i):
        r = dict(self.settlements[i])
        o = self.s.obj(i)
        comp = self.s.obj(o["SettlementComponent"])
        r["notables"] = [h["id"] for h in self.heroes.values() if h["notable"] and h["at"] == i and not h["dead"]]
        r["villages"] = [x["id"] for x in self.settlements.values() if x["bound"] == i]
        r["buildings"] = []
        for b in self.s.items(comp.get("Buildings")):
            b = self.s.obj(b)
            if b and b.get("_currentLevel"):
                r["buildings"].append({"id": self._sid(b.get("_buildingType")), "level": b["_currentLevel"]})
        r["workshops"] = [dict(w, owner=o2) for o2, ws in self.shops.items() for w in ws if w["settlement"] == i]
        return r

    def designs(self):
        """Crafted weapons, those the player can be seen to own or have made last first."""
        mine = set(self.crafted_order)
        used = {}
        for h in self.heroes.values():
            if h["dead"]:
                continue
            for f in ("_battleEquipment", "_civilianEquipment"):
                e = self.s.obj(self._hero_obj[h["id"]].get(f))
                for x in self.s.items(e.get("_itemSlots")) if e else ():
                    x = self.s.obj(x) if isinstance(x, tuple) else x
                    sid = self._sid(x.get("Item")) if x else None
                    if sid in self.crafted:
                        used.setdefault(sid, []).append(h["name"])
        party = self.summary()["party"]
        for r in self.party(party)["items"] if party else ():
            if r["crafted"]:
                mine.add(r["id"])
        rows = [dict(c, mine=c["id"] in mine, used_by=used.get(c["id"], [])[:4]) for c in self.crafted.values()]
        rows.sort(key=lambda r: (not r["used_by"], not r["mine"], -int(re.sub(r"\D", "", r["id"]) or 0)))
        return rows

    def issues(self):
        out = []
        m = self.s.obj(self.camp.get("IssueManager"))
        for k, v in self.s.items(m.get("_issues")) if m else ():
            o, h = self.s.obj(v), self.heroes.get(self._oid(k))
            if o and h:
                due = (o.get("IssueDueTime") or {}).get("_numTicks")
                out.append({"type": o.type.split("+")[-1].split(".")[-1], "giver": h["id"], "where": h["where"],
                            "days": round((due - self.now) / TICKS_PER_DAY) if due and due < FOREVER else None,
                            "active": bool(o.get("IssueQuest"))})
        return out

    # --- chronicle -----------------------------------------------------------
    def _who(self, ref):
        o = self.s.obj(ref) if isinstance(ref, tuple) and ref[0] == "o" else None
        if o is None:
            return None
        for table in (self.heroes, self.settlements, self.clans, self.kingdoms):
            if o.id in table:
                return table[o.id]["name"]
        if o.id in self.comp_to_sett:
            return self.settlements.get(self.comp_to_sett[o.id], {}).get("name")
        if o.type.endswith("TextObject"):
            return self.s.text(ref)
        hero = self._oid(o.get("_heroObject"))
        return self.heroes[hero]["name"] if hero in self.heroes else None

    def log(self, limit=600):
        out = []
        for name, kind in LOGS.items():
            for e in self.s.all(C + "LogEntries." + name):
                names = {k.strip("_").lower(): n for k, v in e.items() if (n := self._who(v))}
                text = self._sentence(name, names, e)
                if text:
                    if kind == "vote":
                        for k in self.kingdoms.values():
                            text = re.sub(("the " if "Empire" not in k["name"] else "") + re.escape(k["name"]) + r"\b", k["name"], text, flags=re.I)
                    t = (e.get("GameTime") or {}).get("_numTicks") or 0
                    out.append({"t": t, "date": date(t), "kind": kind, "text": text})
        out.sort(key=lambda r: -r["t"])
        return out[:limit]

    @staticmethod
    def _sentence(kind, n, e):
        g = n.get
        if kind == "KingdomDecisionConcludedLogEntry":   # the game's own sentence, whose gaps it only fills while running
            t = re.sub(r"<[^>]*>", "", g("notificationtext") or "").replace("herhis", "their")
            t = re.sub(r"\s+", " ", re.sub(r"\bto  +(?=despite|with)", "", t)).strip()
            return ("The ruler " + t if t.startswith("of ") else t) or None
        v = list(n.values())
        first, second = (v + [None, None])[:2]
        forms = {
            "CharacterMarriedLogEntry": lambda: first and second and "%s married %s" % (first, second),
            "CharacterBornLogEntry": lambda: first and "%s was born" % first,
            "PregnancyLogEntry": lambda: first and "%s is expecting a child" % first,
            "CharacterKilledLogEntry": lambda: g("victim") and ("%s was killed by %s" % (g("victim"), g("killer")) if g("killer") else "%s died" % g("victim")),
            "DeclareWarLogEntry": lambda: g("faction1") and g("faction2") and "%s declared war on %s" % (g("faction1"), g("faction2")),
            "MakePeaceLogEntry": lambda: g("faction1") and g("faction2") and "%s made peace with %s" % (g("faction1"), g("faction2")),
            "StartAllianceLogEntry": lambda: second and "%s and %s formed an alliance" % (first, second),
            "EndAllianceLogEntry": lambda: second and "The alliance of %s and %s ended" % (first, second),
            "TradeAgreementLogEntry": lambda: second and "%s and %s signed a trade agreement" % (first, second),
            "TournamentWonLogEntry": lambda: second and "%s won the tournament in %s" % (g("winner") or first, g("town") or g("settlement") or second),
            "TakePrisonerLogEntry": lambda: g("prisoner") and "%s was taken prisoner%s" % (g("prisoner"), " by " + (g("capturermobilepartyleader") or g("capturerhero") or g("capturerpartymapfaction")) if (g("capturermobilepartyleader") or g("capturerhero") or g("capturerpartymapfaction")) else ""),
            "EndCaptivityLogEntry": lambda: g("prisoner") and "%s was freed from captivity" % g("prisoner"),
            "CharacterBecameFugitiveLogEntry": lambda: first and "%s is on the run" % first,
            "ArmyCreationLogEntry": lambda: first and "%s gathered an army" % first,
            "BesiegeSettlementLogEntry": lambda: g("settlement") and "%s was besieged%s" % (g("settlement"), " by " + (g("besiegerhero") or g("besiegerfaction")) if (g("besiegerhero") or g("besiegerfaction")) else ""),
            "SettlementClaimedLogEntry": lambda: g("claimant") and g("settlement") and "%s claimed %s" % (g("claimant"), g("settlement")),
            "ChangeSettlementOwnerLogEntry": lambda: g("settlement") and "%s passed to %s" % (g("settlement"), g("newclan") or "a new owner"),
            "KingdomDestroyedLogEntry": lambda: first and "%s was destroyed" % first,
        }
        if kind in ("ClanChangeKingdomLogEntry", "MercenaryClanChangedKingdomLogEntry"):
            clan, new, old = g("clan"), g("newkingdom"), g("oldkingdom")
            if not clan:
                return None
            return "%s joined %s" % (clan, new) if new else "%s left %s" % (clan, old) if old else None
        return forms[kind]() if kind in forms else None
