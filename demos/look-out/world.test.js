"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const World = require("./world.js");

function send(w, { act, lane }, age = 0) {
  if (act === "steer") w.steer(lane, age);
  else w.blink(age);
}

function until(w, ready, play = false, limit = 15) {
  const end = w.time + limit;
  while (!ready()) {
    assert.ok(w.time < end && w.phase !== "over", `stuck at ${w.time} in ${w.lesson || w.phase}`);
    if (play) {
      const p = w.plan();
      if (p && p.in <= 1 / 120) send(w, p);
    }
    w.tick(1 / 120);
  }
}

test("same seed and input times, from single steps to uneven batches", () => {
  function run(sizes) {
    const w = new World({ seed: 28 });
    let k = 0;
    for (let frame = 0; frame < 120 * 120; frame += 12) {
      const p = w.plan();
      if (p && p.in <= .05) send(w, p, .2);
      let dt = .1;
      while (dt > 0) {
        const part = Math.min(sizes[k++ % sizes.length], dt);
        w.tick(part);
        dt -= part;
      }
    }
    assert.equal(w.time, 120);
    return [w.runner, w.items, w.time, w.distance, w.speed, w.plan(), w.takeEvents()];
  }
  const expected = run([1 / 120]);
  assert.deepEqual(run([.1]), expected);
  assert.deepEqual(run([.003, .08, .0075, .013, 1 / 31]), expected);
  const road = seed => new World({ seed }).items.map(i => [i.kind, i.lane, i.z]);
  assert.deepEqual(road(1), road(1));
  assert.notDeepEqual(road(1), road(3));
});

test("turn eases in and out, jump peaks at 1.9, second blink drops into a slide", () => {
  const w = new World({ lessons: true }), r = w.runner;  // nothing but carrots on this road
  w.steer(1);
  w.tick(.05);
  assert.ok(r.x > 0 && r.x < .6);
  w.tick(.05);
  assert.ok(Math.abs(r.x - 1.2) < .001);
  w.tick(.1);
  assert.ok(Math.abs(r.x - 2.4) < .001);
  w.blink();
  w.tick(.36);
  assert.ok(Math.abs(r.y - 1.9) < .01);
  w.tick(.37);
  assert.ok(r.grounded);
  w.blink();
  w.tick(.3);
  w.blink();
  w.tick(.12);
  assert.ok(r.grounded && r.duck === 1);
  w.tick(.54);
  assert.ok(r.duck > 0);
  w.tick(.1);
  assert.equal(r.duck, 0);
  assert.deepEqual(w.takeEvents().map(e => e.type).filter(type => type !== "carrot" && type !== "lesson"), ["steer", "jump", "land", "jump", "duck", "land"]);
});

function lookDelay(from, to) {
  if (to === 0) return from < 0 ? .37 : .21;
  return to < 0 ? .21 : .37;
}

// Watch the actual drawings as they go by, independently of the course generator.
function checkRoad(w) {
  const r = w.runner;
  if (w.drops) w.fed = w.time + 1;
  for (const item of w.items) {
    const dz = w.distance - item.z;
    if (dz < 0) break;
    // The drops pull in the side lanes too, but nobody has to get every one of those.
    if ((item.kind === "carrot" || item.kind === "gold") && dz > .7 && !item.taken && !item.pulled && w.time > (w.fed || 0)) {
      assert.ok(w.items.some(i => i.z === item.z && i.lane === -item.lane && i.taken),
        `missed carrot ${item.id} at ${w.time}`);
    }
    if (dz > item.length || !item.length || Math.abs(item.x - r.x) > 1.5) continue;
    assert.ok(item.kind !== "chart" && item.kind !== "finger");
    assert.ok(item.kind !== "wall" || item.passed);
    if (item.kind === "onion") assert.ok(r.y > 1.1);
    if (item.kind === "mascara") assert.ok(r.grounded && r.duck > .9);
  }
}

