# Blink shutter

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery: no laptop on its charger, no wall adapter, no mains-powered monitor.
> This is **not a medical device**. It is for research, education and entertainment only.

Blink twice, quickly, and the webcam takes your photo. A countdown gives you time to open your eyes and smile. The
photos stay in the browser tab until you save or close it. Nothing is uploaded.

![Blink shutter, recorded with a simulated signal](../../media/blink-shutter.gif)

[Video, 21 seconds](../../media/blink-shutter.mp4), recorded with a simulated signal.

**Signal:** EOG (the electrical field of the eyes), one channel.

## Run it with the simulator

```
exgsim --mode eog
```

Open `index.html`, allow the camera, then use **Double blink**. If your browser gives no camera to local files, serve
the repository folder and open http://localhost:8000/demos/blink-shutter/:

```
python -m http.server --bind 127.0.0.1
```

## Run it with EasyEXG

Leave jumper JP1 open (221x), then start the [bridge](../easyexg-bridge) and reload the page:

```
python demos/easyexg-bridge/bridge.py --serial auto --mode eog
```

Options: `?countdown=5` for a longer countdown, `?mains=60` for 60 Hz countries, `?ws=` for another signal source.

### Electrode placement

Vertical: IN+ above one eye, IN− below it, REF in the middle of the forehead.

![Electrode placement for vertical EOG](../../media/placement/eog-vertical.svg)

## How it decides

Two blinks count as a double blink when their peaks are at most 600 ms apart. Single blinks and eye movements do
nothing.

## Known limitations

- Not tested with a real person, webcam or board. The test uses Chrome's built-in test camera.
- People sometimes blink twice without meaning to. Then the countdown starts by itself.
- There is no public recording of deliberate double blinks, so they are tested in simulation only. Single blinks are
  tested on real recordings. See [METRICS.md](../../METRICS.md).

## Test

`python -m pytest demos/blink-shutter` checks that a double blink takes a photo, and that two slow blinks and a look to
the side do not.
