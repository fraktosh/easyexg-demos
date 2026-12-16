#!/usr/bin/env python3
"""EasyEXG over serial or Bluetooth LE, republished as a PiEEG-server WebSocket.

    python bridge.py --serial auto --mode eog
    python bridge.py --ble --mode ecg

The board runs firmware/easyexg_stream. Clients connect to ws://localhost:1616.
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import re
import struct
import sys
import threading
import time

import numpy as np
from websockets.asyncio.server import serve

from exgsim.engine import DEFAULT_GAIN
from exgsim.frontend import GAINS
from exgsim.server import Port
from exgsim.signals import MODES

log = logging.getLogger("bridge")

BLE_SERVICE = "a5e70001-9c3b-4f6e-8d25-3e8f5a1c0b10"
BLE_CONFIG = "a5e70002-9c3b-4f6e-8d25-3e8f5a1c0b10"
BLE_DATA = "a5e70003-9c3b-4f6e-8d25-3e8f5a1c0b10"
SAMPLE = re.compile(rb"\d{1,5}(,\d{1,5})*")


def parse_settings(text: str) -> dict:
    """Read "fs=500 bits=10 vcc=5.0 ch=1" and check that it makes sense."""
    pairs = dict(re.findall(r"(\w+)=([\d.]+)", text))
    out = {"fs": int(pairs["fs"]), "bits": int(pairs["bits"]), "vcc": float(pairs["vcc"]), "ch": int(pairs.get("ch", 1))}
    if not (50 <= out["fs"] <= 4000 and 8 <= out["bits"] <= 16 and 1.5 <= out["vcc"] <= 5.5 and 1 <= out["ch"] <= 8):
        raise ValueError(f"impossible board settings: {text}")
    return out


class SerialDecoder:
    """Turns serial bytes into (settings, first index, samples) blocks.

    Samples before the first header are dropped, because their scale is unknown.
    Broken lines are dropped too. The index in the next header then shows the gap.
    """

    def __init__(self):
        self.settings: dict | None = None
        self.index = 0
        self.bad_lines = 0
        self._rest = b""

    def feed(self, data: bytes) -> list[tuple[dict, int, np.ndarray]]:
        *lines, self._rest = (self._rest + data).split(b"\n")
        self._rest = self._rest[-200:]
        blocks, rows = [], []

        def close():
            if rows:
                blocks.append((self.settings, self.index - len(rows), np.array(rows, dtype=float).T))
                rows.clear()

        for line in lines:
            line = line.strip()
            if line.startswith(b"# easyexg"):
                close()
                try:
                    text = line.decode("ascii")
                    settings, index = parse_settings(text), int(re.search(r"\bn=(\d+)", text)[1])
                except (ValueError, KeyError, TypeError):
                    self.bad_lines += 1
                    continue
                self.settings, self.index = settings, index
            elif self.settings and SAMPLE.fullmatch(line) and line.count(b",") + 1 == self.settings["ch"]:
                values = [int(v) for v in line.split(b",")]
                if max(values) >= 2 ** self.settings["bits"]:
                    self.bad_lines += 1
                    continue
                rows.append(values)
                self.index += 1
            elif line:
                self.bad_lines += self.settings is not None
        close()
        return blocks


def decode_ble(packet: bytes, settings: dict) -> tuple[int, np.ndarray]:
    first, count = struct.unpack_from("<IB", packet)
    values = np.frombuffer(packet, dtype="<u2", offset=5)
    if count == 0 or len(values) != count * settings["ch"]:
        raise ValueError("broken BLE packet")
    return first, values.reshape(count, settings["ch"]).T.astype(float)


def to_microvolts(raw: np.ndarray, settings: dict, gain: float) -> np.ndarray:
    """ADC counts to µV at the electrodes. The board rests at half the supply."""
    top = 2 ** settings["bits"] - 1
    return (raw - top / 2) * settings["vcc"] / top / gain * 1e6


class Board:
    """The connected board, in the form that exgsim's WebSocket port expects."""

    def __init__(self, settings: dict, mode: str | None, gain: int, source: str):
        self.settings, self.mode, self.gain, self.source = settings, mode, gain, source
        self.fs, self.channels = settings["fs"], settings["ch"]
        self._anchor: tuple[int, float] | None = None

    def arrived(self, n: int, now: float) -> None:
        """Follow the board's clock. Samples arrive in bursts, so correct slowly;
        jump only after a real interruption."""
        if self._anchor:
            error = now - self.time_of(n)
            if abs(error) < 0.5:
                self._anchor = (n, self.time_of(n) + 0.01 * error)
                return
        self._anchor = (n, now)

    def time_of(self, n: int) -> float:
        n0, t0 = self._anchor
        return round(t0 + (n - n0) / self.fs, 6)

    def describe(self) -> dict:
        return {"mock": False, "device": "easyexg", "mode": self.mode, "gain": self.gain, "source": self.source,
                "adc_bits": self.settings["bits"], "vcc": self.settings["vcc"]}


