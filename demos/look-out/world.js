"use strict";
const LookOutWorld = (() => {
  const HZ = 120, STEP = 1 / HZ, LANE = 2.4, LANES = [-1, 0, 1];
  const REACTION = .3, LEFT = .21, RIGHT = .37, BACK_LEFT = .37, BACK_RIGHT = .21;
  const BLINK_MIN = .19, BLINK_MAX = .27, SECOND_BLINK = REACTION + (BLINK_MIN + BLINK_MAX) / 2;
  const BEAT = 1.25, SWING = 1.5, STAGE = 20, RAMP = 100;
  const TURN = .2, AIR = .72, APEX = 1.9, DUCK = .65, GRAVITY = 8 * APEX / AIR ** 2;
  const GRACE = .4, CLOSE = .12, SLOW = .65, DROPS = 5;
  const CHART = { width: 2, height: 2.6, length: 1.2 }, VIEW = 90;
  const ONION = 1.1, WAND = 1.05, CROUCH = .9;
  const LESSONS = ["left", "right", "jump", "duck", "done"];
  const ease = t => t * t * (3 - 2 * t);
  const countdown = (seconds, dt) => seconds <= dt + 1e-9 ? 0 : seconds - dt;
  const difficulty = t => ease(Math.min(1, t / RAMP));
  const pace = t => 9 + 8 * difficulty(t);

  // Integrate the speed curve once. Patterns are written in seconds of road,
  // so a slowdown stretches the gaps without moving anything already in sight.
  function distance(t) {
    const u = Math.min(1, t / RAMP);
    return 9 * t + 8 * (RAMP * u ** 3 * (1 - u / 2) + Math.max(0, t - RAMP));
  }

  // Lane to follow, then lanes with charts. Each phrase ends in the middle.
  const out = { lane: 1, charts: [0] }, home = { lane: 0, charts: [1] };
  const gate = { lane: 0, charts: [-1, 1] }, gap = { lane: 1, charts: [-1, 0] };
  const across = { lane: -1, charts: [0, 1] };
  const hold = { ...gap, length: 10 }, tunnel = { ...gate, length: 8 };
  const hop = { lane: 0, onions: true };
  const bonus = { lane: 0, wands: [0], rich: true }, duck = { lane: 0, wands: LANES };
  const feast = { lane: 0, rich: true }, detour = { lane: 1, rich: true };
  const easy = [[out, home], [gate, out, home], [out, gate]];
  const build = [[gap, gate, hop], [hop, hold, home], [hold, gate, out, home]];
  const tricky = [[gap, across, gate], [hop, gap, across, home], [out, home, hop, tunnel]];
  const hard = [[duck, gap, across, gate], [gap, across, gate, duck], [hop, duck, hold, home]];
  const reward = [[feast, feast], [detour, feast], [feast, detour, feast]];

  function latency(from, lane, blink) {
    if (blink) return BLINK_MAX;
    if (lane) return lane < 0 ? LEFT : RIGHT;
    return from < 0 ? BACK_LEFT : BACK_RIGHT;
  }

  class World {
    constructor({ seed = 1, lessons = false } = {}) {
      this.time = this.distance = this.carrots = this.drops = 0;
      this.speed = pace(0);
      this.lives = 3; this.phase = "run"; this.slow = 1;
      this.runner = { x: 0, y: 0, vx: 0, vy: 0, lane: 0, grounded: true,
        duck: 0, shield: false, safe: 0, hurt: Infinity };
      this.items = [];
      this.lesson = null;
      this._seed = Math.imul(seed, 2654435761) >>> 0;
      this._events = []; this._rows = []; this._ahead = [];
      this._frames = this._fraction = this._road = this._id = this._streak = 0;
      this._turn = TURN; this._slide = 0; this._dropping = false;
      this._part = 0; this._last = { at: 0, lane: 0, delay: 0 };
      this._shades = 25; this._drops = 35;
      this._sign = distance(2 * STAGE) + VIEW;
      if (lessons) this._teach(0);
      this._fill();
    }

    _random(n) {
      this._seed = (Math.imul(1664525, this._seed) + 1013904223) >>> 0;
      return Math.floor(n * this._seed / 4294967296);
    }

    _emit(type, fields) { this._events.push({ type, ...fields }); }
    takeEvents() {
      const events = this._events;
      this._events = [];
      return events;
    }

    _item(kind, lane, z, y = 0, length = 0) {
      const x = lane * (kind === "decoy" ? 5.2 : LANE);
      this._ahead.push({ id: ++this._id, kind, lane, x, y, z, length,
        taken: false, passed: false, variant: this._random(8) });
      this._unsorted = true;
    }

    _pattern() {
      const t = this._last.at;
      let pattern;
      if (t >= this._drops - 4) {
        // Let the player rest their gaze for the whole slow stretch.
        pattern = [{ ...feast, drops: true }, hop, tunnel];
        this._drops += 35;
      } else {
        const late = t >= 2 * STAGE;
        const choices = [easy, build, late ? hard : tricky, reward][this._part++ % 4];
        pattern = choices[this._random(choices.length)];
        if (choices === build && t >= STAGE && this._random(2)) pattern = [bonus, gate, hold, home];
      }
      const mirror = this._random(2) ? 1 : -1;
      for (const row of pattern) {
        const last = this._last, lane = row.lane * mirror || 0;
        const delay = latency(last.lane, lane, row.onions || row.wands);
        // Leave the same thinking time even when the next signal takes longer.
        const min = Math.abs(last.lane - lane) === 2 ? SWING : BEAT;
        const beat = Math.max(2.2 - .95 * difficulty(last.at), min + delay - last.delay, min);
        const at = last.at + beat + (row.wands ? SECOND_BLINK : 0);
        this._last = { at, lane, delay };
        this._row(row, lane, mirror, at);
      }
    }

    _row(row, lane, mirror, at) {
      const act = row.onions ? "jump" : row.wands ? "duck" : "steer";
      this._rows.push({ at, lane, act });
      const z = distance(at);
      for (const side of row.charts || []) {
        const length = row.length || CHART.length;
        this._item("chart", side * mirror || 0, z - CHART.length / 2, 0, length);
      }
      if (row.onions) for (const side of LANES) this._item("onion", side, z - .45, 0, .9);
      if (row.wands) for (const side of row.wands) this._item("mascara", side, z - .3, WAND, .6);
      if (row.charts && z >= this._sign) {
        this._item("decoy", -lane || mirror, z);
        this._sign = distance(at + 4 + this._random(5));
      }

      const shades = !this.lesson && at >= this._shades && act === "steer" && !row.drops;
      if (shades) this._shades += 25;
      const spacing = row.rich ? .082 : row.onions ? .12 : .16;
      const before = row.rich ? 2 : row.onions ? 3 : 1;
      const after = row.length ? Math.floor(row.length / pace(at) / spacing) : row.rich ? 8 : before;
      for (let i = -before; i <= after; i++) {
        const offset = i * spacing;
        const here = distance(at + offset);
        const arc = row.onions ? APEX * (1 - (i / before) ** 2) : 0;
        if (i === 0 && (shades || row.drops)) this._item(shades ? "shades" : "drops", lane, here, 1);
        else this._item("carrot", lane, here, row.wands ? .48 : .82 + arc);
      }
    }

    _teach(index) {
      if (this.lesson !== LESSONS[index]) {
        this.lesson = LESSONS[index];
        this._emit("lesson", { name: this.lesson });
      }
      if (this.lesson === "done") return;
      const lane = [-1, 1, 0, 0][index];
      this._row([{}, {}, hop, duck][index], lane, 1, this._road + 2.5);
      this._failed = false;
    }

    _fill() {
      const end = this.distance + VIEW;
      while (!this.lesson && distance(this._last.at) < end) this._pattern();
      if (this._unsorted) {
        this._ahead.sort((a, b) => a.z - b.z);
        this._unsorted = false;
      }
      while (this._ahead.length && this._ahead[0].z <= end) {
        const item = this._ahead.shift();
        if (item.kind === "shades" && this.runner.shield) {
          item.kind = "carrot"; item.y = .82;
        }
        this.items.push(item);
      }
      while (this.items.length && this.items[0].z < this.distance - 12) this.items.shift();
    }

    // "in" targets confirmation. Start reacting one human + detector delay earlier.
    plan() {
      if (this.phase === "over") return null;
      const r = this.runner;
      for (const row of this._rows) {
        const gap = row.at - this._road;
        if (gap < 0) continue;
        const eta = gap + (1 - SLOW) * Math.min(this.drops, gap / SLOW);
        const lane = row.lane;
        // Give the eyes a rest after the right lesson. The jump works in any lane.
        if (this.lesson === "jump" && r.lane && eta > 1.5) {
          return { act: "steer", lane: 0, in: Math.max(0, eta - 2) };
        }
        let act = "steer", lead = AIR / 2;
        if (lane === r.lane || (this.lesson && row.act !== "steer")) {
          if (row.act === "steer") continue;
          if (eta < AIR && (this._dropping || this._slide > 0)) continue;
          const airborne = !r.grounded && eta < AIR + SECOND_BLINK / 2;
          if (row.act === "jump" && airborne) continue;
          act = airborne ? "duck" : "jump";
          if (row.act === "duck" && !airborne) lead += SECOND_BLINK;
        }
        return { act, lane, in: Math.max(0, eta - lead) };
      }
      return null;
    }

    steer(lane, age = 0) {
      const r = this.runner;
      if (this.phase === "over" || lane === r.lane || !LANES.includes(lane)) return;
      this._from = r.x; this._turn = 0;
      r.lane = lane;
      this._emit("steer", { lane });
      if (this._timely(age) && this._clear(lane, this._hit.z)) this._save("look");
    }

    blink(age = 0) {
      const r = this.runner;
      if (this.phase === "over" || this._dropping) return;
      const jump = r.grounded;
      if (jump) {
        this._slide = r.duck = 0;
        r.grounded = false; r.vy = GRAVITY * AIR / 2;
        this._emit("jump");
      } else {
        this._dropping = true;
        r.vy = -18;
        this._emit("duck");
      }
      if (this._timely(age) && this._hit.kind === (jump ? "onion" : "mascara")) this._save("blink");
    }

    _timely(age) {
      return this.phase === "close" && age > this.time + this._fraction * STEP - this._contact + 1e-9;
    }

    _save(by) {
      this._emit("saved", { id: this._hit.id, by });
      this.phase = "run";
      this._speed();
    }

    _move(dt) {
      const r = this.runner;
      r.safe = countdown(r.safe, STEP);
      r.hurt += STEP;
      r.vx = 0;
      if (this._turn < TURN) {
        this._turn = Math.min(TURN, this._turn + dt);
        const x = this._from + (r.lane * LANE - this._from) * ease(this._turn / TURN);
        r.vx = (x - r.x) / dt; r.x = x;
      }
      this._slide = countdown(this._slide, dt);
      if (!r.grounded) {
        r.y += (r.vy - GRAVITY * dt / 2) * dt;
        r.vy -= GRAVITY * dt;
        if (r.y <= 0) {
          r.y = r.vy = 0; r.grounded = true;
          if (this._dropping) this._slide = DUCK;
          this._dropping = false;
          this._emit("land");
        }
      }
      r.duck = this._dropping ? 1 : Math.min(1, this._slide / .06);
    }

    _pick(item) {
      const r = this.runner;
      item.taken = true;
      const { kind, id, x, y, z } = item;
      if (kind === "carrot") {
        if (this.lesson && this._rows[0]?.lane === item.lane && this._rows[0].act === "steer") {
          this._rows[0].collected = true;
        }
        this.carrots++;
        this._emit("carrot", { id, x, y, z, streak: ++this._streak });
      } else {
        if (kind === "shades") r.shield = true;
        else this.drops = DROPS;
        this._emit("pick", { kind });
      }
    }

    _blocked(kind) {
      const r = this.runner;
      if (kind === "chart") return r.y < CHART.height;
      if (kind === "onion") return r.y < ONION - .15 && r.vy <= 0;
      return !this._dropping && (r.y > 0 || 1.9 - r.duck * (1.9 - CROUCH) > WAND);
    }

    _clear(lane, z) {
      return !this.items.some(i => i.length && i.lane === lane && i.z <= z && z <= i.z + i.length);
    }

    _check() {
      const r = this.runner;
      for (const item of this.items) {
        const dz = this.distance - item.z;
        if (dz < -.65) break;
        if (item.passed || item.taken) continue;
        const dx = Math.abs(r.x - item.x);
        if (!item.length) {
          if (dz > .65) {
            item.passed = true;
            if (item.kind === "carrot") this._streak = 0;
          } else if (item.kind !== "decoy" && dx < 1.18 && Math.abs(r.y + .9 - item.y) < 1.45) {
            this._pick(item);
          }
          continue;
        }
        const reach = item.kind === "onion" ? 1.22 : CHART.width / 2 + .36;
        if (dz > item.length - .06) {
          item.passed = true;
          if (dx >= reach && dx < reach + .32) this._emit("near", { id: item.id });
        } else if (dz >= .06 && dx < reach && !r.safe && this._blocked(item.kind)) {
          // A turn already underway gets the benefit of its destination.
          if (r.lane !== item.lane && this._clear(r.lane, this.distance)) continue;
          this._hit = item; this._contact = this.time;
          this.phase = "close";
          this._emit("close", { id: item.id });
          break;
        }
      }
    }

    _crash() {
      const id = this._hit.id, r = this.runner;
      this.phase = "run";
      this._hit.passed = true;
      r.safe = 1.6;
      if (r.shield) {
        r.shield = false;
        this._emit("shield", { id });
      } else {
        if (this.lesson) this._failed = true;
        else this.lives--;
        this._streak = 0; r.hurt = 0;
        this._emit("crash", { id, lives: this.lives });
        if (!this.lives) {
          this.phase = "over";
          this._emit("over");
        }
      }
    }

    _speed() {
      this.slow = (this.drops > 0 ? SLOW : 1) * (this.phase === "close" ? CLOSE : 1);
      this.speed = pace(this._road) * this.slow;
    }

    _step() {
      this.time = ++this._frames / HZ;
      if (!this.lesson && this._frames % (STAGE * HZ) === 0) this._emit("stage", { n: 1 + this.time / STAGE });
      this._road += STEP * this.slow;
      this.distance = distance(this._road);
      this.drops = countdown(this.drops, STEP);
      this._move(STEP * (this.phase === "close" ? CLOSE : 1));
      if (this.phase === "close") {
        if (this.time - this._contact >= GRACE - 1e-9) this._crash();
      } else this._check();
      this._speed();

      const row = this._rows[0];
      if (row && (row.collected || this._road > row.at + .46)) {
        this._rows.shift();
        if (this.lesson) {
          const success = row.act === "steer" ? row.collected : !this._failed;
          this._teach(LESSONS.indexOf(this.lesson) + (success ? 1 : 0));
        }
      }
      this._fill();
    }

    tick(dt) {
      if (!(dt > 0 && Number.isFinite(dt)) || this.phase === "over") return;
      this._fraction += dt * HZ;
      const frames = Math.floor(this._fraction + 1e-8);
      this._fraction -= frames;
      for (let i = 0; i < frames && this.phase !== "over"; i++) this._step();
    }
  }
  return World;
})();
if (typeof module !== "undefined") module.exports = LookOutWorld;
