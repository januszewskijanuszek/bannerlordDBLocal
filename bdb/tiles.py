"""Full-size textures. The game's packages only hold small copies of many textures; the large ones live cut into tiles of
128 pixels (plus a border) in Modules/Native/TileSets: an index (.gts) and page files (.gtp). This cuts out the piece of a
texture that a model really uses, still compressed, with its smaller copies. Nothing in the game folder is written to.
"""
import mmap
import re
import struct

SIZE, BORDER = 128, 2            # a tile's own pixels, and its border in blocks of 4 pixels
ROW = SIZE // 4 + 2 * BORDER     # blocks in one row of a stored tile
FORMS = ("BC7", "BC5", "BC1")      # how those layers are stored
LAYERS = {0: 0, 2: 1, 4: 2}      # a material's colour, normal and shine maps, as layers of the tile set
BYTES = {"BC7": 16, "BC5": 16, "BC3": 16, "DXT5": 16, "BC1": 8, "DXT1": 8, "BC4": 8}
NAMES = {"BC3": "DXT5", "BC1": "DXT1"}


def plain(form, r, g, b):
    """One compressed block of a single colour."""
    if form == "BC5":
        return bytes([r, r]) + bytes(6) + bytes([g, g]) + bytes(6)
    if form in ("BC1", "DXT1"):
        return struct.pack("<HHI", *[(r * 31 + 127) // 255 << 11 | (g * 63 + 127) // 255 << 5 | (b * 31 + 127) // 255] * 2, 0)
    bits, at = 1 << 6, 7                             # BC7, its mode with one pair of colours for the whole block
    for v in (r, r, g, g, b, b, 255, 255):
        bits |= (v >> 1) << at
        at += 7
    return (bits | 3 << at).to_bytes(16, "little")


def unpack(s):
    """Plain FastLZ decoder."""
    far, c, i, n, o = s[0] >> 5, s[0] & 31, 1, len(s), bytearray()
    while True:
        if c >= 32:
            k, back = (c >> 5) - 1, (c & 31) << 8
            if k == 6:
                while True:
                    k += s[i]
                    i += 1
                    if not far or s[i - 1] != 255:
                        break
            back += s[i]
            i += 1
            if far and back == 8191:
                back = (s[i] << 8 | s[i + 1]) + 8191
                i += 2
            k, back = k + 3, back + 1
            at = len(o) - back
            if at < 0:
                raise ValueError("Unexpected texture data")
            o += o[at:at + k] if back >= k else (bytes(o[at:]) * (k // back + 1))[:k]
        else:
            o += s[i:i + c + 1]
            i += c + 1
        if i >= n:
            return bytes(o)
        c = s[i]
        i += 1


class Tiles:
    def __init__(self, native):
        self.folder = native / "TileSets"
        self._pages = {}
        self.at = {}             # material name -> (x, y, width, height) in the tile set
        self.ok = False
        try:
            self._open()
            self.ok = True
        except (OSError, struct.error, ValueError, IndexError):
            pass

    def _open(self):
        with open(self.folder / "Bannerlord.gts", "rb") as f:
            b = self.b = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
        get = lambda fmt, at: struct.unpack_from("<" + fmt, b, at)
        if b[:4] != b"GRPG" or get("II", 52) != (SIZE + 8 * BORDER,) * 2:
            raise ValueError("Unknown tile set")
        self.layers, self.levels = get("I", 28)[0], [get("IIQ", get("Q", 44)[0] + 16 * i) for i in range(get("I", 40)[0])]
        self.flat, self.page = get("Q", 72)[0], get("I", 128)[0]
        files, at = get("IQ", 132)
        step = (get("Q", 148)[0] - at) // files // 8 * 8
        self.files = [b[at + step * i:at + step * i + 512].decode("utf-16-le").split("\0")[0] for i in range(files)]
        n, at = get("IQ", 156)
        self.blocks = {}
        for i in range(n):
            key, codec, size, o = get("IIIQ", at + 20 * i)
            if codec == 9:
                form = re.search(rb"BC\d|DXT\d", b[o + 34:o + size])
                self.blocks[key] = (b[o + 2:o + 18].split(b"\0")[0], form[0].decode() if form else None)
        n, at = get("IQ", 144)
        d, places = b[at:at + n], {}
        for m in re.finditer(rb"NAME\x02\x00(..)", d, re.S):
            size = struct.unpack("<H", m[1])[0]
            name = d[m.end():m.end() + size].decode("utf-16-le", "replace").rstrip("\0")
            r = re.match(rb".{0,4}?WDTH\x03\x00\x04\x00(.{4})HGHT\x03\x00\x04\x00(.{4})XXXX\x03\x00\x04\x00(.{4})YYYY\x03\x00\x04\x00(.{4})", d[m.end() + size:m.end() + size + 60], re.S)
            if r:
                w, h, x, y = (struct.unpack("<I", v)[0] for v in r.groups())
                places[name] = x, y, w, h
        for name, number in re.findall(r'<Import Name="([^"]+)"[^>]*VirtualName="(\d+)"', (self.folder / "ValidMaterials.xml").read_text("utf-8-sig")):
            if number in places:
                self.at.setdefault(name, places[number])

    def _tile(self, layer, level, x, y):
        """One tile as (format, compressed blocks), or None where nothing is stored."""
        w, h, at = self.levels[level]
        if not (0 <= x < w and 0 <= y < h):
            return None
        i = struct.unpack_from("<I", self.b, at + 4 * (layer + self.layers * (y * w + x)))[0]
        if i & 0x80000000:
            return None
        file, page, chunk = struct.unpack_from("<HHH", self.b, self.flat + 12 * i)
        if file not in self._pages:
            if len(self._pages) > 24:
                self._pages.pop(next(iter(self._pages))).close()
            with open(self.folder / self.files[file], "rb") as f:
                self._pages[file] = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
        p, start = self._pages[file], page * self.page
        o = start + struct.unpack_from("<I", p, start + (0 if page else 24) + 4 + 4 * chunk)[0]
        codec, key, size = struct.unpack_from("<III", p, o)
        if codec == 0 and size >= 3 and layer < len(FORMS):
            return FORMS[layer], plain(FORMS[layer], *p[o + 12:o + 15]) * (ROW * ROW)
        pack, form = self.blocks.get(key, (None, None))
        if codec != 9 or form not in BYTES:
            return None
        d = p[o + 12:o + 12 + size]
        return form, unpack(d) if pack == b"lz77" else d

    def cut(self, name, box, most=2048):
        """The part of a material's textures inside box (u0, v0, u1, v1): ({map: texture}, new box), or None."""
        place = self.at.get(name)
        if not self.ok or not place:
            return None
        x, y, w, h = place
        u0, v0, u1, v1 = box
        if min(box) < -.01 or max(box) > 1.01:       # repeats the texture; it cannot be cut
            return None
        level, grid = 0, 64
        while max((u1 - u0) * w, (v1 - v0) * h) / 2 ** level > most - 2 * grid:
            level += 1
        s = 2 ** level
        lo = [max(0, int(v * n / s) - 4) // grid * grid for v, n in ((u0, w), (v0, h))]
        hi = [min(-(-n // s), -(-(int(v * n / s) + 5) // grid) * grid) for v, n in ((u1, w), (v1, h))]
        if (x | y) % (s * grid) or min(hi[0] - lo[0], hi[1] - lo[1]) < grid:
            return None
        out = {}
        for slot, layer in LAYERS.items():
            levels, data, form = [], bytearray(), None
            for k in range(5):
                if level + k >= len(self.levels):
                    break
                a, b = [(p // s + q) >> k for p, q in zip((x, y), lo)], [(q - p) >> k for p, q in zip(lo, hi)]
                got = self._area(layer, level + k, a[0] // 4, a[1] // 4, b[0] // 4, b[1] // 4)
                if not got or form not in (None, got[0]):
                    break
                form = got[0]
                levels.append([b[0], b[1], len(data), len(got[1])])
                data += got[1]
            if levels:
                out[slot] = {"format": NAMES.get(form, form), "levels": levels, "data": bytes(data)}
        return (out, (lo[0] * s / w, lo[1] * s / h, hi[0] * s / w, hi[1] * s / h)) if 0 in out else None

    def _area(self, layer, level, x, y, w, h):
        """w x h blocks from block x, y on, put together from the tiles they lie in."""
        n, tiles, form = SIZE // 4, {}, None
        for ty in range(y // n, (y + h - 1) // n + 1):
            for tx in range(x // n, (x + w - 1) // n + 1):
                t = self._tile(layer, level, tx, ty)
                if t:
                    form = t[0]
                    tiles[tx, ty] = t[1]
        if not form:
            return None
        z, out = BYTES[form], bytearray()
        for by in range(y, y + h):
            bx = x
            while bx < x + w:
                k = min(n - bx % n, x + w - bx)
                d = tiles.get((bx // n, by // n))
                o = ((by % n + BORDER) * ROW + bx % n + BORDER) * z
                out += d[o:o + k * z] if d else bytes(k * z)
                bx += k
        return form, bytes(out)