test("50 seeds, 180 seconds each, human reaction and detector jitter, every carrot and no hits", () => {
  let swings = 0, ducks = 0, fastest = Infinity;
  for (let seed = 1; seed <= 50; seed++) {
    const w = new World({ seed });
    let state = seed, pending, last = -Infinity, cue = -Infinity, held = 0;
    function random() {
      state = (Math.imul(1103515245, state) + 12345) >>> 0;
      return state / 4294967296;
    }
    for (let frame = 0; frame < 180 * 60; frame++) {
      const lane = w.runner.lane;
      if (lane) assert.ok(w.time - held <= 2.5, `long hold on seed ${seed}`);
      if (!pending) {
        const p = w.plan();
        if (p) {
          const look = p.act === "steer", delay = look ? lookDelay(lane, p.lane) : .27;
          if (p.in <= .3 + delay) {
            // Measure the intended spacing before adding independent timing errors.
            const target = w.time + p.in, start = target - .3 - delay;
            if (p.act === "duck") ducks++;
            const swing = look && Math.abs(lane - p.lane) === 2;
            if (swing) swings++;
            const minimum = swing ? 1.5 : 1.25;
            assert.ok(target - last >= minimum - 1e-7, `short gap on seed ${seed} at ${target}`);
            assert.ok(start - cue >= minimum - 1e-7, `short reaction window on seed ${seed} at ${start}`);
            fastest = Math.min(fastest, target - last);
            last = target; cue = start;
            const age = (look ? delay : .19 + .08 * random()) + .04 * (random() - .5);
            pending = { p, age, due: w.time + .3 + .06 * (random() - .5) + age };
          }
        }
      }
      if (pending && w.time >= pending.due) {
        if (pending.p.act === "steer") held = w.time;
        send(w, pending.p, pending.age);
        pending = null;
      }
      w.tick(1 / 60);
      checkRoad(w);
      if (w.phase !== "run") assert.fail(`seed ${seed} in ${w.phase} at ${w.time}`);
    }
    assert.equal(w.time, 180);
    assert.equal(w.lives, 3);
    assert.ok(w.carrots > 300 && w.runner.shield);
    const events = w.takeEvents();
    assert.ok(events.some(e => e.type === "stare" && e.state === "held"));
    assert.ok(events.filter(e => e.type === "carrot").length < w.carrots);
  }
  assert.ok(swings > 50 && ducks > 50);
  assert.ok(fastest < 1.26);
});

test("a late look counts only if it began before contact and clears the chart", () => {
  for (const action of ["early", "late", "blink"]) {
    const w = new World({ seed: 1 }), lane = w.plan().lane;
    until(w, () => w.phase === "close");
    const [{ id, type }] = w.takeEvents();
    assert.equal(type, "close");
    assert.equal(w.slow, .12);
    w.tick(.2);
    if (action === "blink") w.blink(.25);
    else w.steer(lane, action === "early" ? .21 : .19);
    w.tick(.2);
    const saved = action === "early";
    assert.equal(w.lives, saved ? 3 : 2);
    assert.equal(w.slow, 1);
    const events = w.takeEvents();
    assert.deepEqual(events.find(e => e.id === id), saved ?
      { type: "saved", id, by: "look" } : { type: "crash", id, lives: 2 });
    if (!saved) {
      assert.equal(w.runner.safe, 1.6);
      w.tick(1.6);
      assert.equal(w.runner.safe, 0);
    }
  }
});

test("a late look checks the other lane at contact, even halfway down a long chart", () => {
  const w = new World({ lessons: true });
  w._row({ narrow: true, charts: [1] }, 0, 1, 3.5);
  w.tick(3.92);
  w.steer(1);
  until(w, () => w.phase === "close");
  w.steer(-1, .21);
  assert.equal(w.phase, "close");
  w.steer(0, .37);
  assert.equal(w.phase, "run");
});

test("three crashes end the run, once", () => {
  const w = new World();
  w.tick(60);
  const events = w.takeEvents();
  assert.deepEqual(events.filter(e => e.type === "crash").map(e => e.lives), [2, 1, 0]);
  assert.equal(events.at(-1).type, "over");
  assert.equal(w.phase, "over");
  const end = w.time;
  w.steer(-1); w.blink(); w.tick(1);
  assert.equal(w.time, end);
  assert.equal(w.plan(), null);
  assert.deepEqual(w.takeEvents(), []);
});

