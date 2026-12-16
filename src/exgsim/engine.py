"""The simulator engine: N independent players, one sample clock, one event log."""

from __future__ import annotations

import threading
import time
from collections import deque

import numpy as np

from .frontend import ADCS, ARTIFACTS, DEFAULT_ARTIFACTS, Artifacts, FrontEnd
from .signals import MODES, SOURCES, UnsupportedEvent

DEFAULT_RATE = {"ecg": 500, "emg": 1000, "eog": 250, "eeg": 250}
DEFAULT_GAIN = {"ecg": 1048, "emg": 221, "eog": 221, "eeg": 1048}


class EventLog:
    """Thread-safe ground truth. ``t`` is the time stamp of sample ``n``."""

    def __init__(self, keep: int = 100_000):
        self._items: deque[dict] = deque(maxlen=keep)
        self._lock = threading.Lock()
        self._next = 0
        self.listeners: list = []

    def add(self, event: dict) -> None:
        with self._lock:
            event = {"id": self._next, **event}
            self._next += 1
            self._items.append(event)
        for listener in self.listeners:
            listener(event)

    def since(self, first_id: int = 0) -> list[dict]:
        with self._lock:
            return [e for e in self._items if e["id"] >= first_id]


class Simulator:
    """Generates blocks of shape (players, samples) in µV at the electrodes."""

    def __init__(self, mode: str = "eog", fs: int | None = None, players: int = 1,
                 seed: int | None = None, artifacts=DEFAULT_ARTIFACTS, gain: int | None = None,
                 adc: str = "esp32", mains_hz: float = 50.0, mains_uv: float | None = None,
                 pops_per_min: float = 2.0, motions_per_min: float = 1.0,
                 t0: float | None = None, **source_options):
        if mode not in MODES:
            raise ValueError(f"mode must be one of {', '.join(MODES)}")
        if not 1 <= players <= 16:
            raise ValueError("players must be between 1 and 16")
        self.mode = mode
        self.fs = int(fs or DEFAULT_RATE[mode])
        if not 100 <= self.fs <= 4000:
            raise ValueError("sample rate must be between 100 and 4000 Hz")
        if adc not in ADCS:
            raise ValueError(f"adc must be one of {', '.join(ADCS)}")
        self.players = players
        self.channels = players
        self.gain = int(gain or DEFAULT_GAIN[mode])
        self.adc = {"name": adc, **ADCS[adc]}
        self.artifacts = dict.fromkeys(ARTIFACTS, False)
        self.set_artifacts({name: True for name in artifacts})
        self.t0 = time.time() if t0 is None else t0
        self.n = 0
        self.log = EventLog()
        self._lock = threading.RLock()
        self._sources, self._noise, self._fronts = [], [], []
        for player, seq in enumerate(np.random.SeedSequence(seed).spawn(players)):
            a, b, c = (np.random.default_rng(s) for s in seq.spawn(3))
            emit = self._emitter(player)
            self._sources.append(SOURCES[mode](self.fs, a, emit, **source_options))
            self._noise.append(Artifacts(self.fs, b, emit, mode, self.artifacts, mains_hz, mains_uv,
                                         pops_per_min, motions_per_min))
            self._fronts.append(FrontEnd(self.fs, c, self.artifacts, self.gain, self.adc["bits"], self.adc["vcc"]))

    def _emitter(self, player: int):
        def emit(kind: str, n: int, /, **fields) -> None:
            event = {"type": kind, "t": self.time_of(n), "n": n, "player": player, **fields}
            for key in ("n_peak", "n_start"):
                if key in fields:
                    event["t" + key[1:]] = self.time_of(fields[key])
            self.log.add(event)

        return emit

    def time_of(self, n: int) -> float:
        return round(self.t0 + n / self.fs, 6)

    @property
    def event_types(self) -> tuple[str, ...]:
        return self._sources[0].events + self._noise[0].events

    def generate(self, count: int) -> np.ndarray:
        with self._lock:
            block = np.empty((self.players, count))
            for i, (src, noise, front) in enumerate(zip(self._sources, self._noise, self._fronts)):
                block[i] = front.process(src.generate(count) + noise.generate(count))
            self.n += count
            return block

    def skip_time(self, seconds: float) -> None:
        """Move the clock forward after a stall, e.g. when the computer slept."""
        with self._lock:
            self.t0 += seconds

    def trigger(self, kind: str, player: int | str = 0, delay: float = 0.0, **params) -> None:
        """Start an event now, or ``delay`` seconds from now."""
        if kind not in self.event_types:
            raise UnsupportedEvent(
                f"'{kind}' does not exist in {self.mode} mode; use one of {', '.join(self.event_types)}")
        if player != "all" and (isinstance(player, bool) or not isinstance(player, int)
                                or not 0 <= player < self.players):
            raise UnsupportedEvent(f"player must be 0..{self.players - 1} or 'all'")
        if isinstance(delay, bool) or not isinstance(delay, (int, float)) or not 0 <= delay <= 3600:
            raise UnsupportedEvent("delay must be between 0 and 3600 seconds")
        with self._lock:
            for i in range(self.players) if player == "all" else [player]:
                source = self._sources[i]
                target = source if kind in source.events else self._noise[i]
                if delay:
                    target.check(kind, params)  # report a bad parameter now, not later
                    target.at(target.n + target.seconds(delay),
                              lambda target=target: target.trigger(kind, params))
                else:
                    target.trigger(kind, params)

    def set_artifacts(self, changes: dict[str, bool]) -> None:
        for name, on in changes.items():
            if name not in ARTIFACTS:
                raise UnsupportedEvent(f"unknown artifact '{name}'; use {', '.join(ARTIFACTS)}")
            if not isinstance(on, bool):
                raise UnsupportedEvent(f"artifact '{name}' must be true or false")
        self.artifacts.update(changes)

    def player_state(self, player: int = 0) -> dict:
        with self._lock:
            return self._sources[player].state()

    def describe(self) -> dict:
        """Extra fields for the welcome message."""
        return {"mock": True, "device": "easyexg", "mode": self.mode, "gain": self.gain,
                "adc_bits": self.adc["bits"], "vcc": self.adc["vcc"]}

    def status(self) -> dict:
        return {**self.describe(), "sample_rate": self.fs, "players": self.players, "n": self.n,
                "t": self.time_of(self.n), "artifacts": dict(self.artifacts),
                "event_types": list(self.event_types),
                "clip_uv": self._fronts[0].clip_uv, "adc_step_uv": round(self._fronts[0].step_uv, 3),
                "clipped_samples": [f.clipped for f in self._fronts],
                "state": [self.player_state(i) for i in range(self.players)]}
