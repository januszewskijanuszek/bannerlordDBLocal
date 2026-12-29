"""The user's own saved designs, builds, loadouts, armies and policy sets."""
import json
import os
import threading
import time
import uuid

KINDS = ("designs", "builds", "loadouts", "armies", "policies")


class Store:
    def __init__(self, folder):
        self.dir = folder
        self.dir.mkdir(parents=True, exist_ok=True)
        self.lock = threading.Lock()

    def _path(self, kind):
        if kind not in KINDS and kind != "settings":
            raise ValueError("Unknown collection")
        return self.dir / (kind + ".json")

    def _read(self, kind, empty):
        p = self._path(kind)
        if not p.exists():
            return empty
        try:
            return json.loads(p.read_text("utf-8"))
        except ValueError:
            # Keep the damaged file for recovery instead of overwriting it.
            p.replace(p.with_suffix(".damaged-%d.json" % int(time.time())))
            return empty

    def _write(self, kind, data):
        p = self._path(kind)
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), "utf-8")
        os.replace(tmp, p)

    def list(self, kind):
        with self.lock:
            return self._read(kind, [])

    def save(self, kind, entry):
        name = str(entry.get("name") or "").strip()[:80]
        if not name:
            raise ValueError("Give it a name first")
        with self.lock:
            rows = self._read(kind, [])
            entry = dict(entry, name=name, updated=int(time.time()))
            entry["id"] = entry.get("id") or uuid.uuid4().hex
            rows = [entry] + [r for r in rows if r["id"] != entry["id"]]
            self._write(kind, rows)
            return entry

    def delete(self, kind, entry_id):
        with self.lock:
            rows = self._read(kind, [])
            self._write(kind, [r for r in rows if r["id"] != entry_id])

    def settings(self, changes=None):
        with self.lock:
            s = self._read("settings", {})
            if changes:
                s.update(changes)
                self._write("settings", s)
            return s
