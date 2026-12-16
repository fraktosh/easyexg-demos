#!/usr/bin/env python3
"""Run one simulator per mode and open the live plot of all four. Ctrl-C stops."""

import signal
import subprocess
import sys
import time
import webbrowser

MODES = {"ecg": (1616, 8616), "emg": (1626, 8617), "eog": (1636, 8618), "eeg": (1646, 8619)}

signal.signal(signal.SIGTERM, signal.default_int_handler)  # stop the simulators then too
processes = [subprocess.Popen([sys.executable, "-m", "exgsim.cli", "--mode", mode, "--port", str(ws),
                               "--control-port", str(http), "--no-keys"])
             for mode, (ws, http) in MODES.items()]
url = "http://localhost:8616/?sims=" + ",".join(str(http) for _, http in MODES.values())
try:
    time.sleep(3)
    if "--no-browser" not in sys.argv:
        webbrowser.open(url)
    print(f"\nAll modes: {url}\nCtrl-C stops.", flush=True)
    while all(p.poll() is None for p in processes):
        time.sleep(0.5)
    print("A simulator stopped; see the message above.", file=sys.stderr)
except KeyboardInterrupt:
    pass
finally:
    for p in processes:
        p.terminate()
    for p in processes:
        p.wait()
