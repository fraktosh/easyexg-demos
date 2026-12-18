# Look Out

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery: no laptop on its charger, no wall adapter, no mains-powered monitor.
> This is **not a medical device**. It is for research, education and entertainment only.

A three-lane endless runner that you play with your eyes only. You run where you look. Your runner is an eyeball in
sneakers, and it looks where you look.

![Look Out, played by simulated eyes](../../media/look-out.gif)

[Video](../../media/look-out.mp4), played by simulated eyes.

| Your eyes | The runner |
|---|---|
| Look left or right, and keep looking | Runs in that lane |
| Look back to the middle | Runs in the middle |
| Blink | Dodges: jumps over an onion, ducks under a mascara wand |
| Do not blink between the big eye and the big glasses | Eats golden carrots |
| Blink twice on the chart | Starts the game |

**Signal:** EOG (the electrical field of the eyes), one channel.

**Nothing in this demo has been tested on a real EasyEXG board or on a person.**

## Run it with the simulator

```
exgsim --mode eog
```

Open `demos/look-out/index.html`. The left and right arrow keys move the simulated eyes, the space bar blinks, and the
down arrow blinks twice. The keys do not touch the game. They change the simulated signal, which then takes the same way
as a real one, with the same delay.

To watch the simulated eyes play by themselves, open `index.html?auto=1`.

## Run it with EasyEXG

Leave jumper JP1 open (221x), then start the [bridge](../easyexg-bridge):

```
python demos/easyexg-bridge/bridge.py --ble --mode eog
```

Sit still, about an arm's length from a laptop screen, or further away from a large one. The side lanes must be a clear
look to the side. Keep your head still and move only your eyes.

### Electrode placement

Horizontal: IN+ beside the right eye, IN− beside the left eye, REF in the middle of the forehead. The game asks for a look
to the left before the first run. If right and left are swapped, it notices and turns the signal around.

![Electrode placement for horizontal EOG](../../media/placement/eog-horizontal.svg)

## How it works

`eyes.js` turns the signal into steering. The shared eye detector reports every jump of the eyes. That is fast, but when
it misses one, the runner would stay one lane off. So a second, slower check compares the level of the signal with the
level that belongs to "middle", and corrects the lane when the two disagree for 0.3 s.

`world.js` holds the rules. It knows how long the detector needs (0.2 s for a look to the left, 0.37 s for a look to the
right, up to 0.27 s for a blink) and leaves that much room. If you hit something, the world almost stops for up to 0.4 s.
When the signal then shows that your eyes had already moved before the hit, you get through.

`stage.js` draws everything with WebGL 2, without libraries or image files. `sound.js` makes the music and the sounds.
Browsers allow sound only after a click, so switch it on with the button at the bottom.

There is nothing to see at the edges of the screen, because looking there would steer. Everything you need to read is on the
middle line.
