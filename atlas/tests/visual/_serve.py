"""Shared helper: serve tests/visual/harness/dist on 127.0.0.1 for Playwright (stdlib only)."""
import functools
import http.server
import os
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(HERE, "harness", "dist")


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # keep test output clean
        pass


def start_server():
    handler = functools.partial(_Quiet, directory=DIST)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    port = httpd.server_address[1]
    return httpd, f"http://127.0.0.1:{port}/index.html"
