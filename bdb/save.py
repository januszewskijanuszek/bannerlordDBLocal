"""Reader for Bannerlord .sav files.

Layout: int32 length + JSON metadata, then one raw-deflate stream holding a
header archive, one archive per object, one per container, and a string table.
Objects are decoded on demand, because a campaign holds ~90k of them and the
app only needs a fraction. Files are only ever opened for reading.
"""
import json
import re
import struct
import zlib

_i32 = struct.Struct("<i").unpack_from
_u16 = struct.Struct("<H").unpack_from
_BASIC = {
    30001: "<i", 30002: "<I", 30003: "<h", 30004: "<H", 30005: "<B", 30006: "<b",
    30007: "<f", 30008: "<d", 30009: "<q", 30010: "<Q", 30020: "<?", 11005: "<I",
}
_BASIC = {k: struct.Struct(v).unpack_from for k, v in _BASIC.items()}
_FLOATS = {30011: 2, 30013: 3, 30018: 4, 30019: 4}

OBJECT, CONTAINER, STRING, _TUPLE, STRUCT, ENUM, BASIC = range(7)
_TAG = re.compile(r"\{=[^}]*\}")


class SaveError(Exception):
    pass


def _i24(b, o):
    v = b[o] | b[o + 1] << 8 | b[o + 2] << 16
    return v - 0x1000000 if v & 0x800000 else v


def _archive(b):
    """-> (folders, entries); folder = (parent, global, local, ext)."""
    count = _i32(b, 0)[0]
    q = 4
    folders = {}
    for _ in range(count):
        folders[_i24(b, q + 3)] = (_i24(b, q), _i24(b, q + 6), b[q + 9])
        q += 10
    n = _i32(b, q)[0]
    q += 4
    entries = []
    for _ in range(n):
        size = _u16(b, q + 7)[0]
        entries.append((_i24(b, q), _i24(b, q + 3), b[q + 6], b[q + 9:q + 9 + size]))
        q += 9 + size
    return folders, entries


def read_metadata(path):
    with open(path, "rb") as f:
        head = f.read(4)
        if len(head) < 4:
            raise SaveError("Empty file")
        n = _i32(head, 0)[0]
        if not 2 <= n < 5_000_000:
            raise SaveError("Not a readable Bannerlord save")
        try:
            return json.loads(f.read(n).decode("utf-8"))["List"]
        except (ValueError, KeyError) as e:
            raise SaveError("Unreadable save header") from e


class Obj(dict):
    """A decoded object: field name -> value, plus its type name and id."""
    __slots__ = ("type", "id")

    def __hash__(self):
        return self.id


