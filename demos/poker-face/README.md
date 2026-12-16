# Poker face

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery: no laptop on its charger, no wall adapter, no mains-powered monitor.
> This is **not a medical device**. It is for research, education and entertainment only.

Up to four players show their live heart rate on one screen while they play cards. Each card's suit pulses with the
player's heartbeat. If a heart rate jumps, the card shows a **bluff alert**.

This is a party game. A fast heart does not show that someone is lying. It can also mean a great hand, a joke, or
too much coffee.

![Poker face, recorded with a simulated signal](../../media/poker-face.gif)

[Video, 25 seconds](../../media/poker-face.mp4), recorded with a simulated signal.

**Signal:** ECG (the electrical signal of the heart), one channel per player.

## Run it with the simulator

```
exgsim --mode ecg --players 4
```

Open `index.html`. Wait about 10 seconds for a stable heart rate, then use **Player 1 gets nervous**.

## Run it with EasyEXG

Use **one board, one microcontroller and one bridge per player**. Never connect two people to the same board. Close
jumper JP1 (1048x).

```
python demos/easyexg-bridge/bridge.py --serial /dev/ttyUSB0 --mode ecg --port 1616
python demos/easyexg-bridge/bridge.py --serial /dev/ttyUSB1 --mode ecg --port 1617
```

Open `index.html?ws=ws://localhost:1616,ws://localhost:1617` (up to four addresses). See the
[bridge README](../easyexg-bridge) for wiring. Other options: `&mains=60` for 60 Hz countries, `&alert=12` to show the
alert for 12 seconds. Each person's heart rate is visible to everyone in the room, so ask the players first. The page
stores nothing.

### Electrode placement

IN+ on the left side of the chest, IN− on the right side, REF on the lower right of the belly.

![Electrode placement for ECG](../../media/placement/ecg-lead1.svg)

## How it decides

The heart rate is the average over a few beats, so one odd beat does not move it. An alert starts when it rises by
more than 15 bpm within 10 seconds. "Usual for this hand" is the median of the last minute.

## Known limitations

- Not tested with real players or a real board.
- The alert comes about 3 seconds after the heart speeds up in simulation, because the rate is averaged.
- Moving the arms disturbs the signal. Reaching for chips can cause missed or extra beats, and false alerts.
- On real recordings with noise or irregular beats, the detector reported false spikes. See [METRICS.md](../../METRICS.md).

## Test

`python -m pytest demos/poker-face` gives four simulated players different heart rates, checks the numbers on the
cards, and checks that only the startled player gets an alert.
