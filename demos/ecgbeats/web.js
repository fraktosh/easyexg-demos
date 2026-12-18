// ECGBeats's map and song choices. No browser or network needed.
"use strict";
const GenreWeb = (() => {
  const WEIGHTS = {
    heart: .35,  // tempo against the pulse
    taste: .35,  // this listener's votes on similar sounds
    genre: .20,  // where they started and which genres they liked
    crowd: .10,  // votes here on this genre
  };
  const sound = ["energy", "danceability", "acousticness", "valence"];
  const mean = values => values.reduce((sum, x) => sum + x, 0) / values.length;
  const named = s => typeof s === "string" && s.trim().length > 0;

  function song(row) {
    if (!Array.isArray(row) || row.length !== 11) return null;
    const [id, title, artist, genre, year, tempo, energy, danceability, acousticness, valence, seed] = row;
    if (!Number.isSafeInteger(id) || id <= 0 || ![title, artist, genre, seed].every(named)
        || !Number.isInteger(year) || year < 1 || !Number.isFinite(tempo) || tempo <= 0
        || !row.slice(6, 10).every(x => Number.isFinite(x) && x >= 0 && x <= 1)) return null;
    return { id, title, artist, genre, year, tempo, energy, danceability, acousticness, valence, seed };
  }

  function catalogue(songs) {
    const groups = new Map(), spread = {};
    for (const s of songs) {
      if (!groups.has(s.genre)) groups.set(s.genre, []);
      groups.get(s.genre).push(s);
    }
    const names = [...groups.keys()].sort(), centres = new Map(names.map(g => [g, {}]));
    for (const k of sound) {
      const avg = mean(songs.map(s => s[k]));
      spread[k] = Math.sqrt(mean(songs.map(s => (s[k] - avg) ** 2))) || 1;
      for (const [g, rows] of groups) centres.get(g)[k] = mean(rows.map(s => s[k]));
    }
    const gap = (a, b) => Math.hypot(...sound.map(k => (a[k] - b[k]) / spread[k]));
    function nearest(point, hidden) {
      const d = g => gap(point, centres.get(g));
      return names.filter(g => hidden.has(g)).sort((a, b) => d(a) - d(b));
    }
    function ranks(value) {
      const sorted = [...names].sort((a, b) => value(centres.get(a)) - value(centres.get(b)));
      return new Map(sorted.map((g, i) => [g, names.length === 1 ? .5 : i / (names.length - 1)]));
    }
    const x = ranks(c => c.danceability), y = ranks(c => c.acousticness - c.energy);
    return { songs, names, centres, gap, nearest, x, y };
  }

  // Start with pop, then fill the biggest gaps between familiar names.
  function starters({ names, x, y }) {
    const familiar = ["pop", "hip-hop", "jazz", "metal", "classic rock", "folk", "piano", "country", "disco",
      "house", "funk", "ambient", "reggae", "bollywood", "k-pop", "r&b", "punk", "blues", "techno"];
    const pool = familiar.filter(g => x.has(g)), chosen = new Set();
    if (pool.length < 8) pool.push(...names.filter(g => !pool.includes(g)));
    const space = g => Math.min(...[...chosen].map(h => Math.hypot(x.get(g) - x.get(h), y.get(g) - y.get(h))));
    while (pool.length && chosen.size < 8) {
      if (chosen.size) pool.sort((a, b) => space(b) - space(a));
      chosen.add(pool.shift());
    }
    return chosen;
  }

  // Try the ranked position first, then the closest free space beside an earlier word.
  function layout(web, boxes, width, height) {
    const placed = new Map();
    for (const { name, w, h } of boxes) {
      const px = Math.round((web.x.get(name) ?? .5) * (width - w)), py = (web.y.get(name) ?? .5) * (height - h);
      let best = Infinity, spot;
      const others = [...placed.values()].sort((a, b) => a.left - b.left);
      function tryRow(top) {
        if (top < 0 || top + h > height || (top - py) ** 2 >= best) return;
        let start = 0;
        function fit(end) {
          if (end - start < w) return;
          const left = Math.max(start, Math.min(px, end - w)), d = (top - py) ** 2 + (left - px) ** 2;
          if (d < best) { best = d; spot = { left, top, w, h, x: left + w / 2, y: top + h / 2 }; }
        }
        for (const b of others) if (b.top < top + h && b.top + b.h > top) {
          fit(b.left);
          start = Math.max(start, b.left + b.w);
        }
        fit(width);
      }
      if (h <= 32 && boxes.length > 30) {
        // On a full phone map, align small words so we don't lose space between rows.
        for (let y = 0; y <= height - h; y += h) tryRow(y);
      } else {
        tryRow(Math.round(py));
        for (const b of others) { tryRow(b.top - h); tryRow(b.top + b.h); }
      }
      if (!spot) return null;
      placed.set(name, spot);
    }
    return placed;
  }

  // Distance in octaves. Half, one or two beats per heartbeat all fit.
  function distance(tempo, hr) {
    return Math.min(...[.5, 1, 2].map(beats => Math.abs(Math.log2(tempo / (hr * beats)))));
  }

  function score(web, s, { hr, genre, history, crowd }) {
    const like = (a, b) => Math.exp(-(web.gap(a, b) ** 2) / 8);
    const heart = hr === null ? 0 : Math.exp(-6 * distance(s.tempo, hr));
    const taste = history.length ? mean(history.map(v => v.liked ? like(s, v.song) : 1 - like(s, v.song))) : .5;
    const base = web.centres.has(genre) ? like(web.centres.get(genre), web.centres.get(s.genre)) : .5;
    const here = history.filter(v => v.song.genre === s.genre);
    const local = (base + here.filter(v => v.liked).length) / (1 + here.length);
    const votes = crowd.filter(v => v.genre === s.genre);
    const parts = { heart, taste, genre: local, crowd: (votes.filter(v => v.liked).length + 1) / (votes.length + 2) };
    const total = Object.keys(WEIGHTS).reduce((sum, k) => sum + WEIGHTS[k] * parts[k], 0);
    return { ...parts, total };
  }

  function pick(web, listener, random = Math.random) {
    const { genre, history, heard } = listener, last = history.at(-1);
    let pool = web.songs.filter(s => !heard.has(s.id) && (last || !genre || s.genre === genre))
      .map(song => ({ song, tie: random(), ...score(web, song, listener) }));
    if (!pool.length) return null;
    if (last) {
      const other = pool.filter(p => plain(p.song.artist) !== plain(last.song.artist));
      if (other.length) pool = other;
      if (!last.liked) {
        const away = p => web.gap(last.song, p.song);
        pool.sort((a, b) => away(b) - away(a));
        pool = pool.slice(0, Math.ceil(pool.length / 2));
      }
    }
    // A first blind surprise can be a tie across the entire catalogue.
    const top = pool.sort((a, b) => b.total - a.total || a.tie - b.tie).slice(0, 5);
    let draw = random() * top.reduce((sum, p) => sum + p.total, 0);
    return top.find(p => (draw -= p.total) <= 0);
  }

  function plain(s) {
    return named(s) ? s.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")
      .replace(/[(\[]feat\..*?[)\]]|\s-\s(?:\d+ )?remaster.*$/g, "").replace(/[^\p{L}\p{N}]/gu, "") : "";
  }

  function safeClip(r) {
    try {
      const store = new URL(r.trackViewUrl), clip = new URL(r.previewUrl);
      return r.trackExplicitness !== "explicit" && store.protocol === "https:" && clip.protocol === "https:"
        && /(^|\.)apple\.com$/.test(store.hostname) && /\.(itunes\.apple|mzstatic)\.com$/.test(clip.hostname);
    } catch { return false; }
  }

  function match(track, f, results, web) {
    const title = plain(track.trackTitle);
    const r = results.find(r => safeClip(r) && title && plain(r.trackName) === title && plain(r.artistName)
      && track.artists.some(a => plain(a.name) === plain(r.artistName))
      && track.durationMs > 0 && r.trackTimeMillis > 0 && Math.abs(track.durationMs - r.trackTimeMillis) <= 3000);
    if (!r || !named(r.primaryGenreName) || !named(r.releaseDate)) return null;
    const raw = r.primaryGenreName.trim().toLowerCase();
    const aliases = new Map([["hip-hop/rap", "hip-hop"], ["r&b/soul", "r&b"], ["drum & bass", "drum and bass"]]);
    let genre = aliases.get(raw) || web.names.find(g => plain(g) === plain(raw)) || raw;
    if (["alternative", "worldwide"].includes(raw)) genre = web.nearest(f, new Set(web.names))[0];
    const row = [r.trackId, r.trackName, r.artistName, genre, Number(r.releaseDate.slice(0, 4)), f.tempo, ...sound.map(k => f[k]), track.id];
    return song(row) ? row : null;
  }

  return { song, catalogue, starters, layout, distance, score, pick, safeClip, match };
})();
