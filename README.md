# easyexg-demos

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery: no laptop on its charger, no wall adapter, no mains-powered monitor.
> This is **not a medical device**. It is for research, education and entertainment only.

Simulator, detectors and demos for the [PiEEG EasyEXG](https://github.com/pieeg-club/EasyEXG) single-channel
biosignal board. Everything runs in simulation first, so you need no hardware to try it.

**Status:** the simulator is done. The detector library and the nine demos are in progress.
Nothing here has been tested on a real EasyEXG board yet.

## Simulator: exgsim

![Live plot of the four simulated modes](media/simulator.png)

```
python -m venv .venv && source .venv/bin/activate
pip install -e .
exgsim --mode eog
```

Then open http://localhost:8616 for the live plot. To see all four modes at once: `python scripts/all_modes.py`.

`exgsim` speaks the [PiEEG-server](https://github.com/pieeg-club/PiEEG-server) WebSocket protocol on port 1616, so a
client written for PiEEG-server can connect to it.

```
welcome  {"status": "connected", "sample_rate": 250, "channels": 1, "filter": false, ...,
          "mock": true, "device": "easyexg", "mode": "eog", "gain": 221}
frame    {"t": 1711234567.123, "n": 42, "channels": [12.34]}        values in µV at the electrodes
```

It accepts the `set_filter` and `set_notch` commands. It ignores the other PiEEG-server commands.

### Modes

| Mode | Rate | Gain | Signal | Keys |
|---|---|---|---|---|
| `ecg` | 500 Hz | 1048x | PQRST beats, 40-180 bpm, variability, startle | S startle, Up/Down heart rate |
| `emg` | 1000 Hz | 221x | 20-450 Hz noise shaped by contraction force | Space clench (tap or hold), +/- force |
| `eog` | 250 Hz | 221x | Blinks, saccades (right is positive), drift | B blink, L/R look left or right |
| `eeg` | 250 Hz | 1048x | 1/f background, alpha that grows with eyes closed | E eyes closed or open, B blink |

In every mode: P electrode pop, M motion burst, Q quit. A terminal cannot report a key release, so a hold ends
0.15 s after the last key repeat, and one tap is a 0.6 s clench.

Useful options: `--players 2` (add `--layout ports` for one port per player), `--fs`, `--seed`, `--hr`,
`--alpha-ratio`, `--log events.jsonl`. See `exgsim --help`.

### Artifacts and hardware model

`--artifacts` takes a comma list, `all` or `none`. The default is `mains,wander,adc,clip`.

| Name | What it adds |
|---|---|
| `mains` | 50 Hz hum and its 3rd harmonic (`--mains-hz 60` for the Americas) |
| `wander` | Slow baseline movement |
| `pop`, `motion` | Electrode pops and motion bursts at random times |
| `adc` | Rounding to ADC steps: `--adc esp32` (12 bit, 3.3 V) or `arduino` (10 bit, 5 V) |
| `clip` | Clipping at the input limit in the EasyEXG README: 7.2 mV at 221x, 1.5 mV at 1048x (3.3 V supply) |

The 0.16 Hz high-pass is always on. It makes a held gaze decay back to zero, as on the real board.

### Control API

Scripts and tests drive the simulator over HTTP on port 8616:

```
curl -X POST localhost:8616/event -d '{"type": "blink"}'
curl -X POST localhost:8616/event -d '{"type": "clench", "duration": 2, "force": 80, "delay": 1}'
curl -X POST localhost:8616/artifacts -d '{"pop": true}'
curl localhost:8616/events        # ground truth: every event, with its time stamp and sample number
```

| Event | Mode | Parameters (all optional) |
|---|---|---|
| `blink` | eog, eeg | `amplitude` µV, `duration` s |
| `look_left`, `look_right` | eog | `amplitude` µV, `hold` s (0 = stay there) |
| `clench` | emg | `force` %, `duration` s |
| `clench_start`, `clench_stop`, `set_tone` | emg | `force` % |
| `set_hr`, `startle` | ecg | `bpm` |
| `eyes_closed`, `eyes_open` | eeg | |
| `pop`, `motion` | all | `amplitude` µV; `motion` also takes `duration` s |

Every event also takes `player` (a number from 0, or `"all"`) and `delay` in seconds.

### Replay real recordings

```
pip install -e '.[replay]'
python scripts/download_data.py          # list the datasets and their licenses
python scripts/download_data.py ecg
exgsim replay data/ecg/100 --channel MLII --mode ecg
```

CSV, EDF and WFDB files work, including CSV files from PiEEG-server and EasyEXG Studio. Annotations in the file
appear as ground-truth events. Raw data stays in `data/`, which git ignores.

| Name | Dataset | License |
|---|---|---|
| `ecg` | [MIT-BIH Arrhythmia Database](https://physionet.org/content/mitdb/1.0.0/) | ODC-By 1.0 |
| `emg` | [GRABMyo](https://physionet.org/content/grabmyo/1.1.0/) | CC BY 4.0 |
| `eog` | [Sleep-EDF Expanded](https://physionet.org/content/sleep-edfx/1.0.0/) | ODC-By 1.0 |
| `eeg` | [EEG Motor Movement/Imagery](https://physionet.org/content/eegmmidb/1.0.0/) | ODC-By 1.0 |

### Limits of the simulation

- One channel shows blinks and left/right saccades equally well. On a real board, one electrode pair favours one of
  them: vertical placement for blinks, horizontal for left/right.
- Alpha is as strong as at the back of the head. The EasyEXG README places the EEG electrode on the forehead (Fp1),
  where alpha is weaker.
- EMG is limited to 45% of the sample rate. A real board sampled below 1 kHz also folds higher frequencies down.
- The ADC is ideal apart from its step size. A real ESP32 ADC is nonlinear and noisier.
- Amplitudes and noise levels are typical values from general knowledge. They are not fitted to EasyEXG recordings.

## Development

```
pip install -e '.[dev]'
python -m pytest
```

## License

The code is under the [MIT license](LICENSE). The EasyEXG hardware design belongs to PiEEG and is under CC BY-NC 4.0.
