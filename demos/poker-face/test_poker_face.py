"""Four simulated players; only the nervous one may trigger the alert."""

import pytest


def test_heart_rates_and_bluff_alert(sim, open_demo):
    s = sim("ecg", "--players", "4")
    for player, bpm in enumerate((60, 72, 84, 96)):
        s.event("set_hr", player=player, bpm=bpm)
    page = open_demo("poker-face", s)
    page.wait_for_timeout(14000)
    shown = [float(b.inner_text()) for b in page.query_selector_all(".rate b")]
    assert shown == pytest.approx([60, 72, 84, 96], abs=7)
    assert page.locator(".card.spiked").count() == 0

    s.event("startle", player=2, bpm=35)
    page.wait_for_selector(".card.spiked", timeout=8000)
    spiked = [("spiked" in c.get_attribute("class")) for c in page.query_selector_all(".card")]
    assert spiked == [False, False, True, False]
    assert "up" in page.inner_text(".card.spiked .alert small")
    page.wait_for_selector(".card.spiked", state="detached", timeout=12000)


def test_works_with_fewer_players(sim, open_demo):
    page = open_demo("poker-face", sim("ecg", "--players", "2"))
    page.wait_for_function("[...document.querySelectorAll('.rate b')].every(b => Number(b.textContent) > 40)")
    assert page.locator(".card").count() == 2
