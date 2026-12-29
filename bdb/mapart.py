"""Draws the campaign map from the installed game's own terrain: heights, biomes and trees.

terrain.bin holds a 16 x 16 grid of 16-bit height tiles, navmesh.bin the terrain type of every walkable
polygon, flora.bin each tree and scene.xscene the lakes and bridges. Everything is read-only; the finished pictures are cached in userdata.
"""
import base64
import io
import json
import math
import struct
from xml.etree import ElementTree as ET

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageMath

VERSION = 3
IDS = 1696
LAND = 2048
SEA = 1.72          # the height the map's ships float at
BLOCKED = 99
SIZE = 3072
TILES, TILE = 16, 256
PLAIN, DESERT, SNOW, FOREST, STEPPE, FORD, MOUNTAIN, LAKE, WATER, RIVER, CANYON, RURAL = 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 13, 14
WET = {LAKE, WATER, RIVER, FORD, 18, 19, 22}
LOOK = {PLAIN: (112, 122, 66), DESERT: (205, 176, 124), SNOW: (226, 230, 234), FOREST: (84, 101, 54), STEPPE: (158, 150, 90),
        MOUNTAIN: (126, 117, 100), CANYON: (176, 130, 90), RURAL: (138, 136, 76), 15: (92, 104, 66), 16: (214, 186, 134), 20: (206, 188, 142)}
BIOME = {PLAIN: ("Plains", "#8fb35c"), FOREST: ("Forest", "#3f7d46"), STEPPE: ("Steppe", "#d3c566"), DESERT: ("Desert", "#ecc489"),
         CANYON: ("Canyon", "#c9804f"), MOUNTAIN: ("Mountains", "#9a8f88"), SNOW: ("Snow", "#eef2f5"), RURAL: ("Farmland", "#c3d17a"),
         RIVER: ("Rivers and lakes", "#5fa3cf"), WATER: ("Sea", "#3f78a8")}


