"""Replay real recordings (CSV, EDF, WFDB) in the same frame format."""

from __future__ import annotations

import csv
import math
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from scipy import signal

from .engine import EventLog
from .signals import MODES, UnsupportedEvent

UNIT_TO_UV = {"v": 1e6, "mv": 1e3, "uv": 1.0, "µv": 1.0, "μv": 1.0, "nv": 1e-3}
TIME_NAMES = {"t", "time", "time_s", "timestamp", "seconds", "sec", "s"}
UV_PREFIX = "raw_uv"  # EasyEXG Studio: use the raw column, not the filtered one
BEATS = set("NLRBAaJSVrFejnE/fQ?")  # WFDB annotation symbols that mark a heartbeat


class ReplayError(ValueError):
    pass


@dataclass
class Recording:
    data: np.ndarray  # (channels, samples) in µV
    fs: float
    names: list[str]
    source: str
    events: list[dict] = field(default_factory=list)  # {"n", "type", ...}


def _to_uv(unit: str, name: str) -> float:
    key = (unit or "").strip().lower()
    if key not in UNIT_TO_UV:
        raise ReplayError(f"channel '{name}' has unit '{unit}', which is not a voltage")
    return UNIT_TO_UV[key]


def _pick(names: list[str], wanted: list[str] | None) -> list[int]:
    """Turn channel names or indexes into indexes."""
    if not wanted:
        return list(range(len(names)))
    lowered = [n.strip().lower() for n in names]
    out = []
    for w in wanted:
        if w.strip().lower() in lowered:
            out.append(lowered.index(w.strip().lower()))
        elif w.isdigit() and int(w) < len(names):
            out.append(int(w))
        else:
            raise ReplayError(f"no channel '{w}'; the file has: {', '.join(names)}")
    return out


def load_csv(path: Path, channels=None, fs: float | None = None, scale: float = 1.0) -> Recording:
    with open(path, newline="", encoding="utf-8-sig", errors="replace") as fh:
        lines = [ln for ln in fh if ln.strip() and not ln.lstrip().startswith(("#", "%"))]
    if not lines:
        raise ReplayError(f"{path} is empty")
    delimiter = max(",;\t", key=lines[0].count)
    rows = list(csv.reader(lines, delimiter=delimiter) if delimiter in lines[0] else (ln.split() for ln in lines))

    def numeric(cell: str) -> float:
        try:
            return float(cell)
        except ValueError:
            return math.nan

    header = None
    if all(math.isnan(numeric(c)) for c in rows[0]):
        header, rows = [c.strip() for c in rows[0]], rows[1:]
    width = len(header or rows[0])
    table = np.array([[numeric(c) for c in r] for r in rows if len(r) == width]).T
    if table.size == 0:
        raise ReplayError(f"{path} has no numeric rows")
    names = header or [f"ch{i}" for i in range(width)]

    time_col = next((i for i, n in enumerate(names) if n.lower() in TIME_NAMES), None)
    if fs is None:
        if time_col is None:
            raise ReplayError("the file has no time column; give the sample rate with --fs")
        t = table[time_col]
        span = t[-1] - t[0]
        if not span > 0:
            raise ReplayError("the time column does not increase; give the sample rate with --fs")
        fs = (len(t) - 1) / span
        if abs(fs - round(fs)) < 0.02 * fs:
            fs = float(round(fs))
    usable = [i for i in range(width) if i != time_col and not np.isnan(table[i]).all()]
    raw = [i for i in usable if names[i].lower().startswith(UV_PREFIX)]
    usable = raw or usable
    if not usable:
        raise ReplayError(f"{path} has no signal columns")
    keep = [usable[i] for i in _pick([names[i] for i in usable], channels)]
    data = np.nan_to_num(table[keep]) * scale
    return Recording(data, fs, [names[i] for i in keep], path.name)


def load_edf(path: Path, channels=None, fs=None, scale: float = 1.0) -> Recording:
    try:
        import pyedflib
    except ImportError as exc:
        raise ReplayError("EDF replay needs: pip install 'easyexg-demos[replay]'") from exc
    with pyedflib.EdfReader(str(path)) as edf:
        names = [n.strip() for n in edf.getSignalLabels()]
        keep = _pick(names, channels)
        rate = edf.getSampleFrequency(keep[0])
        if not channels:  # default: every voltage channel that shares the first one's rate
            keep = [i for i in keep if edf.getSampleFrequency(i) == rate
                    and edf.getPhysicalDimension(i).strip().lower() in UNIT_TO_UV]
            if not keep:
                raise ReplayError("no voltage channel found; choose one with --channel")
        elif any(edf.getSampleFrequency(i) != rate for i in keep):
            raise ReplayError("the chosen channels have different sample rates")
        data = np.array([edf.readSignal(i) * _to_uv(edf.getPhysicalDimension(i), names[i]) for i in keep])
        onsets, _, texts = edf.readAnnotations()
    events = [{"n": int(round(o * rate)), "type": "annotation", "text": str(x)} for o, x in zip(onsets, texts)]
    return Recording(data * scale, float(rate), [names[i] for i in keep], path.name, events)


