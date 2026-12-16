"""The matrix picture and the serial output against the simulator's R peaks."""

import asyncio
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
import matrix_serial  # noqa: E402
from harness import run_async  # noqa: E402

from exgdetect.scoring import match  # noqa: E402

DECODER = """
#include <stdio.h>
#include "heart_link.h"
int main(void) {
  static heart_link_t link;
  for (int c; (c = getchar()) != EOF;) switch (heart_link_push(&link, (uint8_t)c)) {
    case HEART_BEAT: printf("beat %u %u\\n", link.bpm, link.rr_ms); break;
    case HEART_STATUS: printf("status %u\\n", link.alive); break;
  }
}
"""


@pytest.fixture(scope="module")
def decode(tmp_path_factory):
    """The C decoder for the firmware, compiled for this computer."""
    if not shutil.which("cc"):
        pytest.skip("needs a C compiler")
    folder = tmp_path_factory.mktemp("decoder")
    (folder / "main.c").write_text(DECODER)
    subprocess.run(["cc", "-std=c99", "-Wall", "-Wextra", "-Werror", "-I", HERE / "firmware", folder / "main.c",
                    "-o", folder / "decode"], check=True)
    return lambda data: subprocess.run([folder / "decode"], input=data, capture_output=True, check=True).stdout.decode().splitlines()


def test_packets_survive_noise_and_damage(decode):
    assert matrix_serial.crc8(b"123456789") == 0xF4  # the published check value of this CRC
    beat, status = matrix_serial.beat_packet(71.6, 0.838), matrix_serial.status_packet(True)
    assert beat.hex(" ") == "a5 01 03 48 46 03 " + f"{beat[-1]:02x}"
    assert matrix_serial.beat_packet(None, None)[3:6] == bytes(3)
    assert decode(beat + status) == ["beat 72 838", "status 1"]
    damaged = bytearray(beat)
    damaged[3] ^= 1
    unknown = matrix_serial.packet(0x7F, b"abc")
    assert decode(b"\x00\xff" + beat + bytes(damaged) + unknown + status) == ["beat 72 838", "status 1"]


def test_every_beat_reaches_the_matrix(sim, decode):
    s = sim("ecg", "--hr", "80")
    sent = []

    async def go():
        task = asyncio.create_task(matrix_serial.run(s.url, lambda data: sent.append((time.time(), data))))
        await asyncio.sleep(13)
        task.cancel()

    run_async(go())
    lines = decode(b"".join(data for _, data in sent))
    assert len(lines) == len(sent)
    assert "status 0" == lines[0] and lines.count("status 1") >= 5
    beats = [(at - 0.19, at) for (at, _), line in zip(sent, lines) if line.startswith("beat")]
    truth = [e["t"] for e in s.events("r_peak") if sent[0][0] + 3 < e["t"] < sent[-1][0] - 0.5]
    score = match(truth, [b for b in beats if truth[0] - 0.2 < b[0] < truth[-1] + 0.2], 0.15, 0.15)
    assert score.false == 0 and score.missed == 0 and score.hits >= 9
    assert float(lines[-1].split()[1]) == pytest.approx(80, abs=8) or lines[-1].startswith("status")


def test_the_heart_grows_on_every_beat(sim, open_demo):
    s = sim("ecg", "--hr", "75")
    page = open_demo("heart-on-sleeve", s)
    page.wait_for_timeout(4000)
    start = time.time()
    # Count red LEDs on the canvas in every animation frame.
    red = page.evaluate("""async () => {
      const c = document.getElementById('matrix'), g = c.getContext('2d'), out = [], cell = c.width / 64, end = performance.now() + 10000;
      while (performance.now() < end) {
        await new Promise(requestAnimationFrame);
        let n = 0;
        const row = g.getImageData(0, Math.round(12.5 * cell), c.width, 1).data;
        for (let x = 0; x < 36; x++) n += row[4 * Math.round((x + 0.5) * cell)] > 90;
        out.push(n);
      }
      return out;
    }""")
    end = time.time()
    low, high = min(red), max(red)
    assert high >= low + 4
    beats, armed = 0, True
    for n in red:
        if armed and n >= high - 1:
            beats, armed = beats + 1, False
        elif n <= low + 1:
            armed = True
    expected = sum(start < e["t"] + 0.19 < end for e in s.events("r_peak"))
    assert abs(beats - expected) <= 1
