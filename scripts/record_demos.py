#!/usr/bin/env python3
"""Records the demo videos in media/ from the simulator. No hardware, no sound.

    python scripts/record_demos.py                       all demos
    python scripts/record_demos.py fear-meter            one demo
    python scripts/record_demos.py --gifs-only           make the GIFs again from the videos

Events go through the simulator's HTTP API at fixed times, so every run shows the
same scene. Needs Chrome (or Playwright's Chromium) and ffmpeg.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import math
import subprocess
import sys
import tempfile
import time
import wave
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "demos"))
import harness  # noqa: E402

MEDIA = ROOT / "media"
SIZE = {"width": 1280, "height": 720}


def event(kind, **params):
    return lambda sim, page: sim.event(kind, **params)


def click(selector):
    return lambda sim, page: page.click(selector)


def double_blink(sim, page):
    sim.event("blink", duration=0.2, amplitude=250)
    sim.event("blink", duration=0.2, amplitude=250, delay=0.4)


def silent_music(page):
    """ECGBeats with a silent clip, because Apple's clips may not be in a recording. Fixed random numbers make runs alike."""
    clip = "https://audio-ssl.itunes.apple.com/silence.wav"
    sound = io.BytesIO()
    with wave.open(sound, "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(8000)
        w.writeframes(bytes(2 * 8000 * 30))

    def apple(route):
        query = parse_qs(urlparse(route.request.url).query)
        found = [{"trackId": int(i), "previewUrl": clip, "trackViewUrl": "https://music.apple.com/us/song/" + i} for i in query.get("id", [])]
        route.fulfill(content_type="text/javascript", body=f"{query['callback'][0]}({json.dumps({'results': found})})")

    page.route("https://itunes.apple.com/**", apple)
    page.route(clip, lambda route: route.fulfill(content_type="audio/wav", body=sound.getvalue()))
    page.route("https://api.reccobeats.com/**", lambda route: route.abort())
    page.add_init_script("let seed = 7; Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;")


def learned(page):
    page.add_init_script("localStorage.setItem('look-out-learned', '1')")


# sim: exgsim options. warm: seconds before the recording starts. steps: (second, action).
# gif: (start, length) of the part for the README. crf: higher = smaller file, for pictures that never stand still.
SCENES = {
    "easyexg-bridge": dict(sim=None, warm=7, seconds=23, gif=(1, 7), steps=[
        (2, event("blink", amplitude=260)), (4, event("look_left", amplitude=250, hold=1)), (7, event("blink", amplitude=230)),
        (7.5, event("blink", amplitude=230)), (10, event("look_right", amplitude=250, hold=1)), (13.5, event("blink", amplitude=260)),
        (16, event("pop", amplitude=16000)), (20, event("blink", amplitude=260))]),
    "staring-contest": dict(sim=["eog", "--players", "2"], warm=2, seconds=27, gif=(7, 7.5), steps=[
        (1, click("#go")), (6.5, event("look_left", player=0, hold=0.6)), (8, event("look_right", player=1, hold=0.6)),
        (10.5, event("blink", player=1)), (14.5, click("#go")), (23.5, event("blink", player=0))]),
    "poker-face": dict(sim=["ecg", "--players", "4"], warm=14, seconds=25, gif=(16.5, 7.5), steps=[
        (3, event("startle", player=2, bpm=38)), (14.5, event("startle", player=0, bpm=34))],
        before=[event("set_hr", player=p, bpm=b) for p, b in enumerate((66, 78, 71, 84))]),
    "fear-meter": dict(sim=["ecg"], query={"preview": 1}, warm=14, seconds=26, gif=(13, 7.5), steps=[
        (3, event("startle", bpm=14)), (13, event("startle", bpm=45))]),
    "wink-clicker": dict(sim=["eog"], warm=2, seconds=23, gif=(1.5, 8), steps=[
        (2, event("look_right", hold=0.5)), (5.2, event("look_right", hold=0.5)), (8.4, event("look_right", hold=0.5)),
        (11.2, event("blink")), (12.4, event("look_right", hold=0.5)), (16.5, event("look_left", hold=0.5)), (19.5, event("look_left", hold=0.5))]),
    # The simulated eyes play by themselves.
    "look-out": dict(sim=["eog"], query={"auto": 1, "seed": 3}, page=learned, warm=.8, seconds=104, gif=(65.5, 9), crf=33, steps=[]),
    "blink-shutter": dict(sim=["eog"], warm=2.5, seconds=21, gif=(1.5, 7), steps=[
        (2, double_blink), (9, event("blink", amplitude=220)), (12, double_blink)]),
    "heart-on-sleeve": dict(sim=["ecg"], warm=9, seconds=26, gif=(6, 7), steps=[
        (4, event("startle", bpm=42)), (17, event("set_hr", bpm=55))]),
    "ecgbeats": dict(sim=["ecg"], query={"read": 3, "random": 0}, page=silent_music, warm=7, seconds=27, gif=(11, 8.4), steps=[
        (1.5, click("#words button:text-is('pop')")), (9, click("#no")), (9.2, event("set_hr", bpm=105)), (17, click("#yes")),
        (19.5, click("#more"))]),
    "desk-tension-nudge": dict(sim=["emg"], query={"seconds": 60, "speed": 12}, warm=4, seconds=23, gif=(5.5, 8), steps=[
        (2, event("clench", force=30, duration=1.5)), (6, event("clench", force=35, duration=9.5)), (19, event("clench", force=30, duration=1))]),
    "arm-wrestling": dict(sim=["emg", "--players", "2"], warm=3, seconds=24, gif=(12.5, 8), steps=[
        (1, click("#go")), (1.5, event("clench", player=0, force=85, duration=3)), (1.6, event("clench", player=1, force=70, duration=3)),
        (10, event("clench_start", player=0, force=52)), (10.1, event("clench_start", player=1, force=62)),
        (13.5, event("clench_start", player=0, force=84)), (14, event("clench_start", player=1, force=46)), (16.5, event("clench_start", player=1, force=30)),
        (20.5, event("clench_stop", player=0)), (20.6, event("clench_stop", player=1))]),
    "eyes-closed-lamp": dict(sim=["eeg"], warm=6, seconds=25, gif=(8, 7.5), steps=[
        (6.5, event("eyes_closed")), (15.5, event("eyes_open"))]),
}


@contextmanager
def bridge_source():
    """The bridge demo: fake board, virtual serial port, bridge."""
    folder = ROOT / "demos/easyexg-bridge"
    ws, http = harness.free_ports(2)
    started = []
    try:
        started.append(subprocess.Popen([sys.executable, folder / "fake_board.py", "--mode", "eog", "--seed", "1", "--control-port", str(http)],
                                        stdout=subprocess.PIPE, text=True))
        port = started[0].stdout.readline().split()[-1]
        started.append(subprocess.Popen([sys.executable, folder / "bridge.py", "--serial", port, "--mode", "eog", "--port", str(ws)],
                                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True))
        started[1].stdout.readline()
        sim = SimpleNamespace(url=f"ws://localhost:{ws}", http=http, port=port)
        sim.call = lambda path, body=None: harness.Sim.call(sim, path, body)
        sim.event = lambda kind, **p: harness.Sim.event(sim, kind, **p)
        yield sim
    finally:
        for p in started:
            p.terminate()
            p.wait()
            p.stdout.close()


@contextmanager
def simulator(options):
    sim = harness.Sim(*options)
    try:
        yield sim
    finally:
        sim.stop()


def webcam(folder: Path) -> Path:
    """A drawn person for Chrome's fake webcam: 4 seconds, in a loop."""
    svg = """<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1280 720' width='1280' height='720'>
      <rect width='1280' height='720' fill='#8fb9b3'/><rect x='90' y='70' width='250' height='330' fill='#f3e7cf'/><circle cx='215' cy='210' r='62' fill='#d9703f'/>
      <path d='M1010 720V520q60-120 120 0v200Z' fill='#4b6b4a'/><path d='M1030 520q-70-150 10-210 20 120 40 200 10-170 90-210 20 130-50 220Z' fill='#5f8a5b'/><g id='person'></g></svg>"""
    with harness.chrome() as browser:
        page = browser.new_page(viewport=SIZE)
        page.set_content(f"<body style='margin:0'>{svg}</body>")
        page.add_script_tag(path=ROOT / "demos/shared/peeps.js")
        page.evaluate("""() => { window.person = Peeps.make({ body: 'Hoodie', hair: 'Pomp', skin: '#b97a56', shirt: '#c8461b', ink: '#26221c' });
            document.getElementById('person').append(person.node); }""")
        for i in range(60):
            a = 2 * math.pi * i / 60
            page.evaluate("""([x, y, turn, smile]) => { document.getElementById('person').setAttribute('transform', `translate(${x} ${y}) scale(.72)`);
                person.part('head').setAttribute('transform', `rotate(${turn} 430 520)`); person.face(smile ? 'SmileTeeth' : 'Smile'); }""",
                          [330, 30 + 5 * math.sin(2 * a), 3 * math.sin(a), 20 <= i < 50])
            page.screenshot(path=folder / f"cam{i:03d}.png")
    out = folder / "webcam.mjpeg"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", "15", "-i", folder / "cam%03d.png", "-q:v", "3", "-pix_fmt", "yuvj420p", out], check=True)
    return out


def record(name: str, scene: dict, folder: Path) -> None:
    flags = [f"--use-file-for-fake-video-capture={webcam(folder)}"] if name == "blink-shutter" else []
    frames: list[tuple[float, Path]] = []
    with (simulator(scene["sim"]) if scene["sim"] else bridge_source()) as sim, harness.chrome(*flags) as browser:
        for action in scene.get("before", []):
            action(sim, None)
        page = browser.new_page(viewport=SIZE)
        scene.get("page", lambda page: None)(page)
        page.goto(harness.page_url(name, sim, **scene.get("query", {})))
        if name == "easyexg-bridge":
            page.evaluate("text => document.querySelector('header').append(Exg.el('p', { textContent: text, style: 'margin-left:auto' }))",
                          f"Simulated board on {sim.port}, through bridge.py")
        page.wait_for_timeout(1000 * scene["warm"])

        cdp = page.context.new_cdp_session(page)

        def keep(message):
            path = folder / f"f{len(frames):05d}.jpg"
            path.write_bytes(base64.b64decode(message["data"]))
            frames.append((message["metadata"]["timestamp"], path))
            cdp.send("Page.screencastFrameAck", {"sessionId": message["sessionId"]})

        cdp.on("Page.screencastFrame", keep)
        cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 92, "everyNthFrame": 1})
        start = time.time()
        for at, action in [*scene["steps"], (scene["seconds"], None)]:
            page.wait_for_timeout(max(0, 1000 * (start + at - time.time())))
            if action:
                action(sim, page)
        cdp.send("Page.stopScreencast")

    # Chrome sends a frame only when the picture changes, so each one has its own duration.
    end = start + scene["seconds"]
    times = [max(0.0, t - start) for t, _ in frames] + [end - start]
    lines = ["ffconcat version 1.0"]
    for (_, path), a, b in zip(frames, times, times[1:]):
        lines += [f"file '{path.name}'", f"duration {max(b - a, 0.0005):.4f}"]
    lines.append(f"file '{frames[-1][1].name}'")
    (folder / "frames.txt").write_text("\n".join(lines))
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-i", folder / "frames.txt", "-t", str(scene["seconds"]), "-vf",
                    "fps=30,scale=1280:720", "-c:v", "libx264", "-preset", "slow", "-crf", str(scene.get("crf", 24)), "-pix_fmt", "yuv420p", "-movflags",
                    "+faststart", MEDIA / f"{name}.mp4"], check=True)
    print(f"{name}: {len(frames)} frames in {scene['seconds']} s")


def gif(name: str, start: float, length: float) -> None:
    look = "fps=10,scale=400:-1:flags=lanczos"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(start), "-t", str(length), "-i", MEDIA / f"{name}.mp4", "-vf",
                    f"{look},split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
                    MEDIA / f"{name}.gif"], check=True)


def main() -> None:
    p = argparse.ArgumentParser(description="Record the demo videos from the simulator.")
    p.add_argument("names", nargs="*", metavar="demo", help=", ".join(SCENES))
    p.add_argument("--gifs-only", action="store_true")
    args = p.parse_args()
    if unknown := set(args.names) - set(SCENES):
        p.error(f"unknown demo: {', '.join(sorted(unknown))}")
    for name in args.names or SCENES:
        if not args.gifs_only:
            with tempfile.TemporaryDirectory() as folder:
                record(name, SCENES[name], Path(folder))
        gif(name, *SCENES[name]["gif"])


if __name__ == "__main__":
    main()
