#!/usr/bin/env python3
"""Sends every heartbeat to a microcontroller that drives a 64x32 LED matrix.

    python matrix_serial.py --serial /dev/ttyACM0
    python matrix_serial.py --dry-run               prints the packets

The README describes the packets. firmware/heart_link.h decodes them.
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import sys
import time
from collections.abc import Callable

from exgdetect import HeartDetector
from exgdetect.stream import events

START = 0xA5
BEAT, STATUS = 0x01, 0x02


def crc8(data: bytes) -> int:
    """CRC-8: polynomial 0x07, start value 0, no reflection."""
    crc = 0
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc << 1 ^ 0x07 if crc & 0x80 else crc << 1) & 0xFF
    return crc


def packet(kind: int, payload: bytes) -> bytes:
    body = bytes([kind, len(payload)]) + payload
    return bytes([START]) + body + bytes([crc8(body)])


def beat_packet(hr: float | None, rr: float | None) -> bytes:
    """Heart rate in bpm and the time since the last beat in ms. 0 means not known yet."""
    bpm = min(255, round(hr or 0))
    return packet(BEAT, bytes([bpm]) + min(65535, round(1000 * (rr or 0))).to_bytes(2, "little"))


def status_packet(alive: bool) -> bytes:
    return packet(STATUS, bytes([alive]))


async def run(url: str, write: Callable[[bytes], object], mains: float = 50) -> None:
    last = float("-inf")

    async def status():
        while True:
            write(status_packet(time.monotonic() - last < 3))
            await asyncio.sleep(1)

    ticking = asyncio.create_task(status())
    try:
        async for event in events(url, "ecg", lambda fs: HeartDetector(fs, mains=mains)):
            if event["type"] == "beat":
                last = time.monotonic()
                write(beat_packet(event["hr"], event["rr"]))
    finally:
        ticking.cancel()


def main() -> int:
    p = argparse.ArgumentParser(description="Send heartbeats to an LED matrix over serial.")
    out = p.add_mutually_exclusive_group(required=True)
    out.add_argument("--serial", metavar="PORT", help="serial port of the matrix controller")
    out.add_argument("--dry-run", action="store_true", help="print the packets")
    p.add_argument("--baud", type=int, default=115200)
    p.add_argument("--ws", default="ws://localhost:1616", help="signal source (default %(default)s)")
    p.add_argument("--mains", type=float, default=50, help="mains frequency: 50, or 60 in the Americas")
    args = p.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    try:
        if args.dry_run:
            write = lambda data: print(data.hex(" "), flush=True)  # noqa: E731
        else:
            import serial

            write = serial.Serial(args.serial, args.baud, write_timeout=1).write
        asyncio.run(run(args.ws, write, args.mains))
    except KeyboardInterrupt:
        return 0
    except ImportError as exc:
        print(f"matrix_serial: {exc}. Install with: pip install -e '.[bridge]'", file=sys.stderr)
    except (OSError, ValueError) as exc:
        print(f"matrix_serial: {exc}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