def load_wfdb(path: Path, channels=None, fs=None, scale: float = 1.0) -> Recording:
    try:
        import wfdb
    except ImportError as exc:
        raise ReplayError("WFDB replay needs: pip install 'easyexg-demos[replay]'") from exc
    stem = str(path.with_suffix("") if path.suffix in (".hea", ".dat", ".atr") else path)
    record = wfdb.rdrecord(stem)
    keep = _pick(list(record.sig_name), channels)
    data = np.array([np.nan_to_num(record.p_signal[:, i]) * _to_uv(record.units[i], record.sig_name[i]) for i in keep])
    events = []
    if Path(stem + ".atr").exists():
        ann = wfdb.rdann(stem, "atr")
        for n, symbol in zip(ann.sample, ann.symbol):
            kind = "r_peak" if symbol in BEATS else "annotation"
            events.append({"n": int(n), "type": kind, "symbol": symbol})
    return Recording(data * scale, float(record.fs), [record.sig_name[i] for i in keep], Path(stem).name, events)


def load(path: str | Path, channels=None, fs: float | None = None, scale: float = 1.0) -> Recording:
    path = Path(path)
    suffix = path.suffix.lower()
    if suffix in (".hea", ".dat", ".atr") or (not suffix and path.with_suffix(".hea").exists()):
        loader = load_wfdb
    elif not path.exists():
        raise ReplayError(f"file not found: {path}")
    elif suffix in (".edf", ".bdf"):
        loader = load_edf
    else:
        loader = load_csv
    return loader(path, channels, fs, scale)


def resample(rec: Recording, fs: int) -> Recording:
    if fs == rec.fs:
        return rec
    ratio = fs / rec.fs
    up_down = np.array([fs, rec.fs])
    if np.any(up_down != np.round(up_down)):
        raise ReplayError(f"cannot resample from a fractional rate ({rec.fs} Hz)")
    g = math.gcd(int(fs), int(rec.fs))
    # Pad with the edge value: resample_poly assumes zeros outside the record.
    data = signal.resample_poly(rec.data, int(fs) // g, int(rec.fs) // g, axis=1, padtype="line")
    events = [{**e, "n": int(round(e["n"] * ratio))} for e in rec.events]
    return Recording(data, float(fs), rec.names, rec.source, events)


class Replayer:
    """Same interface as Simulator, but plays a Recording. Annotations in the
    file become ground-truth events."""

    def __init__(self, rec: Recording, mode: str | None = None, loop: bool = False, start: float = 0.0):
        if mode is not None and mode not in MODES:
            raise ValueError(f"mode must be one of {', '.join(MODES)}")
        if rec.fs != round(rec.fs):
            raise ReplayError(f"sample rate {rec.fs:.3f} Hz is not an integer; use --resample")
        self.rec, self.mode, self.loop = rec, mode, loop
        self.fs = int(rec.fs)
        self.channels = self.players = rec.data.shape[0]
        self.length = rec.data.shape[1]
        self._offset = int(start * self.fs)
        if not 0 <= self._offset < self.length:
            raise ReplayError(f"--start must be inside the recording (0-{self.length / self.fs:.0f} s)")
        self._events = sorted(rec.events, key=lambda e: e["n"])
        self.n = 0
        self.t0 = time.time()
        self.log = EventLog()
        self.artifacts: dict[str, bool] = {}
        self._lock = threading.RLock()

    def time_of(self, n: int) -> float:
        return round(self.t0 + n / self.fs, 6)

    def skip_time(self, seconds: float) -> None:
        self.t0 += seconds

    def generate(self, count: int) -> np.ndarray:
        """Next block; shorter than ``count`` at the end, then empty."""
        with self._lock:
            parts = []
            while count > 0:
                pos = self.n + self._offset
                if self.loop:
                    pos %= self.length
                step = min(count, self.length - pos)
                if step <= 0:
                    break
                for e in self._events:
                    if pos <= e["n"] < pos + step:
                        n = self.n + e["n"] - pos
                        self.log.add({**e, "t": self.time_of(n), "n": n, "player": 0, "n_file": e["n"]})
                parts.append(self.rec.data[:, pos : pos + step])
                self.n += step
                count -= step
            return np.concatenate(parts, axis=1) if parts else np.empty((self.channels, 0))

    def trigger(self, kind: str, *args, **kwargs) -> None:
        raise UnsupportedEvent("events cannot be added to a replayed recording")

    def set_artifacts(self, changes: dict) -> None:
        raise UnsupportedEvent("artifacts cannot be added to a replayed recording")

    def describe(self) -> dict:
        return {"mock": True, "device": "replay", "mode": self.mode, "source": self.rec.source,
                "channel_names": self.rec.names}

    def status(self) -> dict:
        return {**self.describe(), "sample_rate": self.fs, "players": self.players, "n": self.n,
                "t": self.time_of(self.n), "artifacts": {}, "event_types": [], "state": [{}] * self.players,
                "duration": self.length / self.fs, "position": (self.n + self._offset) % self.length / self.fs}
