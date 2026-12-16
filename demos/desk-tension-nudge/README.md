# Desk tension nudge

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery: no laptop on its charger, no wall adapter, no mains-powered monitor.
> This is **not a medical device**. It is for research, education and entertainment only.

Many people lift their shoulders while they work and do not notice. This page watches the muscle on top of the
shoulder. If it stays tense for a set time, you get a sound and a notification: let your shoulders drop.

It is a reminder, not a treatment. It makes no promise about posture, pain or health.

![Desk tension nudge, recorded with a simulated signal](../../media/desk-tension-nudge.gif)

[Video, 23 seconds](../../media/desk-tension-nudge.mp4), recorded with a simulated signal.

**Signal:** EMG (the electrical signal of a muscle), one channel on the upper trapezius.

> [!WARNING]
> A desk is full of mains power. While you wear the electrodes, your laptop must be off its charger and have **no**
> external monitor, dock or wired network. The safer choice is an ESP32 on a battery with Bluetooth.

## Run it with the simulator

```
exgsim --mode emg
```

Open `index.html?seconds=60&speed=10`. Keep **Hold to tense** pressed. With `speed=10`, one tense second counts as ten,
so the nudge comes after 6 seconds. Without `speed`, the time is real.

| Option | Meaning | Default |
|---|---|---|
| `seconds=60` | tension time before a nudge; also on the page | 60 |
| `speed=10` | demo only: time runs faster | 1 |
| `gap=1` | seconds of rest that restart the count | 1 |
| `mains=60` | mains frequency in your country | 50 |
| `ws=ws://host:1616` | signal source | `ws://localhost:1616` |

Press **Sound and notifications** once, because browsers need a click before they allow either. If your browser blocks
notifications for local files, run `python -m http.server --bind 127.0.0.1` in the repository folder and open
http://localhost:8000/demos/desk-tension-nudge/.

## Run it with EasyEXG

Set `FS` to 1000 in the [firmware](../easyexg-bridge) and leave jumper JP1 open (221x). Then start the bridge and
reload the page. **Keep your shoulders relaxed for the first 2 seconds**, while the page learns your rest level.

```
python demos/easyexg-bridge/bridge.py --ble --mode emg
```

### Electrode placement

IN+ and IN− on the muscle between neck and shoulder, 2-3 cm apart, along the muscle. REF on the bone of the elbow.

![Electrode placement on the upper trapezius](../../media/placement/emg-trapezius.svg)

## How it decides

The muscle counts as tense when its activity is at least twice the rest level, and at least 10 µV above it. The rest
level follows slow changes. The clock restarts after 1 second of rest.

## Known limitations

- **Not tested on a real shoulder.** We found no public recording of long trapezius tension that fits. The detector was
  tested on real forearm recordings of 5 seconds. See [METRICS.md](../../METRICS.md).
- Light, constant tension, the kind that comes from typing for hours, can be below the limit.
- If you are already tense when the page starts, it learns a rest level that is too high. Relax, then reload.
- The heart is visible in signals from the shoulder. The detector does not remove it.
- Reaching and lifting also count as tension.

## Test

`python -m pytest demos/desk-tension-nudge` checks that a short clench gives no nudge, and that a long one gives exactly
one nudge at the right time, also with time compression.
