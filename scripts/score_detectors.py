#!/usr/bin/env python3
"""Score every detector and write METRICS.md.

    python scripts/download_data.py ecg emg eeg
    python scripts/score_detectors.py

Simulator seeds here were never used to choose detector settings.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tests"))

from scenarios import ROUGH, USUAL, run  # noqa: E402

from exgdetect import AlphaDetector, EyeDetector, HeartDetector, MuscleDetector  # noqa: E402
from exgdetect.scoring import Score, match  # noqa: E402
from exgsim.replay import Recording, load, resample  # noqa: E402

DATA = ROOT / "data"
SEEDS = range(1000, 1020)
US_MAINS = 60  # MIT-BIH, EEGMMIDB (USA) and GRABMyo (Canada)


def percent(value: float | None) -> str:
    return "-" if value is None else f"{100 * value:.1f}%"


def ms(value: float | None) -> str:
    return "-" if value is None else f"{1000 * value:.0f} ms"


def table(head: list[str], rows: list[list]) -> str:
    lines = ["| " + " | ".join(head) + " |", "|" + "---|" * len(head)]
    return "\n".join(lines + ["| " + " | ".join(str(c) for c in row) + " |" for row in rows])


HEAD = ["Events", "Precision", "Recall", "False per min", "Latency, median", "Latency, 95%"]


def cells(s: Score) -> list[str]:
    return [str(s.hits + s.missed), percent(s.precision), percent(s.recall), f"{s.false_per_minute:.2f}",
            ms(s.latency()), ms(s.latency(0.95))]


def simulated() -> str:
    out = []
    for title, artifacts in (("Usual conditions: mains hum, baseline wander, ADC steps, clipping", USUAL),
                             ("Rough conditions: the same plus random electrode pops and motion bursts", ROUGH)):
        rows = []
        for mode in ("eog", "ecg", "emg", "eeg"):
            print("simulating", mode, flush=True)
            result = run(mode, SEEDS, artifacts, 240 if mode == "eeg" else 120)
            rows += [[mode.upper(), name, *cells(s)] for name, s in result.items()]
        out.append(f"### {title}\n\n" + table(["Signal", "Detector", *HEAD], rows))
    return "\n\n".join(out)


def real_ecg() -> str:
    rows = []
    for name, note in (("100", "clean"), ("105", "noisy"), ("119", "many ectopic beats")):
        rec = load(DATA / "ecg" / name, ["MLII"])
        found = HeartDetector(rec.fs, mains=US_MAINS).feed(rec.data[0])
        truth = [e["n"] / rec.fs for e in rec.events if e["type"] == "r_peak" and e["n"] / rec.fs > 2.2]
        s = match(truth, [(e["t_peak"], e["t"]) for e in found if e["type"] == "beat" and e["t_peak"] > 2.1],
                  0.15, 0.15, rec.data.shape[1] / rec.fs)
        spikes = sum(e["type"] == "spike" for e in found)
        rows.append([f"{name} ({note})", *cells(s), f"{spikes} in {s.seconds / 60:.0f} min"])
    return table(["Record", *HEAD, "Heart-rate spikes"], rows)


def real_blinks() -> str:
    labels = json.loads((ROOT / "tests/real_blink_labels.json").read_text())

    def blinks(person, run_number):
        rec = load(DATA / "eeg" / f"{person}R{run_number}.edf", ["Fp1."])
        found = EyeDetector(rec.fs, mains=US_MAINS).feed(rec.data[0])
        return [(e["t_peak"], e["t"]) for e in found if e["type"] == "blink"], rec.data.shape[1] / rec.fs

    rows = []
    for title, group in (("8 people used for tuning", "used_for_tuning"), ("4 held-out people", "held_out")):
        total, closed, closed_minutes = Score(), 0, 0.0
        for person in labels[group]:
            found, seconds = blinks(person, "01")
            skip = labels["skip"].get(person, [])
            kept = [f for f in found if not any(a <= f[0] <= b for a, b in skip)]
            total += match(labels["peaks"][person], kept, 0.25, 0.25, seconds)
            found, seconds = blinks(person, "02")
            closed, closed_minutes = closed + len(found), closed_minutes + seconds / 60
        rows.append([title, *cells(total), f"{closed / closed_minutes:.2f} per min"])
    return table(["People", *HEAD, "Found with eyes closed"], rows)


def real_emg() -> str:
    rows = []
    for title, people in (("People 1-3, used for tuning", (1, 2, 3)), ("People 4-6, held out", (4, 5, 6))):
        rest, clench, levels = [], [], []
        for p in people:
            files = {}
            for g in (16, 17):
                for trial in (1, 2, 3):
                    rec = load(DATA / "emg" / f"session1_participant{p}_gesture{g}_trial{trial}")
                    files[g, trial] = resample(Recording(rec.data, round(rec.fs), rec.names, rec.source), 1000)
            for c, name in enumerate(files[16, 1].names):
                if name.startswith("U"):  # unused inputs
                    continue
                parts = [files[g, trial].data[c] for trial in (1, 2, 3) for g in (17, 16)]
                d = MuscleDetector(1000, mains=US_MAINS)
                tense, envelope = [], []
                for v in np.concatenate([x - x.mean() for x in parts]):
                    d.push(float(v))
                    tense.append(d.tense)
                    envelope.append(d.envelope)
                # Leave out the first second of each 5 s file: start-up and file joints.
                t = np.array(tense).reshape(6, -1)[:, 1000:]
                e = np.array(envelope).reshape(6, -1)[:, 1000:]
                rest.append(t[0::2].mean())
                clench.append(t[1::2].mean())
                levels.append((np.median(e[0::2]), np.median(e[1::2])))
        low, high = np.median(levels, axis=0)
        rows.append([title, len(rest), percent(1 - np.mean(rest)), percent(np.mean(clench)), percent(min(clench)),
                     f"{low:.0f} / {high:.0f} µV"])
    return table(["People", "Channels", "Rest seen as rest", "Clench seen as active", "Worst channel",
                  "Envelope, rest / clench"], rows)


def real_eeg() -> str:
    rows = []
    for person in range(1, 13):
        opened, closed = (load(DATA / "eeg" / f"S{person:03d}R0{r}.edf", ["Oz.."]) for r in (1, 2))
        fs = int(opened.fs)
        a, b = opened.data.shape[1], closed.data.shape[1]
        d = AlphaDetector(fs, mains=US_MAINS)
        state, ratio = [], []
        for v in np.concatenate([opened.data[0], closed.data[0], opened.data[0]]):
            d.push(float(v))
            state.append(d.closed)
            ratio.append(d.ratio)
        state, ratio = np.array(state), np.array(ratio)
        settle = 4 * fs
        is_open = np.concatenate([state[10 * fs : a], state[a + b + settle :]])
        is_closed = state[a + settle : a + b]
        rows.append([f"S{person:03d}", percent(1 - is_open.mean()), percent(is_closed.mean()),
                     f"{np.median(ratio[10 * fs : a]):.1f}", f"{np.median(ratio[a + settle : a + b]):.1f}"])
    numbers = np.array([[float(r[1][:-1]), float(r[2][:-1])] for r in rows])
    rows.append(["**Mean**", *(f"**{v:.1f}%**" for v in numbers.mean(axis=0)), "", ""])
    return table(["Person", "Open seen as open", "Closed seen as closed", "Score, open", "Score, closed"], rows)


TEXT = """# Detector metrics

