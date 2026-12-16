"""Two simulated players. The page must name the one who blinked first."""

import re


def start(sim, open_demo):
    s = sim("eog", "--players", "2")
    page = open_demo("staring-contest", s)
    page.click("#go:enabled")
    page.wait_for_selector("body[data-state=staring]")
    return s, page


def verdicts(page):
    page.wait_for_selector("body[data-state=over]")
    return [v.inner_text() for v in page.query_selector_all(".verdict")]


def test_first_blink_loses_and_the_time_is_right(sim, open_demo):
    s, page = start(sim, open_demo)
    s.event("look_left", player=0, hold=0.8)  # eye movements must not count
    s.event("look_right", player=1, hold=0.8)
    page.wait_for_timeout(2500)
    assert page.get_attribute("body", "data-state") == "staring"
    s.event("blink", player=1)
    assert verdicts(page) == ["Wins round 1", "Blinked"]
    assert [x.inner_text() for x in page.query_selector_all(".score")] == ["1", "0"]
    shown = float(re.match(r"[\d.]+", page.inner_text("#clock"))[0])
    assert 2.4 < shown < 4.5


def test_a_long_first_blink_still_loses_to_a_short_later_one(sim, open_demo):
    """The long blink starts first but is detected last."""
    s, page = start(sim, open_demo)
    page.wait_for_timeout(500)
    s.event("blink", player=0, duration=0.4, amplitude=250, delay=0.5)
    s.event("blink", player=1, duration=0.2, amplitude=250, delay=0.56)
    assert verdicts(page) == ["Blinked", "Wins round 1"]
    real = {e["player"]: e["t"] for e in s.events("blink")}
    assert real[0] < real[1]


def test_next_round(sim, open_demo):
    s, page = start(sim, open_demo)
    s.event("blink", player=0, delay=0.3)
    verdicts(page)
    page.click("#go")
    page.wait_for_selector("body[data-state=staring]")
    s.event("blink", player=1, delay=0.3)
    assert verdicts(page)[0] == "Wins round 2"
    assert page.locator("#rounds li").count() == 2


def test_one_channel_is_a_solo_game(sim, open_demo):
    """The quick start in the main README runs the simulator with one player."""
    s = sim("eog")
    page = open_demo("staring-contest", s)
    for wait, verdict in ((300, "Blinked"), (1300, "New record")):
        page.click("#go:enabled")
        page.wait_for_selector("body[data-state=staring]")
        page.wait_for_timeout(wait)
        s.event("blink")
        assert verdicts(page)[0] == verdict
    assert page.locator("#rounds li").count() == 2


def test_wrong_signal_is_refused(sim, open_demo):
    page = open_demo("staring-contest", sim("ecg"))
    page.wait_for_selector(".exg-status.bad")
    assert "needs EOG" in page.inner_text(".exg-status") and not page.is_enabled("#go")
