"""The synthetic signals have the properties the README promises."""

import numpy as np
import pytest
from scipy import signal

from exgsim import Simulator
from exgsim.frontend import CLIP_UV
from exgsim.signals import ECG, UnsupportedEvent, pink_noise


def sim(mode, **kw):
    kw.setdefault("seed", 1)
    kw.setdefault("artifacts", ())
    return Simulator(mode, t0=1000.0, **kw)


def events(s, kind):
    return [e for e in s.log.since() if e["type"] == kind]


def band_power(x, fs, low, high):
    f, p = signal.welch(x, fs, nperseg=min(len(x), 2 * fs))
    return np.sum(p[(f >= low) & (f <= high)])


@pytest.mark.parametrize("mode", ["ecg", "emg", "eog", "eeg"])
def test_output_does_not_depend_on_block_size(mode):
    a, b = sim(mode, players=2), sim(mode, players=2)
    whole = a.generate(3000)
    parts = np.concatenate([b.generate(n) for n in (1, 7, 992, 2000)], axis=1)
    np.testing.assert_allclose(whole, parts, atol=1e-6)


@pytest.mark.parametrize("bpm", [40, 70, 120, 180])
def test_heart_rate(bpm):
    s = sim("ecg", hr=bpm)
    s.generate(60 * s.fs)
    assert len(events(s, "r_peak")) == pytest.approx(bpm, abs=2)


def test_r_peak_events_sit_on_the_signal_peak():
    s = sim("ecg")
    x = s.generate(30 * s.fs)[0]
    for e in events(s, "r_peak"):
        window = x[max(0, e["n"] - 50) : e["n"] + 50]
        assert abs(int(np.argmax(window)) - min(50, e["n"])) <= 2
        assert e["t"] == pytest.approx(1000.0 + e["n"] / s.fs, abs=1e-5)


def test_hrv_varies_the_beats_and_can_be_switched_off():
    spread = []
    for hrv in (0.0, 1.0):
        s = sim("ecg", hrv=hrv)
        s.generate(60 * s.fs)
        spread.append(np.std([e["rr"] for e in events(s, "r_peak")]))
    assert spread[0] < 1e-3 < 0.01 < spread[1] < 0.1


def test_startle_rises_20_to_40_bpm_and_decays_in_about_20_s():
    t = np.arange(0, 30, 0.01)
    shape = np.array([ECG.startle_shape(x) for x in t])
    assert shape.max() == pytest.approx(1.0, abs=1e-3)
    assert t[shape.argmax()] < 3
    assert ECG.startle_shape(20) < 0.1
    s = sim("ecg", hr=70)
    s.generate(10 * s.fs)
    s.trigger("startle")
    s.generate(5 * s.fs)
    assert 20 <= events(s, "startle")[0]["bpm"] <= 40
    assert max(e["bpm"] for e in events(s, "r_peak")) > 85


def test_emg_force_scales_the_rms():
    levels = []
    for force in (0, 25, 50, 100):
        s = sim("emg")
        s.trigger("set_tone", force=force)
        levels.append(s.generate(10 * s.fs)[0][s.fs :].std())
    assert levels[0] < 10
    assert levels[1:] == pytest.approx([250, 500, 1000], rel=0.1)


def test_emg_energy_is_between_20_and_450_hz():
    s = sim("emg", fs=2000)
    s.trigger("set_tone", force=50)
    x = s.generate(20 * s.fs)[0]
    assert band_power(x, s.fs, 20, 450) / band_power(x, s.fs, 0, 1000) > 0.9


def test_clench_events_have_start_end_and_kind():
    s = sim("emg")
    s.trigger("clench", duration=0.3)
    s.trigger("clench", duration=3, delay=2)
    s.generate(8 * s.fs)
    ends = events(s, "clench_end")
    assert [e["kind"] for e in ends] == ["short", "sustained"]
    assert [e["duration"] for e in ends] == pytest.approx([0.3, 3.0])
    assert ends[1]["n_start"] == 2 * s.fs and ends[1]["t_start"] == pytest.approx(1002.0)


def test_blink_is_a_smooth_bump():
    for seed in range(20):
        s = sim("eog", seed=seed)
        s.generate(s.fs)
        s.trigger("blink")
        x = s.generate(s.fs)[0]
        e = events(s, "blink")[0]
        assert 100 <= e["amplitude"] <= 300 and 0.2 <= e["duration"] <= 0.4
        assert x.max() == pytest.approx(e["amplitude"], rel=0.25, abs=15)
        assert abs(x.argmax() - (e["n_peak"] - e["n"])) <= 8
        assert np.abs(np.diff(x)).max() < 0.25 * e["amplitude"]  # no single-sample spike


