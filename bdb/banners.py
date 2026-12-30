"""Draws clan banners the way the game does, from the installed game's own symbol sheets.

A banner is a list of layers on a 1528 x 1528 field: a background pattern, then symbols placed by size, position,
rotation and mirroring. Symbols come from 4 x 4 sheets (red: outline, green: fill, alpha: shape) kept in core.tpac,
background patterns from the small previews in gauntlet_ui.tpac. Nothing in the game folder is written to.
"""
import base64
import hashlib
import io
import re
import struct
from xml.etree import ElementTree as ET

from PIL import Image

from .mapart import lz4_block

VERSION = 3
FIELD, VIEW = 1528, 680          # the whole field, and how much of its middle a flag shows
W, H, FINE = 144, 184, 2           # flag size, drawn this many times larger first
TEXTURE = "cbcb74c9"             # how a texture entry's type id starts


def package(path):
    """(name, type, id, description, pieces) of everything in a .tpac file."""
    with open(path, "rb") as f:
        head = f.read(36)
        count, size = struct.unpack_from("<II", head, 24)
        b = head + f.read(size)
    p, out = 36, []
    for _ in range(count):
        kind, gid = b[p:p + 16].hex(), b[p + 16:p + 32]
        n = struct.unpack_from("<I", b, p + 36)[0]
        p += 40
        name = b[p:p + n].decode("utf-8", "replace")
        p += n
        n = struct.unpack_from("<Q", b, p)[0]
        meta = b[p + 8:p + 8 + n]
        p += 16 + n
        n = struct.unpack_from("<I", b, p)[0]
        p += 4
        parts = [(*struct.unpack_from("<QQQ", b, p + 69 * i), b[p + 69 * i + 68]) for i in range(n)]
        p += 69 * n
        if p + 4 <= len(b) and struct.unpack_from("<I", b, p)[0]:
            raise ValueError("Unexpected layout in %s" % path.name)
        p += 4
        out.append((name, kind, gid, meta, parts))
    return out


class Banners:
    def __init__(self, game, cache):
        self.native = game / "Modules" / "Native"
        self.modules, self.cache = game / "Modules", cache
        self._sheets, self._symbols = {}, {}
        self.colors, self.icons = {}, {}
        for f in [self.native / "ModuleData/banner_icons.xml", *sorted(self.modules.glob("*/ModuleData/banner_icons.xml"))]:
            try:
                root = ET.parse(f).getroot()
            except (OSError, ET.ParseError):
                continue
            for x in root.iter("Color"):
                self.colors.setdefault(int(x.get("id")), tuple(int(x.get("hex")[-6:][i:i + 2], 16) for i in (0, 2, 4)))
            for x in root.iter("Icon"):
                self.icons.setdefault(int(x.get("id")), (x.get("material_name"), int(x.get("texture_index") or 0)))

    def _texture(self, path, entry, width):
        off, size, stored, packed = entry[4][0]
        with open(path, "rb") as f:
            f.seek(off)
            d = f.read(stored)
        if packed:
            d = lz4_block(memoryview(d), size)
        return Image.frombytes("RGBA", (width, size // width), d, "bcn", (7, "BC7") if b"BC7" in entry[3] else (3, "BC3"))

    def _sheet(self, material):
        if material not in self._sheets:
            path = self.native / "AssetPackages/core.tpac"
            if not hasattr(self, "_core"):
                self._core = package(path)
            m = next((x for x in self._core if x[0] == material and not x[1].startswith(TEXTURE)), None)
            t = m and next((x for x in self._core if x[1].startswith(TEXTURE) and x[2] in m[3]), None)
            self._sheets[material] = self._texture(path, t, 2048) if t else None
        return self._sheets[material]

    def _symbol(self, i):
        if i not in self._symbols:
            material, k = self.icons.get(i, (None, 0))
            sheet = material and self._sheet(material)
            self._symbols[i] = sheet.crop((k % 4 * 512, k // 4 * 512, k % 4 * 512 + 512, k // 4 * 512 + 512)).resize((256, 256), Image.Resampling.BOX) if sheet else None
        return self._symbols[i]

    def _pattern(self, i):
        """White where a background shows its first colour, black where it shows the second."""
        if not hasattr(self, "_patterns"):
            path = self.native / "AssetPackages/gauntlet_ui.tpac"
            t = next(x for x in package(path) if x[0] == "ui_bannericons_1")
            text = (self.native / "GUI/NativeSpriteData.xml").read_text("utf-8")
            at = {int(n): (int(x), int(y)) for n, x, y in re.findall(r"<Name>(\d+)</Name>\s*<Width>100</Width>\s*<Height>100</Height>\s*<SheetX>(\d+)</SheetX>\s*<SheetY>(\d+)</SheetY>", text)}
            self._patterns = (self._texture(path, t, 4096), at)
        im, at = self._patterns
        return im.crop((at[i][0], at[i][1], at[i][0] + 100, at[i][1] + 100)).convert("L") if i in at else None

    @staticmethod
    def _place(layer, im, k, size):
        """Resize, mirror and turn a picture, then put it where the layer wants it on an empty sheet."""
        w, h = (max(1, min(6000, round(abs(v) * k))) for v in layer["size"])
        im = im.resize((w, h), Image.Resampling.BILINEAR)
        if layer["mirror"]:
            im = im.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        turn = layer["turn"] * 360 % 360
        if turn:
            im = im.rotate(turn, Image.Resampling.BILINEAR, expand=True)
        out = Image.new(im.mode, size)
        x, y = ((p - FIELD / 2) * k + s / 2 for p, s in zip(layer["pos"], size))
        out.paste(im, (round(x - im.width / 2), round(y - im.height / 2)))
        return out

    def draw(self, layers):
        size = (W * FINE, H * FINE)
        k = size[0] / VIEW
        tone = lambda i: self.colors.get(i, (128, 128, 128))
        back = layers[0]
        im = Image.new("RGB", size, tone(back["color"]))
        if back["mesh"] != 11 and back["color"] != back["color2"]:
            pattern = self._pattern(back["mesh"])
            if pattern:
                w, h = back["size"]
                back = {**back, "size": (min(w, 3000), min(h, 3000))}
                im = Image.composite(im, Image.new("RGB", size, tone(back["color2"])), self._place(back, pattern, k, size))
        for x in layers[1:]:
            s = self._symbol(x["mesh"])
            if not s:
                continue
            stroke, fill, _, shape = self._place(x, s, k, size).split()
            if x["stroke"]:
                im.paste(tone(x["color2"]), mask=shape)
            im.paste(tone(x["color"]), mask=fill)
        return im.resize((W, H), Image.Resampling.LANCZOS)

    def urls(self, clans):
        """{clan: layers} -> {clan: picture as a data url}. Finished flags are kept between sessions."""
        self.cache.mkdir(parents=True, exist_ok=True)
        out = {}
        for sid, layers in clans.items():
            f = self.cache / (hashlib.sha1(repr((VERSION, layers)).encode()).hexdigest()[:20] + ".png")
            try:
                d = f.read_bytes()
            except OSError:
                b = io.BytesIO()
                self.draw(layers).save(b, "PNG")
                d = b.getvalue()
                f.write_bytes(d)
            out[sid] = "data:image/png;base64," + base64.b64encode(d).decode()
        self._sheets.clear()
        return out
