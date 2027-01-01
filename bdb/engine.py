"""Bridge to the game's own assemblies.

Loads TaleWorlds' libraries in this process and builds just enough of a game
context to ask them for real answers: weapon stats, item values, perk and
policy texts, and the names of the fields in a save file. No game process is
started and nothing in the install folder is written.
"""
import re
import struct
import threading

from pythonnet import load

try:
    load("netfx")
except RuntimeError:  # already loaded by pywebview
    pass
import clr  # noqa: E402,F401
import System  # noqa: E402
from System.Reflection import Assembly, BindingFlags  # noqa: E402

ALL = (BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic)
OWN = ALL | BindingFlags.DeclaredOnly
SLOTS = ("Blade", "Guard", "Handle", "Pommel")
MAIN_CLASS = {"Pike": "TwoHandedPolearm"}
TEMPLATE_NAMES = {
    "OneHandedSword": "One-Handed Sword", "TwoHandedSword": "Two-Handed Sword", "Dagger": "Dagger",
    "ThrowingKnife": "Throwing Knife", "OneHandedAxe": "One-Handed Axe", "TwoHandedAxe": "Two-Handed Axe",
    "ThrowingAxe": "Throwing Axe", "TwoHandedPolearm": "Polearm", "Pike": "Pike", "Javelin": "Javelin",
    "Mace": "Mace", "TwoHandedMace": "Two-Handed Mace",
}


def root_cause(e):
    while getattr(e, "InnerException", None) is not None:
        e = e.InnerException
    return "%s: %s" % (type(e).__name__, e)


