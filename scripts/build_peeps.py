#!/usr/bin/env python3
"""Writes demos/shared/peeps.js: the Open Peeps parts that the demos use.

    curl -L https://codeload.github.com/CeamKrier/react-peeps/tar.gz/refs/heads/master | tar xz -C /tmp
    python scripts/build_peeps.py /tmp/react-peeps-master

To use another hairstyle, face or body, add its file name to PARTS and run this again. The source files are read as
text; nothing in them is executed.
"""

import json
import re
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "demos/shared/peeps.js"
PARTS = {
    "body": ("pose", "bust/BlazerBlackTee bust/Hoodie bust/Paper bust/PointingUp bust/PoloSweater bust/Shirt bust/Turtleneck "
             "sitting/CrossedLegs standing/PointingFingerBW"),
    "hair": ("hair", "Afro BantuKnots Bun FlatTop HatHip Hijab LongCurly Medium MediumBangsFilled Pomp Short ShortCurly ShortMessy Twists"),
    "face": ("face", "Angry Awe Blank Calm Concerned ConcernedFear Driven EyesClosed Fear Hectic LoveGrin Rage Serious Smile SmileBig "
             "SmileTeeth Solemn Suspicious Tired VeryAngry"),
    "beard": ("facialHair", "FullMedium Handlebars"),
    "accessory": ("accessories", "GlassRoundThick SunglassWayfarer"),
}
PATH = re.compile(r"<path((?:[^>{]|\{[^}]*\})*?)/>")


def convert(file: Path) -> list[list[str]]:
    """[[colour, x, y, path data], ...]; colour "ink" or "paper" is chosen on the page."""
    source, out = file.read_text(), []
    groups = re.findall(r"<g\s+transform='translate\(([-\d.]+) ([-\d.]+)\)'", source)  # around the whole drawing
    dx, dy = (sum(float(g[i]) for g in groups) for i in (0, 1))
    for attributes in PATH.findall(source):
        path = re.search(r"\bd='([^']+)'", attributes)[1]
        move = re.search(r"translate\(([-\d.]+) ([-\d.]+)\)", attributes)
        fill = re.search(r"fill=(?:'([^']+)'|\{\s*(\w+))", attributes)
        colour = fill[1] or {"strokeColor": "ink", "backgroundColor": "paper"}[fill[2]]
        path = re.sub(r"-?\d*\.\d+", lambda m: f"{round(float(m[0]), 1) + 0.0:g}", re.sub(r"\s+", " ", path))
        out.append([colour, round(dx + float(move[1] if move else 0)), round(dy + float(move[2] if move else 0)), path])
    return out


def main() -> None:
    root = Path(sys.argv[1]) / "src/peeps"
    art = {kind: {name.split("/")[-1]: convert(root / folder / f"{name}.tsx") for name in names.split()} for kind, (folder, names) in PARTS.items()}
    code = OUT.read_text()
    start, end = code.index("const ART = ") + len("const ART = "), code.index(";\n  // end of art")
    OUT.write_text(code[:start] + json.dumps(art, separators=(",", ":")) + code[end:])
    print(f"{OUT.name}: {OUT.stat().st_size / 1000:.0f} kB")


if __name__ == "__main__":
    main()
