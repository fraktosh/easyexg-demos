"""Brain: eyes closed or open, from the strength of the alpha rhythm."""

from __future__ import annotations

import math

from .base import NOTHING, Detector
from .filters import Mean, band


class AlphaDetector(Detector):
    """Compares 8-13 Hz power with its neighbours over a sliding window.

    The score is alpha power divided by the square root of the power in 4-6.5 and
    16-30 Hz. The root keeps most of the alpha change, and still damps artifacts
    that raise all bands. The first ``calibrate`` seconds, with eyes open, set the
    personal baseline. Two thresholds give hysteresis.

    Events: ``eyes_closed`` and ``eyes_open``. Live values: ``ratio`` (score
    relative to the baseline, 1 = eyes open) and ``closed``.
    """

    def __init__(self, fs: float, mains: float = 50.0, window: float = 2.0, calibrate: float = 10.0,
                 close_at: float = 1.8, open_at: float = 1.2, smooth: float = 1.0):
        super().__init__(fs)
        if not close_at > open_at > 0:
            raise ValueError("close_at must be larger than open_at")
        self.close_at, self.open_at = close_at, open_at
        self.ratio = 1.0
        self.closed = False
        self._bands = [band(fs, low, high, mains, order=4) for low, high in ((8.0, 13.0), (4.0, 6.5), (16.0, 30.0))]
        size = self.samples(window)
        self._powers = [Mean(size) for _ in self._bands]
        self._warm, self._ready = size, max(size + 1, self.samples(calibrate))
        self._step = min(1.0, 1 / (smooth * fs)) if smooth > 0 else 1.0
        self._score: float | None = None  # smoothed natural log of the score
        self._baseline = 0.0

    @property
    def calibrated(self) -> bool:
        return self.n >= self._ready

    def step(self, x, t):
        alpha, theta, beta = (p.push(f.push(x) ** 2) for f, p in zip(self._bands, self._powers))
        if self.n < self._warm:
            return NOTHING
        value = math.log(max(alpha, 1e-9)) - 0.5 * math.log(max(theta + beta, 1e-9))
        self._score = value if self._score is None else self._score + (value - self._score) * self._step
        if self.n < self._ready:
            self._baseline += (value - self._baseline) / (self.n - self._warm + 1)
            return NOTHING
        self.ratio = math.exp(self._score - self._baseline)
        if self.closed:
            if self.ratio < self.open_at:
                self.closed = False
                return [{"type": "eyes_open", "t": t, "ratio": self.ratio}]
        else:
            if self.ratio > self.close_at:
                self.closed = True
                return [{"type": "eyes_closed", "t": t, "ratio": self.ratio}]
            self._baseline += (self._score - self._baseline) / (30.0 * self.fs)
        return NOTHING
