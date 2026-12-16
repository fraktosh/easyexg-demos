"""Scripted simulator recordings with ground truth, for tests and METRICS.md."""

from __future__ import annotations

import numpy as np

from exgdetect import AlphaDetector, DoubleBlink, EyeDetector, HeartDetector, MuscleDetector
from exgdetect.scoring import Score, match
from exgsim import Simulator

USUAL = ("mains", "wander", "adc", "clip")
ROUGH = USUAL + ("pop", "motion")


def record(mode: str, seed: int, artifacts=USUAL, seconds: float = 120, **options):
    """Returns (simulator, samples, truth). Event times start at 0."""
    sim = Simulator(mode, seed=seed, artifacts=artifacts, t0=0.0, **options)
    SCRIPTS[mode](sim, np.random.default_rng(seed), seconds)
    x = sim.generate(int(seconds * sim.fs))[0]
    return sim, x, sim.log.since()


def _eog(sim, rng, seconds):
    t = 2.0
    while t < seconds - 5:
        what = rng.choice(["blink", "double", "look_left", "look_right"], p=[0.4, 0.2, 0.2, 0.2])
        if what == "double":
            first = float(rng.uniform(0.2, 0.3))
            sim.trigger("blink", delay=t, duration=first)
            sim.trigger("blink", delay=t + first + float(rng.uniform(0.05, 0.2)), duration=0.25)
        elif what == "blink":
            sim.trigger("blink", delay=t)
        else:
            sim.trigger(str(what), delay=t, hold=float(rng.uniform(0.6, 2.0)))
        t += float(rng.uniform(2.5, 4.5))


def _ecg(sim, rng, seconds):
    sim.trigger("set_hr", bpm=float(rng.uniform(50, 110)))
    for t in np.arange(30, seconds - 25, 45):
        sim.trigger("startle", delay=float(t))


def _emg(sim, rng, seconds):
    t = 2.5
    while t < seconds - 6:
        long = rng.random() < 0.4
        duration = float(rng.uniform(1.2, 4.0) if long else rng.uniform(0.2, 0.8))
        sim.trigger("clench", delay=t, duration=duration, force=float(rng.uniform(10, 100)))
        t += duration + float(rng.uniform(0.8, 3.0))


def _eeg(sim, rng, seconds):
    t, close = 15.0, True
    while t < seconds - 10:
        sim.trigger("eyes_closed" if close else "eyes_open", delay=t)
        close = not close
        t += float(rng.uniform(8, 20))


SCRIPTS = {"eog": _eog, "ecg": _ecg, "emg": _emg, "eeg": _eeg}


def times(events, kind, key="t", /, **where):
    return [e[key] for e in events if e["type"] == kind and all(e.get(k) == v for k, v in where.items())]


def pairs(events, kind, key="t", /, **where):
    return [(e[key], e["t"]) for e in events if e["type"] == kind and all(e.get(k) == v for k, v in where.items())]


def score_eog(x, fs, truth, seconds) -> dict[str, Score]:
    found = EyeDetector(fs).feed(x)
    double = DoubleBlink()
    doubles = [d for e in found for d in double.push(e)]
    blinks = times(truth, "blink")
    real_doubles = [b for a, b in zip(blinks, blinks[1:]) if b - a < 0.55]
    out = {"Blink": match(blinks, pairs(found, "blink", "t_onset"), 0.15, 0.2, seconds)}
    for side in ("left", "right"):
        out[f"Saccade {side}"] = match(times(truth, "saccade", direction=side),
                                       pairs(found, "saccade", "t_onset", direction=side), 0.15, 0.2, seconds)
    looks = Score()
    for side in ("left", "right"):
        looks += match(times(truth, "saccade", direction=side, returning=False),
                       pairs(found, "saccade", "t_onset", direction=side, returning=False), 0.15, 0.2, seconds / 2)
    out["Look away (not the return)"] = looks
    out["Double blink"] = match(real_doubles, [(a - 0.1, t) for a, t in pairs(doubles, "double_blink", "t_second")],
                                0.2, 0.2, seconds)
    return out


def score_ecg(x, fs, truth, seconds) -> dict[str, Score]:
    found = HeartDetector(fs).feed(x)
    # The first 2 s teach the detector its thresholds.
    beats = match([t for t in times(truth, "r_peak") if t > 2.2],
                  [p for p in pairs(found, "beat", "t_peak") if p[0] > 2.1], 0.075, 0.075, seconds)
    return {"R peak": beats,
            "Heart-rate spike": match(times(truth, "startle"), pairs(found, "spike"), 0, 10, seconds)}


def score_emg(x, fs, truth, seconds) -> dict[str, Score]:
    found = MuscleDetector(fs).feed(x)
    out = {"Clench onset": match(times(truth, "clench"), pairs(found, "clench_start", "t_onset"), 0.1, 0.2, seconds)}
    for kind in ("short", "sustained"):
        # Latency here is from the release, when the kind is final.
        ends = {e["t_start"]: e["t"] for e in truth if e["type"] == "clench_end" and e["kind"] == kind}
        s = match(list(ends), pairs(found, "clench", "t_onset", kind=kind), 0.1, 0.2, seconds)
        released = match(list(ends.values()), [(t, t) for _, t in pairs(found, "clench", kind=kind)], 0.05, 1.0)
        out[f"Clench, {kind}"] = Score(s.hits, s.missed, s.false, released.latencies, seconds)
    return out


def score_eeg(x, fs, truth, seconds) -> dict[str, Score]:
    found = AlphaDetector(fs).feed(x)
    return {name: match(times(truth, kind), pairs(found, kind), 0, 7, seconds)
            for name, kind in (("Eyes close", "eyes_closed"), ("Eyes open", "eyes_open"))}


SCORERS = {"eog": score_eog, "ecg": score_ecg, "emg": score_emg, "eeg": score_eeg}


def run(mode: str, seeds, artifacts=USUAL, seconds: float = 120, **options) -> dict[str, Score]:
    total: dict[str, Score] = {}
    for seed in seeds:
        sim, x, truth = record(mode, seed, artifacts, seconds, **options)
        for name, s in SCORERS[mode](x, sim.fs, truth, seconds).items():
            total[name] = total.get(name, Score()) + s
    return total
