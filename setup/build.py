"""Puts the installable app together, and writes the list of its files that updates go by.

  python setup/build.py OUT [--commit SHA] [--packs FOLDER]

OUT/tree    the installed app: the small .exe, python/, app/ and files.json
OUT/packs   the parts that change rarely (Python, each library, the .exe), as one zip each. A pack is named after what it
            is made from, so it keeps its name until that changes. --packs: packs made earlier, to be used again.
App files are not packed: installed copies fetch the changed ones straight from the commit on GitHub.
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
EXE = "Calradia Companion.exe"
PYTHON = "https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip"
PYTHON_SHA = "009d6bf7e3b2ddca3d784fa09f90fe54336d5b60f0e0f305c37f400bf83cfd3b"
PTH = "..\\app\npython311.zip\n.\nlib\n"      # the app first: its bdb folder shares a name with a module of Python
LIBS = {
    "window": ["pywebview==6.2.1", "bottle==0.13.5", "proxy_tools==0.1.0", "typing_extensions==4.16.0"],
    "dotnet": ["pythonnet==3.2.1", "clr_loader==0.3.1", "cffi==2.1.1", "pycparser==3.12"],
    "images": ["pillow==12.3.0"],
    "web": ["requests==2.34.2", "certifi==2026.7.22", "charset-normalizer==3.5.2", "idna==3.20", "urllib3==2.8.0"],
}
RECIPE = "1"          # raise it when a pack is made in another way from the same parts
UNUSED_PYTHON = ("python.exe", "pythonw.exe", "python.cat", "_msi.pyd", "_sqlite3.pyd", "sqlite3.dll")
UNUSED_LIB = ("webview/lib/*.jar", "PIL/_avif*.pyd", "PIL/_imagingft*.pyd", "bin", "**/__pycache__", "**/tests")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def files(folder):
    return {p.relative_to(folder).as_posix(): p for p in sorted(folder.rglob("*")) if p.is_file()}


def app_files():
    """{name in the installed app: name in the repository}: what git tracks of the app itself."""
    names = subprocess.run(["git", "ls-files", "app.py", "bdb", "ui", "mod"], cwd=REPO, capture_output=True, text=True, check=True).stdout.split("\n")
    return {"app/" + n: n for n in names if n}


def make_python(to):
    data = urllib.request.urlopen(PYTHON, timeout=120).read()
    if sha(data) != PYTHON_SHA:
        raise SystemExit("The Python download is not the expected one")
    with tempfile.TemporaryDirectory() as tmp:
        z = Path(tmp) / "p.zip"
        z.write_bytes(data)
        zipfile.ZipFile(z).extractall(to / "python")
    for n in UNUSED_PYTHON:
        (to / "python" / n).unlink()
    (to / "python/python311._pth").write_text(PTH, newline="\n")


def make_lib(pins):
    def make(to):
        lib = to / "python/lib"
        subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--no-deps", "--no-compile", "--disable-pip-version-check", "--only-binary=:all:",
                        "--python-version", "3.11", "--platform", "win_amd64", "--target", str(lib)] + [p for p in pins if not p.startswith("proxy_tools")], check=True)
        for p in pins:
            if p.startswith("proxy_tools"):           # only offered as source
                subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--no-deps", "--no-compile", "--disable-pip-version-check",
                                "--target", str(lib), p], check=True)
        for pattern in UNUSED_LIB:
            for p in list(lib.glob(pattern)):
                shutil.rmtree(p) if p.is_dir() else p.unlink()
    return make


def make_starter(to):
    csc = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    subprocess.run([str(csc), "/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/r:System.Windows.Forms.dll", "/win32icon:" + str(HERE / "icon.ico"),
                    "/win32manifest:" + str(HERE / "starter.manifest"), "/out:" + str(to / EXE), str(HERE / "Starter.cs")], check=True)


def text_sha(path):
    return sha(path.read_bytes().replace(b"\r\n", b"\n"))


def packs():
    """name -> (what it is made from, how)"""
    out = {"python": (PYTHON_SHA + PTH + repr(UNUSED_PYTHON), make_python)}
    for name, pins in LIBS.items():
        out[name] = (repr((pins, UNUSED_LIB)), make_lib(pins))
    out["starter"] = (text_sha(HERE / "Starter.cs") + text_sha(HERE / "starter.manifest") + sha((HERE / "icon.ico").read_bytes()), make_starter)
    return {"%s-%s.zip" % (n, sha((RECIPE + made_from).encode())[:12]): (n, make) for n, (made_from, make) in out.items()}


def main():
    a = argparse.ArgumentParser()
    a.add_argument("out", type=Path)
    a.add_argument("--commit", default="")
    a.add_argument("--packs", type=Path)
    a = a.parse_args()
    tree, packed = a.out / "tree", a.out / "packs"
    if tree.exists():
        raise SystemExit("%s already exists" % tree)
    tree.mkdir(parents=True)
    packed.mkdir(exist_ok=True)
    listed = {"commit": a.commit, "packs": {}, "files": {}}
    for zip_name, (name, make) in packs().items():
        z, earlier = packed / zip_name, a.packs / zip_name if a.packs else None
        if earlier and earlier.exists():
            if earlier.resolve() != z.resolve():
                shutil.copy2(earlier, z)
        else:
            with tempfile.TemporaryDirectory() as tmp:
                make(Path(tmp))
                with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as out:
                    for n, p in files(Path(tmp)).items():
                        out.write(p, n)
        with zipfile.ZipFile(z) as f:
            f.extractall(tree)
            inside = {i.filename: sha(f.read(i)) for i in f.infolist() if not i.is_dir()}
        listed["packs"][name] = {"zip": zip_name, "sha": sha(z.read_bytes()), "size": z.stat().st_size, "files": inside}
        print("%-9s %6.1f MB  %d files" % (name, z.stat().st_size / 1e6, len(inside)))
    for n, src in app_files().items():
        # exactly the bytes git keeps, as those are what GitHub serves
        data = subprocess.run(["git", "show", (a.commit or "HEAD") + ":" + src], cwd=REPO, capture_output=True, check=True).stdout if a.commit else (REPO / src).read_bytes()
        p = tree / n
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
        listed["files"][n] = [sha(data), len(data)]
    # the same content gives the same version, whatever else changed in the repository
    listed["version"] = sha(json.dumps([listed["files"], {k: v["zip"] for k, v in listed["packs"].items()}], sort_keys=True).encode())[:16]
    (tree / "files.json").write_text(json.dumps(listed, indent=1, sort_keys=True), "utf-8", newline="\n")
    print("version", listed["version"], "installed size %.1f MB" % (sum(p.stat().st_size for p in files(tree).values()) / 1e6))


if __name__ == "__main__":
    main()
