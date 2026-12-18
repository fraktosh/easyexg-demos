"""ECGBeats in Chrome. Only the local ECG simulator is real."""
import io
import json
import wave
from urllib.parse import parse_qs, urlparse

import pytest

import harness

CLIP = "https://audio-ssl.itunes.apple.com/clip.wav"
STORE = "https://music.apple.com/us/song/"
GENRES = """pop|synth-pop|indie pop|indie rock|psychedelic|classic rock|hard rock|grunge|punk|metal|industrial|folk|indie folk|country|blues|jazz|soul|gospel|funk|disco|r&b|hip-hop|trap|lo-fi|house|techno|edm|drum and bass|dubstep|trip-hop|ambient|piano|reggae|dancehall|afrobeats|reggaeton|latin pop|salsa|bossa nova|bollywood|punjabi|k-pop|j-pop|city pop""".split("|")


def catalogue():
    # The real catalogue may still be growing. Give the map all 44 genres on every run.
    return [[i + 1, f"Title {i}", f"Artist {i}", g, 2010, 60 + i * 3,
             i / 44, i * 17 % 44 / 44, 1 - i / 44, i * 5 % 44 / 44, f"id-{i}"]
            for i, g in enumerate(GENRES)]


def silence():
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(8000)
        w.writeframes(bytes(2 * 8000 * 20))
    return out.getvalue()


def fake_apple(page, gone=False):
    asked, searches = [], []

    def apple(route):
        url = urlparse(route.request.url)
        query = parse_qs(url.query)
        if url.path == "/lookup":
            song = int(query["id"][0])
            asked.append(song)
            results = [] if gone else [dict(previewUrl=CLIP, trackViewUrl=STORE + str(song))]
        else:
            assert query["explicit"] == ["No"] and query["limit"] == ["5"] and query["entity"] == ["song"]
            term = query["term"][0]
            searches.append(term)
            i = int(term.split()[1])
            track = dict(trackId=1000 + i, trackName=f"Café {i}", artistName="Duet", trackTimeMillis=200000,
                         primaryGenreName="Tamil", releaseDate="2020-01-01", trackViewUrl=STORE + str(i),
                         previewUrl=CLIP, artworkUrl100="https://example.com/art")
            track.update([{}, dict(trackName="Different"), dict(artistName="Else"), dict(trackTimeMillis=203001),
                          dict(trackExplicitness="explicit"), dict(primaryGenreName="Hip-Hop/Rap")][i])
            results = [track]
        route.fulfill(content_type="text/javascript", body=f"{query['callback'][0]}({json.dumps({'results': results})})")

    page.route("https://itunes.apple.com/**", apple)
    page.route(CLIP, lambda r: r.fulfill(content_type="audio/wav", body=silence()))
    page.route("https://toolbox.marketingtools.apple.com/**", lambda r: r.fulfill(
        content_type="image/svg+xml", body="<svg xmlns='http://www.w3.org/2000/svg' width='125' height='40'/>"))
    return asked, searches


def fake_recco(page, down=False):
    seeds = []

    def recco(route):
        url = urlparse(route.request.url)
        query = parse_qs(url.query)
        if url.path.endswith("/recommendation"):
            seeds.append(query["seeds"][0])
            assert query["size"] == ["20"]
            tracks = [dict(id=f"new-{i}", trackTitle=f"Cafe {i}", artists=[dict(name="Duet")], durationMs=200000)
                      for i in range(20)]
        else:
            assert url.path.endswith("/audio-features")
            tracks = [dict(id=i, tempo=90, energy=.5, danceability=.4, acousticness=.3, valence=.2)
                      for i in reversed(query["ids"][0].split(","))]
        route.fulfill(status=503 if down else 200, json={"content": tracks}, headers={"Access-Control-Allow-Origin": "*"})

    page.route("https://api.reccobeats.com/**", recco)
    return seeds


