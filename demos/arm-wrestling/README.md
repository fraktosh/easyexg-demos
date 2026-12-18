# Arm wrestling

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery: no laptop on its charger, no wall adapter, no mains-powered monitor.
> This is **not a medical device**. It is for research, education and entertainment only.

Two players squeeze their fists. The arms on the screen wrestle: whoever squeezes harder, compared with their own best,
pushes the other hand to the table. Nobody touches anybody, and a small player can beat a strong one.

![Arm wrestling, recorded with a simulated signal](../../media/arm-wrestling.gif)

[Video, 24 seconds](../../media/arm-wrestling.mp4), recorded with a simulated signal.

**Signal:** EMG (the electrical signal of a muscle), one EasyEXG board per player, on the forearm.

## Run it with the simulator

```
exgsim --mode emg --players 2
```

Open `index.html` and press **Start**. While the page measures, press **Both squeeze hard for 3 s**. When the match
starts, hold one of the **squeezes** buttons.

## Run it with EasyEXG

You need two EasyEXG boards, one ESP32 with Bluetooth, one battery and six electrodes.

> [!WARNING]
> **Two boards on one ESP32 share its ground, so the two players are electrically connected to each other.** The other
> demos avoid this. If you do it here, follow all of these rules:
>
> - Power the ESP32 from a battery that is not charging, and use Bluetooth. Connect **no USB cable** to a computer.
> - While you wear electrodes, do not touch each other, or anything that is plugged in or earthed: lamps, chargers,
>   radiators, taps.
> - Take the electrodes off before you change any wire.
>
> To keep the players apart, use [one ESP32 per player](#safer-one-esp32-per-player).

### Wiring

| EasyEXG (header J3) | ESP32 | Arduino UNO / Nano |
|---|---|---|
| Player 1 `OUT` | `A0` (GPIO36, marked `VP` or `SP` on many boards) | `A0` |
| Player 2 `OUT` | `A3` (GPIO39, marked `VN` or `SN` on many boards) | `A3` |
| `VCC` of both | **3V3**, never 5 V | 5V |
| `GND` of both | GND | GND |
| `VREF` | not connected | not connected |

The GPIO numbers are for the classic ESP32. On another type, check its pinout. Leave jumper JP1 open (221x) on both
boards.

### Start

1. Change two lines at the top of the [firmware](../easyexg-bridge), then flash it:

   ```cpp
   const uint8_t PINS[] = {A0, A3};
   const uint16_t FS = 1000;
   ```

2. Unplug the USB cable and switch the ESP32 to its battery. Then place the electrodes.
3. Start the bridge and open `index.html`. In countries with 60 Hz mains, open `index.html?mains=60`.

   ```
   python demos/easyexg-bridge/bridge.py --ble --mode emg
   ```

**Arduino UNO or Nano:** they have no Bluetooth, so they need a USB cable to a laptop, and both players are then
connected to that laptop too. Unplug the laptop from its charger and from everything else, and start the bridge with
`--serial auto` instead of `--ble`. The ESP32 is the better choice.

### Safer: one ESP32 per player

Give each player their own EasyEXG, ESP32 and battery, with `PINS[] = {A0}` and `FS = 1000`. Name the boards as the
[bridge README](../easyexg-bridge#two-or-more-players) explains, then start two bridges:

```
python demos/easyexg-bridge/bridge.py --ble EasyEXG1 --mode emg --port 1616
python demos/easyexg-bridge/bridge.py --ble EasyEXG2 --mode emg --port 1617
```

Open `index.html?ws=ws://localhost:1616,ws://localhost:1617`. The first address is player 1.

### Electrode placement

IN+ and IN− on the inside of the forearm, 2-3 cm apart, along the muscle that hardens when you make a fist. REF on the
bone of the elbow of the same arm. Both players do the same.

![Electrode placement on the forearm](../../media/placement/emg-forearm.svg)

## How it decides

1. **Rest.** Keep your arms relaxed when the page connects. It learns the rest level in the first second.
2. **Measure.** Before the first match, both squeeze as hard as they can for 4 seconds. This sets 100%. Press
   **Measure again** when a player or an electrode changes.
3. **Wrestle.** The hands move at a speed that follows the difference between the two efforts. At 100% against 0%, a
   win takes about 2 seconds. With equal effort the hands stay where they are, until somebody gets tired.

Holding back while measuring does not help for long: a stronger squeeze in the match becomes the new 100%.

## Known limitations

- **Not tested with real players or a real board.** The firmware has not been compiled with the Arduino tools. The tests
  run its logic for two boards on a PC.
- It measures effort, not strength. The winner is the player who stays closer to their own best.
- Moving the arm, or pulling on a wire, also counts as effort. Rest the forearm on the table.
- With both boards on one ESP32, a fault or loose wire on one board can disturb the other player's signal.

## Test

`python -m pytest demos/arm-wrestling` plays matches in Chrome. One match goes through a simulated two-board ESP32 and
the bridge.