class Bridge:
    """Receives raw blocks and serves them. Clients wait until a board is there."""

    def __init__(self, mode: str | None, gain: int, source: str):
        self.mode, self.gain, self.source = mode, gain, source
        self.board: Board | None = None
        self.port: Port | None = None
        self._changed = asyncio.Event()

    def receive(self, settings: dict, first: int, raw: np.ndarray) -> None:
        if not self.board or self.board.settings != settings:
            self.board = Board(settings, self.mode, self.gain, self.source)
            old, self.port = self.port, Port(self.board, 0, slice(None), {})
            if old:  # new rate or channel count: clients must read a new welcome message
                for ws in list(old.clients):
                    asyncio.ensure_future(ws.close(1012, "board settings changed"))
            self._changed.set()
            log.info("board: %d Hz, %d bit, %.1f V, %d channel(s)", *(settings[k] for k in ("fs", "bits", "vcc", "ch")))
        self.board.arrived(first + raw.shape[1] - 1, time.time())
        self.port.send(first, to_microvolts(raw, settings, self.gain))

    async def handle(self, ws) -> None:
        waiting = asyncio.ensure_future(self._changed.wait())
        closed = asyncio.ensure_future(ws.wait_closed())
        await asyncio.wait({waiting, closed}, return_when=asyncio.FIRST_COMPLETED)
        closed.cancel()
        waiting.cancel()
        if self.port:
            await self.port.handle(ws)


def find_port(serial_tools) -> str:
    ports = [p for p in serial_tools.comports() if p.vid is not None]
    if not ports:
        raise OSError("no USB serial board found; connect it, or give the port with --serial")
    if len(ports) > 1:
        names = ", ".join(f"{p.device} ({p.description})" for p in ports)
        raise OSError(f"several serial boards found, choose one with --serial: {names}")
    return ports[0].device


async def read_serial(bridge: Bridge, name: str, baud: int) -> None:
    import serial
    from serial.tools import list_ports

    loop = asyncio.get_running_loop()
    while True:
        stop = threading.Event()
        try:
            device = find_port(list_ports) if name == "auto" else name
            with serial.Serial(device, baud, timeout=0.02) as link:
                log.info("reading %s", device)
                decoder = SerialDecoder()

                def work():
                    while not stop.is_set():
                        data = link.read(max(1, link.in_waiting))
                        if data:
                            loop.call_soon_threadsafe(feed, data)

                def feed(data):
                    for block in decoder.feed(data):
                        bridge.receive(*block)

                try:
                    await asyncio.to_thread(work)
                finally:
                    stop.set()
        except (OSError, serial.SerialException) as exc:
            log.warning("%s; trying again in 2 s", exc)
        await asyncio.sleep(2)


async def read_ble(bridge: Bridge, name: str) -> None:
    from bleak import BleakClient, BleakScanner
    from bleak.exc import BleakError

    while True:
        try:
            log.info("looking for Bluetooth device %s", name)
            device = await BleakScanner.find_device_by_name(name, timeout=10)
            if not device:
                raise OSError(f"no Bluetooth device called {name}")
            gone = asyncio.Event()
            async with BleakClient(device, disconnected_callback=lambda _: gone.set()) as client:
                settings = parse_settings((await client.read_gatt_char(BLE_CONFIG)).decode())

                def notify(_, packet):
                    try:
                        bridge.receive(settings, *decode_ble(bytes(packet), settings))
                    except (ValueError, struct.error) as exc:
                        log.warning("%s", exc)

                await client.start_notify(BLE_DATA, notify)
                await gone.wait()
                raise OSError("Bluetooth connection lost")
        except (OSError, ValueError, KeyError, asyncio.TimeoutError, BleakError) as exc:
            log.warning("%s; trying again in 2 s", exc)
        await asyncio.sleep(2)


async def run(args) -> None:
    gain = args.gain or DEFAULT_GAIN[args.mode]
    bridge = Bridge(args.mode, gain, "ble" if args.ble else "serial")
    async with serve(bridge.handle, args.host, args.port, compression=None):
        print(f"bridge  {args.mode.upper()}, gain {gain}x  ->  ws://localhost:{args.port}", flush=True)
        await (read_ble(bridge, args.ble) if args.ble else read_serial(bridge, args.serial, args.baud))


def main() -> int:
    p = argparse.ArgumentParser(description="Serve an EasyEXG board in the PiEEG-server WebSocket format.",
                                epilog="Safety: with electrodes on a person, everything must run on battery.")
    link = p.add_mutually_exclusive_group(required=True)
    link.add_argument("--serial", metavar="PORT", help="serial port, for example /dev/ttyUSB0 or COM5, or 'auto'")
    link.add_argument("--ble", metavar="NAME", nargs="?", const="EasyEXG", help="Bluetooth LE device name (default EasyEXG)")
    p.add_argument("--mode", choices=MODES, required=True, help="what the electrodes measure")
    p.add_argument("--gain", type=int, choices=GAINS, help="JP1 setting (default: 221 for EMG/EOG, 1048 for ECG/EEG)")
    p.add_argument("--baud", type=int, default=115200)
    p.add_argument("--host", default="localhost")
    p.add_argument("--port", type=int, default=1616, help="WebSocket port (default 1616)")
    args = p.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("websockets").setLevel(logging.ERROR)
    try:
        asyncio.run(run(args))
    except KeyboardInterrupt:
        pass
    except ImportError as exc:
        print(f"bridge: {exc}. Install with: pip install -e '.[bridge]'", file=sys.stderr)
        return 1
    except OSError as exc:
        print(f"bridge: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