@pytest.fixture
def demo(browser, sim):
    pages, errors = [], []

    def open_page(*, down=False, gone=False, real_rows=False, **query):
        source = sim("ecg", "--hr", "72")
        page = browser.new_page(viewport={"width": 1280, "height": 720}, reduced_motion="reduce")
        pages.append(page)
        page.set_default_timeout(15000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/*", lambda r: r.continue_() if urlparse(r.request.url).scheme == "file" else r.abort())
        asked, searches = fake_apple(page, gone)
        seeds = fake_recco(page, down)
        url = harness.page_url("ecgbeats", source, read=3, **query)
        if not real_rows:
            page.route("**/songs.js", lambda r: r.fulfill(
                content_type="text/javascript", body=f"const SONGS = {json.dumps(catalogue())};"))
        page.goto(url)
        page.wait_for_selector("#go:enabled")
        return page, source, asked, searches, seeds

    yield open_page
    for page in pages:
        page.close()
    assert not errors


def saved(page):
    return page.evaluate("allVotes()")


# In one step, because the map can redraw at any time and replace the buttons.
BOXES = """() => [...document.querySelectorAll("#words button")].map(n => {
  const {left, right, top, bottom} = n.getBoundingClientRect();
  return [left, right, top, bottom, n.textContent];
})"""


def positions(page):
    boxes = page.evaluate(BOXES)
    for i, (l, r, t, b, name) in enumerate(boxes):
        assert 0 <= l < r <= page.viewport_size["width"] and 0 <= t < b <= page.viewport_size["height"], name
        for x, y, u, v, other in boxes[:i]:
            assert r <= x or y <= l or b <= u or v <= t, (name, other)
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth")
    return boxes


@pytest.mark.parametrize("width,height", [(1280, 720), (390, 844)])
def test_map(demo, width, height):
    page, *_ = demo()
    page.set_viewport_size(dict(width=width, height=height))
    page.reload()
    page.wait_for_selector("#go:enabled")
    first = positions(page)
    assert len(first) == 8 and page.locator("#words i").count() == 36
    # The map follows the window a moment later, and comes back to the same place.
    same = f"old => JSON.stringify(({BOXES})()) === JSON.stringify(old)"
    page.set_viewport_size(dict(width=1000, height=800))
    page.wait_for_function(f"old => !({same})(old)", arg=first)
    page.set_viewport_size(dict(width=width, height=height))
    page.wait_for_function(same, arg=first)
    page.reload()
    page.wait_for_selector("#go:enabled")
    assert positions(page) == first
    page.evaluate("starters.clear(); web.names.forEach(g => starters.add(g)); drawMap()")
    assert len(positions(page)) == 44


def test_like_grows_the_web_and_finds_songs(demo):
    page, _, asked, searches, seeds = demo(random=0)
    expected = page.evaluate("""() => web.names.filter(g => !visible().has(g)).sort((a,b) => {
      const d = g => web.gap(web.centres.get("pop"), web.centres.get(g)); return d(a)-d(b);
    }).slice(0,3)""")
    button = page.get_by_role("button", name="pop", exact=True)
    button.focus()
    button.press("Enter")
    page.wait_for_selector("#yes:enabled")
    assert asked == [1] and page.get_attribute("#store", "href") == STORE + "1"
    assert page.inner_text("#words .current") == "pop"
    page.click("#yes")
    page.evaluate("searches")
    assert seeds == ["id-0"] and len(searches) == 6
    assert page.evaluate("links.slice(0,3)") == [["pop", g] for g in expected]
    assert page.locator("#threads path").count() == 4
    assert set(expected + ["tamil"]) <= set(page.locator("#words button").all_text_contents())
    assert "2 new songs" in page.inner_text("#found") and "tamil" in page.inner_text("#found")
    rows = page.evaluate("load(FOUND)")
    assert [(r[0], r[3]) for r in rows] == [(1000, "tamil"), (1005, "hip-hop")]
    assert all(len(r) == 11 for r in rows) and "https" not in json.dumps(rows)
    positions(page)
    page.reload()
    page.wait_for_selector("#go:enabled")
    assert page.evaluate("found") == rows
    assert page.locator("#threads path").count() == 4
    page.get_by_role("button", name="tamil").click()
    page.wait_for_selector("#yes:enabled")
    assert asked[-1] == 1000


