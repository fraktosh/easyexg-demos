"""Look Out in Chrome. The eyes are simulated, and every move takes the whole way: signal, detector, steering, game."""
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).parent


@pytest.fixture
def play(open_demo, sim):
    def start(*options, **query):
        source = sim("eog", *options)
        page = open_demo("look-out", source, seed=3, **query)
        page.wait_for_function("mode === 'start' && since > 1.1")
        return page, source

    return start


def blink_twice(source):
    source.event("blink", duration=.2, amplitude=250)
    source.event("blink", duration=.2, amplitude=250, delay=.35)


def check(page, source):
    source.event("look_left", hold=.6, amplitude=250)
    page.wait_for_function("checked && since > 1")


def run(page, source):
    """Starts a real run, without the lessons."""
    page.evaluate("localStorage.setItem('look-out-learned', '1')")
    if not page.evaluate("checked"):
        check(page, source)
    blink_twice(source)
    page.wait_for_function("mode === 'run'")


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node")
def test_rules():
    done = subprocess.run(["node", "--test", str(HERE / "world.test.js")], capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stdout[-3000:]


def test_title_looks_where_you_look(play):
    page, source = play()
    source.event("look_right", hold=1, amplitude=250)
    page.wait_for_function("Number(document.body.style.getPropertyValue('--gaze')) > .6")
    page.wait_for_function("Math.abs(document.body.style.getPropertyValue('--gaze')) < .3")
    page.wait_for_function("eyes.lane === 0 && !eyes.detector.sign")  # the look back is confirmed
    source.event("blink", duration=.2, amplitude=250)
    page.wait_for_selector("body.blink")
    page.wait_for_timeout(700)
    assert page.evaluate("mode") == "start"  # one blink does not start the game


def test_you_run_where_you_look(play):
    page, source = play()
    run(page, source)
    for side, lane in (("left", -1), ("right", 1)):
        source.event(f"look_{side}", hold=1.2, amplitude=250)
        page.wait_for_function(f"world.runner.lane === {lane}")
        page.wait_for_function("world.runner.lane === 0")
    source.event("look_left", hold=.8, amplitude=250)
    page.wait_for_function("world.runner.lane === -1")
    source.event("look_right", hold=.8, amplitude=250)  # straight from one side to the other
    page.wait_for_function("world.runner.lane === 1")
    page.wait_for_function("world.runner.lane === 0 && world.runner.grounded")
    source.event("blink", duration=.2, amplitude=250)
    page.wait_for_function("!world.runner.grounded")


def test_keys_move_the_simulated_eyes(play):
    page, _ = play()
    page.keyboard.down("ArrowLeft")
    page.wait_for_function("checked")
    assert page.evaluate("sound.on")  # the first key also allows sound
    page.keyboard.up("ArrowLeft")
    page.wait_for_function("eyes.lane === 0 && !eyes.detector.sign")
    page.keyboard.press("ArrowDown")  # blinks twice
    page.wait_for_function("mode === 'learn'")
    page.evaluate("begin(false)")
    page.keyboard.down("ArrowRight")
    page.wait_for_function("world.runner.lane === 1")
    page.wait_for_timeout(600)
    assert page.evaluate("world.runner.lane") == 1  # as long as the key is held
    page.keyboard.up("ArrowRight")
    page.wait_for_function("world.runner.lane === 0")
    page.keyboard.press("Space")
    page.wait_for_function("world.runner.y > .3")
    page.wait_for_function("world.runner.grounded")
    page.keyboard.down("ArrowLeft")
    page.wait_for_function("world.runner.lane === -1")
    page.evaluate("dispatchEvent(new Event('blur'))")  # the key is let go in another window
    page.wait_for_function("world.runner.lane === 0")


def test_lessons_then_a_run(play):
    page, source = play(auto=1)
    said = page.evaluate("""() => { const said = []; new MutationObserver(() => said.push(document.getElementById('say').textContent))
      .observe(document.getElementById('say'), { childList: true }); window.said = said; }""")
    page.wait_for_function("mode === 'learn'")
    page.wait_for_function("mode === 'run'", timeout=60000)
    said = page.evaluate("said.filter(Boolean)")
    assert [s for s in said if s in ("Look left and keep looking", "Now look right", "Blink to jump", "Blink to duck")] == \
        ["Look left and keep looking", "Now look right", "Blink to jump", "Blink to duck"]
    assert page.evaluate("localStorage.getItem('look-out-learned')") == "1"


def test_simulated_eyes_run_home_to_bed(play):
    """The level is fair: a player with the detector's delays gets through the whole day without losing a life."""
    page, source = play(auto=1)
    run(page, source)
    page.evaluate("() => { window.places = []; const t = tell; tell = e => { if (e.type === 'place') places.push(e.n); t(e); }; }")
    page.wait_for_function("world.time > 45 || world.lives < 3 || mode !== 'run'", timeout=90000)
    assert page.evaluate("[world.lives, mode, world.place]") == [3, "run", 1]
    assert page.evaluate("stage.bend !== null")  # took at least one corner
    assert page.evaluate("Number($('meter').firstElementChild.style.getPropertyValue('--full')) === world.meter / world.full")
    page.wait_for_function("world.lives < 3 || mode !== 'run'", timeout=90000)
    assert page.evaluate("[world.lives, mode, places.join()]") == [3, "home", "1,2"]
    assert page.evaluate("world.carrots") > 60
    assert page.get_attribute("#one", "aria-label") == "HOME" and page.inner_text("#tag") == "Blink twice for day 2"
    metres = page.evaluate("metres()")
    page.wait_for_function("mode === 'run' && day === 2 && world.day === 2 && world.distance > 1")
    assert page.evaluate("metres()") > metres  # the score goes on


def test_everything_to_run_into_has_a_name(play):
    page, _ = play()
    missing = page.evaluate("""() => { const missing = new Set(); for (let seed = 1; seed < 30; seed++) { const w = new LookOutWorld({ seed, day: 1 + seed % 3 });
      while (w.phase === "run") { const p = w.plan(); if (p && p.in < .02) p.act === "steer" ? w.steer(p.lane) : w.blink(); w.tick(1 / 60); w.takeEvents();
        for (const i of w.items) if (i.length && !(NAMES[i.kind]?.[i.place] || NAMES[i.kind]?.length === 1)) missing.add(i.kind + " " + i.place); } } return [...missing]; }""")
    assert missing == []


def test_swapped_electrodes_are_found(play):
    page, source = play(flip=1)
    for _ in range(2):
        source.event("look_left", hold=.8, amplitude=250)
        page.wait_for_timeout(1700)
    assert page.evaluate("eyes.flip") is False and "swapped" in page.inner_text("#tag")
    run(page, source)
    source.event("look_left", hold=1, amplitude=250)
    page.wait_for_function("world.runner.lane === -1")


def test_the_end_and_again(play):
    page, source = play()
    run(page, source)
    page.wait_for_function("mode === 'over'", timeout=60000)  # nobody steers
    assert page.get_attribute("#one", "aria-label") == str(page.evaluate("Math.floor(world.distance)"))
    assert "Caught at the optician" in page.inner_text("#three") and ("ran into" in page.inner_text("#four") or "got you" in page.inner_text("#four"))
    assert page.evaluate("Number(localStorage.getItem('look-out-best')) === Math.floor(world.distance)")
    page.wait_for_function("since > 2.1")
    blink_twice(source)
    page.wait_for_function("mode === 'run' && world.lives === 3")


def test_new_things_are_explained_twice(play):
    page, source = play()
    run(page, source)
    texts = page.evaluate("""() => { const texts = []; for (let i = 0; i < 3; i++) {
      world._item("sponge", 0, world.distance + 5); world._fill(); hint = 0; say(""); drawHint(); const pill = document.getElementById("say"); texts.push(pill.classList.contains("gone") ? "" : pill.textContent);
      world.items = world.items.filter(i => i.kind !== "sponge"); } return texts; }""")
    assert texts == ["Blink to bounce", "Blink to bounce", ""]


def test_the_finger_follows_after_a_crash_and_on_the_last_life(play):
    page, source = play()
    run(page, source)
    page.wait_for_function("stage.chase > .9")  # it chases the runner into the game
    page.evaluate("""() => { world.items = []; world.time = 5; world.lives = 2; world.runner.hurt = 9; world.tick = () => {}; }""")
    page.wait_for_function("stage.chase < .05")
    page.evaluate("world.lives = 1")
    page.wait_for_function("stage.chase > .9")
    page.evaluate("world.lives = 2")  # a new eye
    page.wait_for_function("stage.chase < .05")
    page.evaluate("world.runner.hurt = 0")
    page.wait_for_function("stage.chase > .9")


def test_title_survives_broken_storage(play):
    page, _ = play()
    page.evaluate("localStorage.setItem('look-out-hinted', 'null'); localStorage.setItem('look-out-best', '-Infinity')")
    page.reload()
    page.wait_for_function("mode === 'start'")
    assert page.evaluate("[best, JSON.stringify(hinted)]") == [0, "{}"]


def test_game_waits_while_the_picture_is_lost(play):
    page, source = play()
    run(page, source)
    page.evaluate("() => { window.gl = stage.gl.getExtension('WEBGL_lose_context'); gl.loseContext(); }")
    page.wait_for_function("stage.lost")
    before = page.evaluate("world.distance")
    page.wait_for_timeout(400)
    assert page.evaluate("world.distance") == before
    page.evaluate("gl.restoreContext()")
    page.wait_for_function("!stage.lost && world.distance > %f" % before)
    assert page.evaluate("""() => { stage.draw(world, { scene: "run" }, 0); const gl = stage.gl, pixel = new Uint8Array(4);
      gl.readPixels(gl.drawingBufferWidth / 2, 5, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); return pixel[2] > 100 && gl.getError() === 0; }""")


def test_best_run_is_marked_on_the_road(play):
    page, source = play()
    page.evaluate("best = 25")
    run(page, source)
    assert page.evaluate("stage.best") == 25
    page.wait_for_function("document.getElementById('say').textContent === 'Your best run!'")
    assert page.evaluate("world.distance") < 35


def test_lost_signal(play):
    page, source = play()
    run(page, source)
    page.evaluate("window.onerror = null")
    source.stop()
    page.wait_for_function("mode === 'wait'")
    assert "No signal" in page.inner_text("#chart")


@pytest.mark.parametrize("width,height", [(1280, 720), (390, 844), (360, 640), (844, 390)])
def test_nothing_overflows(play, width, height):
    page, _ = play()
    page.set_viewport_size({"width": width, "height": height})
    page.wait_for_timeout(300)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight")
    tag = page.locator("#tag").bounding_box()
    assert tag["y"] + tag["height"] < page.locator("main").bounding_box()["height"]
    lives, way, meter = page.evaluate("""() => { begin(false); drawHud();
      return [...document.getElementById("hud").children].map(node => { const { left, right } = node.getBoundingClientRect(); return [left, right]; }); }""")
    assert 0 <= lives[0] and lives[1] < way[0] and way[1] < meter[0] and meter[1] <= width


def test_the_picture_never_jumps_in_a_crash(play):
    page, _ = play()
    largest, hits = page.evaluate("""() => {
      keep("look-out-learned", "1"); begin(false); window.requestAnimationFrame = () => 0;
      const c = document.createElement("canvas"); c.width = 64; c.height = 36;
      const g = c.getContext("2d", { willReadFrequently: true });
      let old = null, largest = 0, hits = 0;
      for (let n = 0; n < 420; n++) {  // seven seconds in which nobody steers
        world.tick(1 / 60);
        for (const e of world.takeEvents()) { stage.event(e); hits += e.type === "crash"; }
        stage.draw(world, { gaze: 0, lid: 0, scene }, 1 / 60);
        g.drawImage(stage.canvas, 0, 0, 64, 36);
        const now = g.getImageData(0, 0, 64, 36).data;
        if (old && n > 150) largest = Math.max(largest, now.reduce((sum, v, i) => sum + Math.abs(v - old[i]), 0) / now.length);
        old = now;
      }
      return [largest, hits]; }""")
    assert hits >= 1
    assert largest < 20  # of 255, on average over the picture, from one frame to the next
