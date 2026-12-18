"""The bridge, fed by the simulator over a virtual serial port."""

import asyncio
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np
import pytest
from websockets.asyncio.client import connect

from exgdetect import EyeDetector
from exgdetect.scoring import match
from exgsim import Simulator

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
import bridge  # noqa: E402
import fake_board  # noqa: E402
from harness import run_async  # noqa: E402


def test_round_trip_keeps_the_signal():
    sim, same = (Simulator("eog", seed=1, adc="arduino", players=2, t0=0.0) for _ in range(2))
    decoder = bridge.SerialDecoder()
    data = fake_board.lines(sim, 2000)
    blocks = [b for i in range(0, len(data), 77) for b in decoder.feed(data[i : i + 77])]
    got = np.concatenate([bridge.to_microvolts(raw, s, 221) for s, _, raw in blocks], axis=1)
    np.testing.assert_allclose(got, same.generate(2000), atol=1e-6)
    assert decoder.bad_lines == 0 and blocks[0][1] == 0 and decoder.index == 2000


def test_joining_mid_stream_and_broken_lines():
    d = bridge.SerialDecoder()
    assert d.feed(b"12\n513\n") == []  # no header yet, so the scale is unknown
    (settings, first, raw), = d.feed(b"# easyexg fs=500 bits=10 vcc=5.0 ch=1 n=500\r\n511\n5x2\n70000\n2000\n512\n")
    assert settings == {"fs": 500, "bits": 10, "vcc": 5.0, "ch": 1}
    assert first == 500 and raw.tolist() == [[511, 512]] and d.bad_lines == 3
    # The next header corrects the index after the loss.
    (_, first, raw), = d.feed(b"# easyexg fs=500 bits=10 vcc=5.0 ch=1 n=505\r\n600\n")
    assert first == 505 and raw.tolist() == [[600]]
    d.feed(b"# easyexg fs=0 bits=10 vcc=5.0 ch=1 n=1\n")
    assert d.settings["fs"] == 500


def test_ble_packet():
    settings = bridge.parse_settings("fs=500 bits=12 vcc=3.3 ch=2")
    first, raw = bridge.decode_ble(struct.pack("<IB6H", 1234, 3, 1, 2, 3, 4, 5, 6), settings)
    assert first == 1234 and raw.tolist() == [[1, 3, 5], [2, 4, 6]]
    with pytest.raises(ValueError):
        bridge.decode_ble(struct.pack("<IB3H", 0, 3, 1, 2, 3), settings)


def test_scale_is_zero_at_half_supply():
    s = {"bits": 10, "vcc": 5.0}
    assert bridge.to_microvolts(np.array([511.5]), s, 221)[0] == 0
    assert bridge.to_microvolts(np.array([1023.0]), s, 1048)[0] == pytest.approx(2.5 / 1048 * 1e6)


def test_board_clock_is_smooth():
    board = bridge.Board({"fs": 500, "bits": 10, "vcc": 5.0, "ch": 1}, "eog", 221, "serial")
    rng = np.random.default_rng(0)
    stamps = []
    for n in range(0, 20000, 10):  # bursts of 10 samples, each up to 15 ms late, clock 100 ppm slow
        board.arrived(n + 9, 1000 + (n + 9) / 500 * 1.0001 + rng.uniform(0, 0.015))
        stamps += [board.time_of(i) for i in range(n, n + 10)]
    steps = np.diff(stamps)
    assert steps.min() > 0 and steps.max() < 0.004
    assert abs(stamps[-1] - 1000 - 19999 / 500 * 1.0001) < 0.02


def test_firmware_and_bridge_agree():
    """The sketch cannot run here, so at least compare what both sides say."""
    sketch = (HERE / "firmware/easyexg_stream/easyexg_stream.ino").read_text()
    for uuid in (bridge.BLE_SERVICE, bridge.BLE_CONFIG, bridge.BLE_DATA):
        assert f'"{uuid}"' in sketch
    parts = re.findall(r'F\("([^"]*)"(?: VCC_TEXT "([^"]*)")?\)', sketch[sketch.index("void printHeader") :])
    assert "".join(a + b for a, b in parts) == "# easyexg fs= bits= vcc= ch= n="


