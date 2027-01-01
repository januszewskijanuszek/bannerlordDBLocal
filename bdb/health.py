"""Does everything the app takes from the game still work? Asked after each game update, and by check.py."""
import tempfile
from pathlib import Path

from . import livelink, paths
from .banners import Banners
from .mapart import MapArt
from .world import World


def counts(static):
    return {k: len(v) for k, v in static.items() if isinstance(v, (list, dict))}


def run(b, before=None, done=lambda r: None):
    """b: the started backend; before: counts() from the last good time. Returns [{"name", "ok", "note"}]; ok is None when it could
    not be tried. Nothing of the user's is touched: whatever gets drawn goes to a folder that is thrown away."""
    out, tmp = [], tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
    folder, world = Path(tmp.name), None

    def data():
        now = counts(b.static)
        gone = [k for k, n in now.items() if not n]
        less = ["%s %d, was %d" % (k, n, before[k]) for k, n in now.items() if before and n < before.get(k, 0) * .9]
        assert not gone, "nothing found for " + ", ".join(gone)
        assert not less, "much less than before: " + ", ".join(less)
        return "%d items, %d troops, %d weapon parts" % (now["items"], now["troops"], now["pieces"])

    def forge():
        slots, parts = ("Blade", "Guard", "Handle", "Pommel"), {p["id"]: p for p in b.static["pieces"]}
        for t in b.static["templates"]:
            own = [parts[p] for p in t["pieces"] if p in parts]
            design = [[next((p["id"] for p in own if p["slot"] == s), None) if s in t["slots"] else None, 100] for s in slots]
            r = b.forge(t["id"], design)
            assert r, "no result for " + t["name"]
        return "%d weapon types" % len(b.static["templates"])

    def saves():
        nonlocal world
        rows, seen = b.saves(), {}
        for s in rows:
            seen.setdefault(s["game"], s["file"])
        if not rows:
            return None
        for file in list(seen.values())[:4]:
            w = World(paths.saves_dir() / file, b.schema, b.static, b.engine.price_factors)
            t = w.tables()
            assert len(t["heroes"]) > 100 and len(t["settlements"]) > 100 and len(t["parties"]) > 10, "%s looks nearly empty" % file
            assert t["summary"]["player"] is not None, "no player in %s" % file
            world = world or w
        return "%d campaigns opened" % min(4, len(seen))

    def models():
        kinds = {}
        for i in b.static["items"]:
            if b._look("item:" + i["id"]):
                kinds.setdefault(i["type"], i["id"])
        bad = [t for t, i in kinds.items() if not b.picture_model("icon:item:" + i)]
        assert kinds and len(bad) < len(kinds) / 4, "no model for " + ", ".join(bad[:5])
        assert b.picture_model("piece:" + b.static["pieces"][0]["id"]), "no model for weapon parts"
        return "%d kinds of items" % (len(kinds) - len(bad))

    def faces():
        if not world:
            return None
        face = world.face(world.main)
        assert face, "no face in the save"
        assert b._pictures.model({"person": {**face, "wear": [], "dyes": ["#808080", "#808080"]}}), "no model for the head"
        return "portraits can be drawn"

    def textures():
        b._pictures.warm()
        t = b._pictures._tiles
        assert t.ok and t.cut("weapon_crafting", (.1, .1, .15, .2), 256), "the large textures cannot be read, so weapons look blurred"
        return "%d materials" % len(t.at)

    def chart():
        assert MapArt(b.game, folder / "map").get(), "nothing was drawn"
        return "drawn from the game's terrain"

    def flags():
        if not world:
            return None
        some = dict(list(world.banners().items())[:12])
        got = Banners(b.game, folder / "banners").urls(some)
        assert got and all(got.values()), "flags stay empty"
        return "%d drawn" % len(got)

    def link():
        livelink.build(b.game, folder)
        return "builds for this version"

    for name, test in (("Items, troops and perks", data), ("Smithing", forge), ("Saves", saves), ("3D models and icons", models), ("Portraits", faces),
                       ("Sharp weapon textures", textures), ("Map", chart), ("Clan flags", flags), ("Live link", link)):
        try:
            note = test()
            r = {"name": name, "ok": None if note is None else True, "note": note or "no save from this game version yet"}
        except Exception as e:
            r = {"name": name, "ok": False, "note": (str(e).splitlines() or [""])[0][:200] or type(e).__name__}
        out.append(r)
        done(r)
    tmp.cleanup()
    return out