def test_score_and_choice(demo):
    page, *_ = demo()
    assert page.evaluate("[35,70,140,105].map(t => GenreWeb.distance(t,70))") == pytest.approx([0, 0, 0, .415], abs=.001)
    scores = page.evaluate("""() => {
      const [a,b] = web.songs, far = web.songs.at(-1);
      const score = (s, liked, crowd=[]) => GenreWeb.score(web, s, {hr:60, genre:"pop", crowd,
        history: liked === null ? [] : [{song:a, liked}]});
      return [score(a,null), score(b,null), score(b,true), score(far,true), score(b,false), score(far,false),
        score(a,false), score(a,null,[{genre:"pop", liked:true}]), score(a,null,[{genre:"pop", liked:false}])];
    }""")
    a, b, near_like, far_like, near_no, far_no, rejected, popular, unpopular = scores
    assert a["heart"] == a["genre"] == 1 and b["heart"] < 1 and b["genre"] < 1
    assert a["taste"] == a["crowd"] == .5
    assert near_like["taste"] > far_like["taste"] and near_no["taste"] < far_no["taste"]
    assert rejected["genre"] < a["genre"]
    assert popular["crowd"] == pytest.approx(2 / 3) and unpopular["crowd"] == pytest.approx(1 / 3)
    assert popular["total"] > a["total"] > unpopular["total"]
    assert page.evaluate("""() => {
      const last = web.songs[0], opts = {hr:null, genre:null, history:[], heard:new Set(), crowd:[]};
      const pick = n => GenreWeb.pick(web, opts, () => n)?.song;
      if (pick(0).id === pick(.99).id) return false;
      opts.history.push({song:last, liked:false}); opts.heard.add(last.id);
      const gaps = web.songs.slice(1).map(s => web.gap(last,s)).sort((a,b) => a-b);
      web.songs.at(-1).artist = last.artist;
      for (let n=0; n<1; n+=.01) if (web.gap(last,pick(n)) < gaps[21] || pick(n).artist === last.artist) return false;
      opts.heard = new Set(web.songs.map(s => s.id));
      return !pick(0);
    }""")


def test_dislike_and_match_when_recco_is_down(demo):
    page, source, asked, _, seeds = demo(down=True, random=0)
    page.get_by_role("button", name="pop", exact=True).click()
    page.wait_for_selector("#yes:enabled")
    source.event("set_hr", bpm=110)
    page.wait_for_function("Number(document.getElementById('rate').textContent) > 100")
    page.click("#no")
    assert "bpm" in page.inner_text("#reading-text")
    page.click("#yes:enabled")
    page.evaluate("searches")
    assert seeds and page.inner_text("#verdict") == "A match after 2 songs"
    assert page.evaluate("!audio.paused")
    first, second = saved(page)
    assert [first["liked"], second["liked"]] == [False, True] and asked[0] != asked[1]
    assert first["visit"] == second["visit"] and [first["try"], second["try"]] == [1, 2]
    assert first["heart_rate"] == pytest.approx(72, abs=6) and second["heart_rate"] > first["heart_rate"] + 8
    assert all(v["picked_by"] == "heart" and v["simulated"] for v in (first, second))
    page.click("#after [data-open=results]")
    assert page.evaluate("audio.paused")
    assert "2\nvotes" in page.inner_text("#results") and "1 of 2" in page.inner_text("#results")
    assert "Too early to say" in page.inner_text("#answer")
    page.click("text=Back")
    page.click("#go")
    page.wait_for_selector("#yes:enabled")