class Save:
    def __init__(self, path, schema):
        self.meta = read_metadata(path)
        self.schema = schema
        with open(path, "rb") as f:
            raw = f.read()
        n = _i32(raw, 0)[0]
        try:
            data = zlib.decompress(raw[4 + n:], -15)
        except zlib.error as e:
            raise SaveError("Save data is compressed in an unsupported (older) format") from e
        try:
            self._index(data)
        except (struct.error, IndexError) as e:
            raise SaveError("Save layout is not supported (older game version)") from e
        self._cache = {}
        self._ccache = {}

    def _index(self, d):
        self._d = memoryview(d)
        size = _i32(d, 0)[0]
        head = d[4:4 + size]
        o = 4 + size

        def blobs(o):
            count = _i32(d, o)[0]
            if not 0 <= count < 20_000_000:
                raise SaveError("Save layout is not supported (older game version)")
            o += 4
            out = []
            for _ in range(count):
                n = _i32(d, o)[0]
                out.append((o + 4, n))
                o += 4 + n
            return out, o

        self._objs, o = blobs(o)
        self._conts, o = blobs(o)
        n = _i32(d, o)[0]
        _, entries = _archive(d[o + 4:o + 4 + n])
        self._strings = {i: bytes(b[4:]).decode("utf-8", "replace") for _, i, _, b in entries}
        # Type of every object, so that all objects of one type can be listed.
        folders, entries = _archive(head)
        self._types = {}
        self._ctypes = {}
        for f, _, ext, b in entries:
            if ext == 8:
                self._types[folders[f][1]] = _i32(b, 1)[0] if b[0] == 0 else None
            elif ext == 9:
                self._ctypes[folders[f][1]] = b
        names = self.schema["types"]
        self._by_type = {}
        for oid, t in self._types.items():
            name = names.get(str(t), {}).get("n")
            if name:
                self._by_type.setdefault(name, []).append(oid)

    # --- values ---------------------------------------------------------
    def _value(self, b, structs):
        kind = b[0]
        if kind in (OBJECT, CONTAINER, STRING, STRUCT):
            i = _i32(b, 4)[0]
            if i < 0:
                return None
            if kind == OBJECT:
                return ("o", i)
            if kind == CONTAINER:
                return ("c", i)
            if kind == STRING:
                return self._strings.get(i)
            return structs.get(i)
        if b[4] != 0:  # generic type id, never a plain value
            return None
        t = _i32(b, 5)[0]
        if kind == ENUM:
            return b[13:13 + _i32(b, 9)[0]].decode("utf-8", "replace")
        if t in _BASIC:
            return _BASIC[t](b, 9)[0]
        if t in _FLOATS:
            return struct.unpack_from("<%df" % _FLOATS[t], b, 9)
        return None

    def _members(self, type_id):
        return self.schema["types"].get(str(type_id), {}).get("m", {})

    def _structs(self, folders, entries):
        """Decode the custom structs stored in child folders, innermost first."""
        groups = {}
        for f, i, ext, b in entries:
            groups.setdefault(f, []).append((i, ext, b))
        children = {}
        for g, (parent, local, ext) in folders.items():
            if ext == 2:
                children.setdefault(parent, []).append((local, g))

        def build(folder):
            own = {local: build(g) for local, g in children.get(folder, ())}
            type_id = None
            for _, ext, b in groups.get(folder, ()):
                if ext == 8:
                    type_id = _i32(b, 1)[0] if b[0] == 0 else None
            names = self._members(type_id)
            out = {}
            for _, ext, b in groups.get(folder, ()):
                if ext in (2, 3):
                    key = "%d:%d" % (b[1], struct.unpack_from("<h", b, 2)[0])
                    out[names.get(key, key)] = self._value(b, own)
            return out

        return {local: build(g) for g0 in folders if folders[g0][2] != 2
                for local, g in children.get(g0, ())}

    def obj(self, ref):
        if ref is None:
            return None
        i = ref[1] if isinstance(ref, tuple) else ref
        hit = self._cache.get(i)
        if hit is not None:
            return hit
        a, n = self._objs[i]
        folders, entries = _archive(self._d[a:a + n].tobytes())
        structs = self._structs(folders, entries) if len(folders) > 1 else {}
        t = self._types.get(i)
        names = self._members(t)
        out = Obj()
        out.type = self.schema["types"].get(str(t), {}).get("n", "?")
        out.id = i
        for f, _, ext, b in entries:
            if ext in (2, 3) and folders[f][2] == 1:
                key = "%d:%d" % (b[1], struct.unpack_from("<h", b, 2)[0])
                out[names.get(key, key)] = self._value(b, structs)
        self._cache[i] = out
        return out

    def items(self, ref):
        """A container as a list of values, or of (key, value) for dictionaries."""
        if ref is None:
            return []
        i = ref[1]
        if i in self._ccache:
            return self._ccache[i]
        a, n = self._conts[i]
        folders, entries = _archive(self._d[a:a + n].tobytes())
        structs = self._structs(folders, entries) if len(folders) > 1 else {}
        keys, vals = {}, {}
        for f, idx, ext, b in entries:
            if folders[f][2] != 3:
                continue
            if ext == 4:
                keys[idx] = self._value(b, structs)
            elif ext == 5:
                vals[idx] = self._value(b, structs)
        out = [(keys[k], vals.get(k)) for k in sorted(keys)] if keys else [vals[k] for k in sorted(vals)]
        self._ccache[i] = out
        return out

    def all(self, type_name):
        return [self.obj(i) for i in self._by_type.get(type_name, ())]

    # --- text -----------------------------------------------------------
    def text(self, ref, depth=0):
        """Resolve a saved TextObject, filling in its {VARIABLES}."""
        if ref is None:
            return ""
        if isinstance(ref, (str, int, float)):
            return _TAG.sub("", str(ref))
        o = self.obj(ref) if isinstance(ref, tuple) and ref[0] == "o" else ref
        if not isinstance(o, dict):
            return ""
        raw = next((o[k] for k in ("Value", "_value") if isinstance(o.get(k), str)), "")
        s = _TAG.sub("", raw)
        if "{" in s and depth < 4:
            attrs = next((v for v in o.values() if isinstance(v, tuple) and v[0] == "c"), None)
            for k, v in (self.items(attrs) if attrs else ()):
                if isinstance(k, str) and "{" + k + "}" in s:
                    s = s.replace("{" + k + "}", self.text(v, depth + 1))
            s = re.sub(r"\{[^}]*\}", "", s)
        return s.strip()