Made by `python scripts/score_detectors.py`. Do not edit the numbers by hand.

**Read this first.** The simulator was written by the same author as the detectors, so simulated scores show that
the code works as designed. They do not show how it performs on people. The real-data sections are the better guide.
None of this was measured with an EasyEXG board.

- **Precision**: share of detections that are real. **Recall**: share of real events that were found.
- **Latency**: from the start of the event to its detection, except where a section says otherwise. It leaves out
  ADC, radio and screen delays.
- Filters run at 50 Hz mains in simulation and 60 Hz on the North American recordings.

## Targets

{targets}

## Simulator

20 recordings of 120 s per signal (EEG: 240 s), with seeds that were not used to choose settings.
For *Clench, short* and *Clench, sustained*, latency runs from the release. For *R peak* it runs from the R peak.

{simulated}

What the simulator results say:

- Perfect scores in usual conditions mean the simulated events are easy to separate. Real ones are less regular.
- Pops and motion bursts look like eye movements and short clenches. With one channel there is no second signal to
  check against, so false events in rough conditions are expected.
- Eyes closed/open is the weakest detector. It needs a 2 s window plus smoothing, so it reacts after about 3 s and
  misses some changes when alpha waxes and wanes.
- A saccade to the right is confirmed later than one to the left, because a rise could still turn into a blink.

