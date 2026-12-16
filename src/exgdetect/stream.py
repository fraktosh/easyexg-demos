"""Runs a detector on a live WebSocket in the PiEEG-server format."""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncIterator, Callable

from websockets.asyncio.client import connect
from websockets.exceptions import WebSocketException

from .base import Detector

log = logging.getLogger("exgdetect")


async def events(url: str, mode: str, make: Callable[[float], Detector], channel: int = 0,
                 retry: float = 2.0) -> AsyncIterator[dict]:
    """Yield the events of ``make(sample_rate)`` on one channel, for ever.

    Reconnects when the signal stops, with a new detector. Raises ValueError if the
    source says that it measures something else than ``mode``.
    """
    while True:
        try:
            async with connect(url) as ws:
                welcome = json.loads(await ws.recv())
                if welcome.get("mode", mode) != mode:
                    raise ValueError(f"this needs {mode.upper()}, but {url} sends {welcome['mode'].upper()}")
                if channel >= welcome["channels"]:
                    raise ValueError(f"{url} has no channel {channel}")
                detector = make(welcome["sample_rate"])
                log.info("connected to %s, %s Hz", url, welcome["sample_rate"])
                async for message in ws:
                    frame = json.loads(message)
                    if "channels" in frame and "n" in frame:
                        for event in detector.push(frame["channels"][channel], frame["t"]):
                            yield event
            log.warning("the signal stopped")
        except (OSError, WebSocketException) as exc:
            log.warning("no signal from %s (%s); trying again", url, exc or type(exc).__name__)
        await asyncio.sleep(retry)
