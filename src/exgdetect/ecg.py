"""Heart: R peaks (Pan-Tompkins), heart rate and sudden rises."""

from __future__ import annotations

from collections import deque

from .base import NOTHING, Detector
from .filters import Mean, band


class HeartDetector(Detector):
    """Pan and Tompkins (1985) as a streaming detector.

    Band-pass 5-15 Hz, derivative, square, 150 ms mean, two adaptive thresholds,
    200 ms refractory time, T-wave check and search-back for missed beats.

    Events: ``beat`` (t_peak, rr, bpm = this beat, hr = smoothed) and ``spike``
    (hr, rise) when the smoothed rate is more than ``spike_bpm`` above its lowest
    value of the last ``spike_seconds``. rr, bpm and hr are None until known.

    The smoothed rate uses the last 6 intervals without the shortest and longest, so
    neither one wrong beat nor an alternating short-long rhythm makes it jump.
    """

    def __init__(self, fs: float, mains: float = 50.0, spike_bpm: float = 15.0, spike_seconds: float = 10.0):
        super().__init__(fs)
        self.spike_bpm, self.spike_seconds = spike_bpm, spike_seconds
        self.hr: float | None = None
        self._band = band(fs, low=5.0, high=15.0, notch=mains)
        self._k = max(1, int(fs / 200 + 0.5))
        self._recent: deque[float] = deque([0.0] * (4 * self._k + 1), maxlen=4 * self._k + 1)
        self._mean = Mean(self.samples(0.15))
        self._raw: deque[float] = deque(maxlen=self.samples(0.5))
        self._learn_until = self.samples(2.0)
        self._learned: list[float] = []
        self._signal = self._noise = 0.0
        self._top = 0.0  # highest value of the current hump in the 150 ms mean
        self._top_n = 0
        self._slope = 0.0
        self._beat_n: int | None = None
        self._beat_slope = 0.0
        self._r_n: int | None = None
        self._missed: tuple[float, int, float, int] | None = None  # best hump below the threshold
        self._rr: deque[float] = deque(maxlen=6)
        self._rates: deque[tuple[float, float]] = deque()
        self._spiking = False

    def step(self, x, t):
        self._raw.append(x)
        self._recent.append(self._band.push(x))
        r, k = self._recent, self._k
        slope = (2 * r[4 * k] + r[3 * k] - r[k] - 2 * r[0]) / 8
        power = self._mean.push(slope * slope)

        if self.n < self._learn_until:
            self._learned.append(power)
            if self.n == self._learn_until - 1:
                # Skip the first 0.3 s, where the filters settle.
                tail = self._learned[self.samples(0.3):]
                self._signal = 0.5 * max(tail)
                self._noise = 0.5 * sum(tail) / len(tail)
            return NOTHING

        if power > self._top:
            self._top, self._top_n = power, self.n
        self._slope = max(self._slope, abs(slope))
        out = NOTHING
        if self._top > 0 and power < 0.5 * self._top:  # the hump is over
            out = self._hump(self._top, self._top_n, self._slope, t)
            self._top, self._slope = 0.0, 0.0
        return out or self._search_back(t)

    @property
    def _threshold(self) -> float:
        return self._noise + 0.25 * (self._signal - self._noise)

    def _hump(self, top, top_n, slope, t):
        since = None if self._beat_n is None else (top_n - self._beat_n) / self.fs
        if since is not None and since < 0.2:
            return NOTHING
        r_n = self._locate(top_n)
        if top > self._threshold:
            if since is None or since >= 0.36 or slope >= 0.5 * self._beat_slope:
                # Cap the update, so one artifact cannot hide the next beats.
                self._signal += 0.125 * (min(top, 4 * self._signal) - self._signal)
                return self._beat(top_n, slope, r_n, t)
        self._noise += 0.125 * (min(top, self._signal) - self._noise)
        if self._missed is None or top > self._missed[0]:
            self._missed = (top, top_n, slope, r_n)
        return NOTHING

    def _search_back(self, t):
        if self._beat_n is None or not self._rr:
            return NOTHING
        waited = (self.n - self._beat_n) / self.fs
        if waited < 1.66 * self._median_rr():
            return NOTHING
        missed, self._missed = self._missed, None
        if missed and missed[0] > 0.5 * self._threshold:
            self._signal += 0.25 * (missed[0] - self._signal)
            return self._beat(missed[1], missed[2], missed[3], t)
        if waited > 3.0:  # lost the rhythm: become more sensitive
            self._signal *= 0.9 ** (1 / self.fs / 0.1)
        return NOTHING

    def _locate(self, top_n: int) -> int:
        """Sample number of the R peak: the largest deflection near the hump."""
        raw = list(self._raw)
        first = self.n - len(raw) + 1
        a = max(0, top_n - self.samples(0.16) - first)
        b = max(a + 1, min(len(raw), top_n - first + 1))
        window = raw[a:b]
        middle = sorted(window)[len(window) // 2]
        best = max(range(len(window)), key=lambda i: abs(window[i] - middle))
        return first + a + best

    def _median_rr(self) -> float:
        return sorted(self._rr)[len(self._rr) // 2]

    def _beat(self, top_n, slope, r_n, t):
        self._beat_n, self._beat_slope, self._missed = top_n, slope, None
        rr = None if self._r_n is None else (r_n - self._r_n) / self.fs
        self._r_n = r_n
        if rr is not None and 0.3 <= rr <= 1.7:
            self._rr.append(rr)
        if len(self._rr) >= 3:
            kept = sorted(self._rr)[1:-1]
            self.hr = 60.0 * len(kept) / sum(kept)
        event = {"type": "beat", "t": t, "t_peak": t - (self.n - r_n) / self.fs, "rr": rr,
                 "bpm": 60.0 / rr if rr else None, "hr": self.hr}
        return [event] + self._check_spike(t)

    def _check_spike(self, t):
        if len(self._rr) < 6:
            return NOTHING
        self._rates.append((t, self.hr))
        while self._rates[0][0] < t - self.spike_seconds:
            self._rates.popleft()
        rise = self.hr - min(r for _, r in self._rates)
        if self._spiking:
            self._spiking = rise > 0.5 * self.spike_bpm
        elif rise > self.spike_bpm:
            self._spiking = True
            return [{"type": "spike", "t": t, "hr": self.hr, "rise": rise}]
        return NOTHING
