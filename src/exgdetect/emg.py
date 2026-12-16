"""Muscle: activation envelope, short and sustained clenches, tension timer."""

from __future__ import annotations

import math

from .base import NOTHING, Detector
from .filters import Mean, band


class MuscleDetector(Detector):
    """RMS envelope with automatic rest level.

    The first second sets the rest level, so start relaxed. If you did not, the
    level corrects itself as soon as the muscle relaxes.

    Events: ``clench_start`` (t_onset), ``sustained`` once a clench has lasted
    ``sustained_after`` seconds, and ``clench`` at the end (kind, duration).
    Live values: ``envelope`` in µV, ``level`` from 0 to 1 relative to the
    strongest clench so far, and ``tense``, true while the muscle is not at rest.
    """

    def __init__(self, fs: float, mains: float = 50.0, window: float = 0.075, sustained_after: float = 1.0):
        super().__init__(fs)
        self.window, self.sustained_after = window, sustained_after
        self.envelope = self.level = self.rest = 0.0
        self.tense = self.active = False
        self._filter = band(fs, low=20.0, high=450.0, notch=mains, order=4)
        self._power = Mean(self.samples(window))
        self._warm, self._ready = self.samples(0.2), self.samples(1.0)
        self._max = 0.0
        self._count = 0  # samples in a row that speak for a change of state
        self._burst = 0.0
        self._onset = 0
        self._long = False
        self._lowest = math.inf  # lowest envelope since the last release

    @property
    def threshold(self) -> float:
        return max(2.0 * self.rest, self.rest + 10.0)

    def step(self, x, t):
        y = self._filter.push(x)
        env = self.envelope = math.sqrt(max(0.0, self._power.push(y * y)))
        if self.n < self._ready:
            if self.n >= self._warm:
                self.rest += (env - self.rest) / (self.n - self._warm + 1)
                self._max = 10 * max(self.rest, 10.0)
            return NOTHING
        self.tense = env > (0.6 if self.tense else 1.0) * self.threshold
        if not self.tense:
            tau = 5.0 if env > self.rest else 0.5
            self.rest += (env - self.rest) / (tau * self.fs)
        self._max += max(0.0, env - self._max) / (0.1 * self.fs)
        self.level = min(1.0, max(0.0, (env - self.rest) / (self._max - self.rest)))
        return self._ongoing(env, t) if self.active else self._waiting(env, t)

    def _waiting(self, env, t):
        # While a strong clench fades out, the envelope is still above the threshold.
        # Only a new rise counts as the next clench.
        self._lowest = min(self._lowest, env)
        rising = self._lowest < self.threshold or env > 2 * self._lowest
        self._count = self._count + 1 if env > self.threshold and rising else 0
        if self._count < self.samples(0.03):
            return NOTHING
        self.active, self._long = True, False
        self._onset = self.n - self._count + 1
        self._count, self._burst = 0, env
        return [{"type": "clench_start", "t": t, "t_onset": t - (self.n - self._onset) / self.fs}]

    def _ongoing(self, env, t):
        self._burst = max(self._burst, self._burst + (env - self._burst) / (0.1 * self.fs))
        # A release is a fall to rest, or to a quarter of this clench's own strength.
        self._count = self._count + 1 if env < max(0.6 * self.threshold, 0.25 * self._burst) else 0
        lasted = (self.n - self._onset) / self.fs
        if self._count >= self.samples(0.04):
            # The envelope lags by its window, and the release was confirmed over _count samples.
            duration = max(0.0, lasted - self._count / self.fs - self.window)
            self.active, self._count, self._lowest = False, 0, env
            kind = "sustained" if self._long or duration >= self.sustained_after else "short"
            return [{"type": "clench", "t": t, "t_onset": t - lasted, "duration": duration, "kind": kind}]
        if not self._long and self._count == 0 and lasted >= self.sustained_after + self.window + 0.04:
            self._long = True
            return [{"type": "sustained", "t": t, "t_onset": t - lasted}]
        return NOTHING


class TensionTimer:
    """Reports muscle tension that lasts ``seconds`` with no pause longer than ``gap``.

    ``speed`` makes the clock run faster, so a demo can show minutes in seconds.
    ``gap`` is in real seconds.
    """

    def __init__(self, seconds: float = 30.0, gap: float = 1.0, speed: float = 1.0):
        if not (seconds > 0 and gap >= 0 and speed > 0):
            raise ValueError("seconds and speed must be positive, gap must not be negative")
        self.seconds, self.gap, self.speed = seconds, gap, speed
        self.elapsed = 0.0
        self._relaxed = 0.0
        self._last: float | None = None
        self._alerted = False

    def push(self, tense: bool, t: float) -> list[dict]:
        dt = 0.0 if self._last is None else max(0.0, t - self._last)
        self._last = t
        if tense:
            self._relaxed = 0.0
            self.elapsed += dt * self.speed
        else:
            self._relaxed += dt
            if self._relaxed > self.gap:
                self.elapsed, self._alerted = 0.0, False
        if self.elapsed >= self.seconds and not self._alerted:
            self._alerted = True
            return [{"type": "tension", "t": t, "seconds": self.seconds}]
        return NOTHING

    def restart(self) -> None:
        """Count from zero again, for example after the user saw the alert."""
        self.elapsed, self._alerted = 0.0, False
