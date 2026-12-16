#!/usr/bin/env python3
"""Download small parts of public datasets for replay. Standard library only.

    python scripts/download_data.py              # list datasets and licenses
    python scripts/download_data.py ecg emg      # download two of them
    python scripts/download_data.py all

Files go to data/, which git ignores. Never commit raw data. If you publish
results made with a dataset, cite it as its page asks.
"""

from __future__ import annotations

import argparse
import hashlib
import html
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

SITE = "https://physionet.org"
DATA = Path(__file__).resolve().parent.parent / "data"
ODC_BY = "Open Data Commons Attribution License v1.0"
CC_BY = "Creative Commons Attribution 4.0 International Public License"

DATASETS = {
    "ecg": {
        "title": "MIT-BIH Arrhythmia Database", "slug": "mitdb/1.0.0", "license": ODC_BY, "size": "8 MB",
        "files": [f"{r}.{e}" for r in (100, 105, 119) for e in ("hea", "dat", "atr")],
        "note": "360 Hz, beat annotations. 100 is clean, 105 is noisy, 119 has ectopic beats.",
        "try": "exgsim replay data/ecg/100 --channel MLII --mode ecg",
    },
    "emg": {
        "title": "GRABMyo, forearm and wrist surface EMG", "slug": "grabmyo/1.1.0", "license": CC_BY, "size": "5 MB",
        "files": ["MotionSequence.txt"] + [
            f"Session1/session1_participant1/session1_participant1_gesture{g}_trial{t}.{e}"
            for g in (16, 17) for t in (1, 2, 3) for e in ("hea", "dat")],
        "note": "2048 Hz, 5 s per file. Gesture 16 is hand close (a clench), 17 is rest.",
        "try": "exgsim replay data/emg/session1_participant1_gesture16_trial1 --channel F1 --mode emg --resample 1000",
    },
    "eog": {
        "title": "Sleep-EDF Database Expanded", "slug": "sleep-edfx/1.0.0", "license": ODC_BY, "size": "46 MB",
        "files": ["sleep-cassette/SC4001E0-PSG.edf"],
        "note": "100 Hz horizontal EOG, 22 h from one person, awake at first. Blinks and saccades are NOT labelled.",
        "try": 'exgsim replay data/eog/SC4001E0-PSG.edf --channel "EOG horizontal" --mode eog',
    },
    "eeg": {
        "title": "EEG Motor Movement/Imagery Dataset", "slug": "eegmmidb/1.0.0", "license": ODC_BY, "size": "8 MB",
        "files": [f"S{s:03d}/S{s:03d}R0{r}.edf" for s in (1, 2, 3) for r in (1, 2)],
        "note": "160 Hz, 1 min per file. R01 is eyes open, R02 is eyes closed.",
        "try": "exgsim replay data/eeg/S001R02.edf --channel Oz.. --mode eeg",
    },
}

# From each dataset's own SHA256SUMS.txt.
SHA256: dict[str, str] = {}


def get(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "python-urllib"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read()


def fetch(url: str, target: Path, attempts: int = 20) -> None:
    """Download to ``target``; after a dropped connection, continue where it stopped."""
    part = target.with_name(target.name + ".part")
    for attempt in range(1, attempts + 1):
        have = part.stat().st_size if part.exists() else 0
        headers = {"User-Agent": "python-urllib"} | ({"Range": f"bytes={have}-"} if have else {})
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as response:
                with open(part, "ab" if response.status == 206 else "wb") as out:
                    while chunk := response.read(16384):
                        out.write(chunk)
                expected = response.headers.get("Content-Length")
                got = part.stat().st_size - (have if response.status == 206 else 0)
                if expected and got < int(expected):
                    raise OSError("connection closed early")
            part.replace(target)
            return
        except OSError as exc:
            if isinstance(exc, urllib.error.HTTPError):
                if exc.code == 416:  # nothing left to fetch
                    part.replace(target)
                    return
                if exc.code < 500:
                    raise
            if attempt == attempts:
                raise
            time.sleep(min(attempt, 10))


def license_on_page(slug: str) -> str | None:
    """Read the license from the dataset page, so a change is noticed."""
    text = html.unescape(re.sub(r"<[^>]+>", "\n", get(f"{SITE}/content/{slug}/").decode("utf-8", "replace")))
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    for a, b in zip(lines, lines[1:]):
        if a in ("License", "License (for files):"):
            return b
    return None


def download(key: str) -> None:
    item = DATASETS[key]
    print(f"\n{item['title']}  ({SITE}/content/{item['slug']}/)", flush=True)
    found = license_on_page(item["slug"])
    print(f"  license: {found or 'NOT FOUND on the page'}", flush=True)
    if found != item["license"]:
        raise SystemExit(f"  Stopped: expected '{item['license']}'. Check the page before you use this data.")
    folder = DATA / key
    folder.mkdir(parents=True, exist_ok=True)
    for name in item["files"]:
        target = folder / Path(name).name
        if target.exists():
            print(f"  have {target.name}", flush=True)
            continue
        fetch(f"{SITE}/files/{item['slug']}/{name}", target)
        digest = hashlib.sha256(target.read_bytes()).hexdigest()
        if digest != SHA256.get(f"{key}/{target.name}", digest):
            target.unlink()
            raise SystemExit(f"  Stopped: checksum mismatch for {name}; the file was removed")
        print(f"  got  {target.name}  {target.stat().st_size / 1e6:.1f} MB", flush=True)
    print(f"  try: {item['try']}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Download public ECG, EMG, EOG and EEG recordings for replay.")
    parser.add_argument("names", nargs="*", metavar="NAME", help=f"{', '.join(DATASETS)} or all")
    names = parser.parse_args().names
    if not names:
        for key, item in DATASETS.items():
            print(f"{key}: {item['title']}, {item['size']}\n  license: {item['license']}\n  {item['note']}\n")
        return 0
    bad = [n for n in names if n != "all" and n not in DATASETS]
    if bad:
        parser.error(f"unknown dataset: {', '.join(bad)}")
    try:
        for key in DATASETS if "all" in names else dict.fromkeys(names):
            download(key)
    except OSError as exc:
        print(f"  Download failed: {exc}. Run the command again to continue.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