## Real recordings

### Heart: MIT-BIH Arrhythmia Database

Lead MLII, 30 minutes per record, compared with the cardiologists' beat annotations (tolerance 150 ms).

{ecg}

There is no ground truth for heart-rate spikes here. Nobody was startled on purpose, so most spikes in records 105
and 119 are probably false: noise in 105, runs of ectopic beats in 119.

### Blinks: EEG Motor Movement/Imagery Dataset, channel Fp1

Forehead channel with eyes open, 1 minute per person, latency from the blink's **peak**. The last column counts
detections in a minute with eyes closed, where blinks should be rare.

{blinks}

- The blink times were marked by an AI model (Claude) from plots, before the detector ran on those files. No human
  expert checked them. See `tests/real_blink_labels.json`.
- This is an EEG amplifier with an ear-side reference, not an EOG pair on an EasyEXG.
- The first version used a fixed 70 µV threshold. It scored 52% precision on the first 8 people. The threshold now
  follows the background activity.
- On the first run, the held-out people scored **95.4% precision and 82.7% recall**. Most misses were large blinks
  above a 1000 µV limit, so the limit is now 1500 µV. The held-out row above includes that fix, so it is no longer a
  fully independent test. Take the first-run numbers as the fair estimate for a new person.

### Muscle: GRABMyo

Hand close against rest, 28 forearm and wrist electrodes per person, three 5 s trials each. Values are shares of time.

{emg}

- The activation threshold was lowered from 3x to 2x the rest level after looking at people 1-3.
- Onset times are not labelled, so onset latency and short/sustained classification are **not validated** on real data.
- Electrodes far from the working muscles see little signal, which explains the worst channels.

### Eyes closed: EEG Motor Movement/Imagery Dataset, channel Oz

One minute open, one minute closed, then the open minute again. Shares of time, leaving out 4 s after each change.
Settings were chosen on the simulator only.

{eeg}

- The detector fails for some people. Some have little or no alpha at Oz. Others already have strong alpha with eyes
  open, which spoils the baseline.
- Oz is the best place for alpha. The EasyEXG README suggests the forehead (Fp1), where results will be worse.

## Not validated on real data

- **Saccade direction.** The Sleep-EDF recording has a horizontal EOG channel, but no labels. The person moves
  freely and the recorder's 0.5 Hz high-pass turns saccades into bumps, so reliable labels were not possible.
- **Double blinks.** The parts are tested (blinks on real data, pairing in simulation), but there is no recording of
  deliberate double blinks.
- **Heart-rate spikes** after a real startle.
- **Sustained tension** of the upper trapezius. The EMG recordings are from the forearm and wrist, for 5 s at a time.
"""


def main() -> None:
    sim = simulated()
    blink = run("eog", SEEDS)["Blink"]
    targets = table(["Target (simulator, usual conditions)", "Result"], [
        ["Blink recall at least 95%", percent(blink.recall)],
        ["Blink false positives at most 1 per minute", f"{blink.false_per_minute:.2f}"],
        ["Blink latency at most 300 ms", f"{ms(blink.latency())} median, {ms(blink.latency(0.95))} 95th percentile"]])
    print("real recordings", flush=True)
    text = TEXT.format(targets=targets, simulated=sim, ecg=real_ecg(), blinks=real_blinks(), emg=real_emg(), eeg=real_eeg())
    (ROOT / "METRICS.md").write_text(text, encoding="utf-8")
    print("wrote METRICS.md")


if __name__ == "__main__":
    main()
