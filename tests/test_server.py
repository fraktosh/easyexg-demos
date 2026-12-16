"""Protocol, control API, keyboard mapping and command line."""

import asyncio
import json
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

import pytest
from websockets.asyncio.client import connect

from exgsim import Simulator
from exgsim.server import make_ports, stream
from exgsim.tui import Controller, Hold, Keyboard


def free_ports(count):
    socks = [socket.socket() for _ in range(count)]
    for s in socks:
        s.bind(("127.0.0.1", 0))
    ports = [s.getsockname()[1] for s in socks]
    for s in socks:
        s.close()
    return ports


async def read(port, count, before=None):
    async with connect(f"ws://127.0.0.1:{port}") as ws:
        welcome = json.loads(await ws.recv())
        if before:
            await ws.send(json.dumps(before))
        return welcome, [json.loads(await ws.recv()) for _ in range(count)]


def with_stream(sim, work, layout="channels"):
    async def main():
        ports = make_ports(sim, free_ports(1)[0], layout)
        ready = asyncio.Event()
        task = asyncio.create_task(stream(sim, ports, "127.0.0.1", ready))
        await ready.wait()
        try:
            return await asyncio.wait_for(work(ports), 15)
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    return asyncio.run(main())


def test_welcome_and_frames_match_the_pieeg_protocol():
    sim = Simulator("eog", seed=1, players=2)
    welcome, frames = with_stream(sim, lambda p: read(p[0].port, 300))
    for key in ("status", "sample_rate", "channels", "filter", "notch_filter", "notch_freq", "recording"):
        assert key in welcome  # fields documented by PiEEG-server
    assert welcome["status"] == "connected" and welcome["channels"] == 2 and welcome["sample_rate"] == 250
    assert welcome["mock"] is True and welcome["device"] == "easyexg" and welcome["mode"] == "eog"
    assert set(frames[0]) == {"t", "n", "channels"} and len(frames[0]["channels"]) == 2
    assert [f["n"] for f in frames] == list(range(frames[0]["n"], frames[0]["n"] + 300))
    assert frames[-1]["t"] - frames[0]["t"] == pytest.approx(299 / 250, abs=1e-4)
    assert abs(time.time() - frames[-1]["t"]) < 5


def test_stream_keeps_real_time_at_1000_hz():
    sim = Simulator("emg", seed=1)

    async def work(ports):
        start = time.monotonic()
        _, frames = await read(ports[0].port, 3000)
        return (len(frames) - 1) / (time.monotonic() - start)

    assert with_stream(sim, work) == pytest.approx(1000, rel=0.03)


def test_one_port_per_player():
    sim = Simulator("eog", seed=1, players=1)
    first = free_ports(1)[0]
    ports = make_ports(Simulator("eog", players=3), first, "ports")
    assert [(p.port, p.channels, p.welcome()["player"]) for p in ports] == [
        (first, 1, 0), (first + 1, 1, 1), (first + 2, 1, 2)]
    assert make_ports(sim, first)[0].welcome()["channels"] == 1


def test_filter_commands():
    sim = Simulator("eeg", seed=1, mains_uv=200)

    async def work(ports):
        _, frames = await read(ports[0].port, 700, {"cmd": "set_notch", "enabled": True, "freq": 50, "q": 10})
        welcome, _ = await read(ports[0].port, 1, {"cmd": "set_filter", "lowcut": 5, "highcut": 1})
        return [f["channels"][0] for f in frames], welcome

    values, welcome = with_stream(sim, work)
    assert welcome["notch_filter"] and not welcome["filter"]  # the invalid filter was refused
    assert max(map(abs, values[500:])) < 0.7 * max(map(abs, values[:50]))


@pytest.fixture
def running(tmp_path):
    started = []

    def start(*args):
        ws, http = free_ports(2)
        proc = subprocess.Popen([sys.executable, "-m", "exgsim.cli", "--port", str(ws), "--control-port", str(http),
                                 "--log", str(tmp_path / "events.jsonl"), *args],
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, text=True)
        started.append(proc)
        for _ in range(200):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{http}/status", timeout=1).read()
                break
            except OSError:
                assert proc.poll() is None, proc.stdout.read()
                time.sleep(0.1)
        return proc, ws, http

    yield start
    for proc in started:
        proc.kill()
        proc.wait()
        proc.stdout.close()


