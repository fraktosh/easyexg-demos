# Look Out

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery: no laptop on its charger, no wall adapter, no mains-powered monitor.
> This is **not a medical device**. It is for research, education and entertainment only.

You are an eye. At the optician's, a giant finger wants to put a contact lens in you, so you run home to bed. It is a
three-lane runner that you play with your eyes only: you run where you look.

![Look Out, played by simulated eyes](../../media/look-out.gif)

[Video](../../media/look-out.mp4), played by simulated eyes.

| Your eyes | The runner |
|---|---|
| Look left or right, and keep looking | Runs in that lane |
| Look back to the middle | Runs in the middle |
| Look to the side of the arrows at a corner | Takes the turn |
| Blink | Dodges: jumps over low things, ducks under high ones |
| Blink just before a big sponge | Bounces on it and flies along golden carrots |
| Do not blink between the big eye and the big glasses | Eats golden carrots, and 15 more at the end |
| Blink twice on the chart | Starts the game |

One run is one day. It leads through three places, and each one has its own things that are bad for an eye:

| Place | In the way | Jump over | Duck under | New here |
|---|---|---|---|---|
| The optician, afternoon | Eye charts | Glasses cases | Penlights | The eye test: do not blink |
| The kitchen, evening | Hot sauce | Onions | Forks | The finger stabs the road |
| The bathroom, night | Shampoo | Soap | Mascara | Sponges to bounce on |

A day takes about a minute and a half. The line at the top shows how far it is to bed. If you get there, you sleep, and
the next day is faster, and everything can come in every place. You have three lives, and on the last one the finger
follows right behind. When all are gone, the lens goes in. Carrots are good for the eyes: a full carrot meter mends an
eye, or gives you sunglasses that take one hit. Eye drops pull in the carrots of all three lanes for 6 seconds, so your
eyes can rest in the middle.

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
right, up to 0.27 s for a blink) and leaves that much room. The road is put together from 28 short patterns, so it is
different every time, with corners, sponges and staring stretches in between. If you hit something, the world almost
stops for up to 0.4 s. When the signal then shows that your eyes had already moved before the hit, you get through.

`stage.js` draws the game with WebGL 2, and `props.js` the things of each place, without libraries or image files.
`sound.js` makes the music and the sounds. Browsers allow sound only after a key or a click, so the first arrow key or
the button at the bottom switches it on.

There is nothing to read at the edges of the screen, because looking there would steer. Lives, the way home and messages
are at the top, near the middle.

### Options

Add them to the address, for example `index.html?auto=1&seed=3`.

| Option | Meaning |
|---|---|
| `auto=1` | The simulated eyes play by themselves |
| `seed=3` | The same road every time |
| `flip=1` | Start with left and right swapped |
| `ws=ws://host:port` | Another address for the signal |

## Known limitations

- Simulated eyes only, so far. How tiring the game is, and how well it follows real eyes, is not known.
- The steering follows the level of the signal. Strong, steady drift of the electrodes (about 60 µV per second) can look
  like a glance to the side for a few seconds. Fresh electrodes and a still head help.
- Looks up and down do nothing. They can disturb the horizontal signal.
- A natural blink also makes the runner jump. That never costs a life, but it ends a staring stretch.
- Needs WebGL 2.

## Test

```
pytest demos/look-out
```

The tests start Chrome and the simulator, and every look and blink takes the whole way through the signal. `world.test.js`
checks the rules alone, for example that the road never asks for anything faster than the detector allows. `test_eyes.py`
scores the steering on 40 minutes of simulated eyes that were not used to tune it. The runner was in the wrong lane for
0.5% of the time under usual conditions, and for 3.4% with every kind of disturbance switched on. Both numbers leave out the
0.4 s after each look.
