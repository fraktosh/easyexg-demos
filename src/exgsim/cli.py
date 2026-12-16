"""Command line: ``exgsim --mode eog`` and ``exgsim replay FILE``."""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import signal as signals
import sys

from . import __version__, control, tui
from .engine import DEFAULT_RATE, Simulator
from .frontend import ADCS, ARTIFACTS, DEFAULT_ARTIFACTS, GAINS
from .replay import Replayer, ReplayError, load, resample
from .server import make_ports, stream
from .signals import MODES


def artifact_list(text: str) -> tuple[str, ...]:
    if text in ("all", "none"):
        return ARTIFACTS if text == "all" else ()
    names = tuple(n.strip() for n in text.split(",") if n.strip())
    bad = [n for n in names if n not in ARTIFACTS]
    if bad:
        raise argparse.ArgumentTypeError(f"unknown artifact {', '.join(bad)}; use {', '.join(ARTIFACTS)}, all or none")
    return names


def add_network(p: argparse.ArgumentParser) -> None:
    g = p.add_argument_group("network")
    g.add_argument("--host", default="localhost", help="bind address (default: this computer only)")
    g.add_argument("--port", type=int, default=1616, help="WebSocket port (default 1616)")
    g.add_argument("--control-port", type=int, default=8616,
                   help="HTTP control API and live plot (default 8616, 0 = off)")
    g.add_argument("--log", metavar="FILE", help="append ground-truth events to FILE as JSON lines")


def sim_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="exgsim", description="Simulate the PiEEG EasyEXG board over the PiEEG-server WebSocket protocol.",
        epilog="Replay a recording instead: exgsim replay FILE (see exgsim replay --help)")
    p.add_argument("--version", action="version", version=__version__)
    p.add_argument("--mode", choices=MODES, default="eog")
    p.add_argument("--fs", type=int, help="sample rate in Hz (default: "
                   + ", ".join(f"{m} {r}" for m, r in DEFAULT_RATE.items()) + ")")
    p.add_argument("--players", type=int, default=1, help="number of independent players")
    p.add_argument("--layout", choices=("channels", "ports"), default="channels",
                   help="players as channels of one stream, or one port each (default: channels)")
    p.add_argument("--seed", type=int, help="make the noise repeatable")
    p.add_argument("--no-keys", action="store_true", help="no keyboard control")
    g = p.add_argument_group("signal")
    g.add_argument("--hr", type=float, default=70, help="ECG: heart rate, 40-180 bpm")
    g.add_argument("--hrv", type=float, default=1.0, help="ECG: variability scale, 0 = none")
    g.add_argument("--max-uv", type=float, default=1000, help="EMG: RMS at 100%% force, in µV")
    g.add_argument("--alpha-ratio", type=float, default=3.0, help="EEG: alpha power, eyes closed / open")
    g = p.add_argument_group("hardware and artifacts")
    g.add_argument("--gain", type=int, choices=GAINS, help="JP1 setting (default: 221 EMG/EOG, 1048 ECG/EEG)")
    g.add_argument("--adc", choices=ADCS, default="esp32", help="esp32: 12 bit 3.3 V; arduino: 10 bit 5 V")
    g.add_argument("--artifacts", type=artifact_list, default=DEFAULT_ARTIFACTS,
                   help=f"comma list of {', '.join(ARTIFACTS)}, or all, or none (default: {','.join(DEFAULT_ARTIFACTS)})")
    g.add_argument("--mains-hz", type=float, default=50, help="50 or 60")
    g.add_argument("--mains-uv", type=float, help="mains amplitude in µV (default depends on mode)")
    add_network(p)
    return p


