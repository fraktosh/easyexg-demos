"""Simulated shoulder tension. The nudge must come after N seconds, and only then."""

import time

import pytest


def wait_ready(page):
    page.wait_for_function("document.querySelector('h1').textContent === 'Relaxed'")
    page.wait_for_timeout(1500)  # the detector learns the rest level in the first second


def test_nudge_after_n_seconds_in_real_time(sim, open_demo):
    s = sim("emg")
    page = open_demo("desk-tension-nudge", s, seconds=3)
    wait_ready(page)
    s.event("clench", force=35, duration=1.5)  # too short for a nudge
    page.wait_for_timeout(3500)
    assert page.inner_text("#nudges") == "0"

    s.event("clench", force=35, duration=5)
    page.wait_for_selector("body.nudge", timeout=6000)
    seen = time.time()
    start = [e["t"] for e in s.events("clench")][-1]
    assert 2.9 < seen - start < 3.7
    assert page.inner_text("h1") == "Let your shoulders drop" and page.inner_text("#nudges") == "1"
    page.wait_for_selector("body:not(.nudge)", timeout=6000)  # relaxed again
    assert page.inner_text("#nudges") == "1"


def test_demo_speed_and_changed_limit(sim, open_demo):
    s = sim("emg")
    page = open_demo("desk-tension-nudge", s, seconds=600, speed=20)
    wait_ready(page)
    assert "20 seconds" in page.inner_text("#fast")
    page.fill("#seconds", "60")
    page.press("#seconds", "Tab")
    s.event("clench", force=35, duration=5)
    page.wait_for_selector("body.nudge", timeout=6000)
    waited = time.time() - s.events("clench")[-1]["t"]
    assert waited == pytest.approx(3, abs=0.7)  # 60 s at 20x


def test_notification_is_sent_when_allowed(sim, open_demo):
    s = sim("emg")
    page = open_demo("desk-tension-nudge", s, seconds=1)
    # A stand-in, so that the test shows nothing on the real desktop.
    page.evaluate("""() => { window.sent = [];
        window.Notification = class { static permission = 'granted'; constructor(title) { sent.push(title); } }; }""")
    page.click("#alerts")
    wait_ready(page)
    s.event("clench", force=35, duration=3)
    page.wait_for_function("sent.length === 1", timeout=5000)
    assert page.evaluate("sent[0]") == "Let your shoulders drop"