def call(port, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", data=data, timeout=5) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def test_http_control_api(running, tmp_path):
    proc, _, http = running("--mode", "eog", "--seed", "1")
    assert call(http, "/event", {"type": "blink", "amplitude": 250})[0] == 200
    assert call(http, "/event", {"type": "look_left"})[0] == 200
    time.sleep(0.3)
    log = call(http, "/events")[1]
    assert [e["type"] for e in log] == ["blink", "saccade"]
    assert abs(log[0]["t"] - time.time()) < 3
    assert call(http, f"/events?since={log[0]['id'] + 1}")[1][0]["type"] == "saccade"
    assert call(http, "/artifacts", {"mains": False})[1]["mains"] is False
    for path, body in (("/event", {"type": "startle"}), ("/event", {}), ("/event", []),
                       ("/artifacts", {"mains": 1}), ("/events?since=x", None)):
        code, reply = call(http, path, body)
        assert code == 400 and reply["error"]
    assert call(http, "/nothing")[0] == 404
    page = urllib.request.urlopen(f"http://127.0.0.1:{http}/").read().decode()
    assert "exgsim live plot" in page
    proc.send_signal(signal.SIGTERM if os.name == "nt" else signal.SIGINT)
    assert proc.wait(10) == 0
    assert json.loads((tmp_path / "events.jsonl").read_text().splitlines()[0])["type"] == "blink"


def test_port_in_use_is_a_clean_error(running):
    _, ws, _ = running()
    out = subprocess.run([sys.executable, "-m", "exgsim.cli", "--port", str(ws), "--control-port", "0"],
                         capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=20)
    assert out.returncode == 1 and "exgsim:" in out.stderr and "Traceback" not in out.stderr


def test_key_parsing():
    assert Keyboard.parse("b \x1b[A\x1b[DL") == ["b", " ", "up", "left", "l"]


def test_holding_space():
    hold = Hold(first=0.6, repeat=0.15)
    assert hold.press(0.0)
    assert not hold.press(0.5) and not hold.released(0.6)
    for i in range(20):
        assert not hold.press(0.6 + i * 0.03)
    assert not hold.released(1.2) and hold.released(1.4) and not hold.released(1.5)


def test_keys_drive_every_mode():
    def types(mode, *keys):
        sim = Simulator(mode, seed=1)
        c = Controller(sim)
        for i, k in enumerate(keys):
            c.key(k, i * 1.0)
            c.tick(i * 1.0 + 0.9)
            sim.generate(10)
        return [e["type"] for e in sim.log.since() if e["type"] != "r_peak"], c

    assert types("eog", "b", "l", "right")[0] == ["blink", "saccade", "saccade"]
    assert types("eeg", "e", "e")[0] == ["eyes_closed", "eyes_open"]
    assert types("emg", " ")[0] == ["clench", "clench_end"]
    seen, c = types("ecg", "s", "up", "down", "down")
    assert seen == ["startle", "set_hr", "set_hr", "set_hr"] and c.sim.player_state()["hr"] == 65
    seen, c = types("eog", "s")
    assert seen == [] and "does not exist in eog mode" in c.message


@pytest.mark.skipif(os.name == "nt", reason="needs a Unix pseudo-terminal")
def test_keyboard_in_a_real_terminal():
    import pty
    import threading

    ws, http = free_ports(2)
    pid, fd = pty.fork()
    if pid == 0:
        os.execv(sys.executable, [sys.executable, "-m", "exgsim.cli", "--mode", "emg", "--port", str(ws),
                                  "--control-port", str(http)])
    screen = bytearray()

    def drain():
        try:
            while data := os.read(fd, 65536):
                screen.extend(data)
        except OSError:
            pass

    threading.Thread(target=drain, daemon=True).start()
    try:
        deadline = time.monotonic() + 15
        while b"Q quit" not in screen:
            assert time.monotonic() < deadline, screen.decode(errors="replace")
            time.sleep(0.05)
        os.write(fd, b" ")  # a tap
        time.sleep(1.2)
        for _ in range(45):  # a held key: the terminal repeats it
            os.write(fd, b" ")
            time.sleep(0.035)
        time.sleep(0.8)
        ends = [e for e in call(http, "/events")[1] if e["type"] == "clench_end"]
        assert [e["kind"] for e in ends] == ["short", "sustained"]
        os.write(fd, b"q")
        for _ in range(100):
            done, code = os.waitpid(pid, os.WNOHANG)
            if done:
                break
            time.sleep(0.1)
        assert done and code == 0
    finally:
        os.close(fd)