class Engine:
    def __init__(self, game_dir):
        self.lock = threading.RLock()
        self.game_dir = game_dir
        self.modules = game_dir / "Modules"
        self._bins = [game_dir / "bin" / "Win64_Shipping_Client"] + [
            self.modules / m / "bin" / "Win64_Shipping_Client" for m in ("SandBox", "StoryMode")]
        inv = System.Globalization.CultureInfo.InvariantCulture
        self._invariant = inv
        System.Globalization.CultureInfo.DefaultThreadCurrentCulture = inv
        self._use_culture()
        self._resolver = System.ResolveEventHandler(self._resolve)
        System.AppDomain.CurrentDomain.AssemblyResolve += self._resolver
        self.asm = {}
        for n in ("Library", "Localization", "ObjectSystem", "Core", "CampaignSystem", "SaveSystem"):
            self.asm[n] = Assembly.LoadFrom(str(self._bins[0] / ("TaleWorlds.%s.dll" % n)))
        self.warnings = []
        self._boot()

    def _use_culture(self):
        # The game's parsers assume '.' decimals; a Polish or German Windows does not.
        System.Threading.Thread.CurrentThread.CurrentCulture = self._invariant

    def _resolve(self, _sender, args):
        name = args.Name.split(",")[0] + ".dll"
        for d in self._bins:
            if (d / name).exists():
                return Assembly.LoadFrom(str(d / name))
        return None

    def _type(self, asm, name):
        return self.asm[asm].GetType("TaleWorlds." + name)

    # --- game context ---------------------------------------------------
    def _boot(self):
        from System.Runtime.Serialization import FormatterServices
        import TaleWorlds.CampaignSystem as CS
        import TaleWorlds.Core as C
        from TaleWorlds.Localization import TextObject
        from TaleWorlds.ObjectSystem import MBObjectManager
        self.C, self.CS, self.Text = C, CS, TextObject
        Game, Camp = self._type("Core", "Core.Game"), self._type("CampaignSystem", "CampaignSystem.Campaign")
        self.om = om = MBObjectManager.Init()
        game = FormatterServices.GetUninitializedObject(Game)
        camp = FormatterServices.GetUninitializedObject(Camp)
        self._keep = (game, camp)

        def put(owner, t, names, value):
            for n in names:
                f = t.GetField(n, ALL)
                if f is not None:
                    f.SetValue(owner, value)
                    return
            raise RuntimeError("%s has no field %s" % (t.Name, names[0]))

        put(None, Game, ("_current", "<Current>k__BackingField"), game)
        put(None, Camp, ("<Current>k__BackingField", "_current"), camp)
        put(game, Game, ("<ObjectManager>k__BackingField",), om)
        Game.GetMethod("RegisterTypes", ALL).Invoke(game, [None, om, None])
        Camp.GetMethod("OnRegisterTypes", ALL).Invoke(camp, [om])
        feat = clr.GetClrType(CS.CharacterDevelopment.FeatObject)
        self._type("ObjectSystem", "ObjectSystem.MBObjectManager").GetMethod("RegisterType").MakeGenericMethod(
            feat).Invoke(om, ["Feat", "Feats", System.UInt32(9001), True, False])

        texts = C.GameTextManager()
        C.GameTexts.Initialize(texts)
        load_xml = [m for m in texts.GetType().GetMethods(ALL) if m.Name == "LoadFromXML"][0]
        for f in ("global_strings", "module_strings"):
            load_xml.Invoke(texts, [self._xml(self.modules / "Native/ModuleData" / (f + ".xml"))])

        def default(owner, t, asm, name):
            """Create e.g. DefaultPerks and hang it on its owner before its constructor runs."""
            ty = next(x for x in self.asm[asm].GetTypes() if x.Name == name)
            field = next(f for f in t.GetFields(ALL) if f.FieldType == ty)
            inst = FormatterServices.GetUninitializedObject(ty)
            field.SetValue(owner, inst)
            ty.GetConstructor(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic,
                              None, System.Type.EmptyTypes, None).Invoke(inst, None)

        for n in ("DefaultCharacterAttributes", "DefaultSkills", "DefaultBannerEffects", "DefaultItemCategories"):
            default(game, Game, "Core", n)
        for n in ("DefaultItems", "DefaultTraits", "DefaultPerks", "DefaultPolicies", "DefaultSkillEffects",
                  "DefaultBuildingTypes", "DefaultCulturalFeats"):
            try:
                default(camp, Camp, "CampaignSystem", n)
            except Exception as e:  # one missing catalog should not take the app down
                self.warnings.append("%s: %s" % (n, root_cause(e)))

        from System.Collections.Generic import List
        models = List[C.GameModel]()
        for n in ("DefaultItemCategorySelector", "DefaultItemValueModel", "DefaultRidingModel"):
            models.Add(System.Activator.CreateInstance(self._type("Core", "Core." + n)))
        put(game, Game, ("<BasicModels>k__BackingField",), C.BasicGameModels(models))

        native = self.modules / "Native/ModuleData"
        for n in ("item_modifiers", "item_modifiers_groups", "crafting_pieces", "weapon_descriptions"):
            om.LoadXml(self._xml(native / (n + ".xml")), False)
        self.pieces = {p.StringId: p for p in om.GetObjectTypeList[C.CraftingPiece]()}
        doc = self._xml(native / "crafting_templates.xml")
        for n in list(doc.SelectNodes("//UsablePiece")):  # multiplayer pieces are not loaded
            if n.Attributes["piece_id"].Value not in self.pieces:
                n.ParentNode.RemoveChild(n)
        om.LoadXml(doc, False)
        self.templates = {t.StringId: t for t in C.CraftingTemplate.All}

        for f in sorted((self.modules / "SandBoxCore/ModuleData/items").glob("*.xml")):
            om.LoadXml(self._xml(f), False)
        try:  # refers to horses from the item files, so it has to come after them
            default(camp, Camp, "CampaignSystem", "DefaultVillageTypes")
        except Exception as e:
            self.warnings.append("DefaultVillageTypes: %s" % root_cause(e))

        self._generate = self._type("Core", "Core.Crafting").GetMethod("GenerateItem", ALL)
        self._ptypes = [getattr(C.CraftingPiece.PieceTypes, s) for s in SLOTS]
        self._elements = {}
        self._blank = self.Text("x", None)

    @staticmethod
    def _xml(path):
        from System.Xml import XmlDocument
        d = XmlDocument()
        d.Load(str(path))
        for n in list(d.SelectNodes("//comment()")):
            n.ParentNode.RemoveChild(n)
        return d

    # --- smithing -------------------------------------------------------
    def _element(self, slot, piece_id, scale):
        key = (slot, piece_id, scale)
        e = self._elements.get(key)
        if e is None:
            WDE = self.C.WeaponDesignElement
            e = (WDE.CreateUsablePiece(self.pieces[piece_id], scale) if piece_id
                 else WDE.GetInvalidPieceForType(self._ptypes[slot]))
            self._elements[key] = e
        return e

    def _item(self, template, design):
        arr = System.Array[self.C.WeaponDesignElement](
            [self._element(i, p, s) for i, (p, s) in enumerate(design)])
        wd = self.C.WeaponDesign(self.templates[template], self._blank, arr, "")
        args = System.Array[System.Object]([wd, self._blank, None, None, None, None])
        self._generate.Invoke(None, args)
        return args[4]

    def main_usage(self, template, weapons):
        want = MAIN_CLASS.get(template, template)
        for i, w in enumerate(weapons):
            if str(w.WeaponClass) == want:
                return i
        return 0

    def quick(self, template, design):
        """Headline numbers only, for the optimiser. None if the parts do not make a weapon."""
        it = self._item(template, design)
        ws = it.Weapons if it is not None else None
        if ws is None or ws.Count == 0:
            return None
        w = ws[self.main_usage(template, ws)] if ws.Count > 1 else ws[0]
        return {"swing_damage": w.SwingDamage, "swing_speed": w.SwingSpeed, "thrust_damage": w.ThrustDamage,
                "thrust_speed": w.ThrustSpeed, "length": w.WeaponLength, "handling": w.Handling,
                "weight": it.Weight, "value": it.Value, "tier": it.Tierf,
                "missile_speed": w.MissileSpeed, "stack": w.MaxDataValue,
                "swing_type": int(w.SwingDamageType), "thrust_type": int(w.ThrustDamageType)}

    def weapon(self, id, made=None):
        """Value, type and materials of a weapon made of parts; None for anything else. made: how a crafted one was designed."""
        with self.lock:
            self._use_culture()
            i = self._item(made["template"], made["design"]) if made else self._known.get(id)
            if i is None or i.WeaponDesign is None:
                return None
            mats = {}
            for e in i.WeaponDesign.UsedPieces:
                if e is not None and e.IsValid:
                    for m in e.CraftingPiece.MaterialsUsed:
                        mats[str(m.Item1)] = mats.get(str(m.Item1), 0) + m.Item2
            return {"value": i.Value, "template": i.WeaponDesign.Template.StringId, "materials": mats}

    def validate(self, template, design):
        t = self.templates.get(template)
        if t is None:
            raise ValueError("Unknown weapon type: %s" % template)
        if len(design) != 4:
            raise ValueError("A design needs four slots")
        allowed = {p.StringId for p in t.Pieces}
        out = []
        for i, (pid, scale) in enumerate(design):
            usable = t.IsPieceTypeUsable(self._ptypes[i])
            if not usable:
                pid = None
            elif not pid or pid not in allowed or int(self.pieces[pid].PieceType) != i:
                raise ValueError("%s part '%s' does not fit a %s" % (SLOTS[i], pid, TEMPLATE_NAMES.get(template, template)))
            out.append((pid, max(90, min(110, int(scale or 100)))))
        return out

    def forge(self, template, design, name="Crafted weapon"):
        """Full stats of one design, every usage included."""
        with self.lock:
            self._use_culture()
            design = self.validate(template, design)
            it = self._item(template, design)
            if it is None or it.Weapons is None or it.Weapons.Count == 0:
                raise ValueError("These parts do not make a usable weapon")
            ws = list(it.Weapons)
            mats = {"Charcoal": 1}                       # every weapon takes one
            for pid, _ in design:
                if pid:
                    for m in self.pieces[pid].MaterialsUsed:
                        k = str(m.Item1)
                        mats[k] = mats.get(k, 0) + m.Item2
            return {"main": self.main_usage(template, ws), "usages": [self._usage(w) for w in ws],
                    "weight": round(it.Weight, 2), "value": it.Value, "tier": round(it.Tierf, 2),
                    "materials": mats, "geometry": self._geometry(it.WeaponDesign, design),
                    "code": self.design_code(template, design, name)}

    def _geometry(self, wd, design):
        """Where each part sits along the weapon, for the drawing."""
        piv = list(wd.PiecePivotDistances)
        out = []
        for i, (pid, scale) in enumerate(design):
            if not pid:
                continue
            p, k = self.pieces[pid], scale / 100
            at = piv[i] if piv[i] == piv[i] else 0
            out.append({"slot": SLOTS[i], "id": pid, "at": round(at, 4), "along": k, "across": k if p.FullScale else 1, "from": round(at - p.DistanceToPreviousPiece * k, 4),
                        "to": round(at + p.DistanceToNextPiece * k, 4)})
        return out

    @staticmethod
    def _usage(w):
        return {"class": str(w.WeaponClass), "id": w.WeaponDescriptionId or "", "swing_damage": w.SwingDamage,
                "swing_type": str(w.SwingDamageType), "swing_speed": w.SwingSpeed, "thrust_damage": w.ThrustDamage,
                "thrust_type": str(w.ThrustDamageType), "thrust_speed": w.ThrustSpeed, "length": w.WeaponLength,
                "handling": w.Handling, "missile_speed": w.MissileSpeed, "missile_damage": w.MissileDamage,
                "accuracy": w.Accuracy, "stack": w.MaxDataValue, "flags": [f.strip() for f in str(w.WeaponFlags).split(",")]}

    @staticmethod
    def design_code(template, design, name):
        """The game's own crafted-item XML."""
        from xml.sax.saxutils import quoteattr
        rows = ['<CraftedItem id="Crafted-%s" name=%s crafting_template="%s">' % (template, quoteattr(name), template),
                "  <Pieces>"]
        for slot, (pid, scale) in zip(SLOTS, design):
            if pid:
                extra = "" if scale == 100 else ' scale_factor="%d"' % scale
                rows.append('    <Piece id="%s" Type="%s"%s/>' % (pid, slot, extra))
        return "\n".join(rows + ["  </Pieces>", "</CraftedItem>"])

    def parse_code(self, text):
        import xml.etree.ElementTree as ET
        m = re.search(r"<CraftedItem\b.*?</CraftedItem>", text or "", re.S)
        if not m:
            raise ValueError("No weapon design found in the clipboard text")
        if "<!DOCTYPE" in m.group(0) or "<!ENTITY" in m.group(0):
            raise ValueError("Unsupported design text")
        try:
            root = ET.fromstring(m.group(0))
        except ET.ParseError as e:
            raise ValueError("The design text is damaged: %s" % e) from e
        found = {}
        for p in root.iter("Piece"):
            found[p.get("Type")] = (p.get("id"), int(float(p.get("scale_factor") or 100)))
        template = root.get("crafting_template")
        design = self.validate(template, [found.get(s, (None, 100)) for s in SLOTS])
        name = re.sub(r"\{=[^}]*\}", "", root.get("name") or "") or "Imported design"
        return {"template": template, "name": name[:80], "design": [list(d) for d in design]}

    # --- catalog --------------------------------------------------------
    def _s(self, text):
        return "" if text is None else re.sub(r"\{=[^}]*\}", "", str(text.ToString())).strip()

    def catalog(self):
        with self.lock:
            self._use_culture()
            out = {}
            for name, fn in (("templates", self._cat_templates), ("pieces", self._cat_pieces),
                             ("items", self._cat_items), ("skills", self._cat_skills), ("perks", self._cat_perks),
                             ("policies", self._cat_policies), ("buildings", self._cat_buildings),
                             ("villages", self._cat_villages), ("traits", self._cat_traits),
                             ("modifiers", self._cat_modifiers), ("quests", self._cat_quests)):
                try:
                    out[name] = fn()
                except Exception as e:
                    out[name] = []
                    self.warnings.append("%s: %s" % (name, root_cause(e)))
            return out

    def _list(self, t):
        return list(self.om.GetObjectTypeList[t]())

    def _cat_templates(self):
        return [{"id": t.StringId, "name": TEMPLATE_NAMES.get(t.StringId, t.StringId), "type": str(t.ItemType),
                 "slots": [s for i, s in enumerate(SLOTS) if t.IsPieceTypeUsable(self._ptypes[i])],
                 "pieces": [p.StringId for p in t.Pieces if not p.IsHiddenOnDesigner]}
                for t in self.templates.values()]

    def _cat_pieces(self):
        out = []
        for p in self.pieces.values():
            if p.IsHiddenOnDesigner or not p.IsValid:
                continue
            b = p.BladeData
            out.append({"id": p.StringId, "name": self._s(p.Name), "slot": str(p.PieceType), "tier": p.PieceTier,
                        "culture": p.Culture.StringId if p.Culture else None, "length": round(p.Length * 100, 1),
                        "weight": round(p.Weight, 2), "cost": p.CraftingCost, "given": bool(p.IsGivenByDefault), "empty": bool(p.IsEmptyPiece),
                        "swing": round(b.SwingDamageFactor, 2) if b else 0, "thrust": round(b.ThrustDamageFactor, 2) if b else 0,
                        "swing_type": str(b.SwingDamageType) if b else "", "thrust_type": str(b.ThrustDamageType) if b else "",
                        "materials": {str(m.Item1): m.Item2 for m in p.MaterialsUsed}})
        return out

    def look(self, i):
        """Which of the game's models make up an item: [model, height, scale along, scale across]."""
        a, h, r = i.ArmorComponent, i.HorseComponent, {"kind": str(i.ItemType), "meshes": []}
        if i.WeaponDesign is not None:
            at = list(i.WeaponDesign.PiecePivotDistances)
            for n, e in enumerate(i.WeaponDesign.UsedPieces):
                p = e.CraftingPiece if e is not None else None
                if p is None or not e.IsValid or not p.MeshName or at[n] != at[n]:
                    continue
                k = e.ScalePercentage / 100
                r["meshes"].append([p.MeshName, round(at[n], 4), k, k if p.FullScale else 1])
        elif i.MultiMeshName:
            quiver = i.HolsterWithWeaponMeshName if r["kind"] in ("Arrows", "Bolts") else None
            r["meshes"].append([quiver if quiver and quiver != "quiver" else i.MultiMeshName, 0, 1, 1])
        if a is not None and a.MultiMeshHasGenderVariations:
            r["gendered"] = True
        if h is not None and h.AdditionalMeshesNameList is not None:
            r["meshes"] += [[m.Key, 0, 1, 1] for m in h.AdditionalMeshesNameList]
            if h.HorseMaterialNames is not None and h.HorseMaterialNames.Count:
                r["coat"] = h.HorseMaterialNames[0].Name
        return r

    def piece_look(self, id):
        """The model of one crafting part, on its own."""
        p = self.pieces.get(id)
        return {"kind": "Piece" + str(p.PieceType), "meshes": [[p.MeshName, 0, 1, 1]]} if p is not None and p.MeshName else None

    def crafted_look(self, template, design):
        with self.lock:
            i = self._item(template, self.validate(template, design))
            return self.look(i) if i is not None else None

    def _cat_items(self):
        out, self.looks, self._known = [], {}, {}
        for i in self._list(self.C.ItemObject):
            if i.Name is None:
                continue
            r = {"id": i.StringId, "name": self._s(i.Name), "type": str(i.ItemType), "value": i.Value,
                 "tier": max(0, int(i.Tier) + 1), "tierf": round(i.Tierf, 2), "weight": round(i.Weight, 2),
                 "culture": i.Culture.StringId if i.Culture else None, "merch": not i.NotMerchandise,
                 "civilian": bool(i.IsCivilian), "food": bool(i.IsFood)}
            if i.ItemCategory:
                r["category"] = i.ItemCategory.StringId
            self.looks[r["id"]], self._known[r["id"]] = self.look(i), i
            a, h = i.ArmorComponent, i.HorseComponent
            if a:
                r.update(head=a.HeadArmor, body=a.BodyArmor, leg=a.LegArmor, arm=a.ArmArmor, material=str(a.MaterialType),
                         armor=a.HeadArmor + a.BodyArmor + a.LegArmor + a.ArmArmor)
            if h:
                r.update(speed=h.Speed, maneuver=h.Maneuver, charge=h.ChargeDamage, hp=h.HitPoints + h.HitPointBonus)
                r.update(carries=bool(h.IsPackAnimal), ridden=bool(h.IsMount))
            if i.Weapons is not None and i.Weapons.Count:
                r["usages"] = [self._usage(w) for w in i.Weapons]
                w = i.PrimaryWeapon
                r.update(swing=w.SwingDamage, thrust=w.ThrustDamage, sspeed=w.SwingSpeed, tspeed=w.ThrustSpeed,
                         length=w.WeaponLength, handling=w.Handling, mspeed=w.MissileSpeed, accuracy=w.Accuracy,
                         stack=w.MaxDataValue, wclass=str(w.WeaponClass))
            out.append(r)
        return out

    def _cat_skills(self):
        out = []
        for s in self._list(self.C.SkillObject):
            attr = list(s.Attributes)[0] if s.Attributes is not None and len(list(s.Attributes)) else None
            out.append({"id": s.StringId, "name": self._s(s.Name), "text": self._s(s.Description),
                        "attribute": attr.StringId if attr else "", "attribute_name": self._s(attr.Name) if attr else ""})
        return out

    def _cat_perks(self):
        return [{"id": p.StringId, "name": self._s(p.Name), "skill": p.Skill.StringId, "level": int(p.RequiredSkillValue),
                 "alt": p.AlternativePerk.StringId if p.AlternativePerk else None,
                 "primary": self._s(p.PrimaryDescription), "primary_role": str(p.PrimaryRole),
                 "secondary": self._s(p.SecondaryDescription), "secondary_role": str(p.SecondaryRole)}
                for p in self._list(self.CS.CharacterDevelopment.PerkObject) if p.Skill is not None]

    def _cat_policies(self):
        return [{"id": p.StringId, "name": self._s(p.Name), "text": self._s(p.Description),
                 "effects": [x.strip() for x in self._s(p.SecondaryEffects).split("\n") if x.strip()],
                 "authoritarian": round(p.AuthoritarianWeight, 2), "oligarchic": round(p.OligarchicWeight, 2),
                 "egalitarian": round(p.EgalitarianWeight, 2)} for p in self._list(self.CS.PolicyObject)]

    def _cat_buildings(self):
        from TaleWorlds.CampaignSystem.Settlements.Buildings import BuildingType
        return [{"id": b.StringId, "name": self._s(b.Name), "text": self._s(b.Explanation)} for b in self._list(BuildingType)]

    def _cat_villages(self):
        from TaleWorlds.CampaignSystem.Settlements import VillageType
        return [{"id": v.StringId, "name": self._s(v.ShortName),
                 "makes": [{"item": p.Item1.StringId, "name": self._s(p.Item1.Name), "per_day": round(p.Item2, 2)}
                           for p in v.Productions]} for v in self._list(VillageType)]

    def _cat_traits(self):
        return [{"id": t.StringId, "name": self._s(t.Name)} for t in
                self._list(self.CS.CharacterDevelopment.TraitObject)]

    def _cat_modifiers(self):
        return [{"id": m.StringId, "name": self._s(m.Name), "damage": m.Damage, "speed": m.Speed, "armor": m.Armor,
                 "price": round(m.PriceMultiplier, 2)} for m in self._list(self.C.ItemModifier)]

    # --- quests: their text only exists inside the compiled methods ------
    def _strings(self, method):
        body = method.GetMethodBody()
        if body is None:
            return []
        il, mod, out, i = bytes(body.GetILAsByteArray()), method.Module, [], 0
        while i < len(il) - 4:
            if il[i] == 0x72:
                tok = struct.unpack_from("<I", il, i + 1)[0]
                if tok >> 24 == 0x70:
                    try:
                        out.append(mod.ResolveString(tok))
                        i += 5
                        continue
                    except Exception:
                        pass
            i += 1
        return out

    def _cat_quests(self):
        types = list(self.asm["CampaignSystem"].GetTypes())
        for d in self._bins[1:]:
            for f in d.glob("S*.dll"):
                if f.stem in ("SandBox", "StoryMode"):
                    a = Assembly.LoadFrom(str(f))
                    try:
                        types += list(a.GetTypes())
                    except Exception:
                        continue
        out = []
        tag = re.compile(r"\{=[^}]*\}")

        def sentence(t, *names):
            for n in names:
                for m in t.GetMethods(OWN):
                    if m.Name == n:
                        for s in self._strings(m):
                            if s.startswith("{=") and len(tag.sub("", s)) > 3:
                                s = re.sub(r"\{\?[^}]*\}|\{\\\?\}|\[[^\]]*\]", "", tag.sub("", s))
                                return re.sub(r"\{(\w+)(?:\.\w+)?\}", lambda x: "‹%s›" % x[1].replace("_", " ").lower(), s).strip()
            return ""

        for t in types:
            base = t.BaseType.Name if t.BaseType is not None else ""
            if base not in ("IssueBase", "StoryModeQuestBase") or t.IsAbstract:
                continue
            title = sentence(t, "get_Title")
            if not title:
                continue
            code = re.sub(r"(Issue|Quest)$", "", t.Name)
            out.append({"id": t.Name, "title": title, "kind": "Issue" if base == "IssueBase" else "Story",
                        "code": re.sub(r"(?<=[a-z])(?=[A-Z])", " ", code), "text": sentence(t, "get_Description"),
                        "brief": sentence(t, "get_IssueBriefByIssueGiver"),
                        "solution": sentence(t, "get_IssueQuestSolutionExplanationByIssueGiver"),
                        "alternative": sentence(t, "get_IssueAlternativeSolutionExplanationByIssueGiver")})
        return out

    # --- models the save view needs ---------------------------------------
    def price_factors(self, rows):
        """[(category, store value, supply, demand)] -> price multipliers of the game's market model."""
        with self.lock:
            self._use_culture()
            if not hasattr(self, "_price"):
                self._price = System.Activator.CreateInstance(self._type(
                    "CampaignSystem", "CampaignSystem.GameComponents.DefaultTradeItemPriceFactorModel"))
                self._cats = {c.StringId: c for c in self._list(self.C.ItemCategory)}
            return [self._price.GetBasePriceFactor(self._cats[c], v, s, d, False, 0) if c in self._cats else None
                    for c, v, s, d in rows]

    def perk_bonus(self, id):
        """The numbers behind a perk: its first and second effect."""
        if not hasattr(self, "_perks"):
            self._perks = {p.StringId: (p.PrimaryBonus, p.SecondaryBonus) for p in self._list(self.CS.CharacterDevelopment.PerkObject)}
        return self._perks.get(id, (0.0, 0.0))

    def sell_ratios(self):
        """{item id: what a town pays, as a share of its market price} without a party's perks."""
        from TaleWorlds.Core import EquipmentElement, ItemObject
        self.price_factors([])
        out = {}
        with self.lock:
            for it in self._list(ItemObject):
                if it.ItemCategory is None or it.Value < 1:
                    continue
                f = self._price.GetBasePriceFactor(it.ItemCategory, 1000.0, 50.0, 40.0, True, 0)
                p = self._price.GetPrice(EquipmentElement(it, None, None, False), None, None, True, 1000.0, 50.0, 40.0)
                # small goods round badly, so they get the ratio of ordinary trade goods
                out[it.StringId] = round(min(1.0, p / (it.Value * f)), 3) if it.Value >= 100 else 0.943 if it.IsTradeGood else 0.68
        return out

    # --- save schema ----------------------------------------------------
    def schema(self):
        """Type and field names for save ids, straight from the game's definitions."""
        for d in self._bins[1:]:
            for n in ("SandBox", "StoryMode"):
                if (d / (n + ".dll")).exists():
                    Assembly.LoadFrom(str(d / (n + ".dll")))
        DC = self._type("SaveSystem", "SaveSystem.Definition.DefinitionContext")
        ctx = System.Activator.CreateInstance(DC)
        ctx.FillWithCurrentTypes()
        out = {}
        for kv in DC.GetField("_allTypeDefinitionsWithId", ALL).GetValue(ctx):
            d = kv.Value
            dt = d.GetType()
            if dt.Name not in ("TypeDefinition", "StructDefinition"):
                continue
            members = {}
            for name in ("_fields", "_properties"):
                bt = dt
                while bt.GetField(name, ALL) is None:
                    bt = bt.BaseType
                for q in bt.GetField(name, ALL).GetValue(d):
                    members["%d:%d" % (q.Key.TypeLevel, q.Key.LocalSaveId)] = q.Value.MemberInfo.Name
            sid = dt.GetProperty("SaveId").GetValue(d).GetStringId()
            out[str(sid)] = {"n": str(dt.GetProperty("Type").GetValue(d).FullName), "m": members}
        return {"types": out}
