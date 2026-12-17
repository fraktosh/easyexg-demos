# Staring contest

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery: no laptop on its charger, no wall adapter, no mains-powered monitor.
> This is **not a medical device**. It is for research, education and entertainment only.

Two players stare at each other. The first one to blink loses. The page sounds a buzzer, shows the winner, and keeps
the score and the time of each round.

![Staring contest, recorded with a simulated signal](../../media/staring-contest.gif)

[Video, 27 seconds](../../media/staring-contest.mp4), recorded with a simulated signal.

**Signal:** EOG (the electrical field of the eyes), one channel per player. With one channel, it is a solo game
against your own record.

## Run it with the simulator

```
exgsim --mode eog --players 2
```

Open `index.html`, then press **Start**. Use the **Simulate** buttons at the bottom to make a player blink.

## Run it with EasyEXG

Each player needs **their own board, their own ESP32, their own battery and their own bridge**. Leave jumper
JP1 open (221x).

> [!WARNING]
> **Use Bluetooth for two or more players, not USB.** Two boards on the USB ports of one computer share its ground,
> so the players are electrically connected to each other. Never connect two people to the same board.

Give each ESP32 its own Bluetooth name and set `FS` to 250, as the [bridge README](../easyexg-bridge#two-or-more-players)
explains. Unplug the USB cables and switch to batteries **before** you place the electrodes. Then start one bridge per
player:

```
python demos/easyexg-bridge/bridge.py --ble EasyEXG1 --mode eog --port 1616
python demos/easyexg-bridge/bridge.py --ble EasyEXG2 --mode eog --port 1617
```

Open `index.html?ws=ws://localhost:1616,ws://localhost:1617`. The first address is player 1. See the
[bridge README](../easyexg-bridge) for wiring. In countries with 60 Hz mains, add `&mains=60`.

### Electrode placement

Vertical: IN+ above one eye, IN− below it, REF in the middle of the forehead.

![Electrode placement for vertical EOG](../../media/placement/eog-vertical.svg)

## How it decides

The detector reports a blink after the eyelid opens again, about 0.2 s after the blink starts. A long blink is
reported later than a short one. So the page waits 0.25 s after the first report, then compares when both blinks
**started**. Two blinks that start within 20 ms of each other are a draw.

## Known limitations

- Not tested with real players or a real board.
- Two computers or boards with different delays shift the comparison by that difference. Use the same kind of board and
  the same connection for both players.
- Bluetooth has not been tested over the air. Its delay can vary, so a very close round can go to the wrong player.
- A bumped electrode or a strong frown can count as a blink. See [METRICS.md](../../METRICS.md) for error rates.
- A very slow blink, longer than about 0.5 s, may not count.

## Test

`python -m pytest demos/staring-contest` plays rounds in Chrome and compares the winner with the simulator's ground
truth, including a long blink that starts first but is detected last.
