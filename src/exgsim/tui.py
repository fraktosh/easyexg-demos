"""Keyboard control in the terminal."""

from __future__ import annotations

import asyncio
import os
import sys
import time
from collections import deque

import numpy as np

from .signals import UnsupportedEvent

HELP = {
    "ecg": "S startle   Up/Down heart rate",
    "emg": "Space tap or hold = clench   +/- force",
    "eog": "B blink   L/R or arrows = look left/right",
    "eeg": "E eyes closed/open   B blink",
}
BARS = "▁▂▃▄▅▆▇█"


def is_interactive() -> bool:
    """True only in a foreground terminal. A background job that reads the
    terminal would be stopped by the shell (SIGTTIN)."""
    if not (sys.stdin.isatty() and sys.stdout.isatty()):
        return False
    if os.name == "nt":
        return True
    try:
        return os.getpgrp() == os.tcgetpgrp(sys.stdin.fileno())
    except OSError:
        return False


class Hold:
    """Terminals report no key release. Holding a key repeats it, so a release is
    "no repeat for a while": longer before the first repeat, then short."""

    def __init__(self, first: float = 0.6, repeat: float = 0.15):
        self.first, self.repeat = first, repeat
        self.until: float | None = None

    def press(self, now: float) -> bool:
        """Register a key press. True if this starts a new hold."""
        fresh = self.until is None
        self.until = now + self.first if fresh else max(self.until, now + self.repeat)
        return fresh

    def released(self, now: float) -> bool:
        """True once, when the key is considered released."""
        if self.until is not None and now >= self.until:
            self.until = None
            return True
        return False


class Keyboard:
    """Non-blocking single-key input on Unix and Windows."""

    ARROWS = {"A": "up", "B": "down", "C": "right", "D": "left"}

    def __enter__(self):
        if os.name != "nt":
            import termios
            import tty

            self._fd = sys.stdin.fileno()
            self._saved = termios.tcgetattr(self._fd)
            tty.setcbreak(self._fd)
        return self

    def __exit__(self, *exc):
        if os.name != "nt":
            import termios

            termios.tcsetattr(self._fd, termios.TCSADRAIN, self._saved)

    def read(self) -> list[str]:
        return self._read_windows() if os.name == "nt" else self._read_unix()

    def _read_unix(self) -> list[str]:
        import select

        if not select.select([self._fd], [], [], 0)[0]:
            return []
        return self.parse(os.read(self._fd, 256).decode(errors="ignore"))

    @classmethod
    def parse(cls, text: str) -> list[str]:
        keys, i = [], 0
        while i < len(text):
            if text[i] == "\x1b" and text[i + 1 : i + 2] in ("[", "O"):
                keys.append(cls.ARROWS.get(text[i + 2 : i + 3], ""))
                i += 3
            else:
                keys.append(text[i].lower())
                i += 1
        return [k for k in keys if k]

    def _read_windows(self) -> list[str]:
        import msvcrt

        keys = []
        while msvcrt.kbhit():
            c = msvcrt.getwch()
            if c in "\x00\xe0":
                keys.append({"H": "up", "P": "down", "M": "right", "K": "left"}.get(msvcrt.getwch(), ""))
            else:
                keys.append(c.lower())
        return [k for k in keys if k]


class Controller:
    """Maps keys to simulator events. Independent of the terminal, so testable."""

    def __init__(self, sim):
        self.sim = sim
        self.player = 0
        self.force = 60
        self.hold = Hold()
        self.message = ""
        self.quit = False

    def key(self, key: str, now: float) -> None:
        sim, mode = self.sim, self.sim.mode
        self.message = ""
        state = sim.player_state(self.player)
        if key == "q":
            self.quit = True
        elif key.isdigit() and 1 <= int(key) <= sim.players:
            self._release()
            self.player = int(key) - 1
        elif key == " ":
            if mode != "emg":
                self.message = "clench needs --mode emg"
            elif self.hold.press(now):
                self._send("clench_start", force=self.force)
        elif key in "+=" or key == "-":
            self.force = int(np.clip(self.force + (-10 if key == "-" else 10), 10, 100))
        elif key in ("up", "down"):
            if mode != "ecg":
                self.message = "heart rate needs --mode ecg"
            else:
                self._send("set_hr", bpm=float(np.clip(state["hr"] + (5 if key == "up" else -5), 40, 180)))
        elif key == "e":
            self._send("eyes_open" if state.get("eyes") == "closed" else "eyes_closed")
        else:
            kind = {"b": "blink", "l": "look_left", "left": "look_left", "r": "look_right",
                    "right": "look_right", "s": "startle", "p": "pop", "m": "motion"}.get(key)
            if kind:
                self._send(kind)

    def tick(self, now: float) -> None:
        if self.hold.released(now):
            self._send("clench_stop")

    def _release(self) -> None:
        if self.hold.until is not None:
            self.hold.until = None
            self._send("clench_stop")

    def _send(self, kind: str, **params) -> None:
        try:
            self.sim.trigger(kind, self.player, **params)
        except UnsupportedEvent as exc:
            self.message = str(exc)


def sparkline(values: np.ndarray, width: int) -> str:
    if len(values) < width:
        return ""
    cells = np.array([c[np.argmax(np.abs(c - values.mean()))] for c in np.array_split(values, width)])
    low, high = cells.min(), cells.max()
    level = ((cells - low) / max(high - low, 1e-9) * (len(BARS) - 1)).astype(int)
    return "".join(BARS[i] for i in level)


async def run(sim, header: list[str]) -> None:
    """Draw the status block and handle keys until Q is pressed."""
    recent = deque(maxlen=5)
    sim.log.listeners.append(lambda e: e["type"] != "r_peak" and recent.append(e))
    trace = deque(maxlen=int(4 * sim.fs))
    generate = sim.generate

    def tapped(count):
        block = generate(count)
        trace.extend(block[min(control.player, len(block) - 1)].tolist())
        return block

    control = Controller(sim)
    sim.generate = tapped
    drawn = 0
    try:
        with Keyboard() as keyboard:
            while not control.quit:
                now = time.monotonic()
                for key in keyboard.read():
                    control.key(key, now)
                control.tick(now)
                state = "  ".join(f"{k} {v}" for k, v in sim.player_state(control.player).items())
                who = f"player {control.player + 1}/{sim.players} (keys 1-{sim.players})  " if sim.players > 1 else ""
                force = f"  next clench {control.force}%" if sim.mode == "emg" else ""
                lines = [*header, "", f"{who}{state}{force}", sparkline(np.array(trace), 70), "",
                         HELP[sim.mode] + "   P pop   M motion   Q quit", control.message, ""]
                for e in recent:
                    extra = {k: v for k, v in e.items()
                             if k not in ("id", "type", "t", "n", "player") and not k.startswith(("t_", "n_"))}
                    lines.append(f"  {e['t']:.3f}  p{e['player'] + 1}  {e['type']:<12} "
                                 + " ".join(f"{k}={v}" for k, v in extra.items()))
                lines += [""] * (5 - len(recent))
                up = f"\x1b[{drawn}A" if drawn else ""
                sys.stdout.write(up + "".join(f"\r\x1b[2K{ln[:110]}\n" for ln in lines))
                sys.stdout.flush()
                drawn = len(lines)
                await asyncio.sleep(0.04)
    finally:
        sim.generate = generate
