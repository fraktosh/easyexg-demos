"""Artifacts and the EasyEXG analog front end plus the microcontroller ADC.

Hardware values come from the EasyEXG README (pieeg-club/EasyEXG):
gain 221x / 1048x, band 0.16-501 Hz, output centred at VCC/2, and the input
limits in the "Gain and bandwidth" table.
"""

from __future__ import annotations

import math

import numpy as np
from scipy import signal

from .signals import Overlay, Source, UnsupportedEvent, band_noise, number

GAINS = (221, 1048)
# (gain, VCC) -> largest input before the output clips, in µV
CLIP_UV = {(221, 5.0): 10900.0, (221, 3.3): 7200.0, (1048, 5.0): 2300.0, (1048, 3.3): 1500.0}
ADCS = {"esp32": {"bits": 12, "vcc": 3.3}, "arduino": {"bits": 10, "vcc": 5.0}}

ARTIFACTS = ("mains", "wander", "pop", "motion", "adc", "clip")
DEFAULT_ARTIFACTS = ("mains", "wander", "adc", "clip")

MAINS_UV = {"ecg": 15.0, "emg": 15.0, "eog": 12.0, "eeg": 4.0}
WANDER_UV = {"ecg": 80.0, "emg": 40.0, "eog": 60.0, "eeg": 15.0}


class Artifacts(Source):
    """Interference added at the electrodes. Each part can be switched live."""

    events = ("pop", "motion")

    def __init__(self, fs, rng, emit, mode: str, enabled: dict[str, bool],
                 mains_hz: float = 50.0, mains_uv: float | None = None,
                 pops_per_min: float = 2.0, motions_per_min: float = 1.0):
        super().__init__(fs, rng, emit)
        self.enabled = enabled  # shared with the engine
        self.mains_hz = mains_hz
        self.mains_uv = MAINS_UV[mode] if mains_uv is None else mains_uv
        self._wander_uv = WANDER_UV[mode]
        self._phase = rng.uniform(0, 2 * np.pi, 2)
        self._drift = 0.0
        self._drift_noise = band_noise(0.02, 0.4, fs, rng, order=2)
        self._mains_am = band_noise(0.05, 0.5, fs, rng, order=1)
        self._transients = Overlay()
        for kind, rate in (("pop", pops_per_min), ("motion", motions_per_min)):
            if rate > 0:
                self._schedule(kind, 60.0 / rate)

    def _schedule(self, kind: str, mean_gap: float) -> None:
        def fire():
            if self.enabled[kind]:
                self.trigger(kind, {})
            self._schedule(kind, mean_gap)

        self.at(self.n + 1 + self.seconds(self.rng.exponential(mean_gap)), fire)

    def on_pop(self, p):
        size = float(self.rng.uniform(500, 3000) * self.rng.choice([-1, 1]))
        amplitude = number(p, "amplitude", size, -20000, 20000)
        tau = float(self.rng.uniform(0.08, 0.3))

        def start():
            t = np.arange(self.seconds(6 * tau)) / self.fs
            self._transients.add(self.n, amplitude * np.exp(-t / tau))
            self.emit("pop", amplitude=round(amplitude, 1), duration=round(3 * tau, 3))

        return start

    def on_motion(self, p):
        amplitude = number(p, "amplitude", float(self.rng.uniform(300, 1200)), 0, 20000)
        duration = number(p, "duration", float(self.rng.uniform(0.5, 2.0)), 0.1, 60)

        def start():
            count = max(4, self.seconds(duration))
            shape = band_noise(1, 12, self.fs, self.rng, order=2).next(count)
            self._transients.add(self.n, amplitude * np.sin(np.pi * np.arange(count) / count) ** 2 * shape)
            self.emit("motion", amplitude=round(amplitude, 1), duration=round(duration, 3))

        return start

    def render(self, n):
        t = (self.n + np.arange(n)) / self.fs
        out = self._transients.render(self.n, n)
        hum = 1.0 + 0.1 * self._mains_am.next(n)
        drift = self._drift_noise.next(n)
        if self.enabled["mains"]:
            w = 2 * np.pi * self.mains_hz
            # The 3rd harmonic is sampled as is, so it aliases when fs is too low,
            # as it does on the real board.
            out += self.mains_uv * hum * (np.sin(w * t + self._phase[0]) + 0.15 * np.sin(3 * w * t))
        if self.enabled["wander"]:
            out += self._wander_uv * (0.6 * drift + 0.5 * np.sin(2 * np.pi * 0.22 * t + self._phase[1]))
        return out


class FrontEnd:
    """Band limit, gain, clipping at the rails and ADC rounding, back in µV."""

    HIGHPASS_HZ = 0.16
    LOWPASS_HZ = 501.0
    LOWPASS_Q = 0.73

    def __init__(self, fs: float, rng: np.random.Generator, enabled: dict[str, bool],
                 gain: int, bits: int, vcc: float, noise_uv: float = 1.0):
        if gain not in GAINS:
            raise ValueError(f"gain must be one of {GAINS}")
        if (gain, vcc) not in CLIP_UV:
            raise ValueError("vcc must be 3.3 or 5.0")
        if not 8 <= bits <= 24:
            raise ValueError("ADC bits must be between 8 and 24")
        self.enabled = enabled
        self.clip_uv = CLIP_UV[gain, vcc]
        self.step_uv = vcc / (2**bits - 1) / gain * 1e6
        self.clipped = 0
        self._codes = 2**bits - 1
        self._rng = rng
        self._noise_uv = noise_uv
        sections = [signal.butter(1, self.HIGHPASS_HZ, btype="high", fs=fs, output="sos")]
        if fs > 2.2 * self.LOWPASS_HZ:  # below that the filter has no effect we can represent
            w0 = 2 * math.pi * self.LOWPASS_HZ
            b, a = signal.bilinear([w0**2], [1, w0 / self.LOWPASS_Q, w0**2], fs)
            sections.append(signal.tf2sos(b, a))
        self._sos = np.vstack(sections)
        self._zi = np.zeros((len(self._sos), 2))

    def process(self, x: np.ndarray) -> np.ndarray:
        x = x + self._noise_uv * self._rng.standard_normal(len(x))
        y, self._zi = signal.sosfilt(self._sos, x, zi=self._zi)
        if self.enabled["clip"]:
            self.clipped += int(np.count_nonzero(np.abs(y) >= self.clip_uv))
            y = np.clip(y, -self.clip_uv, self.clip_uv)
        if self.enabled["adc"]:
            middle = self._codes / 2
            y = (np.round(y / self.step_uv + middle) - middle) * self.step_uv
        return y


__all__ = ["ADCS", "ARTIFACTS", "Artifacts", "CLIP_UV", "DEFAULT_ARTIFACTS", "FrontEnd", "GAINS", "UnsupportedEvent"]