def test_blind_ignores_heart_and_waits_for_playback(demo):
    page, _, asked, *_ = demo(random=1)
    page.set_viewport_size({"width": 390, "height": 844})
    page.evaluate("""() => {
      Math.random = () => .25;
      audio.play = () => Promise.reject(new DOMException('', 'NotAllowedError'));
    }""")
    page.click("#go")
    page.wait_for_selector("#song:not([hidden])")
    positions(page)
    assert "heart" not in page.inner_text("#song").lower()
    assert page.is_disabled("#yes") and page.is_disabled("#no")
    page.evaluate("vote(true)")
    assert not saved(page)
    page.evaluate("async () => { show('setup'); start(null); await suggest(150); }")
    assert page.evaluate("offer.hr") == 150 and len(asked) == 2 and asked[0] == asked[1]
    page.evaluate("delete audio.play")
    page.click("#play")
    page.click("#yes:enabled")
    assert "skipped your heartbeat" in page.inner_text("#song-text")
    assert saved(page)[0]["picked_by"] == "no heart"
    page.evaluate("searches")


def test_missing_clips_and_url_checks(demo):
    page, _, asked, *_ = demo(gone=True, real_rows=True)
    page.click("#go")
    page.wait_for_function("document.getElementById('reading-text').textContent.includes('available')")
    assert len(set(asked)) == min(3, page.evaluate("base.length")) and saved(page) == []
    assert page.evaluate("""() => {
      const test = (previewUrl, trackViewUrl="https://music.apple.com/") => GenreWeb.safeClip({previewUrl,trackViewUrl});
      return [test("https://a.mzstatic.com/song"), test("http://a.itunes.apple.com/song"),
        test("https://a.itunes.apple.com.evil.com/"), test("https://a.mzstatic.com/", "https://fakeapple.com/")];
    }""") == [True, False, False, False]


def test_results_keep_simulated_votes_apart_and_wait_for_enough(demo):
    page, *_ = demo()
    page.evaluate("""() => { const v = (kind, liked, simulated) => ({ time: "2026-01-01T00:00:00Z", visit: "a", try: 1,
        web:true, picked_by: kind, liked, heart_rate: 72, song_tempo: 144.2, genre: "pop",
        year: 2000, title: 'Say "hi", twice', artist: "A", song_id: 1, seconds_heard: 9, simulated });
      const many = (n, ...a) => Array.from({ length: n }, () => v(...a));
      localStorage.setItem(KEY, JSON.stringify([...many(30, "heart", true, true), ...many(10, "heart", false, true),
        ...many(12, "no heart", true, true), ...many(28, "no heart", false, true), ...many(7, "heart", true, false)])); }""")
    page.click("#setup [data-open=results]")
    text = page.inner_text("#results")
    assert "simulator" in text and "75% 30 of 40" in text and "30% 12 of 40" in text
    assert "with the heartbeat included" in page.inner_text("#answer")
    assert page.evaluate("compare(votes().slice(0, 41)).text").startswith("Too early")
    rows = page.evaluate("csv(votes())").splitlines()
    assert len(rows) == 81 and '"Say ""hi"", twice"' in rows[1]
    page.on("dialog", lambda d: d.accept())
    page.click("text=Delete these votes")
    assert [v["simulated"] for v in saved(page)] == [False] * 7


def test_old_and_broken_data(demo):
    page, *_ = demo()
    page.evaluate("""() => {
      const old = web.names.map(genre => ({visit:'old',try:1,genre,simulated:true,liked:true,picked_by:'random',
        artist:'A', title:'Old', song_tempo:100, heart_rate:70}));
      localStorage.setItem(KEY, JSON.stringify([null, {}, ...old]));
      localStorage.setItem(FOUND, '[null, {}, [1,2]]');
      localStorage.setItem(LINKS, '{');
    }""")
    page.reload()
    page.wait_for_selector("#go:enabled")
    page.click("#setup [data-open=results]")
    assert len(saved(page)) == 44 and page.evaluate("found") == []
    assert page.locator(".chart:nth-child(3) .track").count() == 8
    assert page.evaluate("compare(votes()).blind.n") == 0
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight")
    assert page.evaluate("localStorage.setItem(KEY, '{}'); votes()") == []
