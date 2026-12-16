"""Synthetic ECG, EMG, EOG and EEG sources.

Every source produces microvolts at the electrodes, before the EasyEXG analog
front end. Sources are stateful and generate in blocks of any size. A control
change (an event) always lands on an exact sample: ``Source.generate`` splits
the block at each scheduled sample, so ``render`` sees constant controls.
"""

from __future__ import annotations

import heapq
import itertools
import math
from typing import Callable

import numpy as np
from scipy import signal

MODES = ("ecg", "emg", "eog", "eeg")


class UnsupportedEvent(ValueError):
    """The event type does not exist for this mode, or a parameter is invalid."""


def number(params: dict, name: str, default: float, low: float, high: float) -> float:
    """Read a numeric event parameter and check its range."""
    value = params.pop(name, default)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise UnsupportedEvent(f"{name} must be a number")
    if not low <= value <= high:
        raise UnsupportedEvent(f"{name} must be between {low:g} and {high:g}")
    return float(value)


class FilteredNoise:
    """White noise through an SOS filter, scaled to unit RMS, with kept state."""

    def __init__(self, sos: np.ndarray, rng: np.random.Generator, settle: int):
        self._sos = sos
        self._rng = rng.spawn(1)[0]  # own stream, so block size never changes the output
        impulse = np.zeros(max(settle, 64))
        impulse[0] = 1.0
        self._scale = 1.0 / math.sqrt(float(np.sum(signal.sosfilt(sos, impulse) ** 2)))
        self._zi = np.zeros((sos.shape[0], 2))
        self.next(settle)  # start in steady state, not at zero

    def next(self, n: int) -> np.ndarray:
        out, self._zi = signal.sosfilt(self._sos, self._rng.standard_normal(n), zi=self._zi)
        return out * self._scale


def band_noise(low: float, high: float, fs: float, rng: np.random.Generator, order: int = 4) -> FilteredNoise:
    high = min(high, 0.45 * fs)
    sos = signal.butter(order, [low, high], btype="band", fs=fs, output="sos")
    return FilteredNoise(sos, rng, settle=int(fs * max(1.0, 8.0 / low)))


def pink_noise(fs: float, rng: np.random.Generator) -> FilteredNoise:
    """1/f noise (Paul Kellet's refined filter), as a parallel bank made serial."""
    poles = [0.99886, 0.99332, 0.96900, 0.86650, 0.55000, -0.7616]
    gains = [0.0555179, 0.0750759, 0.1538520, 0.3104856, 0.5329522, -0.0168980]
    num, den = np.array([0.5362]), np.array([1.0])
    for gain, pole in zip(gains, poles):
        num = np.polyadd(np.polymul(num, [1.0, -pole]), gain * np.append(den, 0.0))
        den = np.polymul(den, [1.0, -pole])
    num = np.polyadd(np.polymul(num, [1.0, 0.0]), 0.115926 * den)  # one-sample delayed term
    den = np.polymul(den, [1.0, 0.0])
    return FilteredNoise(signal.tf2sos(num, den), rng, settle=int(max(20 * fs, 8000)))


class Overlay:
    """Finite waveforms added on top of a running signal."""

    def __init__(self) -> None:
        self._items: list[tuple[int, np.ndarray]] = []

    def add(self, start: int, wave: np.ndarray) -> None:
        self._items.append((start, wave))

    def render(self, n0: int, n: int) -> np.ndarray:
        out = np.zeros(n)
        for start, wave in self._items:
            a, b = max(n0, start), min(n0 + n, start + len(wave))
            if a < b:
                out[a - n0 : b - n0] += wave[a - start : b - start]
        self._items = [(s, w) for s, w in self._items if s + len(w) > n0 + n]
        return out


Emit = Callable[..., None]


