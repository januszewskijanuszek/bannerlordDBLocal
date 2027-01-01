"""Updates of the installed app, straight from the project's page on GitHub.

Every change on `master` that touches the app makes GitHub publish a new files.json: each file with its fingerprint. This
compares it with the installed one and fetches only what differs. Nothing in use is touched here: the checked files wait in
`update/` and the small .exe puts them in place on the next start.
"""
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote

import requests

from . import paths

REPO = "januszewskijanuszek/bannerlordDBLocal"
RELEASE = "https://github.com/%s/releases/download/app/" % REPO
SOURCE = "https://raw.githubusercontent.com/%s/" % REPO
EXE = "Calradia Companion.exe"
LIST = "files.json"
NAME = re.compile(r"(?:app|python)(?:/[\w .+-]+)+|" + re.escape(EXE))


def sha(data):
    return hashlib.sha256(data).hexdigest()


def installed():
    """The list of the installed version; None when the app runs from its source folder."""
    if paths.ROOT is None:
        return None
    return json.loads((paths.ROOT / LIST).read_text("utf-8"))


def fetch(url, size=None):
    r = requests.get(url, timeout=(10, 60), headers={"User-Agent": "CalradiaCompanion", "Cache-Control": "no-cache"})
    r.raise_for_status()
    if size is not None and len(r.content) != size:
        raise ValueError("A download arrived incomplete. Try again.")
    return r.content


def proper(listed):
    """Refuse a list that is damaged or names anything outside the app's own folders."""
    names = list(listed["files"]) + [n for p in listed["packs"].values() for n in p["files"]]
    if not all(NAME.fullmatch(n) and not any(x.strip(" .") == "" for x in n.split("/")) for n in names):
        raise ValueError("The update's file list is not valid")
    if not re.fullmatch(r"[0-9a-f]{40}", listed["commit"]) or not all(re.fullmatch(r"[\w.-]+\.zip", p["zip"]) for p in listed["packs"].values()):
        raise ValueError("The update's file list is not valid")
    return listed


def everything(listed):
    """{file: fingerprint} of a version."""
    return {**{n: v[0] for n, v in listed["files"].items()}, **{n: v for p in listed["packs"].values() for n, v in p["files"].items()}}


def compare(old, new):
    """What to download and what to remove to get from one version to another."""
    here = lambda n: (paths.ROOT / n).exists()
    was, now = everything(old), everything(new)
    files = [n for n, v in new["files"].items() if was.get(n) != v[0] or not here(n)]
    packs = [k for k, p in new["packs"].items() if any(was.get(n) != v or not here(n) for n, v in p["files"].items())]
    return {"files": files, "packs": packs, "gone": [n for n in was if n not in now],
            "size": sum(new["files"][n][1] for n in files) + sum(new["packs"][k]["size"] for k in packs)}


