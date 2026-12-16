# Heart on sleeve

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery: no laptop on its charger, no wall adapter, no mains-powered monitor.
> This is **not a medical device**. It is for research, education and entertainment only.

A heart on a 64x32 LED matrix that beats with yours. The browser shows a virtual matrix. `matrix_serial.py` sends the
beats to a real one.

![Heart on sleeve, recorded with a simulated signal](../../media/heart-on-sleeve.gif)

[Video, 26 seconds](../../media/heart-on-sleeve.mp4), recorded with a simulated signal.

**Signal:** ECG (the electrical signal of the heart), one channel.

> [!WARNING]
> A 64x32 matrix can draw several amperes at 5 V. Feed it from a battery, **never** from a wall adapter, while the same
> computer is connected to a board that someone wears.

## Run it with the simulator

```
exgsim --mode ecg
```

Open `index.html`. To see the serial packets: `python demos/heart-on-sleeve/matrix_serial.py --dry-run`.

## Run it with EasyEXG

Close jumper JP1 (1048x), then start the [bridge](../easyexg-bridge) and reload the page:

```
python demos/easyexg-bridge/bridge.py --serial auto --mode ecg
python demos/heart-on-sleeve/matrix_serial.py --serial /dev/ttyACM0      # optional, for a real matrix
```

With two serial boards connected, give the bridge its port by name instead of `auto`.

### Electrode placement

IN+ on the left side of the chest, IN− on the right side, REF on the lower right of the belly.

![Electrode placement for ECG](../../media/placement/ecg-lead1.svg)

## Serial protocol, for your own firmware

115200 baud, 8N1. Over USB CDC the baud rate does not matter. The computer only sends; it expects no answer.

| Byte | Value |
|---|---|
| 0 | Start, `0xA5` |
| 1 | Type |
| 2 | Payload length N |
| 3 ... N+2 | Payload |
| N+3 | CRC-8 of bytes 1 to N+2: polynomial `0x07`, start value 0, not reflected |

| Type | Sent | Payload |
|---|---|---|
| `0x01` beat | at each heartbeat | heart rate in bpm (uint8), time since the last beat in ms (uint16, low byte first). 0 = not known yet |
| `0x02` status | every second | 1 = beats are arriving, 0 = no heartbeat for 3 seconds (uint8) |

Example: 72 bpm, 838 ms is `A5 01 03 48 46 03 A3`. Skip types that you do not know. If no status packet comes
for 3 seconds, the cable or the program has stopped.

[`firmware/heart_link.h`](firmware/heart_link.h) decodes this in plain C99, without a heap or libraries. On an STM32,
call it for every byte from the UART or USB CDC. Driving the HUB75 panel is up to your firmware.

To draw the same picture as the browser, `s` seconds after a beat packet (x to the right, y down, from 0):

```
beat   = exp(-s / 0.13) * min(1, s / 0.03) + 0.45 * exp(-|s - 0.27| / 0.07)
size   = 11.2 + 2.6 * beat
u, v   = (x - 19.5) / size * 1.15, (16 - y) / size * 1.15
LED on = (u² + v² - 1)³ - u² * v³ <= 0
red    = 255 * (0.42 + 0.58 * beat)
```

## Known limitations

- **No matrix was connected.** The packets were tested with the C decoder on a PC. The decoder was not run on an STM32.
- The picture beats about 0.19 s after the heart, plus the delay of the link, because the detector waits to be sure.
- Moving the arms disturbs the signal. See [METRICS.md](../../METRICS.md) for error rates.

## Test

`python -m pytest demos/heart-on-sleeve` compares the beats in the serial output and on the matrix with the simulator's
R peaks. It also sends damaged packets to the C decoder.
