# Calradia Companion

Desktop companion for Mount & Blade II: Bannerlord.

**Install:** download [Calradia.Companion.Setup.exe](https://github.com/januszewskijanuszek/bannerlordDBLocal/releases/download/app/Calradia.Companion.Setup.exe) and run it. Python is not needed.
Windows may warn that the publisher is unknown, because the installer is not signed. When a new version comes out, the app shows
"New version is available" at the top; an update downloads only the files that changed.

**From source:** `Calradia Companion.bat` or `python app.py`.

- Game data is read from the installed game each start, so it always matches your version.
- Saves are opened read-only. Only saves from the installed version line (e.g. 1.5.x) are listed.
- The map is drawn once from the game's own terrain (heights, biomes, trees) and cached in `userdata/map`.
- History is kept per campaign in `userdata/history`: one entry per in-game day, from the saves and from the live link while tracking.
- While tracking, Windows notifications tell what needs attention. Choose which ones on the overview, under "Choose notifications".
- The live link writes down every payment you make or receive in `Documents/Mount and Blade II Bannerlord/CalradiaCompanion/gold`, one file per campaign. Economy > Gold reads it.
- Item icons and portraits are drawn once from the game's own 3D models and kept in `userdata/pictures`.
- Politics shows war exhaustion, non-aggression pacts and plots only when the save uses the Diplomacy mod.
- Your designs, builds, loadouts, armies and policy sets are stored in `userdata/`, or in `%LOCALAPPDATA%\Calradia Companion` for the installed app. Click the version at the bottom of the menu to export or import them.
- From source it needs `pip install -r requirements.txt`, Windows, and WebView2 (part of Windows 11).

Run `python check.py` before each push and after a game update. In about half a minute it reads the game and a few saves, opens every page,
and says what is broken. After a game update the app also checks itself and tells you what no longer works.

`bdb/engine.py` calls the game's own libraries, `bdb/save.py` decodes saves, `bdb/world.py` interprets them,
`mod/` is the optional in-game live link, `ui/` is the interface.

Everything on `master` reaches the installed copies: `.github/workflows/release.yml` builds it with `setup/build.py`, tries the installer and publishes
it as the release "app". Changes that do not touch the app itself, such as this file, do not count as a new version.
