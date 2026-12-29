"""Static world data from the game's XML: troops, heroes, clans, settlements."""
import math
import re
import xml.etree.ElementTree as ET

_TAG = re.compile(r"\{=[^}]*\}")
_GROUPS = {"Infantry": "Infantry", "Ranged": "Ranged", "Cavalry": "Cavalry", "HorseArcher": "Horse Archer"}
# DefaultPartyWageModel.GetCharacterWage: by tier, mercenaries cost half as much again
WAGES = (1, 2, 3, 5, 8, 12, 17, 23)
SKIP_TROOPS = re.compile(r"tutorial|template|dummy|^test_|_(child|infant|teenager)(_|$)", re.I)


def clean(s):
    return _TAG.sub("", s or "").strip()


def ref(s):
    return s.split(".", 1)[-1] if s else None


class GameData:
    def __init__(self, modules):
        self.sb, self.core = modules / "SandBox/ModuleData", modules / "SandBoxCore/ModuleData"

    def _root(self, path):
        try:
            return ET.parse(path).getroot()
        except (OSError, ET.ParseError):
            return ET.Element("none")

    def build(self):
        self._skillsets = {}
        for p in (self.core / "sandboxcore_skill_sets.xml", self.sb / "sandbox_skill_sets.xml"):
            for s in self._root(p).findall("SkillSet"):
                self._skillsets[s.get("id")] = {k.get("id"): int(k.get("value")) for k in s.findall("skill")}
        self._eqsets = {}
        for p in (self.core / "sandboxcore_equipment_sets.xml", self.sb / "sandbox_equipment_sets.xml"):
            for r in self._root(p):
                self._eqsets[r.get("id")] = self._rosters(r)
        cultures = [{"id": c.get("id"), "name": clean(c.get("name")), "main": c.get("is_main_culture") == "true",
                     "color": "#" + (c.get("color") or "ff888888")[-6:], "text": clean(c.get("text")),
                     "basic": ref(c.get("basic_troop")), "elite": ref(c.get("elite_basic_troop"))}
                    for c in self._root(self.core / "spcultures.xml").findall("Culture")]
        troops = []
        for p in (self.core / "spnpccharacters.xml", self.sb / "bandits.xml", self.sb / "caravans.xml"):
            troops += [self._character(c) for c in self._root(p).findall("NPCCharacter")]
        troops = [t for t in troops if t["occupation"] in ("Soldier", "Mercenary", "Bandit", "CaravanGuard")
                  and not SKIP_TROOPS.search(t["id"]) and t["name"]]
        self._parents(troops)
        wanderers = [self._character(c) for c in self._root(self.sb / "spspecialcharacters.xml").findall("NPCCharacter")
                     if c.get("occupation") == "Wanderer"]
        for w in wanderers:
            w["name"] = re.sub(r"\{FIRSTNAME\}\s*", "", w["name"]).strip()
            w["name"] = w["name"][:1].upper() + w["name"][1:]
        heroes = {h.get("id"): h for h in self._root(self.sb / "heroes.xml").findall("Hero")}
        lords = []
        for c in self._root(self.sb / "lords.xml").findall("NPCCharacter"):
            h = heroes.get(c.get("id"))
            if h is None:
                continue
            x = self._character(c)
            x.update(clan=ref(h.get("faction")), spouse=ref(h.get("spouse")), father=ref(h.get("father")),
                     mother=ref(h.get("mother")), text=clean(h.get("text")))
            lords.append(x)
        clans = [{"id": c.get("id"), "name": clean(c.get("name")), "culture": ref(c.get("culture")),
                  "kingdom": ref(c.get("super_faction")), "tier": int(c.get("tier") or 0), "owner": ref(c.get("owner")),
                  "minor": c.get("is_minor_faction") == "true", "bandit": c.get("is_bandit") == "true",
                  "text": clean(c.get("text"))} for c in self._root(self.sb / "spclans.xml").findall("Faction")]
        kingdoms = [{"id": k.get("id"), "name": clean(k.get("name")), "culture": ref(k.get("culture")),
                     "ruler": ref(k.get("owner")), "title": clean(k.get("ruler_title")), "text": clean(k.get("text")),
                     "color": "#" + (k.get("primary_banner_color") or k.get("color") or "888888")[-6:]}
                    for k in self._root(self.sb / "spkingdoms.xml").findall("Kingdom")]
        return {"cultures": cultures, "troops": troops, "wanderers": wanderers, "lords": lords, "clans": clans,
                "kingdoms": kingdoms, "settlements": self._settlements(), "workshops": self._workshops()}

    def _rosters(self, node):
        out = []
        for r in node.iter():
            if r.tag in ("EquipmentRoster", "EquipmentSet") and r.find("equipment") is not None or (
                    r.tag == "EquipmentSet" and r.find("Equipment") is not None):
                kind = "civilian" if r.get("civilian") == "true" or r.get("equipment_type") == "Civilian" else "battle"
                out.append({"kind": kind, "items": {e.get("slot"): ref(e.get("id"))
                                                    for e in r if e.tag.lower() == "equipment" and e.get("id")}})
        return out

    def _character(self, c):
        skills = dict(self._skillsets.get(ref(c.get("skill_template")), {}))
        for s in c.iterfind("skills/skill"):
            skills[s.get("id")] = int(s.get("value"))
        sets = []
        for e in c.iterfind("Equipments"):
            sets += self._rosters(e)
            for s in e.findall("EquipmentSet"):
                if s.get("id"):
                    kind = "civilian" if s.get("civilian") == "true" or s.get("equipment_type") == "Civilian" else "battle"
                    sets += [r for r in self._eqsets.get(ref(s.get("id")), []) if r["kind"] == kind]
        battle = [s["items"] for s in sets if s["kind"] == "battle"] or [s["items"] for s in sets]
        level = int(c.get("level") or 1)
        tier = max(0, min(7, math.ceil((level - 5) / 5)))
        wage = WAGES[tier]
        if c.get("occupation") == "Mercenary":
            wage = int(wage * 1.5)
        return {"id": c.get("id"), "name": clean(c.get("name")), "level": level,
                "tier": tier, "wage": wage, "culture": ref(c.get("culture")),
                "occupation": c.get("occupation") or "", "group": _GROUPS.get(c.get("default_group"), c.get("default_group") or ""),
                "female": c.get("is_female") == "true", "age": float(c.get("age") or 0), "skills": skills,
                "sets": battle[:6], "upgrades": [ref(u.get("id")) for u in c.iterfind("upgrade_targets/upgrade_target")],
                "upgrade_needs": ref(c.get("upgrade_requires")),
                "traits": {t.get("id"): int(t.get("value")) for t in c.iterfind("Traits/Trait")}}

    @staticmethod
    def _parents(troops):
        ids = {t["id"]: t for t in troops}
        for t in troops:
            t["upgrades"] = [u for u in t["upgrades"] if u in ids]
            for u in t["upgrades"]:
                ids[u].setdefault("from", []).append(t["id"])

    def _settlements(self):
        out = []
        for s in self._root(self.sb / "settlements.xml").findall("Settlement"):
            comp = s.find("Components")
            comp = comp[0] if comp is not None and len(comp) else None
            if comp is None:
                continue
            kind = comp.tag
            if kind == "Town":
                kind = "Castle" if comp.get("is_castle") == "true" else "Town"
            out.append({"id": s.get("id"), "name": clean(s.get("name")), "type": kind, "culture": ref(s.get("culture")),
                        "owner": ref(s.get("owner")), "x": float(s.get("posX")), "y": float(s.get("posY")),
                        "text": clean(s.get("text")), "bound": ref(comp.get("bound")), "comp": comp.get("id"),
                        "village_type": ref(comp.get("village_type")), "prosperity": float(comp.get("prosperity") or comp.get("hearth") or 0)})
        owners = {s["id"]: s["owner"] for s in out}
        for s in out:
            if s["type"] == "Village":
                s["owner"] = owners.get(s["bound"])
        return [s for s in out if s["type"] in ("Town", "Castle", "Village", "Hideout")]

    def _workshops(self):
        out = []
        for w in self._root(self.sb / "spworkshops.xml").findall("WorkshopType"):
            prods = []
            for p in w.findall("Production"):
                prods.append({"speed": float(p.get("conversion_speed") or 1),
                              "inputs": [[ref(i.get("input_item")), int(i.get("input_count") or 1)] for i in p.iter("Input")],
                              "outputs": [[ref(o.get("output")), int(o.get("output_count") or 1)] for o in p.iter("Output")]})
            out.append({"id": w.get("id"), "name": clean(w.get("name")), "cost": int(w.get("equipment_cost") or 0),
                        "hidden": w.get("isHidden") == "true", "text": clean(w.get("description")), "productions": prods})
        return out
