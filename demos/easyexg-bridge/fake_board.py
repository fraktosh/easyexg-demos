#!/usr/bin/env python3
"""Pretends to be a board with the easyexg_stream firmware. No hardware needed.

    python fake_board.py --mode eog              # macOS, Linux: makes a virtual serial port
    python fake_board.py --mode eog --out COM5   # Windows: one end of a com0com pair

It prints the port name for bridge.py. The signal comes from exgsim, and you can
send it events over HTTP like the normal simulator (port 8616).
"""

from __future__ import annotations

import argparse
import os
import sys
import time

import numpy as np

from exgsim import MODES, Simulator
from exgsim import control


def to_counts(uv: np.ndarray, sim: Simulator) -> np.ndarray:
    """µV at the electrodes to raw ADC values, as analogRead() returns them."""
    top = 2 ** sim.adc["bits"] - 1
    return np.clip(np.round(uv * 1e-6 * sim.gain / sim.adc["vcc"] * top + top / 2), 0, top).astype(int)


def header(sim: Simulator, n: int) -> str:
    return f"# easyexg fs={sim.fs} bits={sim.adc['bits']} vcc={sim.adc['vcc']} ch={sim.channels} n={n}\r\n"


def lines(sim: Simulator, count: int) -> bytes:
    """The next ``count`` samples, exactly as the firmware prints them."""
    n = sim.n
    out = []
    for i, values in enumerate(to_counts(sim.generate(count), sim).T.tolist()):
        if (n + i) % sim.fs == 0:
            out.append(header(sim, n + i))
        out.append(",".join(map(str, values)) + "\n")
    return "".join(out).encode()


def main() -> int:
    p = argparse.ArgumentParser(description="Simulated EasyEXG board on a virtual serial port.")
    p.add_argument("--mode", choices=MODES, default="eog")
    p.add_argument("--fs", type=int, help="sample rate (default depends on the mode)")
    p.add_argument("--adc", choices=("arduino", "esp32"), default="arduino")
    p.add_argument("--players", type=int, default=1, help="number of EasyEXG boards on this Arduino or ESP32 (default 1)")
    p.add_argument("--seed", type=int)
    p.add_argument("--out", help="existing serial port to write to, instead of a new virtual one")
    p.add_argument("--control-port", type=int, default=8616, help="HTTP control port, 0 = off")
    args = p.parse_args()

    sim = Simulator(args.mode, args.fs, players=args.players, seed=args.seed, adc=args.adc)
    if args.control_port:
        control.start(control.make_server(sim, "127.0.0.1", args.control_port, []))
    if args.out:
        import serial

        link = serial.Serial(args.out, 115200)
        name, write = args.out, link.write
    else:
        if os.name == "nt":
            p.error("Windows has no virtual serial ports of its own; install com0com and use --out")
        import pty
        import tty

        master, slave = pty.openpty()
        tty.setraw(slave)
        os.set_blocking(master, False)
        name = os.ttyname(slave)

        def write(data):
            try:
                os.write(master, data)
            except BlockingIOError:
                pass  # nobody reads: drop the data, as a real serial port does

    print(f"fake board on {name}\nnow run:  python bridge.py --serial {name} --mode {args.mode}", flush=True)
    start = time.monotonic()
    sim.t0 = time.time()
    try:
        while True:
            time.sleep(0.01)
            due = int((time.monotonic() - start) * sim.fs) - sim.n
            if due > 0:
                write(lines(sim, due))
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    sys.exit(main())
