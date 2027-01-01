"""Builds and installs the optional in-game module that reports live values."""
import ctypes
import os
import shutil
import subprocess
import tempfile
from ctypes import wintypes
from pathlib import Path
from xml.etree import ElementTree as ET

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
    return f.exists() and f.read_bytes().split() != (paths.APP / "mod" / "SubModule.xml").read_bytes().split()


def ticked():
    """Whether the game launcher starts the module; None when that cannot be told."""
    f = paths.documents() / "Mount and Blade II Bannerlord" / "Configs" / "LauncherData.xml"
    try:
        for m in ET.parse(f).getroot().iter("UserModData"):
            if m.findtext("Id") == NAME:
                return (m.findtext("IsSelected") or "").strip().lower() == "true"
    except (OSError, ET.ParseError):
        return None
    return False


class _Process(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("usage", wintypes.DWORD), ("pid", wintypes.DWORD), ("heap", ctypes.c_void_p), ("module", wintypes.DWORD),
                ("threads", wintypes.DWORD), ("parent", wintypes.DWORD), ("priority", wintypes.LONG), ("flags", wintypes.DWORD), ("name", wintypes.WCHAR * 260)]


def game_state():
    """"running", "launcher" or "closed". The game runs inside its launcher's process, but only the game keeps an engine log."""
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    k.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    k.Process32FirstW.argtypes = k.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(_Process)]
    k.CloseHandle.argtypes = [wintypes.HANDLE]
    shot, e, pids = k.CreateToolhelp32Snapshot(2, 0), _Process(), []
    e.size = ctypes.sizeof(e)
    more = k.Process32FirstW(shot, ctypes.byref(e))
    while more:
        if e.name.lower().startswith(("bannerlord", "taleworlds.mountandblade")):
            pids.append(e.pid)
        more = k.Process32NextW(shot, ctypes.byref(e))
    k.CloseHandle(shot)
    logs = Path(os.environ.get("PROGRAMDATA", r"C:\ProgramData")) / "Mount and Blade II Bannerlord" / "logs"
    return "running" if any((logs / ("rgl_log_%d.txt" % p)).exists() for p in pids) else "launcher" if pids else "closed"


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
    cmd += ["/r:" + str(r) for r in refs + ([std] if std else []) + [fx / "System.ValueTuple.dll"] if r.exists()]
    r = subprocess.run(cmd + [str(f) for f in sorted((paths.APP / "mod").glob("*.cs"))], capture_output=True, text=True, errors="replace",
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
