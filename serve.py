#!/usr/bin/env python3
"""Static dev server for the EWB Cornell site.

`python3 -m http.server` sends no Cache-Control header, so browsers fall back
to heuristic freshness (roughly 10% of the file's age) and will happily serve
stale HTML for days without ever revalidating. That is why edited pages appear
unchanged on reload. This handler is the same static server with caching off.

Only this computer can reach it, and it never serves the portal's folder, hidden
files or anything else the live site leaves out. To open the site on a phone on
the same Wi-Fi, run `HOST=0.0.0.0 python3 serve.py`.
"""

import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "3456"))
ROOT = os.path.realpath(os.path.dirname(os.path.abspath(__file__)))
PRIVATE = {"portal", "claude outputs", "node_modules"}


class NoCacheHandler(SimpleHTTPRequestHandler):
    def send_head(self):
        # Compared in lower case, because macOS opens /PORTAL/ as /portal/.
        real = os.path.realpath(self.translate_path(self.path))
        parts = [p for p in os.path.relpath(real, ROOT).lower().split(os.sep) if p != "."]
        if parts and (parts[0] in PRIVATE or any(p.startswith(".") for p in parts)):
            self.send_error(404)
            return None
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def log_message(self, fmt, *args):
        if "304" not in (args[1] if len(args) > 1 else ""):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    os.chdir(ROOT)
    print(f"EWB Cornell dev server (no-cache) -> http://localhost:{PORT}")
    ThreadingHTTPServer((HOST, PORT), NoCacheHandler).serve_forever()