class Source:
    """Base class: sample clock, scheduler and event dispatch."""

    events: tuple[str, ...] = ()

    def __init__(self, fs: float, rng: np.random.Generator, emit: Emit):
        self.fs = float(fs)
        self.rng = rng
        self.n = 0
        self._emit = emit
        self._queue: list[tuple[int, int, Callable[[], None]]] = []
        self._order = itertools.count()

    def at(self, n: int, action: Callable[[], None]) -> None:
        """Run ``action`` just before sample ``n`` is rendered."""
        heapq.heappush(self._queue, (max(n, self.n), next(self._order), action))

    def seconds(self, s: float) -> int:
        return int(round(s * self.fs))

    def emit(self, kind: str, n: int | None = None, /, **fields) -> None:
        self._emit(kind, self.n if n is None else n, **fields)

    def generate(self, count: int) -> np.ndarray:
        out = np.empty(count)
        done = 0
        while done < count:
            while self._queue and self._queue[0][0] <= self.n:
                heapq.heappop(self._queue)[2]()
            step = count - done
            if self._queue:
                step = min(step, self._queue[0][0] - self.n)
            out[done : done + step] = self.render(step)
            self.n += step
            done += step
        return out

    def check(self, kind: str, params: dict) -> Callable[[], None]:
        """Validate an event and return the function that starts it."""
        if kind not in self.events:
            raise UnsupportedEvent(f"'{kind}' is not available here; use one of {', '.join(self.events)}")
        params = dict(params)
        start = getattr(self, "on_" + kind)(params)
        if params:
            raise UnsupportedEvent(f"unknown parameter for {kind}: {', '.join(sorted(params))}")
        return start

    def trigger(self, kind: str, params: dict) -> None:
        self.check(kind, params)()

    def state(self) -> dict:
        return {}

    def render(self, n: int) -> np.ndarray:
        raise NotImplementedError


def blink_wave(duration: float, amplitude: float, fs: float, peak_at: float = 0.4) -> np.ndarray:
    """Smooth bump: the lid closes faster than it opens."""
    x = np.arange(max(3, int(round(duration * fs)))) / (duration * fs)
    up = 0.5 - 0.5 * np.cos(np.pi * x / peak_at)
    down = 0.5 + 0.5 * np.cos(np.pi * (x - peak_at) / (1 - peak_at))
    return amplitude * np.where(x < peak_at, up, down)


class ECG(Source):
    """PQRST as a sum of Gaussians per beat, with HRV and a startle response."""

    events = ("set_hr", "startle")
    # name: (centre relative to R at 60 bpm [s], width [s], amplitude [µV])
    WAVES = {
        "P": (-0.170, 0.022, 110.0),
        "Q": (-0.028, 0.009, -120.0),
        "R": (0.000, 0.011, 1000.0),
        "S": (0.030, 0.010, -220.0),
        "T": (0.270, 0.045, 260.0),
    }
    LOOKAHEAD = 0.35  # a beat is fixed this long before its R peak, so P fits

    def __init__(self, fs, rng, emit, hr: float = 70.0, hrv: float = 1.0):
        super().__init__(fs, rng, emit)
        if not 40 <= hr <= 180:
            raise ValueError("heart rate must be between 40 and 180 bpm")
        self.hr = float(hr)
        self.hrv = float(hrv)
        self._phase = rng.uniform(0, 2 * np.pi, 2)
        self._startles: list[tuple[float, float]] = []
        self._beats: list[tuple[float, float, float]] = []  # (R time, stretch, gain)
        self._plan(0.5)

    def on_set_hr(self, p):
        bpm = number(p, "bpm", self.hr, 40, 180)

        def start():
            self.hr = bpm
            self.emit("set_hr", bpm=bpm)

        return start

    def on_startle(self, p):
        rise = number(p, "bpm", float(self.rng.uniform(20, 40)), 5, 80)

        def start():
            self._startles.append((self.n / self.fs, rise))
            self.emit("startle", bpm=round(rise, 1))

        return start

    @staticmethod
    def startle_shape(dt: float, rise: float = 0.8, decay: float = 7.0) -> float:
        """Fast rise, then a decay that is ~95% complete after 20 s. Peak is 1."""
        if dt < 0:
            return 0.0
        peak = rise * math.log((rise + decay) / rise)
        norm = (1 - math.exp(-peak / rise)) * math.exp(-peak / decay)
        return (1 - math.exp(-dt / rise)) * math.exp(-dt / decay) / norm

    def mean_rate(self, t: float) -> float:
        """Heart rate at time ``t`` without beat-to-beat variability."""
        self._startles = [s for s in self._startles if t - s[0] < 60]
        return min(180.0, self.hr + sum(a * self.startle_shape(t - t0) for t0, a in self._startles))

    def _rate(self, t: float) -> float:
        breathing = 2.5 * math.sin(2 * math.pi * 0.25 * t + self._phase[0])
        slow = 1.5 * math.sin(2 * math.pi * 0.1 * t + self._phase[1])
        jitter = self.rng.normal(0, 0.8)
        return float(np.clip(self.mean_rate(t) + self.hrv * (breathing + slow + jitter), 38, 190))

    def _plan(self, r: float) -> None:
        self.at(self.seconds(r - self.LOOKAHEAD), lambda: self._beat(r))

    def _beat(self, r: float) -> None:
        rr = 60.0 / self._rate(r)
        gain = 1.0 + 0.05 * math.sin(2 * math.pi * 0.25 * r) + self.rng.normal(0, 0.01)
        self._beats.append((r, math.sqrt(min(rr, 1.2)), gain))
        n = self.seconds(r)
        self.at(n, lambda: self.emit("r_peak", n, rr=round(rr, 4), bpm=round(60.0 / rr, 1)))
        self._plan(r + rr)

    def render(self, n):
        t = (self.n + np.arange(n)) / self.fs
        out = np.zeros(n)
        for r, stretch, gain in self._beats:
            for name, (centre, width, amp) in self.WAVES.items():
                k = stretch if name in "PT" else 1.0
                out += gain * amp * np.exp(-0.5 * ((t - r - centre * k) / (width * k)) ** 2)
        self._beats = [b for b in self._beats if b[0] + 0.8 > t[-1]]
        return out

    def state(self):
        return {"hr": self.hr, "hr_now": round(self.mean_rate(self.n / self.fs), 1)}


