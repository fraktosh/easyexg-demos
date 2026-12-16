"""The clicker against simulated looks and blinks. No key is ever pressed here."""

import asyncio
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import clicker  # noqa: E402
from harness import run_async  # noqa: E402

# One look every 1.6 s with blinks in between.
SCRIPT = [("look_right", "right"), ("blink", None), ("look_right", "right"), ("look_left", "left"), ("blink", None),
          ("look_right", "right"), ("look_left", "left")]


def play(s):
    for i, (kind, _) in enumerate(SCRIPT):
        s.event(kind, delay=1.5 + 1.6 * i, **({"hold": 0.5} if kind != "blink" else {}))
    return [direction for _, direction in SCRIPT if direction]


def test_python_clicker(sim):
    s = sim("eog")
    pressed = []

    async def go():
        task = asyncio.create_task(clicker.run(s.url, pressed.append, min_uv=120, pause=1.0))
        await asyncio.sleep(1)
        wanted = await asyncio.to_thread(play, s)
        await asyncio.sleep(1.5 + 1.6 * len(SCRIPT) + 0.5)
        task.cancel()
        return wanted

    assert run_async(go()) == pressed


def test_browser_slides(sim, open_demo):
    s = sim("eog")
    page = open_demo("wink-clicker", s)
    page.wait_for_function("document.querySelector('.exg-status').textContent.startsWith('Simulated')")
    page.wait_for_timeout(1000)
    page.evaluate("window.seen = []; new MutationObserver(() => seen.push(document.getElementById('page').textContent[0]))"
                  ".observe(document.getElementById('page'), {childList: true})")
    play(s)
    page.wait_for_timeout(int(1000 * (1.5 + 1.6 * len(SCRIPT) + 0.5)))
    assert page.evaluate("seen") == ["2", "3", "2", "3", "2"]


def test_rules():
    c = clicker.LookClicker(min_uv=120, pause=1.0)
    look = {"type": "saccade", "direction": "right", "amplitude": 200, "returning": False}
    assert c.push({**look, "t": 10.0}) == "right"
    assert c.push({**look, "t": 10.5}) is None  # too soon
    assert c.push({**look, "t": 12.0, "returning": True}) is None
    assert c.push({**look, "t": 12.0, "amplitude": 80}) is None
    assert c.push({"type": "blink", "t": 12.0}) is None
    assert c.push({**look, "t": 12.0, "direction": "left"}) == "left"


def test_key_names_exist():
    key = pytest.importorskip("pynput.keyboard", exc_type=ImportError).Key
    assert all(hasattr(key, name) for layout in clicker.KEYS.values() for name in layout.values())


def test_wrong_signal_stops_with_a_message(sim):
    with pytest.raises(ValueError, match="needs EOG"):
        run_async(clicker.run(sim("ecg").url, lambda d: None, 120, 1.0))
