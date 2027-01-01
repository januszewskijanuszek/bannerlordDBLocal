"""Where the game, the saves and this app's own data live."""
import ctypes
import os
import re
import winreg
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
# The installed app has a list of its files one folder up. Its data lives elsewhere, out of the way of updates.
ROOT = APP.parent if (APP.parent / "files.json").exists() and APP.name == "app" else None
USERDATA = Path(os.environ["LOCALAPPDATA"]) / "Calradia Companion" if ROOT else APP / "userdata"
UI = APP / "ui"


def documents():
    buf = ctypes.create_unicode_buffer(260)
    ctypes.windll.shell32.SHGetFolderPathW(None, 5, None, 0, buf)
    return Path(buf.value)


def saves_dir():
    return documents() / "Mount and Blade II Bannerlord" / "Game Saves"


def live_file():
    return documents() / "Mount and Blade II Bannerlord" / "CalradiaCompanion" / "live.json"


def find_game(override=None):
    """The Bannerlord install folder, from settings or the Steam libraries."""
    candidates = [Path(override)] if override else []
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam") as k:
            steam = Path(winreg.QueryValueEx(k, "SteamPath")[0])
        libs = [steam]
        vdf = steam / "steamapps" / "libraryfolders.vdf"
        if vdf.exists():
            text = vdf.read_text("utf-8", "replace")
            libs += [Path(p.replace("\\\\", "\\")) for p in re.findall(r'"path"\s+"([^"]+)"', text)]
        candidates += [p / "steamapps" / "common" / "Mount & Blade II Bannerlord" for p in libs]
    except OSError:
        pass
    for c in candidates:
        if (c / "bin" / "Win64_Shipping_Client" / "TaleWorlds.Core.dll").exists():
            return c
    return None
