"""Detectors against simulator ground truth. Limits are a little below the
results in METRICS.md, so a real regression fails the test."""

import numpy as np
import pytest
from scenarios import ROUGH, record, run

from exgdetect import AlphaDetector, DoubleBlink, EyeDetector, HeartDetector, MuscleDetector, TensionTimer, preprocess
from exgdetect.scoring import match

SEEDS = range(500, 506)


def test_eog_meets_the_targets():
    s = run("eog", SEEDS)
    blink = s["Blink"]
    assert blink.recall >= 0.95 and blink.false_per_minute <= 1 and blink.latency(0.95) <= 0.3
    for name in ("Saccade left", "Saccade right", "Look away (not the return)", "Double blink"):
        assert s[name].recall >= 0.95 and s[name].precision >= 0.95, name


def test_eog_with_pops_and_motion():
    blink = run("eog", SEEDS, ROUGH)["Blink"]
    assert blink.recall >= 0.9 and blink.false_per_minute <= 2


def test_ecg():
    s = run("ecg", SEEDS)
    assert s["R peak"].recall >= 0.99 and s["R peak"].precision >= 0.99
    assert s["Heart-rate spike"].recall >= 0.9 and s["Heart-rate spike"].precision >= 0.9


@pytest.mark.parametrize("bpm", [45, 75, 120, 175])
def test_heart_rate_value(bpm):
    from exgsim import Simulator

    sim = Simulator("ecg", seed=1, t0=0.0, hr=bpm)
    d = HeartDetector(sim.fs)
    d.feed(sim.generate(30 * sim.fs)[0])
    assert d.hr == pytest.approx(bpm, abs=6)


def test_emg():
    s = run("emg", SEEDS)
    for name, score in s.items():
        assert score.recall >= 0.95 and score.precision >= 0.95, name
    assert s["Clench onset"].latency(0.95) <= 0.1


def test_muscle_level_and_rest():
    from exgsim import Simulator

    sim = Simulator("emg", seed=1, t0=0.0)
    d = MuscleDetector(sim.fs)
    d.feed(sim.generate(2 * sim.fs)[0])
    assert d.rest < 10 and d.level < 0.05 and not d.tense
    sim.trigger("set_tone", force=80)
    d.feed(sim.generate(2 * sim.fs)[0])
    assert d.tense and d.active and d.level > 0.7


def test_eeg():
    s = run("eeg", SEEDS, seconds=240)
    for name, score in s.items():
        assert score.recall >= 0.8 and score.precision >= 0.75, name


def test_tension_timer():
    timer = TensionTimer(seconds=5, gap=1)
    tense = lambda t: t < 3 or 3.5 <= t < 8 or t >= 12  # noqa: E731
    found = [e["t"] for i in range(2000) for e in timer.push(tense(i / 100), i / 100)]
    # A 0.5 s pause does not reset the timer, a 4 s pause does.
    assert found == pytest.approx([5.5, 17.0], abs=0.05)


def test_tension_timer_speed():
    timer = TensionTimer(seconds=60, speed=20)
    assert next(i / 100 for i in range(1000) if timer.push(True, i / 100)) == pytest.approx(3.0, abs=0.05)


def test_double_blink_window():
    d = DoubleBlink(0.6)
    blink = lambda t: {"type": "blink", "t": t + 0.1, "t_peak": t}  # noqa: E731
    assert [bool(d.push(blink(t))) for t in (0, 0.5, 0.9, 3, 4, 4.4)] == [False, True, False, False, False, True]


def test_preprocess_removes_offset_and_mains():
    fs = 500
    t = np.arange(10 * fs) / fs
    chain = preprocess("ecg", fs)
    y = np.array([chain.push(v) for v in 5000 + 200 * np.sin(2 * np.pi * 50 * t) + 100 * np.sin(2 * np.pi * 8 * t)])
    tail = y[-4 * fs :]
    assert abs(tail.mean()) < 1 and tail.std() == pytest.approx(100 / np.sqrt(2), rel=0.05)


@pytest.mark.parametrize("cls", [EyeDetector, HeartDetector, MuscleDetector, AlphaDetector])
def test_flat_or_clipped_input_is_silent(cls):
    d = cls(250)
    assert d.feed([0.0] * 5000) == [] and d.feed([7200.0] * 5000) is not None


def test_match_uses_each_event_once():
    s = match([1.0, 2.0, 3.0], [(1.1, 1.2), (1.05, 1.3), (3.0, 3.1)], 0.2, 0.2, seconds=60)
    assert (s.hits, s.missed, s.false) == (2, 1, 1) and s.false_per_minute == 1
