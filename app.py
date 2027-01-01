"""Calradia Companion: a desktop companion for Mount & Blade II: Bannerlord."""
import json
import sys
import threading
import traceback

import webview

from bdb import paths
from bdb.api import API, Backend


class Bridge:
    """The only object the page can reach."""

    def __init__(self, backend):
        self._backend = backend

    def call(self, name, args=None):
        if name not in API:
            return {"error": "Unknown call"}
        try:
            return {"ok": getattr(self._backend, name)(**(args or {}))}
        except Exception as e:
            if not isinstance(e, (ValueError, KeyError)):
                traceback.print_exc()
            return {"error": str(e).splitlines()[0] if str(e) else type(e).__name__}


def selftest():
    """Whether every part the app is built from loads. Needs neither the game nor a screen."""
    import clr  # noqa: F401
    import requests  # noqa: F401
    import System
    from PIL import Image

    from bdb import engine, update  # noqa: F401
    clr.AddReference("System.Windows.Forms")
    import webview.platforms.edgechromium  # noqa: F401
    Image.new("RGB", (4, 4)).tobytes()
    missing = [n for n in API if not callable(getattr(Backend, n, None))]
    listed = update.installed()
    wrong = [n for n, v in update.everything(listed).items() if update.sha((paths.ROOT / n).read_bytes()) != v] if listed else []
    if missing or wrong:
        raise RuntimeError("missing: %s, wrong: %s" % (missing, wrong))
    return "ok, Python %s, .NET %s, %s" % (sys.version.split()[0], System.Environment.Version, listed["version"] if listed else "from source")


def main():
    backend = Backend()
    window = webview.create_window("Calradia Companion", str(paths.UI / "index.html"), js_api=Bridge(backend),
                                   width=1440, height=900, min_size=(1000, 640), background_color="#15171b")

    def push(event, data):
        window.evaluate_js("window.onPush&&onPush(%s,%s)" % (json.dumps(event), json.dumps(data)))

    backend.push = push
    backend.window = window
    window.events.closed += backend.close
    threading.Thread(target=backend.boot, daemon=True).start()
    webview.start(debug="--debug" in sys.argv)


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        try:
            said, code = selftest(), 0
        except BaseException:
            said, code = traceback.format_exc(), 1
        with open(sys.argv[sys.argv.index("--selftest") + 1], "w", encoding="utf-8") as f:
            f.write(said)
        sys.exit(code)
    if sys.stderr is None:             # no console: keep what goes wrong in a file
        paths.USERDATA.mkdir(parents=True, exist_ok=True)
        sys.stdout = sys.stderr = open(paths.USERDATA / "app.log", "w", encoding="utf-8", buffering=1, errors="replace")
    main()
