# easyexg-demos

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery: no laptop on its charger, no wall adapter, no mains-powered monitor.
> This is **not a medical device**. It is for research, education and entertainment only.

Simulator, detectors and demos for the [PiEEG EasyEXG](https://github.com/pieeg-club/EasyEXG) single-channel
biosignal board. Everything runs in simulation first, so you need no hardware to try it.

<table>
<tr>
<td width="33%" valign="top"><a href="demos/staring-contest"><img src="media/staring-contest.gif" alt="Staring contest" width="100%"></a><br><b><a href="demos/staring-contest">Staring contest</a></b> (EOG)<br>Two players. The first blink loses. <a href="media/staring-contest.mp4">Video</a></td>
<td width="33%" valign="top"><a href="demos/poker-face"><img src="media/poker-face.gif" alt="Poker face" width="100%"></a><br><b><a href="demos/poker-face">Poker face</a></b> (ECG)<br>Live heart rates of four card players, with a bluff alert. <a href="media/poker-face.mp4">Video</a></td>
<td width="33%" valign="top"><a href="demos/fear-meter"><img src="media/fear-meter.gif" alt="Fear meter" width="100%"></a><br><b><a href="demos/fear-meter">Fear meter</a></b> (ECG)<br>Stream overlay for OBS. A little character gets frightened with you. <a href="media/fear-meter.mp4">Video</a></td>
</tr>
<tr>
<td width="33%" valign="top"><a href="demos/wink-clicker"><img src="media/wink-clicker.gif" alt="Wink clicker" width="100%"></a><br><b><a href="demos/wink-clicker">Wink clicker</a></b> (EOG)<br>Look right for the next slide, left to go back. <a href="media/wink-clicker.mp4">Video</a></td>
<td width="33%" valign="top"><a href="demos/blink-shutter"><img src="media/blink-shutter.gif" alt="Blink shutter" width="100%"></a><br><b><a href="demos/blink-shutter">Blink shutter</a></b> (EOG)<br>A double blink takes a webcam photo. <a href="media/blink-shutter.mp4">Video</a></td>
<td width="33%" valign="top"><a href="demos/heart-on-sleeve"><img src="media/heart-on-sleeve.gif" alt="Heart on sleeve" width="100%"></a><br><b><a href="demos/heart-on-sleeve">Heart on sleeve</a></b> (ECG)<br>A 64x32 LED heart that beats with yours. <a href="media/heart-on-sleeve.mp4">Video</a></td>
</tr>
<tr>
<td width="33%" valign="top"><a href="demos/desk-tension-nudge"><img src="media/desk-tension-nudge.gif" alt="Desk tension nudge" width="100%"></a><br><b><a href="demos/desk-tension-nudge">Desk tension nudge</a></b> (EMG)<br>A reminder when your shoulders stay tense. <a href="media/desk-tension-nudge.mp4">Video</a></td>
<td width="33%" valign="top"><a href="demos/eyes-closed-lamp"><img src="media/eyes-closed-lamp.gif" alt="Eyes-closed lamp" width="100%"></a><br><b><a href="demos/eyes-closed-lamp">Eyes-closed lamp</a></b> (EEG)<br>Close your eyes and the lamp goes dark. <a href="media/eyes-closed-lamp.mp4">Video</a></td>
<td width="33%" valign="top"><a href="demos/arm-wrestling"><img src="media/arm-wrestling.gif" alt="Arm wrestling" width="100%"></a><br><b><a href="demos/arm-wrestling">Arm wrestling</a></b> (EMG)<br>Two players, two boards. The harder squeeze wins. <a href="media/arm-wrestling.mp4">Video</a></td>
</tr>
<tr>
<td width="33%" valign="top"><a href="demos/ecgbeats"><img src="media/ecgbeats.gif" alt="ECGBeats" width="100%"></a><br><b><a href="demos/ecgbeats">ECGBeats</a></b> (ECG)<br>Your heartbeat picks a song, and a spider finds new genres. <a href="media/ecgbeats.mp4">Video</a></td>
<td width="33%" valign="top"><a href="demos/look-out"><img src="media/look-out.gif" alt="Look Out" width="100%"></a><br><b><a href="demos/look-out">Look Out</a></b> (EOG)<br>You are an eye, and you run home to bed before a giant finger puts a contact lens in you. You run where you look. <a href="media/look-out.mp4">Video</a></td>
<td width="33%" valign="top"><a href="demos/easyexg-bridge"><img src="media/easyexg-bridge.gif" alt="EasyEXG bridge" width="100%"></a><br><b><a href="demos/easyexg-bridge">EasyEXG bridge</a></b> (any)<br>Firmware and bridge that connect the real board. <a href="media/easyexg-bridge.mp4">Video</a></td>
</tr>
</table>

All recordings use simulated signals. **Nothing here has been tested on a real EasyEXG board or on a person yet.**

## Quick start

You need Python 3.10 or later and a browser. In a clone of this repository, on macOS:

```
pip install -e . && exgsim --mode eog & open demos/staring-contest/index.html
```

The page connects as soon as the simulator runs. Press **Start**, then make the player blink with the button at the
bottom. On Linux, use `xdg-open` instead of `open`. On Windows, run `exgsim --mode eog` and open the file yourself.
With one channel it is a solo game. For two players, use `exgsim --mode eog --players 2`.

Every demo needs one kind of signal. Stop the simulator and start it again in the right mode:

| Demo | Command |
|---|---|
| staring-contest | `exgsim --mode eog --players 2` |
| wink-clicker, blink-shutter, look-out | `exgsim --mode eog` |
| poker-face | `exgsim --mode ecg --players 4` |
| fear-meter (open `index.html?preview=1`), heart-on-sleeve, ecgbeats (needs the internet) | `exgsim --mode ecg` |
| desk-tension-nudge (open `index.html?speed=10`) | `exgsim --mode emg` |
| arm-wrestling | `exgsim --mode emg --players 2` |
| eyes-closed-lamp | `exgsim --mode eeg` |

## From simulation to the real board

The demos read a WebSocket in the [PiEEG-server](https://github.com/pieeg-club/PiEEG-server) format and do not care who
sends it. Flash the [bridge firmware](demos/easyexg-bridge), start `bridge.py` instead of `exgsim`, and reload the page.
For another address, add `?ws=ws://host:port`. For several players, list one address per board, separated by commas, and
connect the boards [by Bluetooth, not USB](demos/easyexg-bridge#two-or-more-players). Arm wrestling can also use
[two EasyEXG boards on one ESP32](demos/arm-wrestling#wiring).

## What is in the repository

| Folder | Content |
|---|---|
| [`src/exgsim`](src/exgsim) | Simulator for ECG, EMG, EOG and EEG, with ground truth and replay of real recordings |
| [`src/exgdetect`](src/exgdetect) | Detectors: blinks, left/right looks, heartbeats, heart-rate spikes, clenches, tension, alpha waves |
| [`demos/shared/exgdetect.js`](demos/shared/exgdetect.js) | The same detectors in JavaScript. A test compares both, event by event |
| [`demos/shared/peeps.js`](demos/shared/peeps.js) | The people in the demos. Their faces change with the signal |
| [`demos`](demos) | The twelve demos, each with a README and tests. Plain HTML and JavaScript, no build step |
| [`METRICS.md`](METRICS.md) | Precision, recall and latency, on simulated and on real public recordings |

### How good are the detectors?

In the simulator, under usual conditions, nearly perfect. That says little, because the same author wrote both sides.
On real recordings, none of them from an EasyEXG:

- **Heartbeats:** at least 98% precision and 99% recall on three 30-minute recordings. Noise and irregular beats caused
  false heart-rate spikes.
- **Blinks:** 95% precision and 83% recall on four new people in the first run, before one fix.
- **Muscle:** rest and clench told apart about 95% of the time, on forearms.
- **Closed eyes:** works for most people, but not at all for one in twelve, and poorly for a few more.
- **Left/right looks, double blinks, heart-rate spikes and long shoulder tension** were not tested on real data.

[METRICS.md](METRICS.md) has the numbers, the method and the failures.

## Simulator: exgsim

![Live plot of the four simulated modes](media/simulator.png)

Start it with `exgsim --mode eog`. Then open http://localhost:8616 for the live plot. To see all four modes at once: `python scripts/all_modes.py`.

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
python -m pytest                        # the demo tests need Chrome, and take a few minutes
python scripts/score_detectors.py       # writes METRICS.md; needs the ecg, emg and eeg datasets
python scripts/record_demos.py          # records the videos; needs Chrome and ffmpeg
```

The tests press no keys and make no sound. Parts that need a tool you do not have are skipped.

## License

The code is under the [MIT license](LICENSE). The EasyEXG hardware design belongs to PiEEG and is under CC BY-NC 4.0.

The people are from [Open Peeps](https://www.openpeeps.com) by Pablo Stanley, in the public domain (CC0). We took the
drawings from [react-peeps](https://github.com/CeamKrier/react-peeps), which is under the
[MIT license](demos/shared/peeps.LICENSE.txt). The clasped hands in Arm wrestling are adapted from a drawing by
[OpenMoji](https://openmoji.org), and [that file](demos/arm-wrestling/hands.js) is under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

Song names and clips in ECGBeats come from the iTunes Search API, and the sound of each song from
[ReccoBeats](https://reccobeats.com). The MIT license does not cover them. The clips are streamed from Apple and are not
in this repository.