test("shades absorb one hit, then a crash costs a life", () => {
  const w = new World();
  until(w, () => w.runner.shield, true, 80);
  assert.deepEqual(w.takeEvents().filter(e => e.type === "heal"), [{ type: "heal", what: "shades", lives: 3 }]);
  until(w, () => !w.runner.shield);
  assert.ok(w.takeEvents().some(e => e.type === "shield"));
  assert.equal(w.lives, 3);
  until(w, () => w.lives < 3);
  assert.equal(w.lives, 2);
});

test("carrots mend an eye, and each one takes more", () => {
  const w = new World();
  until(w, () => w.lives === 2);
  assert.equal(w.meter, w.carrots);
  until(w, () => w.lives === 3, true, 90);
  const heal = w.takeEvents().filter(e => e.type === "heal");
  assert.deepEqual(heal, [{ type: "heal", what: "life", lives: 3 }]);
  assert.ok(w.carrots >= 150 && w.meter < 15 && w.full === 300);
});

test("gold and bonuses carry the change into the next meter", () => {
  for (const points of [3, 15]) {
    const w = new World();
    w._eat(w.full - 1);
    w._eat(points);
    assert.ok(w.runner.shield);
    assert.equal(w.full, 300);
    assert.equal(w.meter, points - 1);
  }
});

test("the drops pull in the carrots of all lanes", () => {
  const w = new World({ seed: 4 });
  until(w, () => w.drops > 0, true, 60);
  const ahead = w.items.filter(i => i.kind === "carrot" && i.z > w.distance + 12 && i.z < w.distance + 40);
  assert.ok(ahead.some(i => i.lane < 0) && ahead.some(i => i.lane > 0));
  until(w, () => ahead.every(i => i.z < w.distance - 1), true);
  assert.ok(ahead.filter(i => i.taken).length >= .9 * ahead.length);
});

test("a lane change cannot shake off carrots already pulled by the magnet", () => {
  const w = new World({ seed: 3 });
  until(w, () => w.drops > 0, true, 60);
  const trail = w.items.filter(i => i.kind === "carrot" && i.z > w.distance && i.z < w.distance + 60);
  until(w, () => w.distance > trail.at(-1).z + 1, true);
  assert.ok(trail.some(i => i.pulled && i.lane));
  assert.ok(trail.every(i => !i.pulled || i.taken));
});

test("a blink near the contact lens ends in a long flight with all the gold, no blink does nothing", () => {
  for (const early of [.55, .3, .04, null]) {
    const w = new World({ seed: 5 }), r = w.runner;
    const lens = () => w.items.find(i => i.kind === "lens" && i.z > w.distance);
    until(w, () => !w.drops && lens() && lens().z - w.distance < .57 * w.speed, true, 90);
    const { z } = lens(), gold = w.items.filter(i => i.kind === "gold" && i.z > z && i.z < z + 1.8 * w.speed);
    assert.equal(gold.length, 9);
    w.takeEvents();
    if (early !== null) {
      until(w, () => z - w.distance <= early * w.speed);
      w.blink(.2);
      w.tick(.1);
      w.blink(.2);  // a stray blink on the way changes nothing
    }
    let top = 0, start = 0;
    until(w, () => {
      if (r.y > top) top = r.y;
      if (!start && r.y > 2) start = w.distance;
      return w.distance > z + 1.6 * w.speed;
    });
    const types = w.takeEvents().map(e => e.type);
    assert.equal(types.filter(type => type === "fly").length, early === null ? 0 : 1);
    assert.ok(early === null ? top === 0 : Math.abs(top - 4.2) < .05 && start > z);
    const taken = gold.filter(i => i.taken).length;
    assert.ok(early === null ? taken <= 2 : taken === 9);  // the first and the last hang low
    assert.equal(w.lives, 3);
  }
});