class EMG(Source):
    """20-450 Hz noise multiplied by a contraction envelope."""

    events = ("clench", "clench_start", "clench_stop", "set_tone")
    SHORT_MAX = 1.0  # seconds; a longer contraction is "sustained"

    def __init__(self, fs, rng, emit, max_uv: float = 1000.0, rest_uv: float = 5.0):
        super().__init__(fs, rng, emit)
        self.max_uv, self.rest_uv = max_uv, rest_uv
        self.tone = 0.0  # background contraction, percent
        self.force = 0.0  # voluntary contraction, percent
        self._level = 0.0
        self._noise = band_noise(20, 450, fs, rng)
        self._tremor = band_noise(0.5, 4.0, fs, rng, order=2)
        self._active: dict | None = None

    def _begin(self, force: float, duration: float | None) -> None:
        if self._active:
            self._finish(self._active)
        active = {"n": self.n, "force": force}
        self._active, self.force = active, force
        extra = {} if duration is None else {"duration": duration, "kind": self._kind(duration)}
        self.emit("clench", force=force, **extra)
        if duration is not None:
            self.at(self.n + self.seconds(duration), lambda: self._finish(active))

    def _kind(self, duration: float) -> str:
        return "short" if duration < self.SHORT_MAX else "sustained"

    def _finish(self, active: dict) -> None:
        if active is not self._active:
            return
        self._active, self.force = None, 0.0
        duration = (self.n - active["n"]) / self.fs
        self.emit("clench_end", force=active["force"], n_start=active["n"],
                  duration=round(duration, 4), kind=self._kind(duration))

    def on_clench(self, p):
        force = number(p, "force", 60, 0, 100)
        duration = number(p, "duration", 0.4, 0.05, 3600)
        return lambda: self._begin(force, duration)

    def on_clench_start(self, p):
        force = number(p, "force", 60, 0, 100)
        return lambda: self._begin(force, None)

    def on_clench_stop(self, p):
        return lambda: self._active and self._finish(self._active)

    def on_set_tone(self, p):
        force = number(p, "force", 0, 0, 100)

        def start():
            self.tone = force
            self.emit("set_tone", force=force)

        return start

    def render(self, n):
        target = max(self.tone, self.force) / 100.0
        tau = 0.04 if target > self._level else 0.08  # muscle tenses faster than it relaxes
        k = np.arange(1, n + 1) / (tau * self.fs)
        level = target + (self._level - target) * np.exp(-k)
        self._level = float(level[-1])
        tremor = 1.0 + 0.08 * self._tremor.next(n)
        rms = np.hypot(self.rest_uv, self.max_uv * level * tremor)
        return rms * self._noise.next(n)

    def state(self):
        return {"force": max(self.tone, self.force), "clenched": self._active is not None}


