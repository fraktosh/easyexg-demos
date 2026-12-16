"""Eyes: blinks, left/right saccades and double blinks."""

from __future__ import annotations

import math
from collections import deque

from .base import NOTHING, Detector
from .filters import band


class EyeDetector(Detector):
    """Finds blinks and saccades on one EOG channel.

    Both start with a fast change. What follows tells them apart: a blink falls
    back within about 0.4 s, a saccade stays at the new level. A rise that is too
    fast for the eye is an electrode artifact and is dropped.

    Events: ``blink`` (t_onset, t_peak, amplitude) and ``saccade`` (direction,
    t_onset, amplitude, returning). ``returning`` marks the move back to centre.
    Right must be positive, as on EasyEXG with IN+ at the right eye.

    The board's high-pass (``coupling`` in Hz, 0 = none) lets a held gaze sink back
    to zero within seconds. The detector undoes that first, so a held gaze stays flat.

    A change must reach ``threshold`` µV and ``contrast`` times the usual background
    movement, so a noisy electrode does not cause a stream of false blinks.
    """

    def __init__(self, fs: float, mains: float = 50.0, threshold: float = 70.0, max_amplitude: float = 1500.0,
                 coupling: float = 0.16, contrast: float = 3.0):
        super().__init__(fs)
        self.contrast = contrast
        self._spread: float | None = None  # usual peak-to-peak size of 160 ms of background
        self._leak = 2 * math.pi * coupling / fs
        self._restored = 0.0
        self.threshold = threshold
        self.max_amplitude = max_amplitude
        self._filter = band(fs, high=15.0, notch=mains)
        self._history: deque[float] = deque(maxlen=self.samples(0.16))
        self._quiet_until = self.samples(0.2)
        self._sign = 0  # 0 = idle, +1 = rising candidate, -1 = falling candidate
        self._segment: list[float] = []
        self._gaze = 0
        self._gaze_amplitude = 0.0
        self._gaze_until = 0

    def step(self, x, t):
        low_passed = self._filter.push(x)
        self._restored += self._leak * low_passed
        s = low_passed + self._restored
        if self.n < self._quiet_until:
            return NOTHING
        if self._sign:
            return self._follow(s, t)
        self._history.append(s)
        low, high = min(self._history), max(self._history)
        if len(self._history) == self._history.maxlen:
            if self._spread is None:
                self._spread = high - low
            self._spread += (high - low - self._spread) / (5.0 * self.fs)
        needed = max(self.threshold, self.contrast * (self._spread or 0.0))
        if s - low >= needed:
            self._begin(1, low)
        elif high - s >= needed:
            self._begin(-1, high)
        return NOTHING

    def _begin(self, sign: int, base: float) -> None:
        self._sign = sign
        values = list(self._history)
        start = len(values) - 1 - values[::-1].index(base)
        # From here on: height above the starting level, positive in the direction of the change.
        self._base = base
        self._segment = [sign * (v - base) for v in values[start:]]

    def _follow(self, s, t):
        seg = self._segment
        seg.append(self._sign * (s - self._base))
        peak = max(seg)
        # The change starts where the signal last was near its old level.
        start = next(i for i in range(seg.index(peak), -1, -1) if i == 0 or seg[i] <= 0.1 * peak)
        age = (len(seg) - start) / self.fs
        self._onset = self.n - (len(seg) - 1 - start)
        fell = peak - seg[-1] >= 0.4 * peak
        if fell:
            is_blink = self._sign > 0 and age <= 0.45 and self._natural(peak)
            return self._finish_blink(peak, t) if is_blink else self._reset(0.12)
        if age >= (0.35 if self._sign > 0 else 0.2):
            return self._finish_saccade(peak, t) if self._natural(peak) else self._reset(0.12)
        return NOTHING

    def _natural(self, peak: float) -> bool:
        """The eye needs more time for the middle 60% of the change than a pure step,
        which takes about 15 ms after the 15 Hz low-pass."""
        rise = (self._crossing(0.8 * peak) - self._crossing(0.2 * peak)) / self.fs
        return peak <= self.max_amplitude and rise >= 0.0175

    def _crossing(self, level: float) -> float:
        """Where the segment first reaches ``level``, between samples."""
        seg = self._segment
        i = next(i for i, v in enumerate(seg) if v >= level)
        return float(i) if i == 0 else i - (seg[i] - level) / (seg[i] - seg[i - 1])

    def _reset(self, pause: float) -> list[dict]:
        self._sign = 0
        self._history.clear()
        self._quiet_until = self.n + self.samples(pause)
        return NOTHING

    def _finish_blink(self, peak, t):
        event = {"type": "blink", "t": t, "t_onset": t - (self.n - self._onset) / self.fs,
                 "t_peak": t - (len(self._segment) - 1 - self._segment.index(peak)) / self.fs, "amplitude": peak}
        self._reset(0.12)
        return [event]

    def _finish_saccade(self, peak, t):
        sign = self._sign
        away = self._gaze if self.n < self._gaze_until else 0
        # From the side, a move of about the same size goes back to centre; a much
        # larger one crosses over to the other side.
        returning = away == -sign and peak < 1.5 * self._gaze_amplitude
        self._gaze = 0 if returning else sign
        self._gaze_amplitude = peak
        self._gaze_until = self.n + self.samples(4.0)
        event = {"type": "saccade", "t": t, "t_onset": t - (self.n - self._onset) / self.fs,
                 "direction": "right" if sign > 0 else "left", "amplitude": peak, "returning": returning}
        self._reset(0.05)
        return [event]


class DoubleBlink:
    """Two blinks whose peaks are at most ``window`` seconds apart."""

    def __init__(self, window: float = 0.6):
        self.window = window
        self._last: float | None = None

    def push(self, event: dict) -> list[dict]:
        if event["type"] != "blink":
            return NOTHING
        last, self._last = self._last, event["t_peak"]
        if last is None or event["t_peak"] - last > self.window:
            return NOTHING
        self._last = None  # a third blink starts a new pair
        return [{"type": "double_blink", "t": event["t"], "t_first": last, "t_second": event["t_peak"]}]
