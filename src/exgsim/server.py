"""WebSocket streaming in the PiEEG-server protocol.

Works with any engine that has: fs, channels, t0, n, generate(count),
time_of(n), skip_time(seconds), describe().
"""

from __future__ import annotations

import asyncio
import json
import logging
import time

import numpy as np
from scipy import signal
from websockets.asyncio.server import broadcast, serve
from websockets.exceptions import ConnectionClosed

log = logging.getLogger("exgsim")

TICK = 0.01  # seconds between blocks
MAX_LAG = 1.0  # a longer stall is skipped instead of sent as a burst


class StreamFilter:
    """Optional bandpass and notch, the same designs PiEEG-server uses."""

    def __init__(self, fs: float, channels: int):
        self.fs, self.channels = fs, channels
        self.notch_freq = 50.0
        self._band: list | None = None
        self._notch: list | None = None

    @property
    def status(self) -> dict:
        return {"filter": self._band is not None, "notch_filter": self._notch is not None,
                "notch_freq": self.notch_freq}

    def _stage(self, sos):
        return [sos, np.zeros((len(sos), self.channels, 2))]

    def command(self, msg: dict) -> None:
        """Apply a set_filter or set_notch command. Raises ValueError if invalid."""
        on = msg.get("enabled", True)
        if msg["cmd"] == "set_filter":
            if not on:
                self._band = None
                return
            low, high = float(msg.get("lowcut", 1.0)), float(msg.get("highcut", 40.0))
            if not 0 < low < high < self.fs / 2:
                raise ValueError("filter edges out of range")
            self._band = self._stage(signal.butter(5, [low, high], btype="band", fs=self.fs, output="sos"))
        else:
            if not on:
                self._notch = None
                return
            freq, q = float(msg.get("freq", 50.0)), float(msg.get("q", 30.0))
            if not (1 <= freq < self.fs / 2 and 1 <= q <= 1000):
                raise ValueError("notch parameters out of range")
            self._notch = self._stage(signal.tf2sos(*signal.iirnotch(freq, q, self.fs)))
            self.notch_freq = freq

    def apply(self, block: np.ndarray) -> np.ndarray:
        for stage in (self._band, self._notch):
            if stage:
                block, stage[1] = signal.sosfilt(stage[0], block, axis=1, zi=stage[1])
        return block


class Port:
    """One WebSocket endpoint that carries some of the engine's channels."""

    def __init__(self, engine, port: int, rows: slice, extra: dict):
        self.engine, self.port, self.rows, self.extra = engine, port, rows, extra
        self.channels = len(range(*rows.indices(engine.channels)))
        self.clients: set = set()
        self.filter = StreamFilter(engine.fs, self.channels)

    def welcome(self) -> dict:
        return {"status": "connected", "sample_rate": self.engine.fs, "channels": self.channels,
                **self.filter.status, "recording": False, **self.engine.describe(), **self.extra}

    async def handle(self, ws) -> None:
        await ws.send(json.dumps(self.welcome()))
        self.clients.add(ws)
        try:
            async for raw in ws:
                self._command(raw)
        except ConnectionClosed:
            pass
        finally:
            self.clients.discard(ws)

    def _command(self, raw) -> None:
        try:
            msg = json.loads(raw)
            if isinstance(msg, dict) and msg.get("cmd") in ("set_filter", "set_notch"):
                self.filter.command(msg)
            else:
                log.info("ignored client message: %.100s", raw)
        except (ValueError, TypeError) as exc:
            log.warning("bad client command: %s", exc)

    def send(self, n0: int, block: np.ndarray) -> None:
        rows = self.filter.apply(block[self.rows])  # keep filter state current with no client
        if not self.clients:
            return
        for i, sample in enumerate(np.round(rows, 2).T.tolist()):
            frame = {"t": self.engine.time_of(n0 + i), "n": n0 + i, "channels": sample}
            broadcast(self.clients, json.dumps(frame))


def make_ports(engine, port: int, layout: str = "channels", extra: dict | None = None) -> list[Port]:
    extra = extra or {}
    if layout == "channels":
        return [Port(engine, port, slice(None), extra)]
    return [Port(engine, port + i, slice(i, i + 1), {**extra, "player": i}) for i in range(engine.channels)]


async def stream(engine, ports: list[Port], host: str = "localhost", started: asyncio.Event | None = None) -> None:
    """Serve until cancelled, or until a finite engine (a replay) runs out."""
    servers = []
    try:
        for p in ports:
            servers.append(await serve(p.handle, host, p.port, compression=None, ping_interval=20))
        if started:
            started.set()
        engine.t0 = time.time() - engine.n / engine.fs
        origin, first = time.monotonic(), engine.n
        while True:
            await asyncio.sleep(TICK)
            due = first + int((time.monotonic() - origin) * engine.fs) - engine.n
            if due > MAX_LAG * engine.fs:
                lost = due / engine.fs - TICK
                origin += lost
                engine.skip_time(lost)
                log.warning("stream stalled for %.1f s; clock moved forward", lost)
                continue
            if due > 0:
                n0 = engine.n
                block = engine.generate(due)
                if block.shape[1] == 0:
                    return
                for p in ports:
                    p.send(n0, block)
    finally:
        for server in servers:
            server.close()
        for server in servers:
            await server.wait_closed()
