"""Two simulated forearms. The player with more effort, relative to their own best, must win."""

import os
import subprocess
import sys
from types import SimpleNamespace

import pytest

import harness

BRIDGE = harness.DEMOS / "easyexg-bridge"


def begin(page, event, best=(80, 80)):
    """Measures both players. best is the force of their hardest squeeze, 0 for none."""
    page.click("#go:enabled")
    page.wait_for_selector("body[data-state=measure]")
    for player, force in enumerate(best):
        if force:
            event("clench", player=player, force=force, duration=3.5)


def wrestle(page, event, *force):
    page.wait_for_selector("body[data-state=wrestling]")
    for player, f in enumerate(force):
        event("clench_start", player=player, force=f)


def result(page):
    page.wait_for_selector("body[data-state=over]")
    return page.inner_text("h1"), [s.inner_text() for s in page.query_selector_all(".score")]


def test_more_effort_wins_and_the_next_match_needs_no_measuring(sim, open_demo):
    s = sim("emg", "--players", "2")
    page = open_demo("arm-wrestling", s)
    begin(page, s.event)
    wrestle(page, s.event, 75, 30)
    assert result(page) == ("Player 1 wins", ["1", "0"])
    for player in (0, 1):
        s.event("clench_stop", player=player)
    page.click("#go")
    assert page.get_attribute("body", "data-state") == "countdown"
    wrestle(page, s.event, 20, 75)
    assert result(page) == ("Player 2 wins", ["1", "1"])


def test_a_weak_muscle_can_beat_a_strong_one(sim, open_demo):
    """Player 2's signal is smaller all the time, but it is all that player 2 has."""
    s = sim("emg", "--players", "2")
    page = open_demo("arm-wrestling", s)
    begin(page, s.event, best=(90, 30))
    wrestle(page, s.event, 40, 30)
    assert result(page)[0] == "Player 2 wins"


def test_equal_effort_is_a_standoff(sim, open_demo):
    s = sim("emg", "--players", "2")
    page = open_demo("arm-wrestling", s)
    begin(page, s.event)
    wrestle(page, s.event, 60, 60)
    page.wait_for_timeout(4000)
    assert page.get_attribute("body", "data-state") == "wrestling"
    assert abs(float(page.get_attribute("body", "data-lead"))) < 0.4


def test_a_player_who_does_not_squeeze_is_named(sim, open_demo):
    s = sim("emg", "--players", "2")
    page = open_demo("arm-wrestling", s)
    begin(page, s.event, best=(80, 0))
    page.wait_for_selector("body[data-state=idle]")
    assert page.inner_text("h1") == "No squeeze from Player 2"
    assert page.inner_text("#go") == "Try again" and page.is_enabled("#go")


def test_one_player_or_the_wrong_signal_is_refused(sim, open_demo):
    for options, message in ((("emg",), "needs 2 players"), (("eog", "--players", "2"), "needs EMG")):
        page = open_demo("arm-wrestling", sim(*options))
        page.wait_for_selector(".exg-status.bad")
        assert message in page.inner_text(".exg-status") and not page.is_enabled("#go")


@pytest.mark.skipif(os.name == "nt", reason="needs a Unix pseudo-terminal")
def test_two_boards_on_one_esp32(open_demo):
    """Fake ESP32 with two EasyEXG boards, virtual serial port, bridge, page."""
    pytest.importorskip("serial")
    ws, http = harness.free_ports(2)
    started = []

    def run(*command):
        started.append(subprocess.Popen([sys.executable, *map(str, command)], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True))
        return started[-1].stdout.readline()

    try:
        port = run(BRIDGE / "fake_board.py", "--mode", "emg", "--adc", "esp32", "--players", 2, "--seed", 1, "--control-port", http).split()[-1]
        assert "ws://" in run(BRIDGE / "bridge.py", "--serial", port, "--mode", "emg", "--port", ws)
        board = SimpleNamespace(url=f"ws://localhost:{ws}", http=http)

        def event(kind, **params):
            harness.Sim.call(board, "/event", {"type": kind, **params})

        page = open_demo("arm-wrestling", board)
        begin(page, event)
        assert "Live signal, 1000 Hz" in page.inner_text(".exg-status")
        wrestle(page, event, 25, 75)
        assert result(page) == ("Player 2 wins", ["0", "1"])
    finally:
        for p in started:
            p.kill()
            p.wait()
            p.stdout.close()
