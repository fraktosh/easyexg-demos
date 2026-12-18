#!/usr/bin/env python3
"""Makes songs.js, the songs that ECGBeats starts from.

    python demos/ecgbeats/build_songs.py

Songs, years and Apple's song ids come from the iTunes Search API. Tempo and sound come from ReccoBeats
(https://reccobeats.com). Both are free and need no account. Explicit songs are left out.
It takes about 20 minutes, because Apple allows about 20 searches a minute. songs.js grows while it runs.
"""

from __future__ import annotations

import json
import re
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

PER_ARTIST = 4
FEATURES = ["tempo", "energy", "danceability", "acousticness", "valence"]
GENRES = {
    "pop": ["Michael Jackson", "Dua Lipa", "Taylor Swift", "Bruno Mars"],
    "synth-pop": ["The Weeknd", "Depeche Mode", "Pet Shop Boys", "CHVRCHES"],
    "indie pop": ["Two Door Cinema Club", "Clairo", "beabadoobee", "Foster the People"],
    "indie rock": ["Arctic Monkeys", "The Strokes", "Vampire Weekend", "The Killers"],
    "psychedelic": ["Tame Impala", "MGMT", "Pink Floyd", "Khruangbin"],
    "classic rock": ["Queen", "Led Zeppelin", "Fleetwood Mac", "The Rolling Stones"],
    "hard rock": ["AC/DC", "Foo Fighters", "Guns N' Roses", "Aerosmith"],
    "grunge": ["Nirvana", "Pearl Jam", "Soundgarden", "Alice In Chains"],
    "punk": ["Ramones", "Green Day", "The Clash", "blink-182"],
    "metal": ["Metallica", "Iron Maiden", "Black Sabbath", "Slipknot"],
    "industrial": ["Rammstein", "Nine Inch Nails", "Ministry", "KMFDM"],
    "folk": ["Bob Dylan", "Simon & Garfunkel", "Joni Mitchell", "Nick Drake"],
    "indie folk": ["Bon Iver", "Fleet Foxes", "Phoebe Bridgers", "The Lumineers"],
    "country": ["Johnny Cash", "Dolly Parton", "Chris Stapleton", "Kacey Musgraves"],
    "blues": ["B.B. King", "Muddy Waters", "Howlin' Wolf", "Etta James"],
    "jazz": ["Miles Davis", "Louis Armstrong", "Ella Fitzgerald", "Dave Brubeck"],
    "soul": ["Aretha Franklin", "Marvin Gaye", "Otis Redding", "Al Green"],
    "gospel": ["Kirk Franklin", "Mahalia Jackson", "CeCe Winans", "Tasha Cobbs Leonard"],
    "funk": ["James Brown", "Parliament", "Stevie Wonder", "Earth, Wind & Fire"],
    "disco": ["Bee Gees", "Donna Summer", "CHIC", "Gloria Gaynor"],
    "r&b": ["Beyoncé", "Frank Ocean", "SZA", "Alicia Keys"],
    "hip-hop": ["Kendrick Lamar", "Eminem", "OutKast", "A Tribe Called Quest"],
    "trap": ["Travis Scott", "Future", "Migos", "21 Savage"],
    "lo-fi": ["Nujabes", "J Dilla", "Tomppabeats", "Jinsang"],
    "house": ["Daft Punk", "Disclosure", "Frankie Knuckles", "Duke Dumont"],
    "techno": ["Underworld", "Paul Kalkbrenner", "Charlotte de Witte", "Robert Hood"],
    "edm": ["Avicii", "Calvin Harris", "Swedish House Mafia", "Zedd"],
    "drum and bass": ["Pendulum", "Chase & Status", "Sub Focus", "Goldie"],
    "dubstep": ["Skrillex", "Rusko", "Benga", "Flux Pavilion"],
    "trip-hop": ["Massive Attack", "Portishead", "Morcheeba", "Thievery Corporation"],
    "ambient": ["Brian Eno", "Aphex Twin", "Tycho", "Boards of Canada"],
    "piano": ["Ludovico Einaudi", "Ólafur Arnalds", "Max Richter", "Yiruma"],
    "reggae": ["Bob Marley & The Wailers", "Toots & The Maytals", "Jimmy Cliff", "Peter Tosh"],
    "dancehall": ["Sean Paul", "Shaggy", "Beenie Man", "Popcaan"],
    "afrobeats": ["Burna Boy", "Wizkid", "Rema", "Tems"],
    "reggaeton": ["Daddy Yankee", "Bad Bunny", "KAROL G", "J Balvin"],
    "latin pop": ["Shakira", "Luis Fonsi", "ROSALÍA", "Juanes"],
    "salsa": ["Celia Cruz", "Héctor Lavoe", "Marc Anthony", "Rubén Blades"],
    "bossa nova": ["João Gilberto", "Antônio Carlos Jobim", "Astrud Gilberto", "Sergio Mendes"],
    "bollywood": ["Arijit Singh", "Pritam", "A.R. Rahman", "Shreya Ghoshal"],
    "punjabi": ["Diljit Dosanjh", "AP Dhillon", "Panjabi MC", "Karan Aujla"],
    "k-pop": ["BTS", "BLACKPINK", "NewJeans", "TWICE"],
    "j-pop": ["YOASOBI", "Hikaru Utada", "Perfume", "Kenshi Yonezu"],
    "city pop": ["Mariya Takeuchi", "Tatsuro Yamashita", "Anri", "Miki Matsubara"],
}
# Other versions of a song often have another tempo.
VERSION = re.compile(r"\b(live|remix|mix|acoustic|instrumental|karaoke|demo|sped up|slowed|edit|version|interlude|intro|skit|medley|commentary)\b", re.I)