@pytest.mark.parametrize("kind,sign", [("look_left", -1), ("look_right", 1)])
def test_saccade_sign_and_return(kind, sign):
    s = sim("eog")
    s.generate(s.fs)
    s.trigger(kind, amplitude=200, hold=1.0)
    x = s.generate(3 * s.fs)[0]
    assert x[20:60].mean() * sign > 120
    out, back = events(s, "saccade")
    assert out["direction"] == kind[5:] and not out["returning"]
    assert back["direction"] != out["direction"] and back["returning"]
    assert back["n"] - out["n"] == s.fs


def test_a_new_look_cancels_the_pending_return():
    s = sim("eog")
    s.trigger("look_left", hold=1.0)
    s.trigger("look_right", hold=1.0, delay=0.5)
    s.generate(4 * s.fs)
    assert [(e["direction"], e["returning"]) for e in events(s, "saccade")] == [
        ("left", False), ("right", False), ("left", True)]


@pytest.mark.parametrize("ratio", [2.0, 3.0, 4.0])
def test_alpha_power_ratio(ratio):
    s = sim("eeg", alpha_ratio=ratio)
    opened = s.generate(120 * s.fs)[0]
    s.trigger("eyes_closed")
    s.generate(3 * s.fs)
    closed = s.generate(120 * s.fs)[0]
    assert band_power(closed, s.fs, 8, 13) / band_power(opened, s.fs, 8, 13) == pytest.approx(ratio, rel=0.2)


def test_background_is_one_over_f():
    x = pink_noise(250, np.random.default_rng(0)).next(250 * 300)
    f, p = signal.welch(x, 250, nperseg=1000)
    keep = (f >= 1) & (f <= 60)
    slope = np.polyfit(np.log(f[keep]), np.log(p[keep]), 1)[0]
    assert slope == pytest.approx(-1.0, abs=0.15)


def test_mains_defaults_to_50_hz_and_toggles():
    s = sim("eeg", artifacts=("mains",))
    f, p = signal.welch(s.generate(20 * s.fs)[0], s.fs, nperseg=500)
    assert f[f > 30][np.argmax(p[f > 30])] == pytest.approx(50, abs=0.5)
    s.set_artifacts({"mains": False})
    quiet = band_power(s.generate(20 * s.fs)[0], s.fs, 49, 51)
    s.set_artifacts({"mains": True})
    assert band_power(s.generate(20 * s.fs)[0], s.fs, 49, 51) > 5 * quiet


def test_wander_pop_and_motion():
    s = sim("eog")
    quiet = s.generate(60 * s.fs).std()
    s.set_artifacts({"wander": True})
    assert s.generate(60 * s.fs).std() > 2 * quiet
    s.trigger("pop", amplitude=1500)
    assert s.generate(s.fs).max() > 1200
    s = sim("emg", artifacts=("pop", "motion"), pops_per_min=30, motions_per_min=30)
    s.generate(60 * s.fs)
    assert len(events(s, "pop")) > 10 and len(events(s, "motion")) > 10


@pytest.mark.parametrize("gain,adc,vcc", [(221, "esp32", 3.3), (1048, "esp32", 3.3), (221, "arduino", 5.0), (1048, "arduino", 5.0)])
def test_clipping_at_the_documented_limit(gain, adc, vcc):
    s = sim("ecg", gain=gain, adc=adc, artifacts=("clip",))
    s.trigger("pop", amplitude=20000)
    x = s.generate(s.fs)[0]
    assert x.max() == CLIP_UV[gain, vcc]
    assert s.status()["clipped_samples"][0] > 0


def test_adc_step():
    s = sim("eeg", adc="arduino", artifacts=("adc",))
    steps = np.diff(np.unique(s.generate(5000)[0]))
    assert steps.min() == pytest.approx(5.0 / 1023 / 1048 * 1e6, rel=1e-6)


def test_players_are_independent():
    s = sim("eog", players=2)
    s.trigger("blink", player=1, amplitude=300)
    x = s.generate(s.fs)
    assert np.abs(x[0]).max() < 50 < x[1].max()
    assert [e["player"] for e in events(s, "blink")] == [1]


@pytest.mark.parametrize("call", [
    dict(kind="startle"), dict(kind="blink", player=5), dict(kind="blink", amplitude="big"),
    dict(kind="blink", colour=1), dict(kind="blink", delay=-1), dict(kind="blink", delay=1, amplitude=1e9)])
def test_bad_events_are_rejected(call):
    s = sim("eog")
    with pytest.raises(UnsupportedEvent):
        s.trigger(**call)
    assert s.log.since() == []