test("a stray jump just before the lens cannot block the intended bounce", () => {
  const w = new World({ seed: 5 });
  until(w, () => w.items.some(i => i.kind === "lens" && i.z - w.distance < .8 * w.speed), true, 30);
  w.takeEvents();
  w.blink(.2);
  w.tick(.44);
  w.blink(.25);
  w.tick(2);
  assert.equal(w.takeEvents().filter(e => e.type === "fly").length, 1);
  assert.ok(w.runner.grounded);
});

test("with drops the flight still follows the whole arc of gold", () => {
  const w = new World({ seed: 3 });
  until(w, () => w.drops && w.items.some(i => i.kind === "lens" && i.z - w.distance < .5 * w.speed), true, 40);
  const at = w._rows.find(row => row.act === "jump").at;
  w.blink(.2);
  until(w, () => w.runner.grounded);
  assert.ok(Math.abs(w._road - at - 1.5) < .02);
});

test("a late blink at the lens still flies and lands at the same place, and nobody ducks in the air", () => {
  const landing = late => {
    const w = new World({ seed: 5 }), r = w.runner;
    const lens = () => w.items.find(i => i.kind === "lens" && i.z > w.distance);
    until(w, () => !w.drops && lens() && lens().z - w.distance < .1 * w.speed, true, 90);
    const { z } = lens();
    until(w, () => w.distance - z >= late * w.speed);
    w._wand = w.distance + 30;  // as if a wand in another lane were still ahead
    w.blink(.2);
    w.tick(1 / 60);
    assert.ok(!r.grounded && !r.duck);
    until(w, () => r.grounded);
    return (w.distance - z) / w.speed;
  };
  assert.ok(Math.abs(landing(0) - 1.5) < .04);
  assert.ok(Math.abs(landing(.2) - 1.5) < .04);
});

test("fingers come after 45 seconds and stab once, long before the runner is there", () => {
  let stabs = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const w = new World({ seed }), seen = new Set();
    until(w, () => {
      for (const e of w.takeEvents()) {
        if (e.type !== "stab") continue;
        const item = w.items.find(i => i.id === e.id);
        assert.ok(w.time > 40 && !seen.has(e.id) && item.lane === e.lane);
        assert.ok((item.z - w.distance) / w.speed > 1.1);
        seen.add(e.id); stabs++;
      }
      return w.time >= 100;
    }, true, 101);
    assert.equal(w.lives, 3);
  }
  assert.ok(stabs >= 40);
});

test("corners: a look turns, a late look saves, no look crashes and the runner turns alone", () => {
  for (const mode of ["early", "late", "never"]) {
    const w = new World({ seed: 2 });
    const turn = () => w.items.find(i => i.kind === "turn" && !i.passed);
    until(w, () => turn() && turn().z - w.distance < 9, true, 20);
    const { lane, z } = turn(), lives = w.lives;
    const walls = w.items.filter(i => i.kind === "wall" && i.z > z && i.z < z + 3);
    assert.deepEqual(walls.map(i => i.lane).sort(), [0, -lane].sort());
    assert.ok(!w.items.some(i => i.length && i.kind !== "wall" && i.z > z && i.z < z + 2.4 * w.speed));
    w.takeEvents();
    if (mode === "early") w.steer(lane);
    if (mode === "late") {
      until(w, () => w.phase === "close");
      w.steer(-lane, .3);
      assert.equal(w.phase, "close");
      w.tick(.1); w.steer(lane, .35);
      assert.equal(w.phase, "run");
    }
    until(w, () => w.items.find(i => i.z === z && i.kind === "turn").passed);
    const types = w.takeEvents().map(e => e.type);
    assert.deepEqual(types.filter(type => type === "crash" || type === "saved"), { early: [], late: ["saved"], never: ["crash"] }[mode]);
    assert.equal(types.filter(type => type === "turn").length, 1);
    assert.equal(w.lives, lives - (mode === "never"));
    if (mode === "early") { w.steer(0); w.tick(.6); assert.equal(w.phase, "run"); }  // an early look back is fine
  }
});