@pytest.mark.skipif(not shutil.which("c++"), reason="needs a C++ compiler")
@pytest.mark.parametrize("board", ["arduino", "esp32"])
def test_firmware_logic_on_this_computer(tmp_path, board):
    """Runs the sketch against stand-ins for the Arduino functions, through a
    micros() overflow and a 0.5 s stall."""
    program = tmp_path / "sketch"
    subprocess.run(["c++", "-std=c++17", "-Wall", "-Werror", *(["-DESP32"] if board == "esp32" else []),
                    "-I", HERE / "host_test", HERE / "host_test/main.cpp", "-o", program], check=True)
    lines = subprocess.run([program], capture_output=True, check=True).stdout.splitlines(keepends=True)
    blocks = bridge.SerialDecoder().feed(b"".join(x for x in lines if not x.startswith((b"ble", b"config"))))
    assert blocks[0][0] == {"fs": 500, "ch": 1, **({"bits": 12, "vcc": 3.3} if board == "esp32" else {"bits": 10, "vcc": 5.0})}

    def check(parts):
        index = np.concatenate([first + np.arange(raw.shape[1]) for first, raw in parts])
        value = np.concatenate([raw[0] for _, raw in parts])
        assert value.tolist() == [i % 1000 for i in range(len(value))]  # every reading arrives once, in order
        gaps = np.diff(index)
        assert (gaps > 1).sum() == 1 and 225 < gaps.max() < 275  # only the stall, 250 samples long
        return index

    assert abs(check([(first, raw) for _, first, raw in blocks])[-1] - 2000) < 10
    if board == "esp32":
        settings = bridge.parse_settings(next(x for x in lines if x.startswith(b"config")).decode())
        assert settings == blocks[0][0]
        packets = [bytes.fromhex(x[4:].decode()) for x in lines if x.startswith(b"ble")]
        assert max(map(len, packets)) <= 182
        firsts = [bridge.decode_ble(p, settings) for p in packets]
        assert firsts[0][0] == 0 and all(raw.shape == (1, 20) for _, raw in firsts)


@pytest.mark.skipif(not shutil.which("c++"), reason="needs a C++ compiler")
@pytest.mark.parametrize("board", ["arduino", "esp32"])
def test_firmware_with_two_boards(tmp_path, board):
    """The settings from demos/arm-wrestling/README.md: two EasyEXG boards at 1000 Hz."""
    for part in ("host_test", "firmware"):
        shutil.copytree(HERE / part, tmp_path / part)
    sketch = tmp_path / "firmware/easyexg_stream/easyexg_stream.ino"
    code = sketch.read_text()
    readme = (HERE.parent / "arm-wrestling/README.md").read_text()
    for name in ("const uint8_t PINS[] = ", "const uint16_t FS = "):
        setting = re.escape(name) + r"[^;]*;"
        code, changed = re.subn(setting, re.search(setting, readme)[0], code)
        assert changed == 1
    sketch.write_text(code)
    subprocess.run(["c++", "-std=c++17", "-Wall", "-Werror", *(["-DESP32"] if board == "esp32" else []),
                    "-I", tmp_path / "host_test", tmp_path / "host_test/main.cpp", "-o", tmp_path / "sketch"], check=True)
    lines = subprocess.run([tmp_path / "sketch"], capture_output=True, check=True).stdout.splitlines(keepends=True)
    serial = [x for x in lines if not x.startswith((b"ble", b"config"))]
    blocks = bridge.SerialDecoder().feed(b"".join(serial))
    settings = blocks[0][0]
    assert settings["fs"] == 1000 and settings["ch"] == 2

    def check(values):  # the stand-in analogRead() counts up, so player 1 gets the even readings
        assert values[0].tolist() == [2 * i % 1000 for i in range(values.shape[1])]
        assert values[1].tolist() == [(2 * i + 1) % 1000 for i in range(values.shape[1])]

    check(np.concatenate([raw for _, _, raw in blocks], axis=1))
    longest = len("4095,4095\n")
    assert longest * settings["fs"] < 115200 / 10  # fits the serial speed, 10 bits per character
    if board == "esp32":
        packets = [bytes.fromhex(x[4:].decode()) for x in lines if x.startswith(b"ble")]
        assert packets and max(map(len, packets)) <= 182
        assert all(bridge.decode_ble(p, settings)[1].shape == (2, 40) for p in packets)