def lz4_block(s, size):
    """Plain LZ4 block decoder; these files are mostly stored images, so this stays fast."""
    o, i = bytearray(), 0
    while True:
        token = s[i]
        i += 1
        n = token >> 4
        if n == 15:
            while True:
                n += s[i]
                i += 1
                if s[i - 1] != 255:
                    break
        o += s[i:i + n]
        i += n
        if len(o) >= size or i >= len(s):
            return bytes(o[:size])
        back = s[i] | s[i + 1] << 8
        i += 2
        n = (token & 15) + 4
        if n == 19:
            while True:
                n += s[i]
                i += 1
                if s[i - 1] != 255:
                    break
        if not back:
            raise ValueError("The map's terrain file is not in the expected format")
        at = len(o) - back
        if back >= n:
            o += o[at:at + n]
        else:
            o += (bytes(o[at:]) * (n // back + 1))[:n]


def _inside(x, y, quad):
    side = [(b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) for a, b in zip(quad, quad[1:] + quad[:1])]
    return all(v >= 0 for v in side) or all(v <= 0 for v in side)


class MapArt:
    def __init__(self, game, cache):
        self.dir = game / "Modules/SandBox/SceneObj/Main_map"
        self.cache = cache

    def _key(self):
        parts = [(self.dir / n).stat() for n in ("terrain.bin", "navmesh.bin", "flora.bin")]
        return "%d-%d-%s" % (VERSION, SIZE, "-".join("%x" % (int(p.st_mtime) ^ p.st_size) for p in parts))

    def get(self):
        """{'world': units across, 'look': data url, 'biome': data url, 'land': data url, 'ids': data url, 'legend': [...]}"""
        meta, key = self.cache / "map.json", self._key()
        names = {"look": "map-look.jpg", "biome": "map-biome.jpg", "land": "map-land.png", "ids": "map-ids.png"}
        try:
            info = json.loads(meta.read_text("utf-8"))
        except (OSError, ValueError):
            info = {}
        if info.get("key") != key or not all((self.cache / n).exists() for n in names.values()):
            self.cache.mkdir(parents=True, exist_ok=True)
            look, biome, land, ids, used = self.render()
            look.save(self.cache / names["look"], quality=88)
            biome.save(self.cache / names["biome"], quality=88)
            land.save(self.cache / names["land"])
            ids.save(self.cache / names["ids"])
            info = {"key": key, "world": self.world, "used": sorted(used), "bridges": self.bridges}
            meta.write_text(json.dumps(info), "utf-8")
        out = {"world": info["world"], "bridges": info["bridges"], "legend": [[*BIOME[k], k] for k in BIOME if k in info["used"] or k in (RIVER, WATER)]}
        for k, n in names.items():
            out[k] = "data:image/%s;base64,%s" % ("png" if n.endswith("png") else "jpeg", base64.b64encode((self.cache / n).read_bytes()).decode())
        return out

    # --- reading the game's files ------------------------------------------
    def _scene(self):
        root = ET.parse(self.dir / "scene.xscene").getroot()
        a = root.find(".//terrain[@node_size]")
        if a is None:
            raise ValueError("The map scene has no terrain")
        self.world = float(a.get("node_dimension_x")) * float(a.get("node_size"))
        self.low, self.high = float(a.get("min_height")), float(a.get("max_height"))
        self.lakes, spans = [], []
        nums = lambda t, k, d: [float(v) for v in t.get(k, d).split(",")]
        for e in root.find("entities").findall("game_entity"):
            t, name, kind = e.find("transform"), e.get("name") or "", e.get("prefab") or e.get("old_prefab_name") or ""
            if t is None or not (kind == "water_plane" or "bridge" in kind or name in ("wooden_brige", "stone_bridge")):
                continue
            (x, y, z), turn, s = nums(t, "position", "0,0,0"), nums(t, "rotation_euler", "0,0,0")[2], nums(t, "scale", "1,1,1")
            if kind == "water_plane":
                self.lakes.append((x, y, z, turn, s[0], s[1]))
                continue
            parts = []
            for c in e.iterfind("children/game_entity"):
                q = c.find("transform")
                if q is not None and "bridge" in (c.get("name") or "") + (c.get("prefab") or ""):
                    u = nums(q, "position", "0,0,0")
                    parts.append((u[0] * s[0], u[1] * s[1], nums(q, "rotation_euler", "0,0,0")[2]))
            wood = name == "wooden_brige"
            if parts:
                u, v = (sum(p[i] for p in parts) / len(parts) for i in (0, 1))
                x, y = x + u * math.cos(turn) - v * math.sin(turn), y + u * math.sin(turn) + v * math.cos(turn)
                reach = max(math.hypot(p[0] - q[0], p[1] - q[1]) for p in parts for q in parts) + (1.3 if wood else 0.42 * s[1])
                turn += parts[0][2] if wood else 0
            else:
                reach = 5 * s[0] if kind == "map_bridge_a" else 0.42 * s[1]
            # these models run along their own y axis, all but map_bridge_a, which runs along x
            turn += 0 if kind == "map_bridge_a" else math.pi / 2
            spans.append([x, y, turn % math.pi, reach, "wood" if wood else "stone"])
        # one long bridge is laid out as loose pieces: join those that continue each other
        self.bridges = []
        for b in spans:
            near = [g for g in self.bridges if any(math.hypot(b[0] - o[0], b[1] - o[1]) < 2.5 for o in g)]
            self.bridges = [g for g in self.bridges if g not in near] + [[b, *(o for g in near for o in g)]]
        joined = []
        for g in self.bridges:
            ends = [(b[0] + k * b[3] / 2 * math.cos(b[2]), b[1] + k * b[3] / 2 * math.sin(b[2])) for b in g for k in (-1, 1)]
            p, q = max(((p, q) for p in ends for q in ends), key=lambda e: math.dist(*e))
            joined.append({"x": round((p[0] + q[0]) / 2, 2), "y": round((p[1] + q[1]) / 2, 2), "turn": round(g[0][2], 3), "len": round(math.dist(p, q), 1), "kind": g[0][4]})
        self.bridges = joined

    def _heights(self):
        b = (self.dir / "terrain.bin").read_bytes()
        chunks = {}
        for k in range(5):
            tag, _, off, _, size = struct.unpack_from("<4sIIII", b, 12 + k * 20)
            chunks[tag] = (off, size)
        off, size = chunks[b"HGHT"]
        at = struct.unpack_from("<%dI" % (TILES * TILES), b, off)
        raw = lz4_block(memoryview(b)[off + 4 * TILES * TILES + 40:], size)
        h = Image.new("I;16", (TILES * TILE + 1, TILES * TILE + 1))
        for k, o in enumerate(at):
            tile = Image.open(io.BytesIO(raw[o + 4:]))
            h.paste(tile, (k % TILES * TILE, k // TILES * TILE))
        h = h.convert("I").convert("F").resize((SIZE, SIZE), Image.Resampling.BILINEAR)
        span = (self.high - self.low) / 65535
        return ImageMath.lambda_eval(lambda a: a["h"] * span + self.low, h=h.transpose(Image.Transpose.FLIP_TOP_BOTTOM))

    def _polygons(self):
        b = (self.dir / "navmesh.bin").read_bytes()
        q = lz4_block(memoryview(b)[0x30:], struct.unpack_from("<I", b, 16)[0])
        n = struct.unpack_from("<I", q, 4)[0]
        k = SIZE / self.world
        flat = struct.unpack_from("<%df" % (3 * n), q, 8)
        pts = [(flat[i] * k, SIZE - flat[i + 1] * k) for i in range(0, 3 * n, 3)]
        p = 8 + 12 * n
        p += 4 + 24 * struct.unpack_from("<I", q, p)[0]
        count = struct.unpack_from("<I", q, p)[0]
        p += 4
        out = []
        for _ in range(count):
            m = struct.unpack_from("<I", q, p)[0]
            if not 3 <= m <= 8:
                raise ValueError("The map's walkable mesh is not in the expected format")
            corners = struct.unpack_from("<%dI" % m, q, p + 4)
            out.append((struct.unpack_from("<i", q, p + 4 + 8 * m + 8)[0], [pts[i] for i in corners]))
            p += 25 + 8 * m
        return out

    def _trees(self):
        b = (self.dir / "flora.bin").read_bytes()
        k, p, out = SIZE / self.world, 12, []
        for _ in range(struct.unpack_from("<I", b, 8)[0]):
            n = struct.unpack_from("<I", b, p)[0]
            if n > 200 or p + n + 88 > len(b):
                break
            x, y = struct.unpack_from("<2f", b, p + 4 + n + 52)
            out.append((b[p + 4:p + 4 + n], x * k, SIZE - y * k))
            p += 88 + n
        return out

    # --- drawing ----------------------------------------------------------
    @staticmethod
    def _l(expr, **images):
        return ImageMath.lambda_eval(lambda a: a["convert"](a["min"](a["max"](expr(a), 0), 255), "L"), **images)

    def _spread(self, polys, colors):
        """Colour every pixel, letting the biomes run on into land the walkable mesh does not cover."""
        s = 768
        k = s / SIZE
        small, mask = Image.new("RGB", (s, s)), Image.new("L", (s, s))
        d, m = ImageDraw.Draw(small), ImageDraw.Draw(mask)
        for t, pts in polys:
            if t in colors:
                xy = [(x * k, y * k) for x, y in pts]
                d.polygon(xy, fill=colors[t])
                m.polygon(xy, fill=255)
        out = Image.new("RGB", (s, s), colors[PLAIN])
        for r in (90, 40, 16, 6, 2):
            mb = mask.filter(ImageFilter.GaussianBlur(r))
            bands = [self._l(lambda a: a["float"](a["c"]) * 255 / a["max"](a["float"](a["m"]), 1), c=c, m=mb)
                     for c in small.filter(ImageFilter.GaussianBlur(r)).split()]
            out.paste(Image.merge("RGB", bands), mask=mb.point(lambda v: min(255, v * 4) if v > 6 else 0))
        return out.resize((SIZE, SIZE), Image.Resampling.BICUBIC)

    def render(self):
        self._scene()
        h, polys, l = self._heights(), self._polygons(), self._l
        used = {t for t, _ in polys}
        # water: the sea and lakes by how high their surface stands, rivers by the mesh
        wet, k = Image.new("L", (SIZE, SIZE)), SIZE / self.world
        d, held = ImageDraw.Draw(wet), []
        for x, y, z, turn, a, b in self.lakes:
            c, s = math.cos(turn), math.sin(turn)
            held.append([((x + u * a / 2 * c - v * b / 2 * s) * k, SIZE - (y + u * a / 2 * s + v * b / 2 * c) * k) for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
        for t, pts in polys:
            if t in (RIVER, FORD, 22) or (t == LAKE and not any(_inside(sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts), q) for q in held)):
                d.polygon(pts, fill=255)
        wet = wet.filter(ImageFilter.GaussianBlur(2))
        for q, (_, _, z, *_) in zip(held, self.lakes):
            box = Image.new("L", (SIZE, SIZE))
            ImageDraw.Draw(box).polygon(q, fill=255)
            wet = ImageChops.lighter(wet, ImageChops.multiply(box, l(lambda a: (z - a["h"]) * 1500 + 128, h=h)))
        sea = l(lambda a: (SEA - a["h"]) * 1500 + 128, h=h)
        dry = Image.new("L", (SIZE, SIZE))
        d = ImageDraw.Draw(dry)
        for t, pts in polys:
            if t not in WET:
                d.polygon(pts, fill=255)
        sea = ImageChops.subtract(sea, dry.filter(ImageFilter.GaussianBlur(1.5)))
        water = ImageChops.lighter(wet, sea)
        # light from the north-west
        dx = ImageMath.lambda_eval(lambda a: a["r"] - a["l"], r=_shift(h, -1, 0), l=_shift(h, 1, 0))
        dy = ImageMath.lambda_eval(lambda a: a["r"] - a["l"], r=_shift(h, 0, -1), l=_shift(h, 0, 1))
        shade = l(lambda a: 128 + (a["x"] + a["y"]) * 165, x=dx, y=dy)
        steep = l(lambda a: ((a["x"] * a["x"] + a["y"] * a["y"]) ** 0.5 - 0.22) * 420, x=dx, y=dy).filter(ImageFilter.GaussianBlur(1.2))
        north = Image.linear_gradient("L").rotate(180).resize((SIZE, SIZE))  # 255 at the top, 0 at the bottom
        # --- the look of the land
        look = self._spread(polys, LOOK)
        grain = Image.effect_noise((SIZE // 2, SIZE // 2), 11).resize((SIZE, SIZE), Image.Resampling.BICUBIC)
        look = ImageChops.overlay(look, Image.merge("RGB", [grain] * 3))
        look.paste((116, 106, 92), mask=steep.point(lambda v: int(v * 0.8)))
        snow = l(lambda a: a["max"]((a["h"] - 15.5) * 45, (a["n"] - 163) * 5 + (a["h"] - 5) * 9), h=h, n=north.convert("F"))
        look.paste((232, 236, 240), mask=ImageChops.subtract(snow, steep.point(lambda v: v // 2)).point(lambda v: int(v * 0.82)))
        look = self._forest(look, north)
        look = self._relief(look, shade, 1.0)
        look = self._water(look, water, (66, 112, 134), (31, 62, 88))
        # --- plain biome colours
        rgb = {t: tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) for t, (_, c) in BIOME.items()}
        biome = self._spread(polys, {t: c for t, c in rgb.items() if t not in WET})
        crisp = Image.new("RGB", (SIZE, SIZE))
        mask = Image.new("L", (SIZE, SIZE))
        d, m = ImageDraw.Draw(crisp), ImageDraw.Draw(mask)
        for t, pts in polys:
            if t in rgb and t not in WET:
                d.polygon(pts, fill=rgb[t])
                m.polygon(pts, fill=255)
        crisp = crisp.filter(ImageFilter.ModeFilter(7))
        biome.paste(crisp, mask=mask.filter(ImageFilter.MinFilter(3)))
        # the far north has no walkable mesh: it is snowfield
        far = l(lambda a: (a["n"] - 170) * 12, n=north.convert("F"))
        biome.paste(rgb[SNOW], mask=ImageChops.subtract(far, dry.filter(ImageFilter.GaussianBlur(12)).point(lambda v: min(255, v * 3))))
        used.add(SNOW)
        biome = self._relief(biome, shade, 0.55)
        biome = self._water(biome, water, rgb[RIVER], rgb[WATER])
        # where realm colours go: all land, and a hint of them on rivers so borders do not break off there
        land = Image.composite(Image.new("L", (LAND, LAND), 110), ImageChops.invert(sea.resize((LAND, LAND), Image.Resampling.BOX)), wet.resize((LAND, LAND), Image.Resampling.BOX))
        land = ImageChops.darker(land, ImageChops.invert(sea.resize((LAND, LAND), Image.Resampling.BOX)))
        return look, biome, land, self._ids(polys, water, wet, north), used

    @staticmethod
    def _ids(polys, water, wet, north):
        """The terrain type of every spot, for the page to look up under the mouse."""
        ids = Image.new("L", (IDS, IDS), BLOCKED)
        d, k = ImageDraw.Draw(ids), IDS / SIZE
        for t, pts in polys:
            d.polygon([(x * k, y * k) for x, y in pts], fill=t, outline=t)
        free = ids.point(lambda v: 255 if v == BLOCKED else 0)
        small = (IDS, IDS)
        cold = ImageChops.multiply(free, north.resize(small).point(lambda v: 255 if v > 172 else 0))
        ids.paste(SNOW, mask=cold)
        # the mesh is rough along the shore: what the picture shows as water or land has the last word
        blue = water.resize(small, Image.Resampling.BOX).point(lambda v: 255 if v > 127 else 0)
        wets = ids.point(lambda v: 255 if v in WET else 0)
        ids.paste(BLOCKED, mask=ImageChops.multiply(wets, ImageChops.invert(blue)))
        ids.paste(WATER, mask=ImageChops.multiply(ImageChops.invert(wets), blue))
        lake = wet.resize(small, Image.Resampling.BOX).point(lambda v: 255 if v > 127 else 0)
        ids.paste(LAKE, mask=ImageChops.multiply(lake, ids.point(lambda v: 255 if v == WATER else 0)))
        return ids

    @staticmethod
    def _relief(im, shade, strength):
        flat = shade.point(lambda v: int(128 + (v - 128) * strength))
        return ImageChops.hard_light(im, Image.merge("RGB", [flat] * 3))

    def _water(self, im, water, shallow, deep):
        far = water.resize((768, 768)).filter(ImageFilter.GaussianBlur(9)).resize((SIZE, SIZE), Image.Resampling.BICUBIC)
        body = Image.composite(Image.new("RGB", im.size, deep), Image.new("RGB", im.size, shallow), far.point(lambda v: max(0, min(255, (v - 130) * 2))))
        return Image.composite(body, im, water)

    def _forest(self, im, north):
        """A soft shadow and a crown for each tree in the scene."""
        crown, shadow = Image.new("RGBA", im.size), Image.new("L", im.size)
        c, s = ImageDraw.Draw(crown), ImageDraw.Draw(shadow)
        for i, (name, x, y) in enumerate(self._trees()):
            if not (0 <= x < SIZE and 0 <= y < SIZE):
                continue
            v = (i * 7919) % 17 - 8
            if b"palm" in name:
                fill, r = (112 + v, 122 + v, 58), 1.7
            elif b"pine" in name or b"spruce" in name or b"fir" in name:
                fill, r = (47 + v, 70 + v, 45), 2.1
            elif b"tree" in name or b"oak" in name or b"birch" in name:
                fill, r = (70 + v, 90 + v, 42), 2.3
            elif b"bush" in name or b"grass" in name:
                continue
            else:
                continue
            s.ellipse((x - r + 1.2, y - r + 1.4, x + r + 1.6, y + r + 1.8), fill=95)
            c.ellipse((x - r, y - r, x + r, y + r), fill=(*fill, 235))
        im.paste((24, 28, 18), mask=shadow.filter(ImageFilter.GaussianBlur(0.8)))
        im.paste(crown.convert("RGB"), mask=crown.getchannel("A"))
        return im


def _shift(im, x, y):
    return im.transform(im.size, Image.Transform.AFFINE, (1, 0, -x, 0, 1, -y))