test("a forgiven corner stays turned even if the eyes return in the same frame", () => {
  const w = new World({ seed: 2 });
  const turn = () => w.items.find(i => i.kind === "turn" && !i.passed);
  until(w, () => turn() && turn().z - w.distance < 9, true, 20);
  until(w, () => w.phase === "close");
  w.tick(.1);
  w.steer(turn().lane, .21);
  w.steer(0);
  w.tick(.6);
  assert.equal(w.lives, 3);
  assert.deepEqual(w.takeEvents().filter(e => ["close", "saved", "turn"].includes(e.type))
    .map(e => e.type), ["close", "saved", "turn"]);
});

test("lessons wait for success, forgive late blinks, and finish on open road", () => {
  const w = new World({ lessons: true });
  assert.equal(w.lesson, "left");
  assert.ok(w.items.every(i => i.kind === "carrot" && i.lane === -1 && i.z > 20));
  w.tick(6);
  assert.equal(w.lesson, "left");
  assert.equal(w.takeEvents().filter(e => e.type === "lesson").length, 1);
  assert.ok(w.items.some(i => i.z > w.distance && i.lane === -1));
  w.steer(-1);
  until(w, () => w.lesson === "right");
  w.tick(4);
  assert.equal(w.lesson, "right");
  w.steer(1);
  until(w, () => w.lesson === "jump");
  w.steer(0);
  until(w, () => w.phase === "close");
  w.tick(.4);
  assert.equal(w.lives, 3);
  assert.equal(w.lesson, "jump");
  until(w, () => w.phase === "close");
  w.tick(.16); w.blink(.24);
  assert.ok(w.takeEvents().some(e => e.type === "saved" && e.by === "blink"));
  until(w, () => w.lesson === "duck");
  assert.equal(w.plan().act, "duck");
  until(w, () => w.phase === "close");
  w.tick(.4);
  assert.equal(w.lesson, "duck");
  assert.equal(w.lives, 3);
  until(w, () => w.lesson === "done", true);
  w.tick(60);
  assert.equal(w.items.length, 0);
  assert.equal(w.plan(), null);
  assert.equal(w.phase, "run");
  assert.equal(w.lives, 3);
});

test("speed, stages, drops, signs and the renderer's moving window", () => {
  const w = new World({ seed: 6 });
  const stages = [], drops = [], signs = new Set(), charts = new Set();
  let speed = w.speed, bonus = false, full = false;
  assert.equal(speed, 9);
  until(w, () => {
    const normal = w.speed / w.slow;
    assert.ok(normal >= speed - 1e-8 && normal <= 17 + 1e-8);
    speed = normal;
    for (const e of w.takeEvents()) {
      if (e.type === "stage") stages.push([w.stage, w.time]);
      if (e.type === "pick" && e.kind === "drops") drops.push(w.time);
    }
    const remaining = Math.max(0, (drops.at(-1) ?? -6) + 6 - w.time);
    assert.ok(Math.abs(w.drops - remaining) < 1e-7);
    assert.equal(w.slow, remaining > 1e-7 ? .85 : 1);

    if (w.time % .25 === 0) {
      let z = w.distance - 12;
      for (const item of w.items) {
        assert.ok(item.z >= z && item.z <= w.distance + 90);
        z = item.z;
        assert.ok(Number.isInteger(item.variant) && item.variant >= 0 && item.variant < 8);
        if (item.kind === "chart") charts.add(item.length);
        if (item.kind === "mascara" && z <= w.distance) {
          const lanes = w.items.filter(i => i.z === z).length;
          if (lanes === 1) bonus = true;
          else {
            assert.equal(lanes, 3);
            assert.ok(w.time >= 15);
            full = true;
          }
        }
        if (item.kind === "decoy") {
          assert.ok(w.time >= 40);
          const route = w.items.find(i => i.z === z && i.kind !== "decoy");
          assert.ok(route && route.lane !== item.lane);
          assert.equal(item.x, 5.2 * item.lane);
          signs.add(item.id);
        }
      }
    }
    return w.time === 120;
  }, true, 121);
  assert.equal(speed, 17);
  assert.deepEqual(stages, [[2, 20], [3, 40], [4, 60], [5, 80], [6, 100], [7, 120]]);
  assert.equal(drops.length, 3);
  drops.forEach((t, i) => assert.ok(Math.abs(t - 35 * (i + 1)) < 7));
  assert.ok(signs.size >= 4 && bonus && full && charts.has(1.2) && charts.has(10));
});

