"use strict";
const LookOutWorld = (() => {
  const HZ = 120, STEP = 1 / HZ, LANE = 2.4, LANES = [-1, 0, 1];
  const LEFT = .21, RIGHT = .37, BACK_LEFT = .37, BACK_RIGHT = .21;
  const BLINK_MAX = .27, STARE = 3.2, BUFFER = .25;
  const BEAT = 1.25, SWING = 1.5, ROOM = 30, END = 3 * ROOM, RAMP = 65;
  const TURN = .2, AIR = .72, APEX = 1.9, DUCK = .65, GRAVITY = 8 * APEX / AIR ** 2;
  const FLIGHT = 1.5, HIGH = 4.2, FLOAT = 8 * HIGH / FLIGHT ** 2;  // a jump from a sponge
  const GRACE = .4, CLOSE = .12, SLOW = .85, DROPS = 6;
  const HEAL = 150, MORE = 150;      // carrots for the first new eye, and how much more for each next one
  const WALL = 2.2;                  // how far the road goes on behind a turn
  const CHART = { width: 2, height: 2.6, length: 1.2 }, VIEW = 90;
  const ONION = 1.1, WAND = 1.05, CROUCH = .9;
  const LESSONS = ["left", "right", "jump", "duck", "done"];
  const ease = t => t * t * (3 - 2 * t);
  const countdown = (seconds, dt) => seconds <= dt + 1e-9 ? 0 : seconds - dt;
  const difficulty = t => ease(Math.min(1, t / RAMP));

  // Integrate the speed curve once. Patterns are written in seconds of road,
  // so a slowdown stretches the gaps without moving anything already in sight.
  function integral(t) {
    const u = Math.min(1, t / RAMP);
    return RAMP * u ** 3 * (1 - u / 2) + Math.max(0, t - RAMP);
  }

  // Read each line from the middle. Side rows can face either way.
  const out = { side: true, charts: [0] }, gap = { side: true, charts: [-1, 0] };
  const fork = { ...out, fork: true, rich: true }, hold = { ...gap, length: 10 };
  const middle = { charts: [-1, 1] }, tunnel = { ...middle, length: 10, rich: true };
  const narrow = { charts: [1], narrow: true }, feast = { rich: true };
  const hop = { onions: LANES }, stair = { onions: [0], charts: [1] };
  const low = { wands: [0] }, duck = { wands: LANES };
  const corner = { side: true, corner: true }, spring = { sponge: true };
  const phrases = [
    [out, middle], [fork, tunnel], [hold, middle], [gap, middle], [stair, low],
    [hold, tunnel], [hop, low], [low, hop], [hop, duck], [duck, hop],
    [gap, middle, hop], [out, middle, low],
    [hop, gap, middle], [stair, out, tunnel], [low, gap, middle], [gap, narrow, tunnel],
    [gap, gap, middle], [out, gap, tunnel], [hold, middle, stair], [fork, middle, hop],
    [out, middle, gap, middle], [gap, middle, fork, tunnel], [gap, gap, gap, middle],
    [stair, gap, middle, hop], [hop, low, out, middle], [low, hold, middle, hop],
    [hop, out, gap, middle], [fork, middle, low, hop], [hold, gap, middle, low],
    [duck, gap, tunnel], [gap, middle, duck], [stair, duck, hold, middle],
    [duck, out, gap, middle], [gap, gap, middle, duck], [hop, duck, gap, middle],
    [duck, hop, fork, middle]
  ];

  function latency(from, lane, blink) {
    if (blink) return BLINK_MAX;
    if (lane) return lane < 0 ? LEFT : RIGHT;
    return from < 0 ? BACK_LEFT : BACK_RIGHT;
  }

  class World {
    constructor({ seed = 1, lessons = false, day = 1 } = {}) {
      this.day = day;
      this.place = this.progress = 0;
      const extra = lessons ? 0 : Math.min(.2, (day - 1) * .04);
      this._start = extra ? 9 + 8 * difficulty(35) + 17 * (extra - .04) : 9;
      this._gain = 17 * (1 + extra) - this._start;
      this._kitchen = this._distance(ROOM);
      this._bathroom = this._distance(2 * ROOM);
      this._bed = this._distance(END);
      this.time = this.distance = this.carrots = this.drops = 0;
      this.meter = 0; this.full = HEAL;  // carrots since the last new eye, and how many it takes
      this.speed = this._start;
      this.lives = 3; this.phase = "run"; this.slow = 1;
      this.runner = { x: 0, y: 0, vx: 0, vy: 0, lane: 0, grounded: true,
        duck: 0, shield: false, safe: 0, hurt: Infinity };
      this.items = [];
      this.lesson = this.stare = null;
      this._sharp = this._short = 0;
      this._seed = Math.imul(seed, 2654435761) >>> 0;
      this._events = []; this._rows = []; this._ahead = [];
      this._frames = this._fraction = this._road = this._id = this._streak = 0;
      this._onion = this._wand = this._sponge = -Infinity; this._buffer = this._hopping = this._flying = false;
      this._turn = TURN; this._slide = 0; this._dropping = false;
      this._recent = []; this._sides = [];
      this._last = { at: 0, lane: 0, delay: 0 };
      this._sign = day > 1 ? 0 : Infinity;
      if (lessons) this._teach(0);
      else this._course();
      this._fill();
    }

    _pace(t) { return this._start + this._gain * difficulty(t); }
    _distance(t) { return this._start * t + this._gain * integral(t); }

    _place(z) {
      return this.lesson || z < this._kitchen ? 0 : z < this._bathroom ? 1 : 2;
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
        taken: false, passed: false, variant, place: this._place(z) });
      this._unsorted = true;
    }

    _side() {
      const [a, b] = this._sides;
      const avoid = this._last.lane || (a === b && a);
      const side = avoid ? -avoid : this._random(2) ? 1 : -1;
      this._sides = [b, side];
      return side;
    }

    // Write the whole day in road seconds. Each phrase ends in the middle.
    _course() {
      const first = 10 + this._random(21) / 10;
      const eyeTest = this.day === 1 ? 0 : this._random(3);
      const sponge = this.day === 1 ? 2 : this._random(3);
      this._patterns(first - 1.45);
      this._cornerAt(first);
      this._patterns(19.2);
      if (eyeTest === 0) this._stretch(20);
      else this._patterns(22.8);
      this._drops(24.3);
      if (sponge === 0) this._springAt(26);
      else if (this.day > 1) this._patterns(28.4);
      this._door(1);

      this._patterns(36.25);
      this._cornerAt(37.7);
      if (eyeTest === 1) this._stretch(40.7);
      else this._patterns(43.6);
      this._drops(45);
      if (sponge === 1) this._springAt(47);
      this._patterns(51.7);
      this._cornerAt(53.2);
      this._patterns(58.4);
      this._door(2);

      this._patterns(64.6);
      if (this.day === 1) this._springAt(66);
      if (eyeTest === 2) {
        this._cornerAt(67.5);
        this._stretch(70.7);
      } else {
        this._patterns(70.55);
        this._cornerAt(72);
      }
      this._drops(75);
      if (sponge === 2) this._springAt(77);
      this._patterns(86.9);
      for (let i = 1; i <= 15; i++) this._item("carrot", 0, this._distance(END - i * .16), .82);
      this._item("bed", 0, this._bed);
    }

    _door(n) {
      const at = ROOM * n;
      this._item("door", 0, this._distance(at), 0, 0, n);
      this._short = 0;
      this._last = { at: at + .11, lane: 0, delay: BACK_LEFT };
    }

    _cornerAt(at) {
      const lane = this._side();
      this._row(corner, lane, lane, at);
    }

    _springAt(at) { this._row(spring, 0, 1, at); }

    _patterns(end) {
      while (this._last.at + 2 * BEAT <= end) {
        const t = this._last.at;
        const choices = phrases.filter(rows => {
          if (this.day > 1 && rows.length === 2 && !rows[0].side) return false;
          if (this._recent.includes(rows) || (t < 15 && rows.includes(duck))) return false;
          if (!t && !rows[0].side) return false;
          if (this._last.blink && !rows[0].side) return false;
          // Leave space for either direction, including the slower look back.
          for (const side of [-1, 1]) {
            let last = this._last;
            for (const row of rows) last = this._nextRow(last, row, last.lane ? -last.lane : side);
            if (last.at > end) return false;
          }
          return true;
        });
        if (!choices.length) return;
        const pairs = choices.filter(rows => rows.length === 2);
        const pool = pairs.length && !this._random(2) ? pairs : choices;
        const rows = pool[this._random(pool.length)];
        this._recent.unshift(rows);
        if (this._recent.length > 4) this._recent.pop();
        for (let row of rows) {
          if (this.day > 1 && row === gap) row = hold;
          const mirror = row.side ? this._side() : this._last.lane || (this._random(2) ? 1 : -1);
          this._last = this._nextRow(this._last, row, mirror);
          this._row(row, this._last.lane, mirror, this._last.at);
        }
      }
    }

    _nextRow(last, row, mirror) {
      const beat = this.day === 1 ? 1.38 - .13 * difficulty(last.at) : BEAT;
      const lane = row.side ? mirror : 0;
      const blink = row.onions || row.wands;
      const delay = latency(last.lane, lane, blink);
      const min = Math.abs(last.lane - lane) === 2 ? SWING : BEAT;
      // Leave room to react, confirm, and exit a long wall before turning.
      const wall = last.length ? last.length / this._pace(last.at) + .55 : 0;
      const at = last.at + Math.max(beat, min + delay - last.delay, min, wall);
      return { at, lane, delay, blink, length: row.length };
    }

    _stretch(start) {
      const end = start + STARE;
      this._item("gate", 0, this._distance(start), 0, 0, 0);
      const side = this._random(3) ? this._side() : 0;
      if (side) {
        this._rows.push({ at: start + .85, lane: side, act: "steer" },
          { at: start + 2.45, lane: 0, act: "steer" });
      }
      for (let i = 1; i < 32; i++) {
        const lane = i >= 7 && i < 23 ? side : 0;
        if (side && (i === 5 || i === 6 || i === 21 || i === 22)) continue;
        this._item("gold", lane, this._distance(start + i / 10), .82);
      }
      this._item("gate", 0, this._distance(end), 0, 0, 1);
    }

    _drops(at) {
      this._row({ ...feast, drops: true }, 0, 1, at);
      this._last = { at: at + (this.day === 1 ? 1 : .1), lane: 0, delay: BACK_LEFT };
    }

    _row(row, lane, mirror, at) {
      const act = row.onions || row.sponge ? "jump" : row.wands ? "duck" : "steer";
      const z = this._distance(at);
      this._rows.push({ at, lane, act });
      if (row.corner) return this._corner(lane, at);
      if (row.sponge) return this._spring(at);
      const place = this._place(z);
      // Only one finger can stab at a time.
      const short = row.charts && !row.length && !row.narrow;
      const poke = short && (place || this.day > 1) &&
        (this._short++ % 3 === 0 || place === 1 && row.charts.length === 1);
      for (const side of row.charts || []) {
        const length = row.narrow ? this._pace(at) * 1.1 : row.length || CHART.length;
        const block = poke && side === row.charts[0] ? "finger" : "chart";
        this._item(block, side * mirror || 0, z - CHART.length / 2, 0, length);
      }
      if (row.narrow) this._item("chart", -mirror, this._distance(at + .5), 0, this._pace(at) * .6);
      if (row.onions) for (const side of row.onions) this._item("onion", side, z - .45, 0, .9);
      if (row.wands) for (const side of row.wands) this._item("mascara", side, z - .3, WAND, .6);
      // From the second day on, the optician puts up signs that point the wrong way.
      if (row.charts && !place && z >= this._sign) {
        this._item("decoy", -lane || mirror, z);
        this._sign = this._distance(at + 4 + this._random(5));
      }

      const spacing = row.rich ? .082 : row.onions ? .12 : .16;
      const before = row.rich ? 2 : row.onions ? 3 : 1;
      const after = row.length ? Math.floor(row.length / this._pace(at) / spacing) : row.rich ? 8 : before;
      for (let i = -before; i <= after; i++) {
        const here = this._distance(at + i * spacing);
        const arc = row.onions ? APEX * (1 - (i / before) ** 2) : 0;
        if (i === 0 && row.drops) this._item("drops", lane, here, 1);
        else this._item("carrot", lane, here, row.wands ? .48 : .82 + arc);
        if (row.fork && i >= 0 && i % 3 === 0) this._item("carrot", -lane, here, .82);
      }
      if (row.drops) {
        const count = this.day > 1 ? 22 : place === 0 ? 60 : 30;
        for (let i = 6; i < count; i++) this._item("carrot", i % 3 - 1, this._distance(at + i / 12), .82);
      }
    }

    /** A sponge to bounce on, with gold along the flight. Nothing happens without a blink. */
    _spring(at) {
      this._item("sponge", 0, this._distance(at));
      for (let i = -6; i < -3; i++) this._item("carrot", 0, this._distance(at + i * .13), .82);
      for (let i = 1; i <= 9; i++) {
        const t = i / 10;
        this._item("gold", 0, this._distance(at + t * FLIGHT), .82 + 4 * HIGH * t * (1 - t));
      }
      this._last = { at: at + FLIGHT, lane: 0, delay: BLINK_MAX, blink: true };
    }

    /** The road turns to one side. Look there in time, or run into the sign. */
    _corner(lane, at) {
      const z = this._distance(at);
      this._item("turn", lane, z);
      for (const side of [0, -lane]) this._item("wall", side, z + WALL, 0, .6);
      for (let i = -1; i <= 3; i++) this._item("carrot", lane, this._distance(at + i * .13), .82);
      // Then back to the middle, with time to see the new road.
      const back = at + Math.max(1.3, BEAT + latency(lane, 0) - latency(0, lane));
      for (let i = -1; i <= 3; i++) this._item("carrot", 0, this._distance(back + i * .13), .82);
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

    _finished() { return this.phase === "over" || this.phase === "home"; }

    // "in" targets confirmation. Start reacting one human + detector delay earlier.
    plan() {
      if (this._finished()) return null;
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
        if (row.act === "jump" && (this._onion === this._distance(row.at) - .45 || this._sponge === this._distance(row.at))) continue;
        if (row.act === "duck" && this._wand > this._distance(row.at)) continue;
        return { act: row.act, lane, in: Math.max(0, eta - AIR / 2) };
      }
      return null;
    }

    steer(lane, age = 0) {
      const r = this.runner;
      if (this._finished() || lane === r.lane || !LANES.includes(lane)) return;
      this._from = r.x; this._turn = 0;
      r.lane = lane;
      this._emit("steer", { lane });
      if (this._timely(age) && this._clear(lane, this._contactZ)) this._save("look");
    }

    _aheadIn(seconds) {
      return this._distance(this._road + seconds - (1 - SLOW) * Math.min(seconds, this.drops));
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
      const speed = this._pace(this._road);
      const late = Math.max(0, (this.distance - this._sponge) / speed);
      const duration = FLIGHT - late;
      r.grounded = false; r.vy = FLOAT * duration / 2 - r.y / duration;
      // Take all the gold along, wherever in the window the blink came.
      for (const i of this.items) if (i.kind === "gold" && i.z > this._sponge && i.z < this._sponge + 1.1 * FLIGHT * speed) i.pulled = true;
      this._emit("fly");
    }

    blink(age = 0) {
      if (this._finished()) return;
      if (this.stare !== null && this.time + this._fraction * STEP - age >= this._entered) {
        this.stare = null;
        for (const item of this.items) {
          if (item.kind === "gold" && !item.taken && item.z > this.distance) item.kind = "carrot";
        }
        this._emit("stare", { state: "broken" });
      }

      const r = this.runner;
      if (this._hopping || this._flying) return;
      const sponge = this.items.find(i => i.kind === "sponge" && i.z > this.distance - .25 * this.speed);
      if (sponge && !r.lane && sponge.z !== this._sponge && sponge.z <= this._aheadIn(.58)) {
        // Land on the sponge even if a stray blink already started a jump.
        const wait = (sponge.z - this.distance) / this.speed;
        this._sponge = sponge.z;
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
        this._takeTurn(turn, false);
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
        // The gold above a sponge is only for those who bounce.
        item.pulled ||= this.drops > 0 && (item.kind !== "gold" || item.y < 1.5);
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

    _takeTurn(item, sharp) {
      item.passed = true;
      for (const i of this.items) if (i.kind === "wall" && i.z === item.z + WALL) i.passed = true;
      this._sharp = sharp ? this._sharp + 1 : 0;
      const fields = { lane: item.lane, z: item.z };
      if (this._sharp === 3) {
        fields.bonus = 10;
        this._sharp = 0;
      }
      this._emit("turn", fields);
      if (fields.bonus) this._eat(fields.bonus);
    }

    _check() {
      const r = this.runner;
      for (const item of this.items) {
        const dz = this.distance - item.z;
        if (dz < -.65) break;
        if (item.passed || item.taken) continue;
        const dx = Math.abs(r.x - item.x);
        if (item.kind === "door" || item.kind === "bed") {
          if (dz < 0) continue;
          item.passed = true;
          if (item.kind === "bed") {
            this.phase = "home";
            return this._emit("home", { day: this.day });
          }
          this.place = item.variant;
          this._emit("place", { n: this.place });
          continue;
        }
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
          if (dz < 0) continue;
          if (r.lane !== item.lane) {
            item.late = true;
            if (dz < WALL + .7) continue;
          }
          this._takeTurn(item, !item.late);
          continue;
        }
        if (!item.length) {
          if (dz > .65) {
            item.passed = true;
            if (item.kind === "carrot") this._streak = 0;
          } else if (item.pulled || (item.kind !== "decoy" && item.kind !== "sponge" &&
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
      this._sharp = 0;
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
            const z = this._distance(row.at) - (row.act === "jump" ? .45 : row.act === "duck" ? .3 : .6);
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
      this.speed = this._pace(this._road) * this.slow;
    }

    _step() {
      this.time = ++this._frames / HZ;
      if (this.stare !== null) this.stare = countdown(this.stare, STEP);
      this._road += STEP * this.slow;
      if (!this.lesson) {
        const next = (this.place + 1) * ROOM;
        if (Math.abs(this._road - next) < 1e-9) this._road = next;
        if (this._road > END) this._road = END;
      }
      this.distance = this._distance(this._road);
      if (!this.lesson) this.progress = this._road / END;  // each place takes a third of it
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
      if (!(dt > 0 && Number.isFinite(dt)) || this._finished()) return;
      this._fraction += dt * HZ;
      const frames = Math.floor(this._fraction + 1e-8);
      this._fraction -= frames;
      for (let i = 0; i < frames && !this._finished(); i++) this._step();
    }
  }
  return World;
})();
if (typeof module !== "undefined") module.exports = LookOutWorld;
