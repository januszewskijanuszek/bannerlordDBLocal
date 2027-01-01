"""Pictures of items and people, made from the installed game's own 3D models.

The game ships no ready-made item icons or portraits; it renders them from models while you play. This module reads those
models, their materials and textures, and shapes each face from the character's face code. The page draws them (ui/pictures.js)
and hands the finished picture back to be kept, so each is drawn once. Nothing in the game folder is written to.
"""
import base64
import hashlib
import re
import struct
import threading
from array import array
from os.path import commonprefix
from xml.etree import ElementTree as ET

from .mapart import lz4_block
from .tiles import Tiles

VERSION = 2                      # raise when pictures should be drawn anew
MESH, TEXTURE, MATERIAL, SHADER = "978b8fa0", "cbcb74c9", "9313b01d", "df2865b4"           # how the type ids of entries start
STREAM, EDIT, PIXELS = "97f81dbb", "5f98413d", "0365d554"              # ... and those of their pieces
BLOCK = {"DXT1": 8, "BC4": 8, "DXT3": 16, "DXT5": 16, "BC5": 16, "BC7": 16}
PLAIN = {"R8_UNORM": 1, "R8G8B8A8_UNORM": 4}
WEIGHT, BUILD, EYE_BUMP, STILL = 60, 61, 59, (51, 62, 63)              # head shapes that do not come from the face code; the last are
                                                                       # ears under helmets, height and age, which leave the head as it is
UNDYED = ("#ccc3ab", "#ccc3ab")                                        # what the game's own thumbnails use
STAGES = ((3, "toddler"), (8, "child"), (14, "tween"), (18, "teenager"))
MAX_PICTURE = 2_000_000


def _package(path):
    """(name, type, id, description, pieces) of every model, texture and material in a .tpac file."""
    with open(path, "rb") as f:
        head = f.read(36)
        count, size = struct.unpack_from("<II", head, 24)
        b = head + f.read(size)
    p, u32 = 36, struct.Struct("<I").unpack_from
    for _ in range(count):
        kind, gid = b[p:p + 4].hex(), b[p + 16:p + 32]
        n = u32(b, p + 36)[0]
        name = b[p + 40:p + 40 + n].decode("utf-8", "replace")
        p += 40 + n
        n = struct.unpack_from("<Q", b, p)[0]
        meta = p + 8, p + 8 + n
        p += 16 + n
        n = u32(b, p)[0]
        parts, p = p + 4, p + 4 + 69 * n
        if kind in (MESH, TEXTURE, MATERIAL, SHADER):
            yield {"file": path, "name": name, "kind": kind, "id": gid, "meta": b[slice(*meta)], "parts": [
                (*struct.unpack_from("<QQQ", b, o), b[o + 24:o + 40], b[o + 40:o + 44].hex(), b[o + 68]) for o in range(parts, p, 69)]}
        p += 4 + 48 * u32(b, p)[0]


def _strings(m, o):
    """A counted list of texts, and where it ends."""
    n = struct.unpack_from("<I", m, o)[0]
    o, out = o + 4, []
    for _ in range(min(n, 100)):
        k = struct.unpack_from("<I", m, o)[0]
        out.append(m[o + 4:o + 4 + k].decode("utf-8", "replace"))
        o += 4 + k
    return out, o


def _b64(d):
    return base64.b64encode(d).decode()


