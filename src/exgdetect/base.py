from __future__ import annotations

from typing import Iterable

NOTHING: list[dict] = []


class Detector:
    """Feed samples in µV, get events. One instance handles one channel.

    ``push(x, t)`` returns the events that became certain with this sample. Each
    event has ``type`` and ``t``, the moment of detection. Times of earlier
    moments, such as ``t_onset``, are on the same clock.
    """

    def __init__(self, fs: float):
        if not fs > 0:
            raise ValueError("sample rate must be positive")
        self.fs = float(fs)
        self.n = -1

    def push(self, x: float, t: float | None = None) -> list[dict]:
        self.n += 1
        return self.step(x, self.n / self.fs if t is None else t)

    def step(self, x: float, t: float) -> list[dict]:
        raise NotImplementedError

    def feed(self, values: Iterable[float], t0: float = 0.0) -> list[dict]:
        """Run over a whole recording that starts at time ``t0``."""
        first = self.n + 1
        out: list[dict] = []
        for i, x in enumerate(values):
            out += self.push(float(x), t0 + (first + i) / self.fs)
        return out

    def samples(self, seconds: float) -> int:
        return max(1, int(seconds * self.fs + 0.5))