class Updater:
    def __init__(self):
        self.mine, self.new, self.todo = installed(), None, None

    def check(self):
        """{"installed", "version", "new": None or what it brings}"""
        if self.mine is None:
            return {"installed": False}
        new = proper(json.loads(fetch(RELEASE + LIST)))
        self.new = self.todo = None
        if new["version"] != self.mine["version"]:
            self.new, self.todo = new, compare(self.mine, new)
        return {"installed": True, "version": self.mine["version"][:7],
                "new": self.new and {"version": new["version"][:7], "files": len(self.todo["files"]) + len(self.todo["packs"]), "size": self.todo["size"]}}

    def download(self, progress=lambda done, all: None):
        """Fetch and check everything, then mark it as ready for the next start."""
        if not self.new:
            raise ValueError("There is no update to install")
        new, todo, box = self.new, self.todo, paths.ROOT / "update"
        shutil.rmtree(box, ignore_errors=True)
        was, want, put, done = everything(self.mine), everything(new), [], 0

        def keep(name, data):
            if sha(data) != want[name]:
                raise ValueError("A download was damaged. The version you have stays. Try again.")
            p = box / "new" / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(data)
            put.append(name)

        try:
            with ThreadPoolExecutor(6) as pool:
                urls = [(n, SOURCE + new["commit"] + "/" + quote(n[len("app/"):]), new["files"][n][1]) for n in todo["files"]]
                for (name, _, size), data in zip(urls, pool.map(lambda u: fetch(u[1], u[2]), urls)):
                    keep(name, data)
                    done += size
                    progress(done, todo["size"])
            for k in todo["packs"]:
                pack = new["packs"][k]
                data = fetch(RELEASE + pack["zip"], pack["size"])
                if sha(data) != pack["sha"]:
                    raise ValueError("A download was damaged. The version you have stays. Try again.")
                with zipfile.ZipFile(io.BytesIO(data)) as z:
                    for name, v in pack["files"].items():
                        if was.get(name) != v or not (paths.ROOT / name).exists():
                            keep(name, z.read(name))
                done += pack["size"]
                progress(done, todo["size"])
            (box / "new" / LIST).write_text(json.dumps(new, indent=1, sort_keys=True), "utf-8", newline="\n")
            lines = ["+" + n for n in put] + ["-" + n for n in todo["gone"]] + ["+" + LIST]
            (box / "ready.tmp").write_text("\n".join(lines), "utf-8")
            os.replace(box / "ready.tmp", box / "ready")
        except BaseException:
            shutil.rmtree(box, ignore_errors=True)
            raise

    @staticmethod
    def restart():
        """Start the app again; the new one waits until this one has closed."""
        subprocess.Popen([str(paths.ROOT / EXE), "--after", str(os.getpid())], cwd=str(paths.ROOT), close_fds=True)


# --- taking the user's own things along ------------------------------------------
KEEP = re.compile(r"(?:settings|designs|builds|loadouts|armies|policies)\.json|history/[\w.-]+\.json")
LARGEST = 200_000_000


def pack_up(folder, to):
    """Write designs, builds, settings and history into one file. Maps and pictures are left out: the app draws them again."""
    n = 0
    with zipfile.ZipFile(to, "w", zipfile.ZIP_DEFLATED) as z:
        for p in sorted(folder.rglob("*.json")):
            name = p.relative_to(folder).as_posix()
            if KEEP.fullmatch(name):
                z.write(p, name)
                n += 1
    return n


def unpack(source, folder):
    """Bring such a file back. Lists are joined, so nothing made here is lost; history is added where there is none."""
    try:
        z = zipfile.ZipFile(source)
    except zipfile.BadZipFile:
        raise ValueError("That is not a file exported by this app") from None
    with z:
        rows = [i for i in z.infolist() if KEEP.fullmatch(i.filename)]
        if not rows or sum(i.file_size for i in rows) > LARGEST:
            raise ValueError("That is not a file exported by this app")
        try:
            data = {i.filename: json.loads(z.read(i).decode("utf-8")) for i in rows}
        except ValueError:
            raise ValueError("That file is damaged") from None
    out = {"saved": 0, "history": 0, "settings": False}
    for name, new in data.items():
        p = folder / name
        try:
            have = json.loads(p.read_text("utf-8")) if p.exists() else None
        except ValueError:
            have = None
        if name.startswith("history/"):
            if have is not None:
                continue
            out["history"] += 1
        elif name == "settings.json":
            if not isinstance(new, dict):
                raise ValueError("That file is damaged")
            new.pop("game_dir", None) if not os.path.isdir(str(new.get("game_dir"))) else None
            new, out["settings"] = {**(have or {}), **new}, True
        else:
            if not isinstance(new, list) or not all(isinstance(r, dict) and r.get("id") for r in new):
                raise ValueError("That file is damaged")
            known = {r["id"] for r in have or []}
            fresh = [r for r in new if r["id"] not in known]
            out["saved"] += len(fresh)
            new = (have or []) + fresh
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(new, ensure_ascii=False, indent=1), "utf-8")
        os.replace(tmp, p)
    return out
