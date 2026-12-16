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
import http.client
import re
import shutil
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SITE = "https://physionet.org"
CONNECTIONS = 16
PIECE = 256 * 1024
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


def fetch_range(url: str, first: int, last: int, target: Path, attempts: int = 10) -> None:
    """Download bytes first..last of ``url`` into ``target``, with retries."""
    if target.exists():
        return
    headers = {"User-Agent": "python-urllib", "Range": f"bytes={first}-{last}"}
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as response:
                body = response.read()
            if response.status != 206 or len(body) != last - first + 1:
                raise OSError(f"incomplete answer from the server for {target.name}")
            part = target.with_name(target.name + ".tmp")
            part.write_bytes(body)
            part.replace(target)
            return
        except (OSError, http.client.HTTPException) as exc:
            if attempt == attempts or isinstance(exc, urllib.error.HTTPError) and exc.code < 500:
                raise
            time.sleep(min(attempt, 10))


def fetch_all(jobs: list[tuple[str, Path]]) -> None:
    """Download files in parallel pieces. Some links limit each connection, so
    many small requests are much faster. Finished pieces survive a restart."""

    def locate(job):
        request = urllib.request.Request(job[0], headers={"User-Agent": "python-urllib", "Range": "bytes=0-0"})
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.url, int(response.headers["Content-Range"].rsplit("/", 1)[1])

    with ThreadPoolExecutor(CONNECTIONS) as pool:
        pieces = {}
        for (url, target), (final_url, size) in zip(jobs, pool.map(locate, jobs)):
            folder = target.with_name(target.name + ".part")
            folder.mkdir(exist_ok=True)
            pieces[target] = [
                (folder / f"{first:012d}", pool.submit(fetch_range, final_url, first, min(first + PIECE, size) - 1,
                                                       folder / f"{first:012d}"))
                for first in range(0, size, PIECE)]
        try:
            for target, parts in pieces.items():
                for _, future in parts:
                    future.result()
                joined = target.with_name(target.name + ".part") / "joined"
                with open(joined, "wb") as out:
                    for path, _ in parts:
                        out.write(path.read_bytes())
                joined.replace(target)
                shutil.rmtree(target.with_name(target.name + ".part"))
                print(f"  got  {target.name}  {target.stat().st_size / 1e6:.1f} MB", flush=True)
        except BaseException:
            pool.shutdown(wait=False, cancel_futures=True)
            raise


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
    targets = {folder / Path(name).name: name for name in item["files"]}
    missing = [t for t in targets if not t.exists()]
    print(f"  {len(targets) - len(missing)} of {len(targets)} files already here", flush=True)
    fetch_all([(f"{SITE}/files/{item['slug']}/{targets[t]}", t) for t in missing])
    for target in targets:
        if hashlib.sha256(target.read_bytes()).hexdigest() != SHA256[f"{key}/{target.name}"]:
            target.unlink()
            raise SystemExit(f"  Stopped: checksum mismatch for {target.name}; the file was removed. Run again.")
    print(f"  {len(targets)} checksums match")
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
    except (OSError, http.client.HTTPException) as exc:
        print(f"  Download failed: {exc}. Run the command again to continue.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
