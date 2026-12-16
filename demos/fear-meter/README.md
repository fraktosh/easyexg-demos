# Fear meter

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery: no laptop on its charger, no wall adapter, no mains-powered monitor.
> This is **not a medical device**. It is for research, education and entertainment only.

A stream overlay for horror games. It shows the streamer's live heart rate, a meter, and a ghost that gets more
frightened as the heart speeds up. A sudden jump counts as a **jump scare**.

It is entertainment. A heart rate also rises from laughing, shouting or standing up. The moods on the meter are names
for "this many bpm above your usual rate", not a measurement of fear.

![Fear meter, recorded with a simulated signal](../../media/fear-meter.gif)

[Video, 26 seconds](../../media/fear-meter.mp4), recorded with a simulated signal.

**Signal:** ECG (the electrical signal of the heart), one channel.

> [!WARNING]
> A gaming PC runs on mains power. Do **not** plug a board that someone wears into it. Run the board and the
> [bridge](../easyexg-bridge) on a laptop on battery, with no cables to the PC, and connect the two over Wi-Fi as shown
> below. An ESP32 on a battery with Bluetooth also works.

## Run it with the simulator

```
exgsim --mode ecg
```

Open `index.html?preview=1`. The preview adds a background picture and the **Jump scare** button. Without `preview`
the page is transparent.

## Add it to OBS Studio

1. In **Sources**, click **+** and choose **Browser**. Name it "Fear meter".
2. Clear **Local file**. Enter the page's address in **URL**, for example
   `file:///home/me/easyexg-demos/demos/fear-meter/index.html?corner=right`. Options only work in the URL field, not
   with **Local file**.
3. Set **Width** to 1920 and **Height** to 1080, the same as your canvas.
4. Leave **Custom CSS** as it is. The page is already transparent.
5. Click **OK**, then move the source above your game in the list.

| Option | Meaning | Default |
|---|---|---|
| `ws=ws://host:1616` | signal source | `ws://localhost:1616` |
| `corner=right`, `top`, `top-right` | position | bottom left |
| `size=1.5` | scale | 1 |
| `full=40` | bpm above usual that fills the meter | 40 |
| `alert=5` | seconds that the alert stays | 5 |
| `mains=60` | mains frequency in your country | 50 |

Join options with `&`.

## Run it with EasyEXG

Close jumper JP1 (1048x). On the laptop that runs on battery:

```
python demos/easyexg-bridge/bridge.py --serial auto --mode ecg --host 0.0.0.0
```

`--host 0.0.0.0` lets any device in your network read the signal, without a password. Use it only in a network you
trust. In OBS on the gaming PC, add `?ws=ws://LAPTOP-ADDRESS:1616` to the URL.

### Electrode placement

IN+ on the left side of the chest, IN− on the right side, REF on the lower right of the belly.

![Electrode placement for ECG](../../media/placement/ecg-lead1.svg)

## Known limitations

- Not tested in OBS, with a real streamer or with a real board. The page was tested in Chrome, including its
  transparency.
- The alert comes about 3 seconds after the heart speeds up in simulation, because the rate is averaged over beats.
- Moving the arms disturbs the signal and can cause false alerts. See [METRICS.md](../../METRICS.md).
- "Usual" is the median of the last 5 minutes. It needs a calm start to be useful.
- Your heart rate is personal data. Think about whether you want it in a public recording.

## Test

`python -m pytest demos/fear-meter` startles the simulated heart and checks the rate, the alert and the transparency.
