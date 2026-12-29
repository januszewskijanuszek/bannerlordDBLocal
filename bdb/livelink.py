"""Builds and installs the optional in-game module that reports live values."""
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from . import paths

NAME = "CalradiaLive"
CSC = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"


def target(game):
    return game / "Modules" / NAME


def installed(game):
    return (target(game) / "SubModule.xml").exists()


def outdated(game):
    """True when the copy in the game folder is older than the one this app would install."""
    f = target(game) / "SubModule.xml"
    return f.exists() and f.read_bytes() != (paths.APP / "mod" / "SubModule.xml").read_bytes()


def build(game, out_dir):
    """Compile against the installed game, so the module always matches its version."""
    if not CSC.exists():
        raise RuntimeError("The .NET Framework compiler that ships with Windows was not found")
    b = game / "bin" / "Win64_Shipping_Client"
    dll = Path(out_dir) / (NAME + ".dll")
    refs = [b / ("TaleWorlds.%s.dll" % n) for n in
            ("Core", "Library", "Localization", "ObjectSystem", "CampaignSystem", "MountAndBlade", "DotNet", "Engine", "InputSystem", "SaveSystem")]
    fx = CSC.parent
    std = next((p for p in (b / "netstandard.dll", fx / "netstandard.dll", fx / "Facades" / "netstandard.dll") if p.exists()), None)
    if std is None:
        std = next(Path(os.environ["WINDIR"]).glob("Microsoft.NET/assembly/GAC_MSIL/netstandard/*/netstandard.dll"), None)
    cmd = [str(CSC), "/nologo", "/target:library", "/optimize+", "/warn:0", "/out:" + str(dll)]
    cmd += ["/r:" + str(r) for r in refs + ([std] if std else []) if r.exists()]
    r = subprocess.run(cmd + [str(paths.APP / "mod" / (NAME + ".cs"))], capture_output=True, text=True, errors="replace",
                       timeout=90, creationflags=subprocess.CREATE_NO_WINDOW)
    if r.returncode or not dll.exists():
        raise RuntimeError("Could not build the live link: " + (r.stdout or r.stderr)[:600])
    return dll


def install(game):
    with tempfile.TemporaryDirectory() as tmp:
        dll = build(game, tmp)
        bin_dir = target(game) / "bin" / "Win64_Shipping_Client"
        bin_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(dll, bin_dir / dll.name)
        shutil.copy2(paths.APP / "mod" / "SubModule.xml", target(game) / "SubModule.xml")


def uninstall(game):
    """Remove only the files this app put there."""
    root = target(game)
    for f in (root / "bin/Win64_Shipping_Client" / (NAME + ".dll"), root / "SubModule.xml"):
        f.unlink(missing_ok=True)
    for d in (root / "bin/Win64_Shipping_Client", root / "bin", root):
        try:
            d.rmdir()
        except OSError:
            break
