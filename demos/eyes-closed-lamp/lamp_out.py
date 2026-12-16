#!/usr/bin/env python3
"""Dims a real lamp when alpha waves rise, through a webhook or MQTT.

    python lamp_out.py --webhook http://homeassistant.local:8123/api/webhook/my-lamp
    python lamp_out.py --mqtt localhost --topic zigbee2mqtt/desk_lamp/set

Both send {"state": "ON", "brightness": 254} with the eyes open and
{"state": "ON", "brightness": 13} with the eyes closed ("OFF" for --dim 0).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import sys
import urllib.request
from collections.abc import Callable

from exgdetect import AlphaDetector
from exgdetect.stream import events

log = logging.getLogger("lamp")


def command(closed: bool, dim: float) -> dict:
    """Brightness from 0 to 254, the range that Zigbee lamps use."""
    level = round(254 * (dim / 100 if closed else 1))
    return {"state": "ON", "brightness": level} if level else {"state": "OFF"}


def webhook(url: str) -> Callable[[dict], None]:
    if not url.startswith(("http://", "https://")):
        raise ValueError("the webhook must start with http:// or https://")

    def send(message: dict) -> None:
        request = urllib.request.Request(url, json.dumps(message).encode(), {"Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=5):
            pass

    return send


def mqtt(host: str, port: int, topic: str, user: str | None) -> Callable[[dict], None]:
    import paho.mqtt.client as paho

    client = paho.Client(paho.CallbackAPIVersion.VERSION2)
    if user:
        client.username_pw_set(user, os.environ.get("MQTT_PASSWORD"))
    client.connect(host, port)
    client.loop_start()

    def send(message: dict) -> None:
        client.publish(topic, json.dumps(message)).wait_for_publish(5)

    return send


async def run(url: str, send: Callable[[dict], None], dim: float = 5, mains: float = 50) -> None:
    async def lamp(closed: bool):
        message = command(closed, dim)
        log.info("eyes %s: %s", "closed" if closed else "open", json.dumps(message))
        try:
            await asyncio.to_thread(send, message)
        except (OSError, RuntimeError, ValueError) as exc:  # the lamp may be back for the next change
            log.warning("the lamp did not answer: %s", exc)

    log.info("keep your eyes open for the first 10 seconds")
    async for event in events(url, "eeg", lambda fs: AlphaDetector(fs, mains=mains)):
        await lamp(event["type"] == "eyes_closed")


def main() -> int:
    p = argparse.ArgumentParser(description="Dim a real lamp when alpha waves rise.")
    out = p.add_mutually_exclusive_group(required=True)
    out.add_argument("--webhook", metavar="URL", help="send a POST request with JSON to this address")
    out.add_argument("--mqtt", metavar="HOST", help="MQTT broker")
    out.add_argument("--dry-run", action="store_true", help="only print the messages")
    p.add_argument("--topic", help="MQTT topic, for example zigbee2mqtt/desk_lamp/set")
    p.add_argument("--mqtt-port", type=int, default=1883)
    p.add_argument("--mqtt-user", help="user name; the password comes from the variable MQTT_PASSWORD")
    p.add_argument("--dim", type=float, default=5, help="brightness in percent with the eyes closed (default %(default)s, 0 = off)")
    p.add_argument("--ws", default="ws://localhost:1616", help="signal source (default %(default)s)")
    p.add_argument("--mains", type=float, default=50, help="mains frequency: 50, or 60 in the Americas")
    args = p.parse_args()
    if args.mqtt and not args.topic:
        p.error("--mqtt needs --topic")
    if not 0 <= args.dim <= 100:
        p.error("--dim must be between 0 and 100")
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    try:
        send = (webhook(args.webhook) if args.webhook else
                mqtt(args.mqtt, args.mqtt_port, args.topic, args.mqtt_user) if args.mqtt else lambda message: None)
        asyncio.run(run(args.ws, send, args.dim, args.mains))
    except KeyboardInterrupt:
        return 0
    except ImportError as exc:
        print(f"lamp_out: {exc}. Install with: pip install -e '.[lamp]'", file=sys.stderr)
    except (OSError, ValueError) as exc:
        print(f"lamp_out: {exc}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
