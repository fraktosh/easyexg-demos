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
| Blink | Jumps over an onion |
| Blink twice | Drops and ducks under a mascara wand |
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
