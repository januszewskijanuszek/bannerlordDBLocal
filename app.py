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


def main():
    backend = Backend()
    window = webview.create_window("Calradia Companion", str(paths.UI / "index.html"), js_api=Bridge(backend),
                                   width=1440, height=900, min_size=(1000, 640), background_color="#15171b")

    def push(event, data):
        window.evaluate_js("window.onPush&&onPush(%s,%s)" % (json.dumps(event), json.dumps(data)))

    backend.push = push
    window.events.closed += backend.close
    threading.Thread(target=backend.boot, daemon=True).start()
    webview.start(debug="--debug" in sys.argv)


if __name__ == "__main__":
    main()
