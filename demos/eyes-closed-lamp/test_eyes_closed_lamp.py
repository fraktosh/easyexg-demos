"""Simulated alpha waves against the lamp on the page, the webhook and MQTT."""

import asyncio
import json
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import lamp_out  # noqa: E402
from harness import run_async  # noqa: E402

OPEN, CLOSED = {"state": "ON", "brightness": 254}, {"state": "ON", "brightness": 13}


def light(page):
    return float(page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--light')"))


def test_lamp_dims_and_comes_back(sim, open_demo):
    s = sim("eeg")
    page = open_demo("eyes-closed-lamp", s, fade=0.5)
    page.wait_for_function("document.querySelector('h1').textContent === 'Keep your eyes open'")
    page.wait_for_function("document.querySelector('h1').textContent === 'Close your eyes'", timeout=15000)
    assert light(page) == 1
    for kind, title, level in (("eyes_closed", "Good night", 0.05), ("eyes_open", "Close your eyes", 1)):
        s.event(kind)
        start = time.time()
        page.wait_for_function(f"document.querySelector('h1').textContent === '{title}'", timeout=12000)
        assert 0.3 < time.time() - start < 10
        page.wait_for_timeout(800)
        assert light(page) == pytest.approx(level, abs=0.02)


def test_webhook_gets_each_change(sim):
    got = []

    class Lamp(BaseHTTPRequestHandler):
        def do_POST(self):
            got.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            self.send_response(204)
            self.end_headers()

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Lamp)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    s = sim("eeg")

    async def go():
        task = asyncio.create_task(lamp_out.run(s.url, lamp_out.webhook(f"http://127.0.0.1:{server.server_port}/")))
        await asyncio.sleep(12)
        for kind, wanted in (("eyes_closed", [CLOSED]), ("eyes_open", [CLOSED, OPEN])):
            await asyncio.to_thread(s.event, kind)
            for _ in range(100):
                if got == wanted:
                    break
                await asyncio.sleep(0.1)
            assert got == wanted
        task.cancel()

    try:
        run_async(go())
    finally:
        server.shutdown()
        server.server_close()


def test_mqtt_message():
    """A tiny broker: it accepts one connection and reads one QoS 0 message."""
    pytest.importorskip("paho.mqtt.client")
    got = {}

    def broker(listener):
        link, _ = listener.accept()
        with link:
            link.settimeout(10)

            def packet():
                kind, size, shift = link.recv(1)[0], 0, 0
                while True:
                    byte = link.recv(1)[0]
                    size |= (byte & 0x7F) << shift
                    shift += 7
                    if not byte & 0x80:
                        break
                data = b""
                while len(data) < size:
                    data += link.recv(size - len(data))
                return kind >> 4, data

            assert packet()[0] == 1  # CONNECT
            link.sendall(b"\x20\x02\x00\x00")  # CONNACK
            kind, data = packet()
            assert kind == 3  # PUBLISH
            length = int.from_bytes(data[:2], "big")
            got.update(topic=data[2 : 2 + length].decode(), message=json.loads(data[2 + length :]))

    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        thread = threading.Thread(target=broker, args=(listener,), daemon=True)
        thread.start()
        lamp_out.mqtt("127.0.0.1", listener.getsockname()[1], "zigbee2mqtt/desk_lamp/set", None)(CLOSED)
        thread.join(10)
    assert got == {"topic": "zigbee2mqtt/desk_lamp/set", "message": CLOSED}


def test_commands():
    assert lamp_out.command(False, 5) == OPEN and lamp_out.command(True, 5) == CLOSED
    assert lamp_out.command(True, 0) == {"state": "OFF"}
    with pytest.raises(ValueError):
        lamp_out.webhook("file:///etc/passwd")
