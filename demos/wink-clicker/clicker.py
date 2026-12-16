#!/usr/bin/env python3
"""Presentation clicker for the eyes: look right for the next slide, left to go back.

    python clicker.py                 presses the right and left arrow keys
    python clicker.py --dry-run       only prints what it would press
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import sys
from collections.abc import Callable

from exgdetect import EyeDetector
from exgdetect.stream import events

KEYS = {"arrows": {"right": "right", "left": "left"}, "page": {"right": "page_down", "left": "page_up"}}


class LookClicker:
    """Turns eye events into "right" and "left". Same rules as in index.html.

    The eyes always come back after a look. That return is not a click. Small eye
    movements and looks within ``pause`` seconds of the last click do not count.
    """

    def __init__(self, min_uv: float = 120.0, pause: float = 1.0):
        self.min_uv, self.pause = min_uv, pause
        self._last = float("-inf")

    def push(self, event: dict) -> str | None:
        if (event["type"] != "saccade" or event["returning"] or event["amplitude"] < self.min_uv
                or event["t"] - self._last < self.pause):
            return None
        self._last = event["t"]
        return event["direction"]


def keyboard(layout: str) -> Callable[[str], None]:
    from pynput.keyboard import Controller, Key

    controller = Controller()

    def press(direction: str) -> None:
        controller.tap(getattr(Key, KEYS[layout][direction]))

    return press


async def run(url: str, press: Callable[[str], None], min_uv: float, pause: float, mains: float = 50) -> None:
    clicker = LookClicker(min_uv, pause)
    async for event in events(url, "eog", lambda fs: EyeDetector(fs, mains=mains)):
        direction = clicker.push(event)
        if direction:
            print({"right": "look right: next slide", "left": "look left: previous slide"}[direction], flush=True)
            press(direction)


def main() -> int:
    p = argparse.ArgumentParser(description="Change slides with your eyes.")
    p.add_argument("--ws", default="ws://localhost:1616", help="signal source (default %(default)s)")
    p.add_argument("--keys", choices=KEYS, default="arrows", help="arrow keys, or Page Up and Page Down")
    p.add_argument("--min-uv", type=float, default=120, help="ignore eye movements smaller than this (default %(default)s µV)")
    p.add_argument("--pause", type=float, default=1.0, help="seconds between two clicks, at least (default %(default)s)")
    p.add_argument("--mains", type=float, default=50, help="mains frequency: 50, or 60 in the Americas")
    p.add_argument("--dry-run", action="store_true", help="print the keys, do not press them")
    args = p.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    try:
        press = (lambda direction: None) if args.dry_run else keyboard(args.keys)
        asyncio.run(run(args.ws, press, args.min_uv, args.pause, args.mains))
    except KeyboardInterrupt:
        return 0
    except ImportError as exc:
        print(f"clicker: {exc}. Install with: pip install -e '.[clicker]'", file=sys.stderr)
    except ValueError as exc:
        print(f"clicker: {exc}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