test("looking into another blocked lane cannot rescue a miss, a late blink can", () => {
  const w = new World({ lessons: true });
  until(w, () => w.lesson === "duck", true);
  const names = w.takeEvents().filter(e => e.type === "lesson").map(e => e.name);
  assert.deepEqual(names, ["left", "right", "jump", "duck"]);
  assert.equal(w.plan().act, "duck");
  until(w, () => w.phase === "close");
  w.tick(.15);
  w.steer(1, .37);
  assert.equal(w.phase, "close");
  w.blink(.22);
  assert.equal(w.phase, "run");
  until(w, () => w.lesson === "done");
  const events = w.takeEvents();
  assert.ok(events.some(e => e.type === "saved" && e.by === "blink"));
  assert.deepEqual(events.at(-1), { type: "lesson", name: "done" });
});

test("at top speed a timely blink can arrive after the wand has gone by", () => {
  const w = new World({ seed: 1 });
  until(w, () => w.speed === 17 && w.plan()?.act === "duck" && w.plan().in < .2, true, 100);
  until(w, () => w.phase === "close");
  const wand = w._hit;
  w.tick(.26);
  assert.ok(w.distance > wand.z + wand.length);
  w.blink(.27);
  assert.equal(w.phase, "run");
  assert.deepEqual(w.takeEvents().at(-1), { type: "saved", id: wand.id, by: "blink" });
});

test("one blink ducks through the whole wand, another extends it", () => {
  const w = new World({ lessons: true });
  until(w, () => w.lesson === "duck", true);
  assert.equal(w.plan().act, "duck");
  const wand = w.items.find(i => i.kind === "mascara");
  w.takeEvents();
  w.tick(1.42);
  w.blink(.2);
  assert.equal(w.runner.duck, 1);
  assert.equal(w.plan(), null);
  until(w, () => w.distance >= wand.z);
  assert.equal(w.runner.duck, 1);
  w.blink(.22);
  w.tick(.64);
  assert.ok(w.distance > wand.z + wand.length);
  assert.equal(w.runner.duck, 1);
  w.tick(.1);
  assert.equal(w.runner.duck, 0);
  assert.deepEqual(w.takeEvents().map(e => e.type).filter(type => type !== "carrot"), ["duck", "duck", "lesson"]);
});

test("a stray blink anywhere around the onion never blocks a deliberate jump", () => {
  for (let frame = -120; frame <= 5; frame++) {
    const w = new World({ lessons: true });
    until(w, () => w.lesson === "jump", true);
    w.steer(0);
    w.takeEvents();
    const stray = 2.5 + frame / 120, jump = 2.5 - .36;
    w.tick(Math.min(stray, jump));
    w.blink(.21);
    w.tick(Math.abs(stray - jump));
    w.blink(.26);
    until(w, () => w.lesson === "duck", false, 2);
    const events = w.takeEvents().filter(e => e.type !== "carrot");
    assert.ok(!events.some(e => e.type === "close"), `stray at ${frame}`);
    if (frame === -108) {
      assert.deepEqual(events.slice(0, 3).map(e => e.type), ["jump", "land", "jump"]);
    }
  }
});

