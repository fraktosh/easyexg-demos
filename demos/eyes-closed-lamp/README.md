# Eyes-closed lamp

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery: no laptop on its charger, no wall adapter, no mains-powered monitor.
> This is **not a medical device**. It is for research, education and entertainment only.

Close your eyes and the lamp goes dark. Open them and it comes back. In most people, a brain rhythm of 8 to 13 Hz, the
**alpha** rhythm, gets stronger when the eyes close. The page watches that rhythm. `lamp_out.py` does the same for a
real lamp, through a webhook or MQTT.

![Eyes-closed lamp, recorded with a simulated signal](../../media/eyes-closed-lamp.gif)

[Video, 25 seconds](../../media/eyes-closed-lamp.mp4), recorded with a simulated signal.

**Signal:** EEG (the electrical signal of the brain), one channel.

## Run it with the simulator

```
exgsim --mode eeg
```

Open `index.html`. Wait 10 seconds until it knows the normal level, then use **Close eyes** and **Open eyes**.

## Control a real lamp

```
pip install -e '.[lamp]'        # only MQTT needs this
python demos/eyes-closed-lamp/lamp_out.py --dry-run
python demos/eyes-closed-lamp/lamp_out.py --webhook http://homeassistant.local:8123/api/webhook/my-lamp
python demos/eyes-closed-lamp/lamp_out.py --mqtt localhost --topic zigbee2mqtt/desk_lamp/set
```

Both send the same JSON at each change. Zigbee2MQTT understands it directly. With Home Assistant, use it in an
automation with a webhook trigger.

| Eyes | Message |
|---|---|
| open | `{"state": "ON", "brightness": 254}` |
| closed | `{"state": "ON", "brightness": 13}`, or `{"state": "OFF"}` with `--dim 0` |

For a broker with a login, use `--mqtt-user` and put the password in the environment variable `MQTT_PASSWORD`. The
connection is not encrypted, so use it only in your own network.

## Run it with EasyEXG

Close jumper JP1 (1048x). Prefer an ESP32, because the Arduino's ADC steps are coarse for EEG. Start the
[bridge](../easyexg-bridge) and reload the page. **Keep your eyes open and your face still for the first 10 seconds.**

```
python demos/easyexg-bridge/bridge.py --ble --mode eeg
```

Page options: `?dim=5` (percent), `?fade=2` (seconds), `?mains=60` for 60 Hz countries.

### Electrode placement

IN+ on the forehead above the left eye (Fp1), IN− on the left earlobe, REF in the middle of the forehead.

![Electrode placement for EEG on the forehead](../../media/placement/eeg-forehead.svg)

Alpha is strongest at the **back** of the head. If you can get an electrode through the hair, put IN+ there, above the
bump at the back (Oz).

## How it decides

The page compares alpha with the rhythms beside it, over the last 2 seconds, and with your own level from the first 10
seconds. The lamp dims at 1.8 times that level and comes back below 1.2 times. The gap between the two stops flicker.

## Known limitations

- **It does not work for everyone.** On real recordings from the back of the head, it found closed eyes 0% of the time
  in one of 12 people and less than half of the time in two others. One person had strong alpha with open eyes too.
  See [METRICS.md](../../METRICS.md).
- Those recordings are from the back of the head. Expect **worse** results from the forehead. We did not measure it.
- It needs about 3 seconds to react in simulation, sometimes 5 or more.
- Frowning, chewing and talking disturb the signal.
- Not tested with a real board, a real lamp, Home Assistant or Zigbee2MQTT. The messages were tested with a small
  web server and a minimal MQTT broker in the tests.

## Test

`python -m pytest demos/eyes-closed-lamp` closes and opens the simulated eyes and checks the lamp on the page, the
webhook and the MQTT message.