class Pictures:
    def __init__(self, game, cache):
        self.modules, self.cache = game / "Modules", cache
        self.lock = threading.Lock()
        self._ids = None
        self._heads = {}
        self._was = {}           # new picture -> the one from an older drawing style that it replaces

    # --- the game's files ----------------------------------------------------
    def _open(self):
        if self._ids is not None:
            return
        ids, names = {}, {}
        for f in sorted(self.modules.glob("*/AssetPackages/*.tpac"), key=lambda f: (f.parts[-3] != "Native", str(f))):
            try:
                for e in _package(f):
                    ids.setdefault(e["id"], e)
                    names.setdefault((e["name"], e["kind"]), e)
            except (OSError, struct.error):
                continue
        self._names, self._ids = names, ids
        self._tiles = Tiles(self.modules / "Native")
        self._skins = {}
        for s in ET.fromstring((self.modules / "Native/ModuleData/skins.xml").read_text("utf-8-sig")).iter("skin"):
            self._skins[s.get("mesh_maturity_type"), s.get("gender") == "1"] = s

    @staticmethod
    def _load(e, part):
        with open(e["file"], "rb") as f:
            f.seek(part[0])
            d = f.read(part[2])
        return lz4_block(memoryview(d), part[1]) if part[5] else d

    def _material(self, e):
        """Which textures a material uses for what, and how it wants to be drawn."""
        m, maps, shader = e["meta"], {}, ""
        for i in range(4, len(m) - 15):
            x = self._ids.get(m[i:i + 16])
            if x and x["kind"] == SHADER:
                shader = x["name"]
            if x and x["kind"] == TEXTURE:
                maps.setdefault(struct.unpack_from("<I", m, i - 4)[0], x)
        words = {x.decode() for x in re.findall(rb"[\1-\x40]\0\0\0([a-z][a-z_0-9]{3,60})", m)}
        return {"name": e["name"], "maps": {k: v for k, v in maps.items() if k < 6}, "words": words, "shader": shader}

    @staticmethod
    def _texture(e, top=512):
        """A texture's compressed picture data with its smaller copies, at the largest size stored up to top."""
        m = e["meta"]
        o = _strings(m, 28 + struct.unpack_from("<I", m, 24)[0] + 13)[1]
        w, h = struct.unpack_from("<II", m, o + 5)
        f = re.search(rb"DXT[135]|BC[457]|R8G8B8A8_UNORM|R8_UNORM", m[o + 13:])
        if not f or not e["parts"]:
            return None
        f = f[0].decode()
        size = lambda w, h: (w + 3) // 4 * ((h + 3) // 4) * BLOCK[f] if f in BLOCK else w * h * PLAIN[f]
        part = max([p for p in e["parts"] if p[4] == PIXELS] or e["parts"], key=lambda p: p[1])
        while size(w, h) > part[1] and max(w, h) > 1:
            w, h = max(1, w // 2), max(1, h // 2)
        d, levels, at = Pictures._load(e, part), [], 0
        full = w, h
        while at + size(w, h) <= len(d):
            levels.append((w, h, at, size(w, h)))
            at += size(w, h)
            if max(w, h) == 1:
                break
            w, h = max(1, w // 2), max(1, h // 2)
        keep = [x for x in levels if max(x[:2]) <= top] or levels[-1:]
        a = keep[0][2]
        return {"format": f, "levels": [[w, h, o - a, n] for w, h, o, n in keep], "data": _b64(d[a:keep[-1][2] + keep[-1][3]])} if full[0] else None

    def _parts(self, e):
        """The full-detail pieces of a model: [(piece id, name, material)]."""
        m, out = e["meta"], []
        for gid in dict.fromkeys(p[3] for p in e["parts"] if p[4] == STREAM):
            at = m.find(gid)
            while at >= 0 and not (at >= 28 and m[at - 4:at] == b"\2\0\0\0" and struct.unpack_from("<I", m, at - 28)[0] < 9):
                at = m.find(gid, at + 1)
            if at < 0 or struct.unpack_from("<I", m, at - 28)[0]:
                continue
            n = struct.unpack_from("<I", m, at + 16)[0]
            name = m[at + 20:at + 20 + n].decode("utf-8", "replace")
            o = _strings(m, at + 24 + n)[1]
            out.append((gid, name, self._ids.get(m[o:o + 16]) or self._names.get((name, MATERIAL)) or self._names.get((name + "_mat", MATERIAL)) or self._kin(name)))
        return out

    def _kin(self, name):
        """Some models leave out their material; the one with the nearest name is it."""
        name = name.replace("_mesh", "")
        near = [n for n, k in self._names if k == MATERIAL and n[:6] == name[:6]]
        n = max(near, key=lambda n: (len(commonprefix((n, name))), -len(n)), default=None)
        return self._names[n, MATERIAL] if n and len(commonprefix((n, name))) >= len(name) * .6 else None

    def _streams(self, e, gid):
        """Corners of a piece: triangles, positions, normals, tangents, texture places and colours."""
        d = self._load(e, next(p for p in e["parts"] if p[3] == gid and p[4] == STREAM))
        n = struct.unpack_from("<I", d, 0)[0]
        t = 4 + 2 * n
        at = [struct.unpack_from("<QQ", d, t + 16 * i) for i in range(14)]
        cut = lambda i: d[t + at[i][0]:t + at[i][0] + at[i][1]]
        return {"index": d[4:t], "color": cut(0), "uv": cut(2), "pos": cut(4), "normal": cut(6), "tangent": cut(7)}

    # --- scenes ----------------------------------------------------------------
    def _scene(self, most=1024, small=False):
        """most: how large the textures cut for one part may be. small: for a little icon, so send little."""
        return {"parts": [], "textures": [], "small": small, "_at": {}, "_most": 256 if small else most}

    def _add(self, scene, mesh, material=None, only=None, **how):
        """Put a model into the scene; False when the game has no such model."""
        e = self._names.get((mesh, MESH))
        if not e:
            return False
        for gid, name, mat in self._parts(e):
            if only and not only(name):
                continue
            swap = material(name, mat) if material else None
            self._piece(scene, self._streams(e, gid), swap or mat, **how)
        return True

    def _piece(self, scene, s, mat, **how):
        if not mat or not s["pos"]:
            return
        m, maps = self._material(mat), {}
        for slot, t in m["maps"].items():
            if t["id"] not in scene["_at"]:
                x = self._texture(t, 128 if scene["small"] else 512)
                scene["_at"][t["id"]] = len(scene["textures"]) if x else None
                if x:
                    scene["textures"].append(x)
            if scene["_at"][t["id"]] is not None:
                maps[slot] = scene["_at"][t["id"]]
        s = self._sharpen(scene, s, m["name"], maps) or s
        w = m["words"]
        look = {"maps": maps, "test": "alpha_test" in w, "metal": m["shader"] == "pbr_metallic", "tinted": "use_vertex_colors" in w,
                "dye": "use_double_colormap_with_mask_texture" in w, "name": m["name"]}
        scene["parts"].append({**{k: _b64(v) for k, v in s.items()}, **look, **how})

    def _sharpen(self, scene, s, name, maps):
        """Many models share one huge texture whose small copy leaves them a smudge: use their own piece of the large one."""
        if 0 not in maps or name not in self._tiles.at or not s["uv"]:
            return None
        uv, (w, h) = array("f", s["uv"]), scene["textures"][maps[0]]["levels"][0][:2]
        u, v = uv[::2], uv[1::2]
        box = min(u), min(v), max(u), max(v)
        if max((box[2] - box[0]) * w, (box[3] - box[1]) * h) > (100 if scene["small"] else 400):
            return None
        got = self._tiles.cut(name, box, scene["_most"])
        if not got:
            return None
        cut, (a, b, c, d) = got
        for slot, t in cut.items():
            maps[slot] = len(scene["textures"])
            scene["textures"].append({**t, "data": _b64(t["data"])})
        uv[::2], uv[1::2] = array("f", [(x - a) / (c - a) for x in u]), array("f", [(x - b) / (d - b) for x in v])
        return {**s, "uv": uv.tobytes()}

    def _done(self, scene):
        del scene["_at"], scene["_most"]
        used = sorted({i for p in scene["parts"] for i in p["maps"].values()})      # cut textures leave the whole ones without a use
        scene["textures"] = [scene["textures"][i] for i in used]
        for p in scene["parts"]:
            p["maps"] = {k: used.index(i) for k, i in p["maps"].items()}
        return scene

    def _item(self, look, small=False):
        """look: {"kind", "meshes": [[model, height, scale along, scale across]], "materials": [...]}"""
        scene = self._scene(2048 if look["kind"].startswith("Piece") else 1024, small)
        for mesh, at, along, across in look["meshes"]:
            swap = None
            if look.get("coat"):
                coat = self._names.get((look["coat"], MATERIAL))
                swap = lambda name, mat: coat if mat and mesh == look["meshes"][0][0] else None
            self._add(scene, mesh, swap, at=at, along=along, across=across)
        scene["dyes"] = UNDYED
        scene["view"] = look["kind"]
        return self._done(scene) if scene["parts"] else None

    # --- faces -----------------------------------------------------------------
    def _head(self, mesh):
        """Head pieces with their shape keys: {time: (positions, normals)}."""
        if mesh not in self._heads:
            e, out = self._names[mesh, MESH], []
            for gid, name, mat in self._parts(e):
                part = next((p for p in e["parts"] if p[3] == gid and p[4] == EDIT), None)
                if not part:
                    continue
                d, u = self._load(e, part), struct.Struct("<I").unpack_from
                n = u(d, 0)[0]
                o = 8 + 16 * n
                nv = u(d, o)[0]
                corner = [u(d, o + 4 + 92 * i)[0] for i in range(nv)]
                o += 4 + 92 * nv
                o += 4 + 12 * u(d, o)[0]
                nk = u(d, o)[0]
                if not nk:
                    continue
                times = struct.unpack_from("<%df" % nk, d, o + 4)
                o += 4 + 4 * nk
                keys = {}
                for t in times:
                    pos = array("f", d[o + 4:o + 4 + 16 * n])
                    o += 4 + 16 * n
                    keys[round(t)] = pos, array("f", d[o + 4:o + 4 + 16 * nv])
                    o += 4 + 16 * nv
                out.append({"streams": self._streams(e, gid), "name": name, "material": mat, "corner": corner, "keys": keys})
            self._heads[mesh] = out
        return self._heads[mesh]

    @staticmethod
    def _tone(skin, tag, v):
        """A colour at place v (0-1) along one of the skin's colour scales, as the game stores it."""
        rows = [[float(x) for x in p.get("point").split(",")[:3]] for p in skin.find(tag)]
        x = max(0, min(1, v)) * (len(rows) - 1)
        i = min(int(x), len(rows) - 2)
        return [round(a + (b - a) * (x - i), 4) for a, b in zip(rows[i], rows[i + 1])]

    def _person(self, p):
        """p: {"code": 8 numbers, "weight", "build", "age", "female", "wear": [looks], "dyes"}"""
        k = [x & 0xFFFFFFFFFFFFFFFF for x in p["code"]]
        bits = lambda part, at: k[part - 1] >> at & 63
        stage = next((s for age, s in STAGES if p["age"] < age), "adult")
        skin = self._skins[stage, p["female"]]
        pick = lambda tag, i: (lambda r: r[min(i, len(r) - 1)].get("name") if r else None)(list(skin.find(tag) if skin.find(tag) is not None else []))
        scene = self._scene()
        weights = {}
        for i, key in enumerate(skin.find("deform_keys")):
            t = round(float(key.get("key_time_point")))
            if t in STILL:
                continue
            v = {WEIGHT: p["weight"], BUILD: p["build"], EYE_BUMP: 1}.get(t)
            if v is None:
                v = (k[2 + i // 16] >> 4 * (i % 16) & 15) / 15
            low, high = float(key.get("key_min") or 0), float(key.get("key_max") or 1)
            weights[t] = weights.get(t, 0) + low + (high - low) * v
        face, mouth = (self._names.get((pick(tag, i) or "", MATERIAL)) for tag, i in (("face_textures", bits(1, 12)), ("mouth_textures", bits(8, 6))))
        tone, hair = self._tone(skin, "skin_color_gradient_points", bits(1, 48) / 63), self._tone(skin, "hair_color_gradient_points", bits(1, 30) / 63)
        eyes = self._tone(skin, "eye_color_gradient_points", bits(1, 42) / 63)
        old = max(0, min(1, (p["age"] - 30) / 45))
        for h in self._head(skin.get("face_meta_mesh")):
            base = h["keys"][0]
            moved = [array("f", x) for x in base]
            for t, w in weights.items():
                if abs(w) > .001 and t in h["keys"]:
                    for out, was, now in zip(moved, base, h["keys"][t]):
                        out[:] = array("f", [o + w * (b - a) for o, a, b in zip(out, was, now)])
            flat = lambda rows, order: array("f", [x for i in order for x in rows[4 * i:4 * i + 3]]).tobytes()
            s = dict(h["streams"])
            if len(s["pos"]) != 12 * len(h["corner"]):
                continue
            rest = flat(base[0], h["corner"])
            s["pos"], s["normal"] = flat(moved[0], h["corner"]), flat(moved[1], range(len(h["corner"])))
            name = h["material"]["name"] if h["material"] else ""
            if "eye" in name:
                self._piece(scene, s, h["material"], role="eyes", tint=eyes)
            elif "mouth" in name:
                self._piece(scene, s, mouth or h["material"], role="mouth")
            else:
                self._piece(scene, s, face or h["material"], role="skin", tint=tone, old=old, rest=_b64(rest))
        for tag, i, role in (("hair_meshes", bits(1, 0), "hair"), ("beard_meshes", bits(1, 6), "beard"), ("eyebrow_meshes", bits(8, 12), "brow")):
            mesh = pick(tag, i)
            if mesh:
                self._add(scene, mesh, role=role, tint=hair, flip=role == "hair" and bool(k[7] >> 18 & 1))
        for look in p["wear"]:
            for n, (mesh, *_) in enumerate(look["meshes"]):
                forms = [mesh + "_female", mesh + "_converted", mesh] if p["female"] and look.get("gendered") else [mesh]
                any(self._add(scene, x, role="wear") for x in forms)
        self._add(scene, skin.get("body_meta_mesh"), role="body", tint=tone)
        scene["dyes"], scene["view"] = p["dyes"], "person"
        return self._done(scene)

    # --- calls -----------------------------------------------------------------
    @staticmethod
    def _name(spec, small=False, version=VERSION):
        return hashlib.sha1(repr((version, spec)).encode()).hexdigest()[:24] + ("s" if small else "")

    def warm(self):
        """Read the list of the game's models ahead of the first picture."""
        with self.lock:
            self._open()

    def get(self, spec, small=False):
        """A finished picture: {"url"}. With "shrink" it is the large one and the little one is still to be made from it, under that
        name. With "old" it was drawn in an earlier style: good enough until the new one is there. None when there is nothing yet."""
        def read(name):
            try:
                return "data:image/webp;base64," + _b64((self.cache / (name + ".webp")).read_bytes())
            except OSError:
                return None
        url = read(self._name(spec, small))
        if url:
            return {"url": url}
        url = small and read(self._name(spec))
        if url:
            return {"url": url, "shrink": self._name(spec, True)}
        url = read(self._name(spec, version=VERSION - 1))
        return {"url": url, "old": True} if url else None

    def missing(self, specs):
        """Of {key: spec}, the keys whose little icon has to be drawn from the model."""
        there = {f.stem for f in self.cache.glob("*.webp")}
        return [k for k, s in specs.items() if self._name(s, True) not in there and self._name(s) not in there]

    def model(self, spec, small=False):
        """Everything needed to draw it, or None when the game has no model for it."""
        with self.lock:
            self._open()
            m = self._person(spec["person"]) if "person" in spec else self._item(spec, small)
        name = self._name(spec, small)
        self._was[name] = self._name(spec, version=VERSION - 1)
        return m and {**m, "file": name}

    def keep(self, name, url):
        """Store a drawn picture under the name its model came with."""
        start = "data:image/webp;base64,"
        if not re.fullmatch(r"[0-9a-f]{24}s?", str(name)) or not isinstance(url, str) or not url.startswith(start) or len(url) > MAX_PICTURE:
            raise ValueError("Not a picture")
        d = base64.b64decode(url[len(start):], validate=True)
        if d[:4] != b"RIFF" or d[8:12] != b"WEBP":
            raise ValueError("Not a picture")
        self.cache.mkdir(parents=True, exist_ok=True)
        (self.cache / (name + ".webp")).write_bytes(d)
        if name in self._was:
            (self.cache / (self._was.pop(name) + ".webp")).unlink(missing_ok=True)