test("staring gates, gold, bonus and a blink detected across the start line", () => {
  const w = new World();
  assert.equal(w.stare, null);
  assert.equal(w.stage, 1);
  let last = 0;
  for (const mode of ["hold", "early", "break"]) {
    until(w, () => w.stare !== null, true, 46);
    const start = w.time;
    if (last) assert.ok(start - last >= 35 && start - last <= 45);
    else assert.ok(Math.abs(start - 28) < 1);
    last = start;
    assert.equal(w.stare, 3.2);
    const [a, b] = w.items.filter(i => i.kind === "gate");
    assert.deepEqual([a.variant, b.variant, a.lane, b.lane], [0, 1, 0, 0]);
    const stretch = w.items.filter(i => i.z > a.z && i.z < b.z);
    assert.ok(stretch.length >= 25 && stretch.every(i => i.kind === "gold" && !i.length));
    assert.ok(new Set(stretch.map(i => i.lane)).size <= 2);
    assert.deepEqual(w.takeEvents().at(-1), { type: "stare", state: "start" });
    const before = w.carrots;
    w.tick(.1);
    if (mode === "early") w.blink(.24);
    assert.ok(Math.abs(w.stare - 3.1) < 1e-8);
    if (mode === "break") {
      w.blink(.05);
      assert.equal(w.stare, null);
      assert.ok(stretch.every(i => i.taken || i.kind === "carrot"));
    }
    until(w, () => b.passed, true);
    assert.ok(Math.abs(w.time - start - 3.2) <= .009);
    assert.equal(w.stare, null);
    const held = mode !== "break";
    const points = stretch.reduce((n, i) => n + (i.taken ? i.kind === "gold" ? 3 : 1 : 0), 0);
    assert.equal(w.carrots - before, points + (held ? 15 : 0));
    assert.deepEqual(w.takeEvents().filter(e => e.type === "stare"), [held ?
      { type: "stare", state: "held", bonus: 15 } : { type: "stare", state: "broken" }]);
  }
});

test("recovery leaves readable hazards alone and clears all lanes for 2.5 seconds", () => {
  const w = new World();
  until(w, () => w.phase === "close");
  // Put a row inside the one-second boundary and another just beyond recovery.
  for (const seconds of [.9, 2.3, 2.7]) {
    for (const lane of [-1, 0, 1]) w._item("chart", lane, w.distance + seconds * 9.3, 0, 1.2);
  }
  w.tick(.1);
  const hazards = w.items.filter(i => i.length && i.z > w.distance);
  w.tick(.3);
  assert.equal(w.lives, 2);
  for (const item of hazards) {
    const eta = (item.z - w.distance) / w.speed;
    assert.equal(w.items.includes(item), eta < 1 || eta > 2.5);
  }
  // What is left is either close enough to be read already, or far away.
  const next = w.plan();
  assert.ok(!next || next.in < .7 || next.in > 2);
});

test("varied openings, independent turns and no phrase in the previous four", () => {
  const seen = new Set();
  for (let seed = 1; seed <= 50; seed++) {
    const w = new World({ seed });
    const recent = [], sides = [], opening = new Set();
    let previous;
    for (let i = 0; i < 120 * 60; i++) {
      const phrase = w._recent[0];
      if (phrase !== previous) {
        assert.ok(!recent.includes(phrase));
        seen.add(phrase);
        recent.unshift(phrase);
        if (recent.length > 4) recent.pop();
        previous = phrase;
      }
      const p = w.plan();
      if (p && p.in < 1 / 60) {
        if (p.act === "steer" && p.lane) {
          assert.ok(sides.at(-1) !== p.lane || sides.at(-2) !== p.lane);
          sides.push(p.lane);
          if (w.time < 20) opening.add(p.lane);
        }
        send(w, p);
      }
      w.tick(1 / 60);
    }
    assert.equal(opening.size, 2);
  }
  assert.ok(seen.size >= 24);
});

test("either fork is safe and the suggested line pays more", () => {
  function takeFork(other) {
    const w = new World({ seed: 1 });
    until(w, () => w.items.some(i => i.kind === "carrot" && i.lane &&
      w.items.some(j => j.lane === -i.lane && j.z === i.z && j.kind === "carrot")), true, 120);
    const fork = w.items.find(i => i.kind === "carrot" && i.lane &&
      w.items.some(j => j.lane === -i.lane && j.z === i.z && j.kind === "carrot"));
    until(w, () => w.distance >= fork.z - .6 * w.speed, true);
    const before = w.carrots;
    w.steer(other ? -w.plan().lane : w.plan().lane);
    w.tick(1.35);
    assert.equal(w.phase, "run");
    assert.equal(w.lives, 3);
    return w.carrots - before;
  }
  const fewer = takeFork(true);
  assert.ok(fewer > 0 && takeFork(false) > fewer);
});

