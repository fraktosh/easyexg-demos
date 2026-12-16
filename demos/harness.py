"""Starts exgsim and a demo page in Chrome, for tests and for video recording."""

from __future__ import annotations

import asyncio
import json
import socket
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlencode

DEMOS = Path(__file__).resolve().parent
# Sound stays off, and the webcam is Chrome's built-in test picture.
CHROME_FLAGS = ["--mute-audio", "--autoplay-policy=no-user-gesture-required",
                "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]


def free_ports(count: int) -> list[int]:
    socks = [socket.socket() for _ in range(count)]
    for s in socks:
        s.bind(("127.0.0.1", 0))
    ports = [s.getsockname()[1] for s in socks]
    for s in socks:
        s.close()
    return ports


def run_async(coroutine):
    """asyncio.run in its own thread, because Playwright keeps a loop running in the main one."""
    with ThreadPoolExecutor(1) as pool:
        return pool.submit(asyncio.run, coroutine).result()


class Sim:
    """A running simulator process."""

    def __init__(self, mode: str, *options: str):
        self.ws, self.http = free_ports(2)
        self.url = f"ws://localhost:{self.ws}"
        self._process = subprocess.Popen(
            [sys.executable, "-m", "exgsim.cli", "--mode", mode, "--port", str(self.ws), "--control-port",
             str(self.http), "--no-keys", "--seed", "1", *options],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, text=True)
        deadline = time.monotonic() + 30
        while True:
            try:
                self.call("/status")
                return
            except OSError:
                if self._process.poll() is not None or time.monotonic() > deadline:
                    self.stop()
                    raise RuntimeError("exgsim did not start")
                time.sleep(0.1)

    def call(self, path: str, body: dict | None = None):
        data = None if body is None else json.dumps(body).encode()
        with urllib.request.urlopen(f"http://127.0.0.1:{self.http}{path}", data, timeout=5) as r:
            return json.load(r)

    def event(self, kind: str, **params) -> None:
        self.call("/event", {"type": kind, **params})

    def events(self, kind: str | None = None) -> list[dict]:
        return [e for e in self.call("/events") if kind in (None, e["type"])]

    def stop(self) -> None:
        self._process.terminate()
        try:
            self._process.wait(10)
        except subprocess.TimeoutExpired:
            self._process.kill()
            self._process.wait()
        self._process.stdout.close()


@contextmanager
def chrome(*flags: str):
    """An installed Chrome with an empty profile, or Playwright's Chromium."""
    from playwright.sync_api import Error, sync_playwright

    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(channel="chrome", args=[*CHROME_FLAGS, *flags])
        except Error:
            browser = p.chromium.launch(args=[*CHROME_FLAGS, *flags])
        try:
            yield browser
        finally:
            browser.close()


def page_url(demo: str, sim: Sim, **query) -> str:
    return f"{(DEMOS / demo / 'index.html').as_uri()}?{urlencode({'ws': sim.url, **query})}"
