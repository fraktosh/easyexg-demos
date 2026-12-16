"""CSV, EDF and WFDB files come back as the same microvolts."""

import numpy as np
import pytest

from exgsim.replay import Recording, Replayer, ReplayError, load, resample

FS = 250
WAVE = np.round(100 * np.sin(2 * np.pi * 3 * np.arange(FS * 4) / FS), 2)


def write_csv(path, header, columns, sep=","):
    rows = [sep.join(header)] if header else []
    rows += [sep.join(f"{v:.6f}" for v in r) for r in zip(*columns)]
    path.write_text("\n".join(rows))
    return path


def test_pieeg_recorder_csv(tmp_path):
    t = 1.7e9 + np.arange(len(WAVE)) / FS
    rec = load(write_csv(tmp_path / "a.csv", ["timestamp", "ch1", "ch2"], [t, WAVE, -WAVE]))
    assert rec.fs == FS and rec.names == ["ch1", "ch2"]
    np.testing.assert_allclose(rec.data, [WAVE, -WAVE], atol=1e-3)


def test_easyexg_studio_csv_uses_the_raw_column(tmp_path):
    t = np.arange(len(WAVE)) / FS
    path = write_csv(tmp_path / "a.csv", ["time_s", "raw_uV", "filtered_uV", "gain"], [t, WAVE, 0 * WAVE, 0 * WAVE + 221])
    rec = load(path)
    assert rec.names == ["raw_uV"]
    np.testing.assert_allclose(rec.data[0], WAVE, atol=1e-3)


def test_headerless_text_needs_a_rate(tmp_path):
    path = write_csv(tmp_path / "a.txt", None, [WAVE / 1000], " ")
    with pytest.raises(ReplayError, match="--fs"):
        load(path)
    np.testing.assert_allclose(load(path, fs=FS, scale=1000).data[0], WAVE, atol=1e-2)


def test_edf(tmp_path):
    edf = pytest.importorskip("pyedflib")
    path = tmp_path / "a.edf"
    with edf.EdfWriter(str(path), 1) as w:
        w.setSignalHeader(0, dict(label="EOG", dimension="mV", sample_frequency=FS, physical_max=1.0, physical_min=-1.0,
                                  digital_max=32767, digital_min=-32768, transducer="", prefilter=""))
        w.writeSamples([WAVE / 1000])
        w.writeAnnotation(1.0, -1, "T0")
    rec = load(path)
    assert rec.fs == FS and rec.names == ["EOG"]
    np.testing.assert_allclose(rec.data[0], WAVE, atol=0.1)
    assert rec.events[0]["n"] == FS and rec.events[0]["text"] == "T0"


def test_wfdb_beats_become_r_peaks(tmp_path):
    wfdb = pytest.importorskip("wfdb")
    wfdb.wrsamp("rec", fs=FS, units=["mV"], sig_name=["MLII"], p_signal=WAVE[:, None] / 1000, fmt=["16"], write_dir=str(tmp_path))
    wfdb.wrann("rec", "atr", np.array([100, 300, 400]), np.array(["N", "+", "V"]), write_dir=str(tmp_path))
    rec = load(tmp_path / "rec")
    np.testing.assert_allclose(rec.data[0], WAVE, atol=0.1)
    assert [(e["n"], e["type"]) for e in rec.events] == [(100, "r_peak"), (300, "annotation"), (400, "r_peak")]


def test_replayer_ends_or_loops():
    rec = Recording(np.arange(10.0)[None], 250, ["x"], "f", [{"n": 4, "type": "r_peak"}])
    once = Replayer(rec)
    assert once.generate(7).shape == (1, 7) and once.generate(7).shape == (1, 3) and once.generate(7).shape == (1, 0)
    loop = Replayer(rec, loop=True, start=2 / 250)
    np.testing.assert_array_equal(loop.generate(12)[0], [2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2, 3])
    loop.generate(5)
    assert [e["n"] for e in loop.log.since()] == [2, 12]


def test_resample_keeps_time_and_level():
    rec = resample(Recording(WAVE[None] + 500, FS, ["x"], "f", [{"n": 250, "type": "r_peak"}]), 500)
    assert rec.data.shape[1] == 2 * len(WAVE) and rec.events[0]["n"] == 500
    assert np.abs(rec.data[0][::2] - WAVE - 500).max() < 5


def test_bad_channel_and_missing_file(tmp_path):
    with pytest.raises(ReplayError, match="file not found"):
        load(tmp_path / "none.csv")
    path = write_csv(tmp_path / "a.csv", ["t", "x"], [np.arange(len(WAVE)) / FS, WAVE])
    with pytest.raises(ReplayError, match="no channel"):
        load(path, ["y"])
