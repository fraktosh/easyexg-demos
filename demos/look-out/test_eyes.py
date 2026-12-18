"""Run with pytest -s for the scores. These are simulated eyes, not human recordings."""

import json
import shutil
import subprocess
from pathlib import Path
from typing import NamedTuple

import numpy as np
import pytest

from exgdetect import EyeDetector
from exgdetect.scoring import Score, match
from exgsim import Simulator
from exgsim.frontend import ARTIFACTS, DEFAULT_ARTIFACTS

pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="needs Node")
HERE = Path(__file__).resolve().parent
RUN = """
const Eyes = require("./eyes.js");
const { x, fs, detail, flip, miss, gap, mains } = JSON.parse(require("fs").readFileSync(0, "utf8"));
function run(fast) {
  const eyes = new Eyes(fs, { mains }), events = [], gaze = [];
  if (flip) {
    // Switch leads in the middle of a look, then replay from the start.
    x.slice(0, 2 * fs).forEach((v, n) => eyes.push(-v, 98 + n / fs));
    eyes.flip = true;
  }
  if (gap) {
    x.slice(0, 2 * fs).forEach((v, n) => eyes.push(v, 90 + n / fs));
    eyes.push(NaN, 92);
    eyes.push(0, NaN);
  }
  if (fast) eyes.check = () => {};
  if (miss) eyes.detector.threshold = Infinity;
  x.forEach((v, n) => {
    for (const e of eyes.push(v, 100 + n / fs)) events.push({ n, ...e });
    if (!(Math.abs(eyes.gaze) <= 1)) throw Error("invalid gaze");
    if (detail) gaze.push(eyes.gaze);
  });
  return { events, gaze, look: eyes.look };
}
console.log(JSON.stringify([run(false), run(true)]));
"""