class EOG(Source):
    """Blinks, saccades and fixation noise. Right is positive, left is negative."""

    events = ("blink", "look_left", "look_right")
    UV_PER_DEGREE = 16.0
    MAX_GAZE = 600.0

    def __init__(self, fs, rng, emit):
        super().__init__(fs, rng, emit)
        self._blinks = Overlay()
        self._moves = Overlay()
        self._gaze = 0.0  # position already reached, or being moved to
        self._look = 0  # id of the newest gaze command; stale returns are ignored
        self._tremor = band_noise(1, 30, fs, rng, order=2)

    def on_blink(self, p):
        amplitude = number(p, "amplitude", float(self.rng.uniform(100, 300)), 10, 2000)
        duration = number(p, "duration", float(self.rng.uniform(0.2, 0.4)), 0.05, 2.0)

        def start():
            self._blinks.add(self.n, blink_wave(duration, amplitude, self.fs))
            self.emit("blink", amplitude=round(amplitude, 1), duration=round(duration, 3),
                      n_peak=self.n + self.seconds(0.4 * duration))

        return start

    def _move(self, target: float, is_return: bool) -> None:
        delta = target - self._gaze
        if abs(delta) < 1:
            return
        length = max(2, self.seconds(0.021 + 0.0022 * abs(delta) / self.UV_PER_DEGREE))
        x = np.arange(1, length + 1) / length
        # The gaze level jumps now; the overlay cancels it until the eye arrives.
        self._moves.add(self.n, delta * (x * x * (3 - 2 * x) - 1))
        self._gaze = target
        self.emit("saccade", direction="right" if delta > 0 else "left",
                  amplitude=round(abs(delta), 1), returning=is_return)

    def _look_to(self, sign: int, p: dict):
        amplitude = number(p, "amplitude", float(self.rng.uniform(150, 300)), 20, self.MAX_GAZE)
        hold = number(p, "hold", 1.0, 0, 3600)  # 0 = stay there

        def start():
            side = sign * amplitude
            already_there = self._gaze * sign > 0.5 * amplitude
            target = self._gaze + side if already_there else side
            self._look += 1
            look = self._look
            self._move(float(np.clip(target, -self.MAX_GAZE, self.MAX_GAZE)), False)
            if hold > 0:
                self.at(self.n + self.seconds(hold), lambda: look == self._look and self._move(0.0, True))

        return start

    def on_look_left(self, p):
        return self._look_to(-1, p)

    def on_look_right(self, p):
        return self._look_to(+1, p)

    def render(self, n):
        return (self._gaze + self._moves.render(self.n, n) + self._blinks.render(self.n, n)
                + 4.0 * self._tremor.next(n))

    def state(self):
        return {"gaze": "centre" if abs(self._gaze) < 1 else "right" if self._gaze > 0 else "left"}


class EEG(Source):
    """1/f background plus an alpha rhythm that grows when the eyes close."""

    events = ("eyes_closed", "eyes_open", "blink")

    def __init__(self, fs, rng, emit, alpha_ratio: float = 3.0, background_uv: float = 12.0, alpha_uv: float = 5.0):
        super().__init__(fs, rng, emit)
        if not 1 <= alpha_ratio <= 10:
            raise ValueError("alpha ratio must be between 1 and 10")
        self.closed = False
        self._background = background_uv
        self._pink = pink_noise(fs, rng)
        self._alpha = band_noise(9.0, 11.5, fs, rng, order=2)
        self._blinks = Overlay()
        # The ratio is for the whole 8-13 Hz band, so include the 1/f share in it.
        share = background_uv**2 * self._alpha_share(fs)
        self._open_uv = alpha_uv
        self._closed_uv = math.sqrt(max(0.0, alpha_ratio * (alpha_uv**2 + share) - share))
        self._amp = self._open_uv

    @staticmethod
    def _alpha_share(fs: float) -> float:
        """Fraction of the 1/f power that falls in 8-13 Hz."""
        x = pink_noise(fs, np.random.default_rng(0)).next(int(120 * fs))
        f, p = signal.welch(x, fs, nperseg=int(4 * fs))
        return float(np.sum(p[(f >= 8) & (f <= 13)]) * (f[1] - f[0]) / np.var(x))

    def _eyes(self, closed: bool):
        def start():
            if closed != self.closed:
                self.closed = closed
                self.emit("eyes_closed" if closed else "eyes_open")

        return start

    def on_eyes_closed(self, p):
        return self._eyes(True)

    def on_eyes_open(self, p):
        return self._eyes(False)

    def on_blink(self, p):
        amplitude = number(p, "amplitude", float(self.rng.uniform(80, 200)), 10, 2000)
        duration = number(p, "duration", float(self.rng.uniform(0.2, 0.4)), 0.05, 2.0)

        def start():
            self._blinks.add(self.n, blink_wave(duration, amplitude, self.fs))
            self.emit("blink", amplitude=round(amplitude, 1), duration=round(duration, 3),
                      n_peak=self.n + self.seconds(0.4 * duration))

        return start

    def render(self, n):
        target = self._closed_uv if self.closed else self._open_uv
        amp = target + (self._amp - target) * np.exp(-np.arange(1, n + 1) / (0.4 * self.fs))
        self._amp = float(amp[-1])
        return (self._background * self._pink.next(n) + amp * self._alpha.next(n)
                + self._blinks.render(self.n, n))

    def state(self):
        return {"eyes": "closed" if self.closed else "open"}


SOURCES: dict[str, type[Source]] = {"ecg": ECG, "emg": EMG, "eog": EOG, "eeg": EEG}