@pytest.mark.skipif(os.name == "nt", reason="needs a Unix pseudo-terminal")
def test_simulator_to_serial_to_websocket():
    pytest.importorskip("serial")
    import socket

    with socket.socket() as a, socket.socket() as b:
        a.bind(("127.0.0.1", 0)), b.bind(("127.0.0.1", 0))
        ws_port, http_port = a.getsockname()[1], b.getsockname()[1]
    board = subprocess.Popen([sys.executable, HERE / "fake_board.py", "--mode", "eog", "--seed", "1",
                              "--control-port", str(http_port)], stdout=subprocess.PIPE, text=True)
    link = None
    try:
        device = board.stdout.readline().split()[-1]
        link = subprocess.Popen([sys.executable, HERE / "bridge.py", "--serial", device, "--mode", "eog", "--port", str(ws_port)],
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        assert "ws://" in link.stdout.readline()

        def blink(delay):
            body = json.dumps({"type": "blink", "amplitude": 250, "delay": delay}).encode()
            urllib.request.urlopen(f"http://127.0.0.1:{http_port}/event", body, timeout=5).read()

        async def listen():
            async with connect(f"ws://127.0.0.1:{ws_port}") as ws:
                welcome = json.loads(await asyncio.wait_for(ws.recv(), 10))
                for i in range(3):
                    await asyncio.to_thread(blink, 1 + 1.5 * i)
                frames = [json.loads(await asyncio.wait_for(ws.recv(), 5)) for _ in range(6 * 250)]
                return welcome, frames, time.time()

        welcome, frames, now = run_async(listen())
        assert welcome["sample_rate"] == 250 and welcome["channels"] == 1
        assert welcome["mock"] is False and welcome["device"] == "easyexg" and welcome["adc_bits"] == 10
        n = [f["n"] for f in frames]
        assert n == list(range(n[0], n[0] + len(n)))
        assert abs(frames[-1]["t"] - now) < 0.5

        # Detector on the bridged signal against the simulator's ground truth.
        detector = EyeDetector(250)
        found = [e for f in frames for e in detector.push(f["channels"][0], f["t"]) if e["type"] == "blink"]
        truth = json.load(urllib.request.urlopen(f"http://127.0.0.1:{http_port}/events", timeout=5))
        score = match([e["t"] for e in truth if e["type"] == "blink"], [(e["t_onset"], e["t"]) for e in found], 0.15, 0.25)
        assert (score.hits, score.missed, score.false) == (3, 0, 0)
    finally:
        for p in (link, board):
            if p:
                p.kill()
                p.wait()
                p.stdout.close()


def test_signal_check_page(open_demo):
    """A source with known faults: 20 samples lost, then a signal at the input limit."""
    import threading
    from types import SimpleNamespace

    from websockets.sync.server import serve

    def source(ws):
        ws.send(json.dumps({"status": "connected", "sample_rate": 250, "channels": 1, "device": "easyexg", "mode": "ecg",
                            "gain": 1048, "vcc": 3.3, "adc_bits": 12, "source": "serial"}))
        start, n = time.monotonic(), 0
        while n < 250 * 60:
            time.sleep(0.02)
            while n < (time.monotonic() - start) * 250:
                if n == 500:
                    n += 20
                value = 1500.0 if limited.is_set() else 40 * np.sin(2 * np.pi * 50 * n / 250)
                try:
                    ws.send(json.dumps({"t": time.time(), "n": n, "channels": [float(value)]}))
                except Exception:  # the page was closed
                    return
                n += 1

    limited = threading.Event()
    with serve(source, "localhost", 0) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        page = open_demo("easyexg-bridge", SimpleNamespace(url=f"ws://localhost:{server.socket.getsockname()[1]}"))
        page.wait_for_timeout(4500)
        rate, lost, swing, hum, clip = page.locator("#facts b").all_inner_texts()
        assert abs(int(rate.split()[0]) - 250) <= 8 and rate.endswith("of 250") and lost == "20" and clip == "Never"
        assert hum == "40 µV" and 70 <= int(swing.split()[0]) <= 80
        assert "gain 1048x" in page.inner_text("#source")
        limited.set()
        page.wait_for_function("document.querySelector('#facts li:last-child').classList.contains('bad')")
        server.shutdown()
