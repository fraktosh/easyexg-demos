# Detector metrics

Made by `python scripts/score_detectors.py`. Do not edit the numbers by hand.

**Read this first.** The simulator was written by the same author as the detectors, so simulated scores show that
the code works as designed. They do not show how it performs on people. The real-data sections are the better guide.
None of this was measured with an EasyEXG board.

- **Precision**: share of detections that are real. **Recall**: share of real events that were found.
- **Latency**: from the start of the event to its detection, except where a section says otherwise. It leaves out
  ADC, radio and screen delays.
- Filters run at 50 Hz mains in simulation and 60 Hz on the North American recordings.

## Targets

| Target (simulator, usual conditions) | Result |
|---|---|
| Blink recall at least 95% | 100.0% |
| Blink false positives at most 1 per minute | 0.00 |
| Blink latency at most 300 ms | 188 ms median, 272 ms 95th percentile |

## Simulator

20 recordings of 120 s per signal (EEG: 240 s), with seeds that were not used to choose settings.
For *Clench, short* and *Clench, sustained*, latency runs from the release. For *R peak* it runs from the R peak.

### Usual conditions: mains hum, baseline wander, ADC steps, clipping

| Signal | Detector | Events | Precision | Recall | False per min | Latency, median | Latency, 95% |
|---|---|---|---|---|---|---|---|
| EOG | Blink | 539 | 100.0% | 100.0% | 0.00 | 188 ms | 272 ms |
| EOG | Saccade left | 250 | 100.0% | 100.0% | 0.00 | 212 ms | 216 ms |
| EOG | Saccade right | 250 | 100.0% | 100.0% | 0.00 | 364 ms | 368 ms |
| EOG | Look away (not the return) | 250 | 100.0% | 100.0% | 0.00 | 348 ms | 368 ms |
| EOG | Double blink | 136 | 100.0% | 100.0% | 0.00 | 184 ms | 196 ms |
| ECG | R peak | 2933 | 100.0% | 99.8% | 0.03 | 188 ms | 190 ms |
| ECG | Heart-rate spike | 40 | 100.0% | 100.0% | 0.00 | 3354 ms | 4702 ms |
| EMG | Clench onset | 691 | 100.0% | 100.0% | 0.00 | 36 ms | 47 ms |
| EMG | Clench, short | 408 | 100.0% | 100.0% | 0.00 | 193 ms | 216 ms |
| EMG | Clench, sustained | 283 | 100.0% | 100.0% | 0.00 | 180 ms | 196 ms |
| EEG | Eyes close | 166 | 92.0% | 97.0% | 0.17 | 2884 ms | 5408 ms |
| EEG | Eyes open | 152 | 85.1% | 90.1% | 0.30 | 3140 ms | 6084 ms |

### Rough conditions: the same plus random electrode pops and motion bursts

| Signal | Detector | Events | Precision | Recall | False per min | Latency, median | Latency, 95% |
|---|---|---|---|---|---|---|---|
| EOG | Blink | 539 | 92.6% | 97.8% | 1.05 | 188 ms | 272 ms |
| EOG | Saccade left | 250 | 87.5% | 97.6% | 0.88 | 212 ms | 216 ms |
| EOG | Saccade right | 250 | 88.3% | 96.4% | 0.80 | 364 ms | 368 ms |
| EOG | Look away (not the return) | 250 | 72.3% | 92.0% | 2.20 | 352 ms | 368 ms |
| EOG | Double blink | 136 | 92.4% | 97.8% | 0.28 | 184 ms | 192 ms |
| ECG | R peak | 2933 | 97.7% | 98.9% | 1.73 | 188 ms | 190 ms |
| ECG | Heart-rate spike | 40 | 93.0% | 100.0% | 0.07 | 3358 ms | 5110 ms |
| EMG | Clench onset | 691 | 94.7% | 99.1% | 0.95 | 36 ms | 46 ms |
| EMG | Clench, short | 408 | 92.9% | 99.5% | 0.78 | 193 ms | 218 ms |
| EMG | Clench, sustained | 283 | 97.6% | 98.6% | 0.17 | 180 ms | 197 ms |
| EEG | Eyes close | 166 | 63.4% | 82.5% | 0.99 | 2884 ms | 6040 ms |
| EEG | Eyes open | 152 | 65.8% | 87.5% | 0.86 | 3176 ms | 6036 ms |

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

| Record | Events | Precision | Recall | False per min | Latency, median | Latency, 95% | Heart-rate spikes |
|---|---|---|---|---|---|---|---|
| 100 (clean) | 2270 | 100.0% | 100.0% | 0.00 | 183 ms | 186 ms | 0 in 30 min |
| 105 (noisy) | 2569 | 98.2% | 99.5% | 1.53 | 189 ms | 192 ms | 12 in 30 min |
| 119 (many ectopic beats) | 1985 | 100.0% | 100.0% | 0.00 | 186 ms | 233 ms | 5 in 30 min |

There is no ground truth for heart-rate spikes here. Nobody was startled on purpose, so most spikes in records 105
and 119 are probably false: noise in 105, runs of ectopic beats in 119.

### Blinks: EEG Motor Movement/Imagery Dataset, channel Fp1

Forehead channel with eyes open, 1 minute per person, latency from the blink's **peak**. The last column counts
detections in a minute with eyes closed, where blinks should be rare.

| People | Events | Precision | Recall | False per min | Latency, median | Latency, 95% | Found with eyes closed |
|---|---|---|---|---|---|---|---|
| 8 people used for tuning | 138 | 96.5% | 99.3% | 0.61 | 75 ms | 144 ms | 1.11 per min |
| 4 held-out people | 75 | 95.9% | 93.3% | 0.74 | 100 ms | 137 ms | 0.49 per min |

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

| People | Channels | Rest seen as rest | Clench seen as active | Worst channel | Envelope, rest / clench |
|---|---|---|---|---|---|
| People 1-3, used for tuning | 84 | 96.5% | 93.5% | 66.7% | 10 / 38 µV |
| People 4-6, held out | 84 | 95.8% | 99.3% | 95.8% | 6 / 53 µV |

- The activation threshold was lowered from 3x to 2x the rest level after looking at people 1-3.
- Onset times are not labelled, so onset latency and short/sustained classification are **not validated** on real data.
- Electrodes far from the working muscles see little signal, which explains the worst channels.

### Eyes closed: EEG Motor Movement/Imagery Dataset, channel Oz

One minute open, one minute closed, then the open minute again. Shares of time, leaving out 4 s after each change.
Settings were chosen on the simulator only.

| Person | Open seen as open | Closed seen as closed | Score, open | Score, closed |
|---|---|---|---|---|
| S001 | 87.8% | 100.0% | 1.3 | 7.1 |
| S002 | 72.1% | 90.7% | 1.3 | 6.0 |
| S003 | 94.9% | 88.0% | 1.1 | 7.9 |
| S004 | 99.0% | 100.0% | 1.0 | 11.1 |
| S005 | 100.0% | 46.6% | 1.1 | 1.4 |
| S006 | 100.0% | 0.0% | 1.0 | 1.1 |
| S007 | 20.9% | 100.0% | 4.0 | 9.6 |
| S008 | 97.3% | 82.5% | 0.9 | 3.0 |
| S009 | 100.0% | 90.9% | 1.0 | 2.2 |
| S010 | 100.0% | 82.9% | 1.1 | 5.1 |
| S011 | 79.0% | 100.0% | 1.3 | 7.5 |
| S012 | 100.0% | 45.1% | 1.0 | 1.4 |
| **Mean** | **87.6%** | **77.2%** |  |  |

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