apple_lock, apple_next = threading.Lock(), 0.0


def apple(**query) -> list[dict]:
    """One iTunes search, at most 20 a minute."""
    global apple_next
    with apple_lock:
        time.sleep(max(0.0, apple_next - time.monotonic()))
        apple_next = time.monotonic() + 3.2
    return get("https://itunes.apple.com/search", **query)["results"]


def get(url: str, **query) -> dict:
    request = urllib.request.Request(f"{url}?{urllib.parse.urlencode(query)}", headers={"User-Agent": "ecgbeats-catalogue", "Accept": "application/json"})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(request, timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code not in (403, 429, 500, 502, 503) or attempt == 4:
                raise
            time.sleep(max(int(e.headers.get("Retry-After") or 0), 15 * (attempt + 1)))
        except (TimeoutError, urllib.error.URLError):
            if attempt == 4:
                raise
            time.sleep(5)
    raise AssertionError


def plain(text: str) -> str:
    """Lower case, no accents, no "(feat. ...)" or "- 2011 Remaster", letters and digits only."""
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    text = re.sub(r"[(\[].*?[)\]]|\s-\s.*", " ", text)
    return re.sub(r"[^a-z0-9]", "", text)


def hits(artist: str) -> list[dict]:
    """The artist's songs in Apple's order, which puts well-known ones first."""
    found, seen = [], set()
    for s in apple(term=artist, entity="song", attribute="artistTerm", limit=60, country="us", explicit="No"):
        name = plain(s["trackName"])
        if (plain(artist) in plain(s["artistName"]) and s.get("previewUrl") and s.get("trackExplicitness") != "explicit" and name and name not in seen
                and not VERSION.search(s["trackName"]) and s.get("trackTimeMillis", 0) > 90_000):
            seen.add(name)
            found.append(s)
    return found


def sounds(artist: str, wanted: list[dict]) -> dict[int, dict]:
    """Apple song id -> ReccoBeats id and features. A song must agree in title, artist and length (3 s)."""
    match = {}
    for s in wanted[:20]:
        title = re.sub(r"\s*[(\[].*?[)\]]", "", s["trackName"]) or s["trackName"]
        tracks = get("https://api.reccobeats.com/v1/track/search", searchText=title, size=50)["content"]
        same = [t for t in tracks if plain(t["trackTitle"]) == plain(s["trackName"]) and abs(t["durationMs"] - s["trackTimeMillis"]) < 3000
                and any(plain(artist) == plain(a["name"]) for a in t["artists"]) and not VERSION.search(t["trackTitle"])]
        if same:
            match[s["trackId"]] = max(same, key=lambda t: t.get("popularity") or 0)["id"]
        if len(match) >= PER_ARTIST:
            break
    if not match:
        return {}
    features = get("https://api.reccobeats.com/v1/audio-features", ids=",".join(match.values()))["content"]
    by_id = {f["id"]: f for f in features if all(f.get(k) is not None for k in FEATURES) and f["tempo"] > 30}
    return {song: by_id[track] for song, track in match.items() if track in by_id}


def crawl(genre: str, artist: str) -> list[list]:
    songs = hits(artist)
    found = sounds(artist, songs)
    print(f"{genre}: {artist}: {len(found)} of {len(songs)}", file=sys.stderr, flush=True)
    return [[s["trackId"], s["trackName"], s["artistName"], genre, int(s["releaseDate"][:4]),
             *(round(found[s["trackId"]][k], 1 if k == "tempo" else 3) for k in FEATURES), found[s["trackId"]]["id"]] for s in songs if s["trackId"] in found]


def save(rows: list[list]) -> None:
    lines = ",\n".join("  " + json.dumps(r, ensure_ascii=False) for r in {r[0]: r for r in reversed(rows)}.values())
    Path(__file__).with_name("songs.js").write_text(
        "// Made by build_songs.py. Do not edit by hand. Song data: iTunes Search API. Sound: https://reccobeats.com\n"
        f"// [Apple song id, title, artist, genre, release year, {', '.join(FEATURES)}, ReccoBeats id]\n\"use strict\";\nconst SONGS = [\n{lines}\n];\n", encoding="utf-8")


def main() -> None:
    rows, failed = [], []
    with ThreadPoolExecutor(4) as pool:
        jobs = [(artist, pool.submit(crawl, genre, artist)) for genre, artists in GENRES.items() for artist in artists]
        for artist, job in jobs:
            try:
                rows += job.result()
            except (OSError, KeyError, ValueError) as e:
                failed.append(f"{artist}: {e!r}")
                continue
            if rows:
                save(rows)
    print(f"{len(rows)} songs", *failed, sep="\n", file=sys.stderr)


if __name__ == "__main__":
    main()
