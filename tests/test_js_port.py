"""The JavaScript port gives the same events as the Python library."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest
from scenarios import ROUGH, record

from exgdetect import AlphaDetector, DoubleBlink, EyeDetector, HeartDetector, MuscleDetector, TensionTimer

SCRIPT = Path(__file__).parent.parent / "demos/shared/exgdetect.js"
CLASSES = {"eog": EyeDetector, "ecg": HeartDetector, "emg": MuscleDetector, "eeg": AlphaDetector}
RUN = """
const D = require(process.argv[1]);
const job = JSON.parse(require("fs").readFileSync(0, "utf8"));
const d = new D[job.name](job.fs), extra = [];
const double = new D.DoubleBlink(), timer = new D.TensionTimer({ seconds: 2 });
const out = [];
job.x.forEach((v, i) => {
  const found = d.push(v, 100 + i / job.fs);
  out.push(...found);
  for (const e of found) extra.push(...double.push(e));
  if ("tense" in d) extra.push(...timer.push(d.tense, 100 + i / job.fs));
});
console.log(JSON.stringify({ out, extra }));
"""


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node")
@pytest.mark.parametrize("mode", CLASSES)
def test_same_events(mode):
    sim, x, _ = record(mode, 7, ROUGH, 60)
    x = [round(float(v), 2) for v in x]  # what the WebSocket carries
    cls = CLASSES[mode]
    d, double, timer = cls(sim.fs), DoubleBlink(), TensionTimer(seconds=2)
    out, extra = [], []
    for i, v in enumerate(x):
        t = 100 + i / sim.fs
        found = d.push(v, t)
        out += found
        for e in found:
            extra += double.push(e)
        if hasattr(d, "tense"):
            extra += timer.push(d.tense, t)
    done = subprocess.run(["node", "-e", RUN, str(SCRIPT)], input=json.dumps({"name": cls.__name__, "fs": sim.fs, "x": x}),
                          capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr
    js = json.loads(done.stdout)
    assert out, "the scenario must produce events"
    for ours, theirs in ((out, js["out"]), (extra, js["extra"])):
        assert len(ours) == len(theirs)
        for a, b in zip(ours, theirs):
            assert a.keys() == b.keys()
            for key in a:
                assert a[key] == (pytest.approx(b[key], abs=1e-6, rel=1e-6) if isinstance(a[key], float) else b[key])
