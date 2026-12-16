"""The overlay against a simulated startle."""

import io

import pytest


def test_meter_and_alert_follow_a_startle(sim, open_demo):
    s = sim("ecg", "--hr", "72")
    page = open_demo("fear-meter", s)
    page.wait_for_timeout(13000)
    assert float(page.inner_text("#hr")) == pytest.approx(72, abs=7)
    assert page.locator("body.scared").count() == 0 and page.inner_text("#mood") in ("Calm", "Uneasy")

    s.event("startle", bpm=40)
    page.wait_for_selector("body.scared", timeout=8000)
    assert page.inner_text("#count") == "Scares: 1"
    rise = float(page.inner_text("#rise").strip("+ bpm"))
    assert 15 < rise < 45
    page.wait_for_function("['Scared', 'Terrified'].includes(document.getElementById('mood').textContent)", timeout=4000)
    page.wait_for_selector("body:not(.scared)", timeout=9000)


def test_background_is_transparent_for_obs(sim, open_demo):
    Image = pytest.importorskip("PIL.Image")
    page = open_demo("fear-meter", sim("ecg"))
    page.wait_for_timeout(500)
    picture = Image.open(io.BytesIO(page.screenshot(omit_background=True)))
    assert picture.getpixel((1200, 100))[3] == 0
    assert picture.getpixel((300, 560))[3] > 200
    assert page.locator(".exg-foot").count() == 0
