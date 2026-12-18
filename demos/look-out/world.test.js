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
  assert.notDeepEqual(new World({ seed: 1 }).plan(), new World({ seed: 3 }).plan());
});

test("turn eases in and out, jump peaks at 1.9, second blink drops into a slide", () => {
  const w = new World(), r = w.runner;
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
  assert.deepEqual(w.takeEvents().map(e => e.type), ["steer", "jump", "land", "jump", "duck", "land"]);
});

function lookDelay(from, to) {
  if (to === 0) return from < 0 ? .37 : .21;
  return to < 0 ? .21 : .37;
}

// Watch the actual drawings as they go by, independently of the course generator.
function checkRoad(w) {
  const r = w.runner;
  for (const item of w.items) {
    const dz = w.distance - item.z;
    if (dz < 0) break;
    if (item.kind === "carrot" && dz > .7) assert.ok(item.taken, `missed carrot ${item.id}`);
    if (dz > item.length || !item.length || Math.abs(item.x - r.x) > 1.5) continue;
    assert.notEqual(item.kind, "chart");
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
            if (p.act !== "duck") {
              const swing = look && Math.abs(lane - p.lane) === 2;
              if (swing) swings++;
              const minimum = swing ? 1.5 : 1.25;
              assert.ok(target - last >= minimum - 1e-7, `short gap on seed ${seed} at ${target}`);
              assert.ok(start - cue >= minimum - 1e-7, `short reaction window on seed ${seed} at ${start}`);
              fastest = Math.min(fastest, target - last);
            } else {
              ducks++;
              assert.ok(!w.runner.grounded && target - last < .72);
            }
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
    assert.equal(w.takeEvents().filter(e => e.type === "carrot").length, w.carrots);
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
  until(w, () => w.runner.shield, true, 32);
  assert.ok(w.time >= 24);
  until(w, () => !w.runner.shield);
  assert.ok(w.takeEvents().some(e => e.type === "shield"));
  assert.equal(w.lives, 3);
  until(w, () => w.lives < 3);
  assert.equal(w.lives, 2);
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
  assert.equal(w.plan().act, "jump");
  w.tick(2.15); w.blink();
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
      if (e.type === "stage") stages.push([e.n, w.time]);
      if (e.type === "pick" && e.kind === "drops") drops.push(w.time);
    }
    const remaining = Math.max(0, (drops.at(-1) ?? -5) + 5 - w.time);
    assert.ok(Math.abs(w.drops - remaining) < 1e-7);
    assert.equal(w.slow, remaining > 1e-7 ? .65 : 1);

    if (w.time % .25 === 0) {
      let z = w.distance - 12;
      for (const item of w.items) {
        assert.ok(item.z >= z && item.z <= w.distance + 90);
        z = item.z;
        assert.ok(Number.isInteger(item.variant) && item.variant >= 0 && item.variant < 8);
        if (item.kind === "shades" && w.runner.shield) assert.ok(item.taken);
        if (item.kind === "chart") charts.add(item.length);
        if (item.kind === "mascara" && z <= w.distance) {
          const lanes = w.items.filter(i => i.z === z).length;
          if (lanes === 1) bonus = true;
          else {
            assert.equal(lanes, 3);
            assert.ok(w.time >= 40);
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

test("looking into another blocked lane cannot rescue a miss, a late second blink can", () => {
  const w = new World({ lessons: true });
  until(w, () => w.lesson === "duck", true);
  const names = w.takeEvents().filter(e => e.type === "lesson").map(e => e.name);
  assert.deepEqual(names, ["left", "right", "jump", "duck"]);
  w.tick(2.1); w.blink();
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