def detect(x, fs, **options):
    job = dict(x=x.round(2).tolist(), fs=fs, **options)
    result = subprocess.run(["node", "-e", RUN], cwd=HERE, input=json.dumps(job),
                            text=True, capture_output=True, timeout=15)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def test_timing_gaze_and_flip():
    sim = Simulator("eog", seed=9, artifacts=(), t0=0)
    fs = sim.fs
    sim.trigger("look_left", delay=1, amplitude=220, hold=0)
    sim.trigger("blink", delay=2, amplitude=210, duration=.3)
    sim.trigger("look_right", delay=3, amplitude=220, hold=6)
    sim.trigger("blink", delay=10, amplitude=210, duration=.3)
    sim.trigger("blink", delay=10.4, amplitude=210, duration=.3)
    x = sim.generate(12 * fs)[0]
    normal = detect(x, fs, detail=True)
    # What was learned about the size of the looks may stay. The events have to be the same.
    for options in (dict(flip=True), dict(gap=True)):
        again = detect(-x if "flip" in options else x, fs, **options)
        # A gap during a look also sends the runner back to the middle, at n = 0.
        assert [[e for e in r["events"] if e["n"]] for r in again] == [r["events"] for r in normal]
    for result in normal:
        events = result["events"]
        assert [e.get("lane", e["type"]) for e in events] == [-1, "blink", 1, 0, "blink", "blink", "double_blink"]
        raw = EyeDetector(fs).feed(x.round(2), t0=100)
        for e, r in zip(events[:-1], raw, strict=True):
            assert e["n"] == round((r["t"] - 100) * fs)
            assert e["age"] == pytest.approx(r["t"] - r["t_onset"])
        assert (events[-1]["n"], events[-1]["age"]) == (events[-2]["n"], events[-2]["age"])
        g = np.array(result["gaze"])
        assert not g[:fs // 2].any()
        assert g[fs + int(.056 * fs)] < -.5
        assert g[9 * fs + int(.056 * fs)] < .5
        assert g[2 * fs:3 * fs].max() < -.7
        assert g[10 * fs:].max() < .25


def test_a_gap_in_the_signal_brings_the_runner_back():
    job = """
const Eyes = require("./eyes.js"), eyes = new Eyes(250), x = JSON.parse(require("fs").readFileSync(0, "utf8")), out = [];
x.forEach((v, n) => { if (n < 620 || n > 700) out.push(...eyes.push(v, n / 250)); });
console.log(JSON.stringify(out.map(e => e.lane)));
"""
    result = subprocess.run(["node", "-e", job], cwd=HERE, input=json.dumps(looks(250, seconds=5).tolist()),
                            text=True, capture_output=True, timeout=15, check=True)
    assert json.loads(result.stdout) == [-1, 0]


def test_warmup_and_live_right_look():
    sim = Simulator("eog", seed=17, t0=0, mains_hz=60)
    sim.trigger("blink", delay=.1, duration=.25, amplitude=200)
    sim.trigger("look_right", delay=1, hold=1, amplitude=250)
    fs = sim.fs
    for result in detect(sim.generate(3 * fs)[0], fs, detail=True, mains=60):
        assert [e["lane"] for e in result["events"]] == [1, 0]
        assert result["gaze"][fs + round(.056 * fs)] > .5


def test_missed_events():
    sim = Simulator("eog", seed=12, t0=0)
    sim.trigger("look_right", delay=1, hold=6, amplitude=220)
    combined, fast = detect(sim.generate(9 * sim.fs)[0], sim.fs, miss=True)
    assert not fast["events"]
    assert [e["lane"] for e in combined["events"]] == [1, 0]
    for e, onset in zip(combined["events"], [1, 7]):
        assert .3 <= e["n"] / sim.fs - onset <= .55


def test_small_steps_and_learning():
    sim = Simulator("eog", seed=11, artifacts=(), t0=0)
    sim.trigger("look_right", delay=1, amplitude=270, hold=0)
    sim.trigger("look_right", delay=2, amplitude=80, hold=1)
    for i in range(10):
        sim.trigger("look_left", delay=4 + 2 * i, amplitude=270, hold=1)
    for result in detect(sim.generate(25 * sim.fs)[0], sim.fs):
        assert [e["lane"] for e in result["events"]] == [1, 0] + [-1, 0] * 10
        assert 250 < result["look"] < 290


def looks(size, seconds=20, offset=None, fs=250):
    """Clean looks left and right in turn every 3 s from 2 s on, through the board's 0.16 Hz high-pass."""
    t = np.arange(seconds * fs) / fs
    x = np.zeros(len(t))
    for i, start in enumerate(np.arange(2, seconds - 2, 3)):
        for at, sign in ((start, 1), (start + 1, -1)):
            u = np.clip((t - at) / .06, 0, 1)
            x += sign * (-1) ** (i + 1) * size * u ** 3 * (10 - 15 * u + 6 * u ** 2)
    x += np.random.default_rng(1).normal(0, 1, len(t)) + (offset(t) if offset else 0)
    decay, out, state = np.exp(-2 * np.pi * .16 / fs), np.zeros(len(t)), 0.
    for n in range(1, len(t)):
        state = out[n] = decay * (state + x[n] - x[n - 1])
    return out


def steering(x, fs=250):
    return [e["lane"] for e in detect(x, fs)[0]["events"] if e["type"] == "steer"]


@pytest.mark.parametrize("size", [90, 120, 250, 450])
def test_small_and_large_looks_count_from_the_first_one(size):
    assert steering(looks(size)) == [-1, 0, 1, 0] * 3


def test_an_electrode_that_moves_does_not_lock_the_steering():
    moved = looks(250, offset=lambda t: 700. * (t > 1))
    assert steering(moved) == [-1, 0, 1, 0] * 3
    # With small looks the same step can pass for a look. It has to end by itself.
    assert steering(looks(110, offset=lambda t: 400. * (t > 1)))[-4:] == [-1, 0, 1, 0]


def test_slow_drift_is_not_a_look():
    assert steering(looks(0, seconds=30, offset=lambda t: 25 * t)) == []


def blinks(sim, rng, t, duration):
    if duration < .8 or rng.random() > .5:
        return
    double = duration > 1.2 and rng.random() < .3
    start = t + rng.uniform(.3, duration - (.85 if double else .4))
    sim.trigger("blink", delay=start)
    if double:
        sim.trigger("blink", delay=start + rng.uniform(.36, .5))


def recording(seed, artifacts, seconds):
    sim = Simulator("eog", seed=seed, artifacts=artifacts, t0=0)
    rng = np.random.default_rng(seed)
    t, lane, swing = 1., 0, False
    while t < seconds - 1:
        if not swing:
            middle = rng.uniform(.4, 3.5)
            blinks(sim, rng, t, middle)
            t += middle
        lane = -lane if swing else rng.choice([-1, 1])
        hold = 6. if rng.random() < .08 else rng.uniform(.4, 3.5)
        # For a direct swing, leave the eye there until the next command.
        swing = rng.random() < .4
        sim.trigger("look_left" if lane < 0 else "look_right", delay=t, hold=0 if swing else hold)
        blinks(sim, rng, t, hold)
        t += hold
    x = sim.generate(seconds * sim.fs)[0]
    return sim.fs, x, sim.log.since()


def lanes(changes, size):
    values = np.empty(size, dtype=int)
    start, lane = 0, 0
    for n, target in changes:
        values[start:n] = lane
        start, lane = n, target
    values[start:] = lane
    return values


class Metrics(NamedTuple):
    wrong: float
    median: float
    p95: float
    worst: float
    false: float
    missed: float


def benchmark(seeds, artifacts, seconds=300):
    wrong, total = [0, 0], 0
    runs, scores = [[], []], [Score(), Score()]
    for seed in seeds:
        fs, x, truth = recording(seed, artifacts, seconds)
        real = [e["t"] for e in truth if e["type"] == "blink"]
        scored = np.arange(len(x)) >= .5 * fs
        changes = []
        for e in truth:
            if e["type"] == "saccade":
                sign = 1 if e["direction"] == "right" else -1
                changes.append((e["n"], 0 if e["returning"] else sign))
                scored[e["n"]:e["n"] + round(.4 * fs)] = False
        actual = lanes(changes, len(x))
        total += scored.sum()
        for i, result in enumerate(detect(x, fs)):
            events = result["events"]
            found = [(e["n"] / fs - e["age"], e["n"] / fs) for e in events if e["type"] == "blink"]
            scores[i] += match(real, found, .15, .2, seconds)
            predicted = lanes(((e["n"], e["lane"]) for e in events if e["type"] == "steer"), len(x))
            bad = actual != predicted
            wrong[i] += (bad & scored).sum()
            # Start after grace. Stop at the next match, even if the eyes moved
            # again, or at the end of the recording for an unfinished spell.
            edges = np.flatnonzero(np.diff(bad, prepend=False, append=False))
            for start, end in edges.reshape(-1, 2):
                eligible = np.flatnonzero(scored[start:end])
                if len(eligible):
                    runs[i].append((end - start - eligible[0]) / fs)

    results = []
    for name, errors, durations, score in zip(("combined", "fast"), wrong, runs, scores):
        median, p95, worst = np.percentile(durations or [0], [50, 95, 100])
        false, missed = score.false_per_minute, score.missed * 60 / score.seconds
        print(f"{name}: {errors / total:.3%} wrong, {len(durations)} spells, "
              f"median/p95/max {median:.3f}/{p95:.3f}/{worst:.3f} s, "
              f"false/missed blinks per minute {false:.3f}/{missed:.3f}")
        results.append(Metrics(errors / total, median, p95, worst, false, missed))
    return results


@pytest.mark.parametrize("artifacts", [DEFAULT_ARTIFACTS, ARTIFACTS], ids=["default", "all"])
def test_lane_and_blink_rates(artifacts):
    # Tune on 1–8. Score 40 fresh minutes per condition.
    print("default" if artifacts == DEFAULT_ARTIFACTS else "all")
    combined, fast = benchmark(range(101, 109), artifacts)
    assert (combined.false, combined.missed) == (fast.false, fast.missed)
    for result in (combined, fast):
        assert result.false < 2 and result.missed < 1.5
        assert result.wrong < .25 and result.median < 4 and result.p95 < 10 and result.worst < 25
    assert combined.wrong < (.01 if artifacts == DEFAULT_ARTIFACTS else .04)
    assert combined.median < 1.5 and combined.p95 < 4 and combined.worst < 10
    if artifacts == ARTIFACTS:
        assert combined.wrong < fast.wrong / 2
        assert combined.p95 < fast.p95
