"""HTTP control API and the live plot page.

GET  /            live plot page
GET  /status      mode, rate, artifacts, state of each player
GET  /events      ground truth; ?since=ID returns only newer events
POST /event       {"type": "blink", "player": 0, "delay": 0, ...parameters}
POST /artifacts   {"mains": false, "pop": true, ...}
"""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib import resources
from urllib.parse import parse_qs, urlparse

MAX_BODY = 64 * 1024


def make_server(engine, host: str, port: int, ws_ports: list[int]) -> ThreadingHTTPServer:
    page = resources.files("exgsim").joinpath("static/index.html").read_bytes()

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):
            pass

        def _send(self, code: int, body: bytes, kind: str = "application/json") -> None:
            self.send_response(code)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            # Demos open from file://, so any origin may use this simulator API.
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _json(self, code: int, value) -> None:
            self._send(code, json.dumps(value).encode())

        def do_OPTIONS(self):
            self._send(204, b"")

        def do_GET(self):
            url = urlparse(self.path)
            if url.path == "/":
                self._send(200, page, "text/html; charset=utf-8")
            elif url.path == "/status":
                self._json(200, {**engine.status(), "ws_ports": ws_ports})
            elif url.path == "/events":
                try:
                    since = int(parse_qs(url.query).get("since", ["0"])[0])
                except ValueError:
                    return self._json(400, {"error": "since must be an integer"})
                self._json(200, engine.log.since(since))
            else:
                self._json(404, {"error": "not found"})

        def do_POST(self):
            try:
                length = int(self.headers.get("Content-Length", 0))
            except ValueError:
                length = -1
            if not 0 <= length <= MAX_BODY:
                self.close_connection = True
                return self._json(413, {"error": "bad or too large body"})
            raw = self.rfile.read(length)
            try:
                body = json.loads(raw or b"{}")
                if not isinstance(body, dict):
                    raise ValueError("body must be a JSON object")
                if self.path == "/event":
                    kind = body.pop("type", None)
                    if not isinstance(kind, str):
                        raise ValueError("type is required")
                    engine.trigger(kind, body.pop("player", 0), body.pop("delay", 0), **body)
                    self._json(200, {"ok": True, "t": engine.time_of(engine.n)})
                elif self.path == "/artifacts":
                    engine.set_artifacts(body)
                    self._json(200, engine.status()["artifacts"])
                else:
                    self._json(404, {"error": "not found"})
            except (ValueError, TypeError) as exc:
                self._json(400, {"error": str(exc)})

    server = ThreadingHTTPServer((host, port), Handler)
    server.daemon_threads = True
    return server


def start(server: ThreadingHTTPServer) -> None:
    threading.Thread(target=server.serve_forever, name="exgsim-http", daemon=True).start()
