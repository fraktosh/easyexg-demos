"use strict";
const LookOutSound = (() => {
  // Degrees of C major, starting at middle C. A zero in the tune is a rest.
  const major = [0, 2, 4, 5, 7, 9, 11];
  const note = n => 440 * 2 ** ((major[(n - 1) % 7] - 9) / 12 + Math.floor((n - 1) / 7));
  const roots = [1, 6, 4, 5, 1, 6, 2, 5, 4, 5, 3, 6, 2, 5, 1, 5];
  const tune = [
    // A
    [3, 0, 5, 6, 0, 5, 3, 0], [0, 1, 3, 0, 6, 0, 0, 0],
    [4, 0, 6, 8, 0, 6, 4, 0], [0, 2, 0, 3, 2, 0, 0, 5],
    [3, 0, 5, 6, 0, 5, 8, 0], [0, 6, 8, 0, 10, 0, 8, 0],
    [6, 0, 0, 4, 0, 2, 3, 4], [5, 0, 0, 0, 0, 2, 0, 3],
    // B
    [0, 6, 0, 8, 0, 9, 10, 0], [9, 0, 7, 0, 5, 0, 0, 6],
    [0, 5, 0, 7, 0, 8, 9, 0], [8, 0, 6, 0, 3, 0, 0, 1],
    [2, 4, 0, 6, 0, 0, 4, 0], [5, 7, 0, 9, 0, 0, 7, 0],
    [8, 0, 5, 3, 0, 1, 0, 0], [0, 0, 2, 0, 5, 0, 0, 2],
  ];

  function random(seed) {
    return () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  return class LookOutSound {
    constructor() {
      this._on = false;
      this._place = 0;
      this._voices = new Map();
      this._schedule = this._schedule.bind(this);
    }

    _init() {
      const ctx = this._ctx = new AudioContext();
      const noise = random(31);
      this._hiss = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const samples = this._hiss.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = noise() * 2 - 1;

      // Soft limiter. Even a whole frame of coincident hits stays below full scale.
      this._out = ctx.createWaveShaper();
      this._out.curve = Float32Array.from({ length: 4097 }, (_, i) => .92 * Math.tanh((i - 2048) / 1536));
      this._out.connect(ctx.destination);
      this._music = ctx.createBiquadFilter();
      this._music.type = "lowpass";
      this._music.Q.value = 0;
      this._music.connect(this._out);
    }

    get on() { return this._on; }
    set on(value) {
      if (value) {
        if (!this._ctx) this._init();
        clearTimeout(this._sleep);
        this._on = true;
        this._ctx.resume();
      } else if (this._on) {
        this._on = false;
        this._stopLoop(true);
        if (this._scene !== "over" && this._scene !== "home") this._scene = null;
        this._sleep = setTimeout(() => this._ctx.suspend(), 65);
      }
    }

    // Every source owns its envelope and any filter or panner before it.
    _play(nodes, at, length, level, attack, out) {
      const ctx = this._ctx, source = nodes[0], envelope = ctx.createGain(), gain = envelope.gain;
      gain.value = 0;
      gain.setValueAtTime(0, at);
      gain.linearRampToValueAtTime(level, at + attack);
      gain.exponentialRampToValueAtTime(.0001, at + length - .004);
      gain.linearRampToValueAtTime(0, at + length);
      nodes.push(envelope);
      for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
      envelope.connect(out);
      const fade = () => {
        const t = ctx.currentTime;
        if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(t);
        else {
          const value = t < at ? 0 : gain.value;
          gain.cancelScheduledValues(t);
          gain.setValueAtTime(value, t);
        }
        gain.linearRampToValueAtTime(0, t + .025);
        source.stop(t + .03);
      };
      this._voices.set(source, { out, fade });
      source.onended = () => {
        for (const node of nodes) node.disconnect();
        this._voices.delete(source);
        if (this._breath === source) this._breath = null;
      };
      source.start(at);
      source.stop(at + length);
    }

    _tone(at, hz, length, level, to = hz, type = "sine", out = this._out) {
      const osc = this._ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(hz, at);
      if (hz !== to) osc.frequency.exponentialRampToValueAtTime(to, at + length * .4);
      this._play([osc], at, length, level, .005, out);
    }

    _noise(at, hz, to, length, level, attack, pan = 0, out = this._out) {
      const source = this._ctx.createBufferSource(), filter = this._ctx.createBiquadFilter();
      source.buffer = this._hiss;
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(hz, at);
      filter.frequency.exponentialRampToValueAtTime(to, at + length * .75);
      const nodes = [source, filter];
      if (pan) {
        const panner = this._ctx.createStereoPanner();
        panner.pan.value = pan;
        nodes.push(panner);
      }
      this._play(nodes, at, length, level, attack, out);
      return source;
    }

    _pluck(at, hz, level, out = this._out) {
      this._tone(at, hz, .32, level, hz, "triangle", out);
      this._tone(at, hz * 2, .095, level * .3, hz * 2, "sine", out);
    }

    _step(at, step) {
      const bar = Math.floor(step / 8) % tune.length, i = step % 8, root = roots[bar];
      const out = this._music, melody = tune[bar][i];
      if (this._scene === "front") {
        if (!i) this._tone(at, note(root) / 2, .62, .052, note(root) / 2, "sine", out);
        if (melody && (i === 2 || i === 5)) this._pluck(at, note(melody), .032, out);
        return;
      }

      const b = bar >= 8, accent = this._random();
      if (!i || i === 4 || (b && i === 3) || (i === 7 && accent < .28)) {
        const hz = note(root + (i === 4 ? 4 : 0)) / (i === 3 ? 2 : 4);
        this._tone(at, hz * 1.04, i % 2 ? .22 : .46, .14, hz, "triangle", out);
      }
      if (!i || i === (b && bar % 2 ? 5 : 4)) this._tone(at, 112, .24, .16, 43, "sine", out);
      // The last life: a heart beats along, lub-dub.
      if (this._last && i % 4 < 2) this._tone(at, i % 4 ? 98 : 82, .19, i % 4 ? .11 : .17, 52, "triangle", out);
      if (i % 2 || accent < .38) {
        const level = (i % 2 ? .06 : .027) * (.8 + .4 * accent);
        if (this._place === 1) {
          // Two soft strokes of a shaker.
          this._noise(at, 4200, 7600, .09, level, .023, -.24, out);
          this._noise(at + .064, 7200, 3600, .095, level * .6, .018, .24, out);
        } else if (this._place === 2) {
          this._noise(at, 5400, 2600, .12, level * .6, .02, .22, out);
        } else this._noise(at, 8200, 4600, .09, level, .006, .22, out);
      }
      const n = melody || (i === 7 && accent > .65 ? root + 2 : 0);
      if (n) {
        const hz = note(n), level = .083 + accent * .018;
        if (this._place === 1) {
          this._tone(at, hz, .39, level * .8, hz, "sine", out);
          this._tone(at, hz / 2, .27, level * .42, hz / 2, "triangle", out);
        } else if (this._place === 2) {
          this._tone(at, hz, .48, level * .72, hz, "sine", out);
        } else this._pluck(at, hz, level, out);
        if (this._wet || this._place === 2) {
          this._tone(at + .14, hz * 1.01, .34, this._wet ? .038 : .024, hz, "sine", out);
        }
      }
    }

    // The audio clock keeps time between draws. Skip missed eighths after a long sleep.
    _schedule() {
      if (!this._on || this._scene === "over" || this._scene === "home") return;
      const now = this._ctx.currentTime;
      const ahead = typeof document !== "undefined" && document.hidden ? 1.3 : .16;
      if (this._next < now) {
        const missed = Math.ceil((now - this._next) * this._bpm * this._rate / 30);
        this._tick += missed;
        this._next += missed * 30 / (this._bpm * this._rate);
      }
      while (this._next < now + ahead) {
        this._bpm += (this._target - this._bpm) * .18;
        const eighth = 30 / (this._bpm * this._rate);
        this._step(this._next + (this._tick % 2 ? .09 * eighth : 0), this._tick);
        this._tick++;
        this._next += eighth;
      }
    }

    _stopLoop(all = false) {
      clearInterval(this._timer);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this._schedule);
      for (const v of this._voices.values()) if (all || v.out === this._music) v.fade();
    }

    _feel(close, wet, slow = 1) {
      const t = this._ctx.currentTime, rate = close ? .45 : .38 + .62 * slow;
      if (close !== this._close || wet !== this._wet) {
        if (!close) this._voices.get(this._breath)?.fade();
        this._music.frequency.setTargetAtTime(close ? 320 : wet ? 1450 : 16000, t, close ? .025 : .012);
        this._close = close;
        this._wet = wet;
      }
      if (this._rate !== rate && this._next > t) this._next = t + (this._next - t) * this._rate / rate;
      this._rate = rate;
    }

    frame(world, scene) {
      if (!this._on) return;
      if (scene === "home" || (scene === "run" && world.phase === "home")) return this._home();
      if (scene === "over" || (scene === "run" && world.phase === "over")) return this._over();
      const run = scene === "run", slow = run ? world.slow || 1 : 1;
      this._place = run ? world.place : 0;
      // The world has already multiplied road speed by slow.
      const pace = run ? world.speed / slow : 9;
      this._target = 112 + 36 * Math.max(0, Math.min(1, (pace - 9) / 8));
      this._feel(run && world.phase === "close", run && world.drops > 0, slow);
      this._last = run && world.lives === 1;
      if (scene === this._scene) {
        if (this._next < this._ctx.currentTime + .08) this._schedule();
        return;
      }
      this._stopLoop();
      this._scene = scene;
      this._bpm = this._target;
      this._tick = 0;
      this._random = random(17);
      this._next = this._ctx.currentTime + .012;
      this._schedule();
      this._timer = setInterval(this._schedule, 40);
      if (typeof document !== "undefined") document.addEventListener("visibilitychange", this._schedule);
    }

    _home() {
      if (this._scene === "home") return;
      this._stopLoop(true);
      this._scene = "home";
      this._feel(false, false);
      const t = this._ctx.currentTime + .06, out = this._music;
      // Rock down to a quiet C major chord.
      this._tone(t, note(5) / 2, .86, .09, note(5) / 2, "sine", out);
      this._tone(t, note(5), .64, .105, note(5), "sine", out);
      this._tone(t + .28, note(3), .65, .09, note(3), "sine", out);
      this._tone(t + .59, note(2), .63, .075, note(2), "sine", out);
      for (const n of [1, 5, 10]) this._tone(t + .98, note(n) / 2, 1.25, .066, note(n) / 2, "sine", out);
    }

    _over() {
      if (this._scene === "over") return;
      this._stopLoop();
      this._scene = "over";
      this._feel(false, false);
      const t = this._ctx.currentTime + .12, out = this._music;
      this._tone(t, note(5), .32, .125, note(5), "triangle", out);
      this._tone(t + .18, note(3), .42, .12, 311, "triangle", out);
      this._tone(t + .46, note(2), .48, .11, 277, "triangle", out);
      this._tone(t + .86, note(1) / 2, .73, .16, 83, "triangle", out);
      this._pluck(t + 1.19, note(8), .06, out);
    }

    event(e) {
      if (!this._on) return;
      const t = this._ctx.currentTime + .004;
      switch (e.type) {
        case "carrot": {
          // Crossfade octaves so even a very long streak can keep climbing.
          const step = (e.streak || 1) - 1, i = step % 5;
          const hz = note([1, 2, 3, 5, 6][i]), angle = i * Math.PI / 10;
          if (step < 5) this._pluck(t, hz, .105);
          else {
            this._pluck(t, hz * 2, .105 * Math.cos(angle));
            if (i) this._pluck(t, hz, .105 * Math.sin(angle));
          }
          this._noise(t, 5100, 1400, .066, .13, .003);
          break;
        }
        case "jump":
          this._tone(t, 245, .32, .12, 860, "triangle");
          break;
        case "land":
          this._tone(t, 142, .15, .105, 62);
          this._noise(t, 1250, 320, .11, .12, .006);
          break;
        case "duck":
          this._tone(t, 390, .22, .085, 96);
          this._noise(t, 3300, 450, .48, .14, .04);
          break;
        case "look":
        case "steer":
          this._noise(t, 720, 2650, .24, .125, .067, .72 * (e.side ?? e.lane));
          break;
        case "close":
          this._feel(true, this._wet);
          this._breath = this._noise(t, 500, 1650, .48, .19, .19);
          break;
        case "saved":
          this._feel(false, this._wet, this._wet ? .65 : 1);
          this._pluck(t, note(8), .145);
          this._pluck(t + .09, note(12), .135);
          break;
        case "turn":
          this._noise(t, 480, 3900, .42, .2, .12, .8 * e.lane);
          this._tone(t, 180, .34, .07, 460, "triangle");
          break;
        case "fly":
          this._tone(t, 150, .5, .17, 940, "triangle");
          this._tone(t + .06, 300, .62, .07, 1880);
          this._noise(t + .05, 700, 5200, .7, .1, .2);
          break;
        case "stab":
          this._tone(t, 150, .22, .12, 48, "sine");
          this._noise(t, 900, 240, .12, .08, .004, .6 * e.lane);
          break;
        case "heal":
          [1, 3, 5, 8, 10].forEach((n, i) => this._pluck(t + i * .075, note(n), .12));
          break;
        case "near":
          this._noise(t, 5400, 880, .145, .17, .033);
          break;
        case "crash": {
          const hz = e.kind === "onion" ? 225 : e.kind === "chart" ? 130 : e.kind === "mascara" ? 410 : 175;
          this._tone(t, hz, .4, .24, hz * .36, "triangle");
          this._tone(t + .035, hz * 1.48, .28, .1, hz * 1.86);
          this._noise(t, hz * 12, 420, .16, .21, .004);
          break;
        }
        case "shield":
          this._noise(t, 6500, 1100, .32, .18, .008);
          for (const n of [5, 8, 10]) this._tone(t, note(n) * 2, .36, .07, note(n));
          break;
        case "pick":
          if (e.kind === "drops") {
            this._tone(t, 340, .19, .135, 780);
            this._tone(t + .11, 530, .25, .11, 1350);
          } else {
            this._pluck(t, note(5), .13);
            this._pluck(t + .07, note(7), .095);
            this._pluck(t + .14, note(9), .115);
          }
          break;
        case "place":
          this._place = e.n;
          this._tone(t, note(12), .67, .105);
          this._tone(t + .16, note(8), .88, .105);
          break;
        case "home":
          this._home();
          break;
        case "lesson":
          this._tone(t, note(9), .48, .085);
          break;
        case "over":
          this._over();
          break;
        case "start":
          this._noise(t, 420, 4300, .55, .14, .28);
          for (let i = 0; i < 8; i++) this._tone(t + i * (.064 - i * .003), 175 + 33 * i, .062, .09, 95);
          this._pluck(t + .36, note(8), .12);
          break;
      }
    }
  };
})();
if (typeof module !== "undefined") module.exports = LookOutSound;
