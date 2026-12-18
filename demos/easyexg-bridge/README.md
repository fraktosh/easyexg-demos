# EasyEXG bridge

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery: no laptop on its charger, no wall adapter, no mains-powered monitor.
> This is **not a medical device**. It is for research, education and entertainment only.

Connects a real EasyEXG board to the demos. An Arduino or ESP32 reads the board and streams raw ADC values over USB
serial, or over Bluetooth LE on an ESP32. `bridge.py` converts them to µV and serves them at `ws://localhost:1616`
in the [PiEEG-server](https://github.com/pieeg-club/PiEEG-server) frame format, as `exgsim` does.

```
EasyEXG  OUT ->  Arduino / ESP32  -- serial or BLE ->  bridge.py  -- WebSocket ->  demo
```

![EasyEXG bridge, recorded with a simulated signal](../../media/easyexg-bridge.gif)

[Video, 23 seconds](../../media/easyexg-bridge.mp4), recorded with a simulated signal.

**Signal:** any of the four (ECG, EMG, EOG, EEG).

## Try it without hardware

Install it in the repository folder: `pip install -e '.[bridge]'`. Then use two terminals:

```
python demos/easyexg-bridge/fake_board.py --mode eog
python demos/easyexg-bridge/bridge.py --serial /dev/ttys012 --mode eog     # the port that fake_board.py printed
```

The fake board sends what the firmware sends, over a virtual serial port. Send it events as you would with `exgsim`:

```
curl -X POST localhost:8616/event -d '{"type": "blink"}'
```

On Windows, install [com0com](https://com0com.sourceforge.net/) and give one end of the pair to `fake_board.py --out`.

Open `index.html` to see the signal. This page works with every source and mode. Use it first with a new board: it
shows the sample rate, lost samples, mains hum, and whether the input is at its limit.

## With a real board

1. **Wire** the J3 header: `GND` to `GND`, `OUT` to `A0`, `VCC` to 5 V on an Arduino UNO or Nano, or to **3V3** on an
   ESP32. An ESP32 pin must never see more than 3.3 V. Leave `VREF` unconnected.
2. **Set the gain** with jumper JP1: open (221x) for EMG and EOG, closed (1048x) for ECG and EEG.
3. **Flash** `firmware/easyexg_stream/easyexg_stream.ino` with the Arduino IDE. Set `FS` at the top: 250 for EOG and
   EEG, 500 for ECG, 1000 for EMG. On an ESP32 without Bluetooth, such as the S2, set `USE_BLE` to 0.
4. **Unplug the laptop from its charger**, then place the electrodes. Each demo's README shows where.
5. **Start the bridge**, then open `index.html` to check the signal. After that, open a demo.

```
python demos/easyexg-bridge/bridge.py --serial auto --mode ecg
python demos/easyexg-bridge/bridge.py --ble --mode ecg
```

### Two or more players

> [!WARNING]
> **Use Bluetooth, not USB.** Two boards on the USB ports of one computer share its ground, so the players are
> electrically connected to each other, even if the laptop runs on battery. Never connect two people to the same board.

Each person needs their own EasyEXG, their own ESP32 with Bluetooth, their own battery and their own bridge.
[Arm wrestling](../arm-wrestling#wiring) can also run with two EasyEXG boards on one ESP32. That joins the two players
electrically, so read its safety rules first.

1. **Name each ESP32.** In `startBle()` in the sketch, change `BLEDevice::init("EasyEXG")` to `"EasyEXG1"` before you
   flash the first one, to `"EasyEXG2"` before the second, and so on. With equal names, a bridge can pick the wrong
   board.
2. **Unplug every USB cable** from the computer and power each ESP32 from its own battery. Do not share a power bank:
   that also connects the players.
3. **Place the electrodes.** No wire may now lead from a player to the computer or to another player.
4. **Start one bridge per person**, each with its own port, then list the ports in the demo's address:

```
python demos/easyexg-bridge/bridge.py --ble EasyEXG1 --mode eog --port 1616
python demos/easyexg-bridge/bridge.py --ble EasyEXG2 --mode eog --port 1617
demos/staring-contest/index.html?ws=ws://localhost:1616,ws://localhost:1617
```

## Electrode placement

It depends on the demo. The placement drawings are in [`media/placement`](../../media/placement).

## Serial format

115200 baud, text. A header comes about once per second, then one line per sample with the raw ADC value.

```
# easyexg fs=500 bits=10 vcc=5.0 ch=1 n=1500
512
515
```

`n` is the index of the next sample. The bridge uses it to notice lost samples. The BLE format is described at the top
of the sketch.

## Known limitations

- **Not tested on hardware.** The sketch has not been compiled with the Arduino tools or run on a board. Its logic
  runs in the tests on a PC, against stand-ins for the Arduino functions (`host_test/`).
- **Bluetooth is not tested over the air.** Only the packet format is.
- This is our own serial and BLE format. The official EasyEXG sketches and the EasyEXG Studio app use different ones.
- µV values assume the nominal gain and supply voltage. USB 5 V can be off by several percent, and so will the values.
- The Arduino's 10-bit ADC has steps of about 22 µV at 221x and 4.7 µV at 1048x. That is coarse for EEG. Use an ESP32.
- The stream has no password. While the bridge runs, any web page open on the same computer can read it, and with
  `--host 0.0.0.0` so can every device in the network. Stop the bridge when you are done.
- Time stamps follow the arrival of the data, so they include the USB or Bluetooth delay.

## Test

`python -m pytest demos/easyexg-bridge` sends simulated blinks through the virtual serial port, the bridge and the
WebSocket, and compares the detector's result with the simulator's ground truth.