def replay_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="exgsim replay", description="Stream a CSV, EDF or WFDB recording.")
    p.add_argument("file")
    p.add_argument("--channel", action="append", dest="channels", metavar="NAME|INDEX",
                   help="channel to stream; repeat for more (default: all)")
    p.add_argument("--mode", choices=MODES, help="signal type to announce")
    p.add_argument("--fs", type=float, help="CSV: sample rate, if there is no time column")
    p.add_argument("--scale", type=float, default=1.0, help="multiply the samples, e.g. 1000 for a CSV in mV")
    p.add_argument("--resample", type=int, metavar="HZ", help="convert to this sample rate")
    p.add_argument("--start", type=float, default=0.0, help="start this many seconds into the file")
    p.add_argument("--loop", action="store_true")
    add_network(p)
    return p


async def serve(engine, args, layout: str = "channels", keys: bool = False) -> None:
    extra = {"control_port": args.control_port} if args.control_port else {}
    ports = make_ports(engine, args.port, layout, extra)
    numbers = [p.port for p in ports]
    http, serving = None, False
    if args.control_port:
        if args.control_port in numbers:
            raise OSError("the control port is also a WebSocket port")
        http = control.make_server(engine, "127.0.0.1" if args.host == "localhost" else args.host,
                                   args.control_port, numbers)
    started = asyncio.Event()
    task = asyncio.create_task(stream(engine, ports, args.host, started))
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signals.SIGINT, signals.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop.set)
        except NotImplementedError:  # Windows
            signals.signal(sig, lambda *_: loop.call_soon_threadsafe(stop.set))
    try:
        ready = asyncio.create_task(started.wait())
        await asyncio.wait({task, ready}, return_when=asyncio.FIRST_COMPLETED)
        if task.done():
            ready.cancel()
            return await task  # raises the bind error
        if http:
            control.start(http)
            serving = True
        label = engine.mode.upper() if engine.mode else "REPLAY"
        header = [f"exgsim  {label}  {engine.channels} channel(s)  {engine.fs} Hz",
                  "stream  " + "  ".join(f"ws://localhost:{n}" for n in numbers)]
        if http:
            header.append(f"plot    http://localhost:{args.control_port}")
        waiters = {task, asyncio.create_task(stop.wait())}
        if keys:
            waiters.add(asyncio.create_task(tui.run(engine, header)))
        else:
            print("\n".join(header), flush=True)
        done, pending = await asyncio.wait(waiters, return_when=asyncio.FIRST_COMPLETED)
        for t in pending:
            t.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        for t in done:
            t.result()
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        if http:
            if serving:
                await asyncio.to_thread(http.shutdown)
            http.server_close()


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    logging.basicConfig(level=logging.WARNING, format="%(name)s: %(message)s")
    logging.getLogger("websockets").setLevel(logging.ERROR)
    replaying = argv[:1] == ["replay"]
    args = replay_parser().parse_args(argv[1:]) if replaying else sim_parser().parse_args(argv)
    log_file = None
    try:
        if replaying:
            recording = load(args.file, args.channels, args.fs, args.scale)
            if args.resample:
                recording = resample(recording, args.resample)
            engine = Replayer(recording, args.mode, args.loop, args.start)
            layout, keys = "channels", False
        else:
            options = {"ecg": {"hr": args.hr, "hrv": args.hrv}, "emg": {"max_uv": args.max_uv},
                       "eeg": {"alpha_ratio": args.alpha_ratio}}.get(args.mode, {})
            engine = Simulator(args.mode, args.fs, args.players, args.seed, args.artifacts, args.gain, args.adc,
                               args.mains_hz, args.mains_uv, **options)
            layout, keys = args.layout, not args.no_keys and tui.is_interactive()
        if args.log:
            log_file = open(args.log, "a", encoding="utf-8")
            engine.log.listeners.append(lambda e: (log_file.write(json.dumps(e) + "\n"), log_file.flush()))
        asyncio.run(serve(engine, args, layout, keys))
    except KeyboardInterrupt:
        pass
    except (ReplayError, ValueError, OSError) as exc:
        print(f"exgsim: {exc}", file=sys.stderr)
        return 1
    finally:
        if log_file:
            log_file.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
