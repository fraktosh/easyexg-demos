"""Streaming filters. demos/shared/exgdetect.js has the same formulas."""

from __future__ import annotations

import math

BUTTER2 = (math.sqrt(0.5),)
BUTTER4 = (0.5411961001461969, 1.3065629648763766)


class Biquad:
    """One second-order section (transposed direct form II)."""

    __slots__ = ("b0", "b1", "b2", "a1", "a2", "z1", "z2")

    def __init__(self, b0, b1, b2, a0, a1, a2):
        self.b0, self.b1, self.b2 = b0 / a0, b1 / a0, b2 / a0
        self.a1, self.a2 = a1 / a0, a2 / a0
        self.z1 = self.z2 = 0.0

    def prime(self, x: float) -> float:
        """Set the state as if the input had always been ``x``."""
        y = x * (self.b0 + self.b1 + self.b2) / (1 + self.a1 + self.a2)
        self.z2 = self.b2 * x - self.a2 * y
        self.z1 = self.b1 * x - self.a1 * y + self.z2
        return y

    def push(self, x: float) -> float:
        y = self.b0 * x + self.z1
        self.z1 = self.b1 * x - self.a1 * y + self.z2
        self.z2 = self.b2 * x - self.a2 * y
        return y


def _design(kind: str, freq: float, fs: float, q: float) -> Biquad:
    w = 2 * math.pi * freq / fs
    c, alpha = math.cos(w), math.sin(w) / (2 * q)
    if kind == "low":
        return Biquad((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + alpha, -2 * c, 1 - alpha)
    if kind == "high":
        return Biquad((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + alpha, -2 * c, 1 - alpha)
    return Biquad(1, -2 * c, 1, 1 + alpha, -2 * c, 1 - alpha)


class Chain:
    """Filters in series. Starts in steady state, so an offset makes no transient."""

    def __init__(self, sections: list[Biquad]):
        self.sections = sections
        self._primed = False

    def push(self, x: float) -> float:
        if not self._primed:
            self._primed = True
            for s in self.sections:
                x = s.prime(x)
            return x
        for s in self.sections:
            x = s.push(x)
        return x


def band(fs: float, low: float | None = None, high: float | None = None, notch: float | None = None,
         order: int = 2, notch_q: float = 30.0) -> Chain:
    """Butterworth high-pass and low-pass, plus a notch. Edges that the sample
    rate cannot represent are left out."""
    qs = BUTTER4 if order == 4 else BUTTER2
    sections = []
    if notch and notch < 0.45 * fs:
        sections.append(_design("notch", notch, fs, notch_q))
    if low:
        sections += [_design("high", low, fs, q) for q in qs]
    if high and high < 0.45 * fs:
        sections += [_design("low", high, fs, q) for q in qs]
    return Chain(sections)


# Pass band per signal type, for display and for detectors that need a clean trace.
BANDS = {"ecg": (0.5, 40.0), "emg": (20.0, 450.0), "eog": (0.1, 15.0), "eeg": (1.0, 40.0)}


def preprocess(mode: str, fs: float, mains: float = 50.0) -> Chain:
    """DC removal, band-pass and mains notch for one signal type."""
    low, high = BANDS[mode]
    return band(fs, low, high, mains)


class Mean:
    """Mean of the last ``size`` values, updated in constant time."""

    def __init__(self, size: int):
        self.size = max(1, size)
        self._items = [0.0] * self.size
        self._at = 0
        self._sum = 0.0
        self.count = 0

    def push(self, x: float) -> float:
        self._sum += x - self._items[self._at]
        self._items[self._at] = x
        self._at += 1
        if self._at == self.size:
            self._at = 0
            self._sum = math.fsum(self._items)  # stop rounding errors from building up
        self.count = min(self.count + 1, self.size)
        return self._sum / self.count
