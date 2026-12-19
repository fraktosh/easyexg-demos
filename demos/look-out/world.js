"use strict";
const LookOutWorld = (() => {
  const HZ = 120, STEP = 1 / HZ, LANE = 2.4, LANES = [-1, 0, 1];
  const LEFT = .21, RIGHT = .37, BACK_LEFT = .37, BACK_RIGHT = .21;
  const BLINK_MAX = .27, STARE = 3.2, BUFFER = .25;
  const BEAT = 1.25, SWING = 1.5, STAGE = 20, RAMP = 65;
  const TURN = .2, AIR = .72, APEX = 1.9, DUCK = .65, GRAVITY = 8 * APEX / AIR ** 2;
  const FLIGHT = 1.5, HIGH = 4.2, FLOAT = 8 * HIGH / FLIGHT ** 2;  // a jump from a contact lens
  const GRACE = .4, CLOSE = .12, SLOW = .85, DROPS = 6;
  const HEAL = 150, MORE = 150;      // carrots for the first new eye, and how much more for each next one
  const WALL = 2.2;                  // how far the road goes on behind a turn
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

  // Read each line from the middle. Side rows can face either way.
  const out = { side: true, charts: [0] }, gap = { side: true, charts: [-1, 0] };
  const fork = { ...out, fork: true, rich: true }, hold = { ...gap, length: 10 };
  const home = { charts: [-1, 1] }, tunnel = { ...home, length: 10, rich: true };
  const narrow = { charts: [1], narrow: true }, feast = { rich: true };
  const hop = { onions: LANES }, stair = { onions: [0], charts: [1] };
  const low = { wands: [0] }, duck = { wands: LANES };
  const corner = { side: true, corner: true }, spring = { lens: true };
  const phrases = [
    [out, home], [fork, tunnel], [gap, home, hop], [out, home, low],
    [hop, gap, home], [stair, out, tunnel], [low, gap, home], [gap, narrow, tunnel],
    [gap, gap, home], [out, gap, tunnel], [hold, home, stair], [fork, home, hop],
    [out, home, gap, home], [gap, home, fork, tunnel], [gap, gap, gap, home],
    [stair, gap, home, hop], [hop, low, out, home], [low, hold, home, hop],
    [hop, out, gap, home], [fork, home, low, hop], [hold, gap, home, low],
    [duck, gap, tunnel], [gap, home, duck], [stair, duck, hold, home],
    [duck, out, gap, home], [gap, gap, home, duck], [hop, duck, gap, home],
    [duck, hop, fork, home]
  ];

  function latency(from, lane, blink) {
    if (blink) return BLINK_MAX;
    if (lane) return lane < 0 ? LEFT : RIGHT;
    return from < 0 ? BACK_LEFT : BACK_RIGHT;
  }

  class World {
    constructor({ seed = 1, lessons = false } = {}) {
      this.time = this.distance = this.carrots = this.drops = 0;
      this.meter = 0; this.full = HEAL;  // carrots since the last new eye, and how many it takes
      this.speed = pace(0);
      this.lives = 3; this.phase = "run"; this.slow = 1;
      this.runner = { x: 0, y: 0, vx: 0, vy: 0, lane: 0, grounded: true,
        duck: 0, shield: false, safe: 0, hurt: Infinity };
      this.items = [];
      this.lesson = this.stare = null;
      this.stage = 1;
      this._seed = Math.imul(seed, 2654435761) >>> 0;
      this._events = []; this._rows = []; this._ahead = [];
      this._frames = this._fraction = this._road = this._id = this._streak = 0;
      this._onion = this._wand = this._lens = -Infinity; this._buffer = this._hopping = this._flying = false;
      this._turn = TURN; this._slide = 0; this._dropping = false;
      this._recent = []; this._sides = [];
      this._nextGate = 28; this._nextCorner = 9 + this._random(4); this._nextLens = 17 + this._random(5); this._last = { at: 0, lane: 0, delay: 0 };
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

    _item(kind, lane, z, y = 0, length = 0, variant = this._random(8)) {
      const x = lane * (kind === "decoy" ? 5.2 : LANE);
      this._ahead.push({ id: ++this._id, kind, lane, x, y, z, length,
        taken: false, passed: false, variant });
      this._unsorted = true;
    }

    _side() {
      const [a, b] = this._sides;
      const avoid = this._last.lane || (a === b && a);
      const side = avoid ? -avoid : this._random(2) ? 1 : -1;
      this._sides = [b, side];
      return side;
    }

    _pattern() {
      const t = this._last.at;
      const beat = 1.45 - .2 * difficulty(t);
      const choices = phrases.filter(rows => {
        if (this._recent.includes(rows) || (t < 15 && rows.includes(duck))) return false;
        if (!t && !rows[0].side) return false;
        if (this._last.drops && rows[0].side) return false;
        if (this._last.blink && !rows[0].side) return false;
        return t + rows.length * beat + 1.3 <= this._nextGate;
      });
      if (!choices.length) return this._stretch();
      if (t >= this._nextCorner && !this._last.drops) {
        // Now and then two corners in a row.
        const twice = t > 30 && !this._random(3);
        this._nextCorner = t + 12 + this._random(6);
        return this._rowsOf(twice ? [corner, corner] : [corner]);
      }
      if (t >= this._nextLens && !this._last.blink && t + 4 < this._nextGate) {
        this._nextLens = t + 19 + this._random(6);
        return this._rowsOf([spring]);
      }
      const rows = choices[this._random(choices.length)];
      this._recent.unshift(rows);
      if (this._recent.length > 4) this._recent.pop();
      this._rowsOf(rows);
    }

    _rowsOf(rows) {
      const beat = 1.45 - .2 * difficulty(this._last.at);
      for (const row of rows) {
        const last = this._last;
        const mirror = row.side ? this._side() : last.lane || (this._random(2) ? 1 : -1);
        const lane = row.side ? mirror : 0;
        const blink = row.onions || row.wands || row.lens;
        const delay = latency(last.lane, lane, blink);
        const min = Math.abs(last.lane - lane) === 2 ? SWING : BEAT;
        // Leave room to react, to confirm, and to exit a long wall before turning.
        const wall = last.length ? last.length / pace(last.at) + .55 : 0;
        const at = last.at + Math.max(beat, min + delay - last.delay, min, wall);
        this._last = { at, lane, delay, blink, length: row.length };
        this._row(row, lane, mirror, at);
      }
    }

    _stretch() {
      const start = Math.max(this._nextGate, this._last.at + 1.3), end = start + STARE;
      this._item("gate", 0, distance(start), 0, 0, 0);
      const side = this._random(3) ? this._side() : 0;
      if (side) {
        this._rows.push({ at: start + .85, lane: side, act: "steer" },
          { at: start + 2.45, lane: 0, act: "steer" });
      }
      for (let i = 1; i < 32; i++) {
        const lane = i >= 7 && i < 23 ? side : 0;
        if (side && (i === 5 || i === 6 || i === 21 || i === 22)) continue;
        this._item("gold", lane, distance(start + i / 10), .82);
      }
      this._item("gate", 0, distance(end), 0, 0, 1);
      this._nextGate = start + 36 + this._random(4);
      // The drops pull in the carrots of all three lanes, so the eyes can rest in the middle.
      this._last = { at: end + 1.1, lane: 0, delay: BACK_LEFT, drops: true };
      this._row({ ...feast, drops: true }, 0, 1, this._last.at);
    }

    _row(row, lane, mirror, at) {
      const act = row.onions || row.lens ? "jump" : row.wands ? "duck" : "steer";
      const z = distance(at);
      this._rows.push({ at, lane, act });
      if (row.corner) return this._corner(lane, at);
      if (row.lens) return this._spring(at);
      // From 45 s on, giant fingers stand in for some of the short charts.
      const block = at > 45 && row.charts && !row.length && !row.narrow && !this._random(3) ? "finger" : "chart";
      for (const side of row.charts || []) {
        const length = row.narrow ? pace(at) * 1.1 : row.length || CHART.length;
        this._item(block, side * mirror || 0, z - CHART.length / 2, 0, length);
      }
      if (row.narrow) this._item("chart", -mirror, distance(at + .5), 0, pace(at) * .6);
      if (row.onions) for (const side of row.onions) this._item("onion", side, z - .45, 0, .9);
      if (row.wands) for (const side of row.wands) this._item("mascara", side, z - .3, WAND, .6);
      if (row.charts && z >= this._sign) {
        this._item("decoy", -lane || mirror, z);
        this._sign = distance(at + 4 + this._random(5));
      }

      const spacing = row.rich ? .082 : row.onions ? .12 : .16;
      const before = row.rich ? 2 : row.onions ? 3 : 1;
      const after = row.length ? Math.floor(row.length / pace(at) / spacing) : row.rich ? 8 : before;
      for (let i = -before; i <= after; i++) {
        const here = distance(at + i * spacing);
        const arc = row.onions ? APEX * (1 - (i / before) ** 2) : 0;
        if (i === 0 && row.drops) this._item("drops", lane, here, 1);
        else this._item("carrot", lane, here, row.wands ? .48 : .82 + arc);
        if (row.fork && i >= 0 && i % 3 === 0) this._item("carrot", -lane, here, .82);
      }
      if (row.drops) for (let i = 6; i < 60; i++) this._item("carrot", i % 3 - 1, distance(at + i / 12), .82);
    }

    /** A contact lens to bounce on, with gold along the flight. Nothing happens without a blink. */
    _spring(at) {
      this._item("lens", 0, distance(at));
      for (let i = -6; i < -3; i++) this._item("carrot", 0, distance(at + i * .13), .82);
      for (let i = 1; i <= 9; i++) {
        const t = i / 10;
        this._item("gold", 0, distance(at + t * FLIGHT), .82 + 4 * HIGH * t * (1 - t));
      }
      this._last = { at: at + FLIGHT, lane: 0, delay: BLINK_MAX, blink: true };
    }

    /** The road turns to one side. Look there in time, or run into the sign. */
    _corner(lane, at) {
      const z = distance(at);
      this._item("turn", lane, z);
      for (const side of [0, -lane]) this._item("wall", side, z + WALL, 0, .6);
      for (let i = -1; i <= 3; i++) this._item("carrot", lane, distance(at + i * .13), .82);
      // Then back to the middle, with time to see the new road.
      const back = at + Math.max(1.3, BEAT + latency(lane, 0) - this._last.delay);
      for (let i = -1; i <= 3; i++) this._item("carrot", 0, distance(back + i * .13), .82);
      this._rows.push({ at: back, lane: 0, act: "steer" });
      this._last = { at: back, lane: 0, delay: latency(lane, 0) };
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
      while (!this.lesson && distance(this._last.at) < end + 6) this._pattern();
      if (this._unsorted) {
        this._ahead.sort((a, b) => a.z - b.z);
        this._unsorted = false;
      }
      while (this._ahead.length && this._ahead[0].z <= end) {
        const item = this._ahead.shift();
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
        if (lane !== r.lane && !(this.lesson && row.act !== "steer")) {
          return { act: "steer", lane, in: Math.max(0, eta - AIR / 2) };
        }
        if (row.act === "steer") continue;
        if (row.act === "jump" && (this._onion === distance(row.at) - .45 || this._lens === distance(row.at))) continue;
        if (row.act === "duck" && this._wand > distance(row.at)) continue;
        return { act: row.act, lane, in: Math.max(0, eta - AIR / 2) };
      }
      return null;
    }

    steer(lane, age = 0) {
      const r = this.runner;
      if (this.phase === "over" || lane === r.lane || !LANES.includes(lane)) return;
      this._from = r.x; this._turn = 0;
      r.lane = lane;
      this._emit("steer", { lane });
      if (this._timely(age) && this._clear(lane, this._contactZ)) this._save("look");
    }

    _aheadIn(seconds) {
      return distance(this._road + seconds - (1 - SLOW) * Math.min(seconds, this.drops));
    }

    _jump() {
      const r = this.runner;
      this._slide = r.duck = 0;
      r.grounded = false; r.vy = GRAVITY * AIR / 2;
      this._emit("jump");
    }

    _fly() {
      const r = this.runner;
      this._flying = true;
      this._slide = r.duck = 0;
      // After a late blink the flight is shorter, so that it always ends at the same place.
      const speed = pace(this._road);
      const late = Math.max(0, (this.distance - this._lens) / speed);
      const duration = FLIGHT - late;
      r.grounded = false; r.vy = FLOAT * duration / 2 - r.y / duration;
      // Take all the gold along, wherever in the window the blink came.
      for (const i of this.items) if (i.kind === "gold" && i.z > this._lens && i.z < this._lens + 1.1 * FLIGHT * speed) i.pulled = true;
      this._emit("fly");
    }

    blink(age = 0) {
      if (this.phase === "over") return;
      if (this.stare !== null && this.time + this._fraction * STEP - age >= this._entered) {
        this.stare = null;
        for (const item of this.items) {
          if (item.kind === "gold" && !item.taken && item.z > this.distance) item.kind = "carrot";
        }
        this._emit("stare", { state: "broken" });
      }

      const r = this.runner;
      if (this._hopping || this._flying) return;
      const lens = this.items.find(i => i.kind === "lens" && i.z > this.distance - .25 * this.speed);
      if (lens && !r.lane && lens.z !== this._lens && lens.z <= this._aheadIn(.58)) {
        // Land on the lens even if a stray blink already started a jump.
        const wait = (lens.z - this.distance) / this.speed;
        this._lens = lens.z;
        this._dropping = false;
        if (wait < .05) return this._fly();
        this._hopping = true;
        this._slide = r.duck = 0;
        r.grounded = false; r.vy = GRAVITY * wait / 2 - r.y / wait;
        return this._emit("jump");
      }
      // Even at 12% speed a short wand can pass before the blink arrives.
      const here = this.phase === "close" ? this._contactZ : this.distance;
      const next = this.items.find(i => i.length && i.lane === r.lane && i.z + i.length >= here);
      const wand = next?.kind === "mascara" && next.z <= this._aheadIn(1.1);
      if (wand) this._wand = next.z + next.length;

      // A blink on the way down can be meant for the next onion. If it is
      // still too early to jump, finish this arc before taking off again.
      const left = r.grounded ? 0 : AIR / 2 + r.vy / GRAVITY;
      const onion = next?.kind === "onion" && next.z <= this._aheadIn(.58);
      if (onion) this._onion = next.z;
      if (!r.grounded && left > 0 && left <= BUFFER && next?.kind === "onion" &&
          next.z > this._aheadIn(left) && next.z <= this._aheadIn(left + .58)) {
        this._buffer = true;
        this._onion = next.z;
        return;
      }
      if (wand || !r.grounded) {
        this._slide = DUCK + .06;
        r.duck = 1;
        if (!r.grounded) {
          this._buffer = onion && next.z > this.distance;
          this._dropping = true;
          r.vy = -18;
        }
        this._emit("duck");
      } else this._jump();
      if (this._timely(age) && ((wand && this._hit.kind === "mascara") ||
          (onion && this._hit.kind === "onion"))) this._save("blink");
    }

    _timely(age) {
      return this.phase === "close" && age > this.time + this._fraction * STEP - this._contact + 1e-9;
    }

    _save(by) {
      this._emit("saved", { id: this._hit.id, by });
      this.phase = "run";
      this._speed();
      if (this._hit.kind === "wall") {
        const turn = this.items.find(i => i.kind === "turn" && i.z + WALL === this._hit.z);
        this._takeTurn(turn);
      }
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
        if (this._flying) dt = STEP * this.slow;  // the gold is spaced in seconds of road
        const gravity = this._flying ? FLOAT : GRAVITY;
        r.y += (r.vy - gravity * dt / 2) * dt;
        r.vy -= gravity * dt;
        if (r.y <= 0) {
          this._flying = false;
          r.y = r.vy = 0; r.grounded = true;
          if (this._dropping) this._slide = Math.max(DUCK, this._slide);
          this._dropping = false;
          if (this._hopping) {
            this._hopping = false;
            if (Math.abs(r.x) < 1.2) return this._fly();
          }
          this._emit("land");
          if (this._buffer) {
            this._buffer = false;
            this._jump();
          }
        }
      }
      r.duck = this._dropping || (r.grounded && this.distance <= this._wand) ? 1 : Math.min(1, this._slide / .06);
    }

    _pick(item) {
      const r = this.runner;
      item.taken = true;
      const { kind, id, x, y, z } = item;
      if (kind === "carrot" || kind === "gold") {
        if (this.lesson && this._rows[0]?.lane === item.lane && this._rows[0].act === "steer") {
          this._rows[0].collected = true;
        }
        this._emit("carrot", { id, x, y, z, streak: ++this._streak });
        this._eat(kind === "gold" ? 3 : 1);
      } else {
        this.drops = DROPS;
        this._emit("pick", { kind });
      }
    }

    /** Carrots are good for the eyes: enough of them give back a life, or sunglasses if no life is missing. */
    _eat(n) {
      this.carrots += n;
      if (this.lesson) return;
      const r = this.runner, life = this.lives < 3;
      this.meter += n;
      if (this.meter < this.full) return;
      if (!life && r.shield) {
        this.meter = this.full;
        return;
      }
      this.meter -= this.full; this.full += MORE;
      if (life) this.lives++;
      else r.shield = true;
      this._emit("heal", { what: life ? "life" : "shades", lives: this.lives });
    }

    _attract() {
      const r = this.runner;
      for (const item of this.items) {
        if (item.z > this.distance + 11 || (item.kind === "turn" && !item.passed)) break;
        if (item.taken || item.passed || (item.kind !== "carrot" && item.kind !== "gold")) continue;
        item.pulled ||= this.drops > 0;
        if (!item.pulled) continue;
        item.x += (r.x - item.x) * 7 * STEP;
        item.y += (r.y + .8 - item.y) * 7 * STEP;
      }
    }

    _blocked({ kind, z }) {
      const r = this.runner;
      if (kind === "wall" || kind === "finger") return true;
      if (kind === "chart") return r.y < CHART.height;
      if (kind === "onion") return z !== this._onion && r.y < ONION - .15 && r.vy <= 0;
      return !this._dropping && (r.y > 0 || 1.9 - r.duck * (1.9 - CROUCH) > WAND);
    }

    _clear(lane, z) {
      return !this.items.some(i => i.length && i.lane === lane && i.z <= z && z <= i.z + i.length);
    }

    _takeTurn(item) {
      item.passed = true;
      for (const i of this.items) if (i.kind === "wall" && i.z === item.z + WALL) i.passed = true;
      this._emit("turn", { lane: item.lane, z: item.z });
    }

    _check() {
      const r = this.runner;
      for (const item of this.items) {
        const dz = this.distance - item.z;
        if (dz < -.65) break;
        if (item.passed || item.taken) continue;
        const dx = Math.abs(r.x - item.x);
        if (item.kind === "gate") {
          if (dz < 0) continue;
          item.passed = true;
          if (!item.variant) {
            this._entered = this.time;
            this.stare = STARE;
            this._emit("stare", { state: "start" });
          } else if (this.stare !== null) {
            this.stare = null;
            this._emit("stare", { state: "held", bonus: 15 });
            this._eat(15);
          }
          continue;
        }
        if (item.kind === "turn") {
          // After a crash, or with sunglasses, the runner finds the way alone.
          if (dz < 0 || (r.lane !== item.lane && dz < WALL + .7)) continue;
          this._takeTurn(item);
          continue;
        }
        if (!item.length) {
          if (dz > .65) {
            item.passed = true;
            if (item.kind === "carrot") this._streak = 0;
          } else if (item.pulled || (item.kind !== "decoy" && item.kind !== "lens" &&
              dx < 1.18 && (item.kind === "drops" || Math.abs(r.y + .9 - item.y) < 1.45))) {
            this._pick(item);
          }
          continue;
        }
        const reach = item.kind === "onion" ? 1.22 : CHART.width / 2 + .36;
        if (dz > item.length - .06) {
          item.passed = true;
          if (dx >= reach && dx < reach + .32) this._emit("near", { id: item.id });
        } else if (dz >= .06 && dx < reach && !r.safe && this._blocked(item)) {
          // A turn already underway gets the benefit of its destination.
          if (r.lane !== item.lane && this._clear(r.lane, this.distance)) continue;
          this._hit = item; this._contact = this.time; this._contactZ = this.distance;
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
        if (!this.lesson) {
          const near = this._aheadIn(1), far = this._aheadIn(2.5);
          this.items = this.items.filter(i => !i.length || i.z < near || i.z > far);
          this._rows = this._rows.filter(row => {
            const z = distance(row.at) - (row.act === "jump" ? .45 : row.act === "duck" ? .3 : .6);
            return z < near || z > far;
          });
        }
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
      if (!this.lesson && this._frames % (STAGE * HZ) === 0) this._emit("stage", { n: ++this.stage });
      if (this.stare !== null) this.stare = countdown(this.stare, STEP);
      this._road += STEP * this.slow;
      this.distance = distance(this._road);
      this.drops = countdown(this.drops, STEP);
      this._move(STEP * (this.phase === "close" ? CLOSE : 1));
      if (this.phase === "close") {
        if (this.time - this._contact >= GRACE - 1e-9) this._crash();
      } else {
        this._attract();
        this._check();
      }
      this._speed();

      const row = this._rows[0];
      if (row && (row.collected || this._road > row.at + .46)) {
        this._rows.shift();
        if (this.lesson) {
          const success = row.act === "steer" ? row.collected : !this._failed;
          this._teach(LESSONS.indexOf(this.lesson) + (success ? 1 : 0));
        }
      }
      for (const item of this.items) {
        if (item.kind !== "finger" || item.down || item.z > this.distance + 1.2 * this.speed / this.slow) continue;
        item.down = true;
        this._emit("stab", { id: item.id, lane: item.lane });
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
