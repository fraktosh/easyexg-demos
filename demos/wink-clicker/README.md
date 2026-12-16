# Wink clicker

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery: no laptop on its charger, no wall adapter, no mains-powered monitor.
> This is **not a medical device**. It is for research, education and entertainment only.

Look right for the next slide, look left for the previous one. There are two versions:

- `index.html`: a slideshow in the browser that reacts to your eyes. It explains how it works.
- `clicker.py`: presses the arrow keys of your computer, so it works with PowerPoint, Keynote, Google Slides or a PDF.

In spite of the name, winks are not used. Looks to the side are easier to tell apart.

![Wink clicker, recorded with a simulated signal](../../media/wink-clicker.gif)

[Video, 23 seconds](../../media/wink-clicker.mp4), recorded with a simulated signal.

**Signal:** EOG (the electrical field of the eyes), one channel.

> [!WARNING]
> A projector or a TV on an HDMI cable connects your laptop to mains power, even when the laptop runs on battery. Use a
> wireless display, or an ESP32 on a battery with Bluetooth.

## Run it with the simulator

```
exgsim --mode eog
```

Open `index.html` and use the **Simulate** buttons, or press L and R in the `exgsim` terminal.

For the keyboard version:

```
python demos/wink-clicker/clicker.py --dry-run     # only prints, presses nothing
pip install -e '.[clicker]'
python demos/wink-clicker/clicker.py               # presses real keys in the active window
```

On macOS, allow your terminal under **System Settings > Privacy & Security > Accessibility** first. Otherwise macOS
ignores the key presses. `--keys page` sends Page Down and Page Up.

## Run it with EasyEXG

Leave jumper JP1 open (221x), then start the [bridge](../easyexg-bridge):

```
python demos/easyexg-bridge/bridge.py --ble --mode eog
python demos/wink-clicker/clicker.py
```

### Electrode placement

Horizontal: IN+ beside the right eye, IN− beside the left eye, REF in the middle of the forehead. If right and left are
swapped, swap IN+ and IN−.

![Electrode placement for horizontal EOG](../../media/placement/eog-horizontal.svg)

## How it decides

A look counts when the signal jumps by at least 120 µV and stays there. The way back to the middle does not count, and
neither does a second look within 1 second. Change the limits with `--min-uv` and `--pause`, or `?min=` and `?pause=`
in the browser. A look to the right is confirmed after about 0.36 s in simulation, and a look to the left after 0.21 s.

## Known limitations

- **It cannot know why you looked.** A glance at the audience or at your notes also changes the slide. Raise `--min-uv`
  until only wide, deliberate looks count.
- If you look to one side for more than 4 seconds, the way back counts as a new look.
- The detector was **not** tested on real left and right looks, because we found no labelled public recording that fits.
  See [METRICS.md](../../METRICS.md).
- The tests use a fake keyboard. Real key presses were not tested on any system.

## Test

`python -m pytest demos/wink-clicker` plays looks and blinks, and checks the direction of every key press and slide
change against the simulator's script.