const levels = [
  { name: "beginner", miss: .08, reaction: .45, noise: .12, early: 1 / 5 },
  { name: "casual", miss: .04, reaction: .35, noise: .08, early: 1 / 7 },
  { name: "good", miss: .015, reaction: .28, noise: .05, early: 1 / 9 }
];

// Tag obstacles in the test only. A long wall may still be in play after
// its cue is gone. Each phrase is one shared array across all the seeds.
class Course extends World {
  _row(...args) {
    const first = this._ahead.length;
    super._row(...args);
    for (let i = first; i < this._ahead.length; i++) {
      this._ahead[i].phrase = this._recent[0];
    }
  }
}

function playRun(seed, level, crashes) {
  const w = new Course({ seed });
  let state = Math.imul(seed, 0x85ebca6b);
  function random() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  const blinkDelay = () => .19 + .08 * random();
  let stray = 3 + 3 * random(), age = blinkDelay(), pending, attempted, back;
  while (w.phase !== "over" && w.time < 1200) {
    const t = w.time;
    if (t >= stray + age) {
      w.blink(age);
      stray += 3 + 3 * random();
      age = blinkDelay();
    }
    if (back && t >= back.due) {
      w.steer(0, back.age);
      back = null;
    }
    if (pending && t >= pending.due) {
      const { row, look, delay, start } = pending;
      if (random() >= level.miss) {
        if (look) {
          w.steer(row.lane, delay);
          if (row.lane && random() < level.early) {
            const age = lookDelay(row.lane, 0);
            back = { due: start + .15 + .2 * random() + age, age };
          }
        } else w.blink(delay);
      } else if (look && random() < .5) {
        w.steer(row.lane ? -row.lane : -w.runner.lane, delay);
      }
      pending = null;
    }
    // One attempt per cue. A missed action doesn't get an automatic retry.
    const row = w._rows.find(r => r.at >= w._road);
    if (!pending && row && row !== attempted) {
      const look = row.act === "steer", lane = w.runner.lane;
      const delay = look ? lookDelay(lane, row.lane) : .27;
      const gap = row.at - w._road;
      const eta = gap + .15 * Math.min(w.drops, gap / .85);
      if (eta <= .36 + .3 + delay) {
        attempted = row;
        if (look ? lane !== row.lane : w.plan()?.act === row.act) {
          const start = t + level.reaction + level.noise * (2 * random() - 1);
          const age = look ? delay : blinkDelay();
          pending = { row, look, start, delay: age, due: start + age };
        }
      }
    }
    w.tick(1 / 60);
    for (const e of w.takeEvents()) {
      if (e.type !== "crash") continue;
      const hit = w.items.find(i => i.id === e.id);
      crashes.push({ kind: hit.kind, phrase: hit.phrase, fatal: !e.lives });
    }
  }
  assert.equal(w.phase, "over");
  return w.time;
}

test("200 seeds with missed movements, early returns and natural blinks", () => {
  const phrases = new Set();
  for (const level of levels) {
    const crashes = [];
    const times = Array.from({ length: 200 }, (_, i) => playRun(i + 1, level, crashes));
    times.sort((a, b) => a - b);
    const median = (times[99] + times[100]) / 2;
    const deaths = crashes.filter(c => c.fatal);
    const [charts, fingers, onions, wands, corners] = ["chart", "finger", "onion", "mascara", "wall"].map(k => deaths.filter(c => c.kind === k).length);
    const counts = new Map();
    for (const { phrase } of crashes) {
      phrases.add(phrase);
      counts.set(phrase, (counts.get(phrase) || 0) + 1);
    }
    const worst = Math.max(...counts.values());
    console.log(level.name, { median: median.toFixed(1), charts, fingers, onions, wands, corners, worst });
    const [low, high] = { beginner: [40, 110], casual: [100, 230], good: [180, 400] }[level.name];
    assert.ok(median > low && median < high);
    assert.equal(charts + fingers + onions + wands + corners, 200);
    assert.ok(crashes.length >= 600);
    assert.ok(worst <= 3 * crashes.length / phrases.size);
  }
  assert.ok(phrases.size >= 24);
});
