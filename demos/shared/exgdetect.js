// exgdetect for the browser and Node: a port of src/exgdetect with the same names and the
// same results. tests/test_js_port.py compares the two event by event.
// Plain script, so demos work from file://. In a page it defines the global ExgDetect.
"use strict";
const ExgDetect = (() => {
  const NOTHING = [];
  const BUTTER2 = [Math.SQRT1_2];
  const BUTTER4 = [0.5411961001461969, 1.3065629648763766];

  // ---------------------------------------------------------------- filters
  class Biquad {
    constructor(b0, b1, b2, a0, a1, a2) {
      this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
      this.a1 = a1 / a0; this.a2 = a2 / a0;
      this.z1 = this.z2 = 0;
    }
    prime(x) {
      const y = x * (this.b0 + this.b1 + this.b2) / (1 + this.a1 + this.a2);
      this.z2 = this.b2 * x - this.a2 * y;
      this.z1 = this.b1 * x - this.a1 * y + this.z2;
      return y;
    }
    push(x) {
      const y = this.b0 * x + this.z1;
      this.z1 = this.b1 * x - this.a1 * y + this.z2;
      this.z2 = this.b2 * x - this.a2 * y;
      return y;
    }
  }

  function design(kind, freq, fs, q) {
    const w = 2 * Math.PI * freq / fs, c = Math.cos(w), alpha = Math.sin(w) / (2 * q);
    if (kind === "low") return new Biquad((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + alpha, -2 * c, 1 - alpha);
    if (kind === "high") return new Biquad((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + alpha, -2 * c, 1 - alpha);
    return new Biquad(1, -2 * c, 1, 1 + alpha, -2 * c, 1 - alpha);
  }

  class Chain {
    constructor(sections) { this.sections = sections; this.primed = false; }
    push(x) {
      if (!this.primed) {
        this.primed = true;
        for (const s of this.sections) x = s.prime(x);
        return x;
      }
      for (const s of this.sections) x = s.push(x);
      return x;
    }
  }

  function band(fs, { low, high, notch, order = 2, notchQ = 30 } = {}) {
    const qs = order === 4 ? BUTTER4 : BUTTER2, sections = [];
    if (notch && notch < 0.45 * fs) sections.push(design("notch", notch, fs, notchQ));
    if (low) for (const q of qs) sections.push(design("high", low, fs, q));
    if (high && high < 0.45 * fs) for (const q of qs) sections.push(design("low", high, fs, q));
    return new Chain(sections);
  }

  const BANDS = { ecg: [0.5, 40], emg: [20, 450], eog: [0.1, 15], eeg: [1, 40] };
  const preprocess = (mode, fs, mains = 50) => band(fs, { low: BANDS[mode][0], high: BANDS[mode][1], notch: mains });

  class Mean {
    constructor(size) {
      this.size = Math.max(1, size);
      this.items = new Float64Array(this.size);
      this.at = 0; this.sum = 0; this.count = 0;
    }
    push(x) {
      this.sum += x - this.items[this.at];
      this.items[this.at] = x;
      if (++this.at === this.size) {
        this.at = 0;
        this.sum = this.items.reduce((a, b) => a + b, 0); // stop rounding errors from building up
      }
      this.count = Math.min(this.count + 1, this.size);
      return this.sum / this.count;
    }
  }

  // ---------------------------------------------------------------- base
  class Detector {
    constructor(fs) {
      if (!(fs > 0)) throw new Error("sample rate must be positive");
      this.fs = fs; this.n = -1;
    }
    push(x, t) { this.n++; return this.step(x, t === undefined ? this.n / this.fs : t); }
    feed(values, t0 = 0) {
      const first = this.n + 1, out = [];
      values.forEach((x, i) => out.push(...this.push(x, t0 + (first + i) / this.fs)));
      return out;
    }
    samples(seconds) { return Math.max(1, Math.trunc(seconds * this.fs + 0.5)); }
  }

  // ---------------------------------------------------------------- eyes
  class EyeDetector extends Detector {
    constructor(fs, { mains = 50, threshold = 70, maxAmplitude = 1500, coupling = 0.16, contrast = 3 } = {}) {
      super(fs);
      this.threshold = threshold; this.maxAmplitude = maxAmplitude;
      this.contrast = contrast; this.spread = null;
      this.leak = 2 * Math.PI * coupling / fs;
      this.restored = 0;
      this.filter = band(fs, { high: 15, notch: mains });
      this.history = []; this.keep = this.samples(0.16);
      this.quietUntil = this.samples(0.2);
      this.sign = 0; this.segment = []; this.base = 0; this.onset = 0;
      this.gaze = 0; this.gazeAmplitude = 0; this.gazeUntil = 0;
    }
    step(x, t) {
      const lowPassed = this.filter.push(x);
      this.restored += this.leak * lowPassed;
      const s = lowPassed + this.restored;
      if (this.n < this.quietUntil) return NOTHING;
      if (this.sign) return this.follow(s, t);
      this.history.push(s);
      if (this.history.length > this.keep) this.history.shift();
      const low = Math.min(...this.history), high = Math.max(...this.history);
      if (this.history.length === this.keep) {
        if (this.spread === null) this.spread = high - low;
        this.spread += (high - low - this.spread) / (5 * this.fs);
      }
      const needed = Math.max(this.threshold, this.contrast * (this.spread || 0));
      if (s - low >= needed) this.begin(1, low);
      else if (high - s >= needed) this.begin(-1, high);
      return NOTHING;
    }
    begin(sign, base) {
      this.sign = sign;
      this.base = base;
      this.segment = this.history.slice(this.history.lastIndexOf(base)).map(v => sign * (v - base));
    }
    follow(s, t) {
      const seg = this.segment;
      seg.push(this.sign * (s - this.base));
      const peak = Math.max(...seg);
      let start = seg.indexOf(peak);
      while (start > 0 && seg[start] > 0.1 * peak) start--;
      const age = (seg.length - start) / this.fs;
      this.onset = this.n - (seg.length - 1 - start);
      if (peak - seg[seg.length - 1] >= 0.4 * peak) {
        const isBlink = this.sign > 0 && age <= 0.45 && this.natural(peak);
        return isBlink ? this.finishBlink(peak, t) : this.reset(0.12);
      }
      if (age >= (this.sign > 0 ? 0.35 : 0.2))
        return this.natural(peak) ? this.finishSaccade(peak, t) : this.reset(0.12);
      return NOTHING;
    }
    natural(peak) {
      const rise = (this.crossing(0.8 * peak) - this.crossing(0.2 * peak)) / this.fs;
      return peak <= this.maxAmplitude && rise >= 0.0175;
    }
    crossing(level) {
      const seg = this.segment, i = seg.findIndex(v => v >= level);
      return i === 0 ? 0 : i - (seg[i] - level) / (seg[i] - seg[i - 1]);
    }
    reset(pause) {
      this.sign = 0;
      this.history = [];
      this.quietUntil = this.n + this.samples(pause);
      return NOTHING;
    }
    finishBlink(peak, t) {
      const event = { type: "blink", t, t_onset: t - (this.n - this.onset) / this.fs,
        t_peak: t - (this.segment.length - 1 - this.segment.indexOf(peak)) / this.fs, amplitude: peak };
      this.reset(0.12);
      return [event];
    }
    finishSaccade(peak, t) {
      const sign = this.sign, away = this.n < this.gazeUntil ? this.gaze : 0;
      const returning = away === -sign && peak < 1.5 * this.gazeAmplitude;
      this.gaze = returning ? 0 : sign;
      this.gazeAmplitude = peak;
      this.gazeUntil = this.n + this.samples(4);
      const event = { type: "saccade", t, t_onset: t - (this.n - this.onset) / this.fs,
        direction: sign > 0 ? "right" : "left", amplitude: peak, returning };
      this.reset(0.05);
      return [event];
    }
  }

  class DoubleBlink {
    constructor(window = 0.6) { this.window = window; this.last = null; }
    push(event) {
      if (event.type !== "blink") return NOTHING;
      const last = this.last;
      this.last = event.t_peak;
      if (last === null || event.t_peak - last > this.window) return NOTHING;
      this.last = null;
      return [{ type: "double_blink", t: event.t, t_first: last, t_second: event.t_peak }];
    }
  }

  // ---------------------------------------------------------------- heart
  const middle = values => [...values].sort((a, b) => a - b)[values.length >> 1];

  class HeartDetector extends Detector {
    constructor(fs, { mains = 50, spikeBpm = 15, spikeSeconds = 10 } = {}) {
      super(fs);
      this.spikeBpm = spikeBpm; this.spikeSeconds = spikeSeconds;
      this.hr = null;
      this.band = band(fs, { low: 5, high: 15, notch: mains });
      this.k = Math.max(1, Math.trunc(fs / 200 + 0.5));
      this.recent = new Array(4 * this.k + 1).fill(0);
      this.mean = new Mean(this.samples(0.15));
      this.raw = []; this.rawKeep = this.samples(0.5);
      this.learnUntil = this.samples(2);
      this.learned = [];
      this.signal = this.noise = 0;
      this.top = this.topN = this.slope = 0;
      this.beatN = null; this.beatSlope = 0; this.rN = null;
      this.missed = null;
      this.rr = []; this.rates = [];
      this.spiking = false;
    }
    step(x, t) {
      this.raw.push(x);
      if (this.raw.length > this.rawKeep) this.raw.shift();
      const r = this.recent, k = this.k;
      r.push(this.band.push(x)); r.shift();
      const slope = (2 * r[4 * k] + r[3 * k] - r[k] - 2 * r[0]) / 8;
      const power = this.mean.push(slope * slope);
      if (this.n < this.learnUntil) {
        this.learned.push(power);
        if (this.n === this.learnUntil - 1) {
          const tail = this.learned.slice(this.samples(0.3));
          this.signal = 0.5 * tail.reduce((a, b) => Math.max(a, b));
          this.noise = 0.5 * tail.reduce((a, b) => a + b, 0) / tail.length;
        }
        return NOTHING;
      }
      if (power > this.top) { this.top = power; this.topN = this.n; }
      this.slope = Math.max(this.slope, Math.abs(slope));
      let out = NOTHING;
      if (this.top > 0 && power < 0.5 * this.top) {
        out = this.hump(this.top, this.topN, this.slope, t);
        this.top = this.slope = 0;
      }
      return out.length ? out : this.searchBack(t);
    }
    get threshold() { return this.noise + 0.25 * (this.signal - this.noise); }
    hump(top, topN, slope, t) {
      const since = this.beatN === null ? null : (topN - this.beatN) / this.fs;
      if (since !== null && since < 0.2) return NOTHING;
      const rN = this.locate(topN);
      if (top > this.threshold && (since === null || since >= 0.36 || slope >= 0.5 * this.beatSlope)) {
        this.signal += 0.125 * (Math.min(top, 4 * this.signal) - this.signal);
        return this.beat(topN, slope, rN, t);
      }
      this.noise += 0.125 * (Math.min(top, this.signal) - this.noise);
      if (this.missed === null || top > this.missed.top) this.missed = { top, topN, slope, rN };
      return NOTHING;
    }
    searchBack(t) {
      if (this.beatN === null || !this.rr.length) return NOTHING;
      const waited = (this.n - this.beatN) / this.fs;
      if (waited < 1.66 * middle(this.rr)) return NOTHING;
      const m = this.missed;
      this.missed = null;
      if (m && m.top > 0.5 * this.threshold) {
        this.signal += 0.25 * (m.top - this.signal);
        return this.beat(m.topN, m.slope, m.rN, t);
      }
      if (waited > 3) this.signal *= 0.9 ** (1 / this.fs / 0.1);
      return NOTHING;
    }
    locate(topN) {
      const raw = this.raw, first = this.n - raw.length + 1;
      const a = Math.max(0, topN - this.samples(0.16) - first);
      const b = Math.max(a + 1, Math.min(raw.length, topN - first + 1));
      const window = raw.slice(a, b), mid = middle(window);
      let best = 0;
      for (let i = 1; i < window.length; i++)
        if (Math.abs(window[i] - mid) > Math.abs(window[best] - mid)) best = i;
      return first + a + best;
    }
    beat(topN, slope, rN, t) {
      this.beatN = topN; this.beatSlope = slope; this.missed = null;
      const rr = this.rN === null ? null : (rN - this.rN) / this.fs;
      this.rN = rN;
      if (rr !== null && rr >= 0.3 && rr <= 1.7) { this.rr.push(rr); if (this.rr.length > 6) this.rr.shift(); }
      if (this.rr.length >= 3) {
        const kept = [...this.rr].sort((a, b) => a - b).slice(1, -1);
        this.hr = 60 * kept.length / kept.reduce((a, b) => a + b, 0);
      }
      const event = { type: "beat", t, t_peak: t - (this.n - rN) / this.fs, rr, bpm: rr ? 60 / rr : null, hr: this.hr };
      return [event, ...this.checkSpike(t)];
    }
    checkSpike(t) {
      if (this.rr.length < 6) return NOTHING;
      this.rates.push([t, this.hr]);
      while (this.rates[0][0] < t - this.spikeSeconds) this.rates.shift();
      const rise = this.hr - Math.min(...this.rates.map(r => r[1]));
      if (this.spiking) this.spiking = rise > 0.5 * this.spikeBpm;
      else if (rise > this.spikeBpm) {
        this.spiking = true;
        return [{ type: "spike", t, hr: this.hr, rise }];
      }
      return NOTHING;
    }
  }

  // ---------------------------------------------------------------- muscle
  class MuscleDetector extends Detector {
    constructor(fs, { mains = 50, window = 0.075, sustainedAfter = 1 } = {}) {
      super(fs);
      this.window = window; this.sustainedAfter = sustainedAfter;
      this.envelope = this.level = this.rest = 0;
      this.tense = this.active = false;
      this.filter = band(fs, { low: 20, high: 450, notch: mains, order: 4 });
      this.power = new Mean(this.samples(window));
      this.warm = this.samples(0.2); this.ready = this.samples(1);
      this.max = 0; this.count = 0; this.burst = 0; this.onset = 0; this.long = false; this.lowest = Infinity;
    }
    get threshold() { return Math.max(2 * this.rest, this.rest + 10); }
    step(x, t) {
      const y = this.filter.push(x), env = this.envelope = Math.sqrt(Math.max(0, this.power.push(y * y)));
      if (this.n < this.ready) {
        if (this.n >= this.warm) {
          this.rest += (env - this.rest) / (this.n - this.warm + 1);
          this.max = 10 * Math.max(this.rest, 10);
        }
        return NOTHING;
      }
      this.tense = env > (this.tense ? 0.6 : 1) * this.threshold;
      if (!this.tense) this.rest += (env - this.rest) / ((env > this.rest ? 5 : 0.5) * this.fs);
      this.max += Math.max(0, env - this.max) / (0.1 * this.fs);
      this.level = Math.min(1, Math.max(0, (env - this.rest) / (this.max - this.rest)));
      return this.active ? this.ongoing(env, t) : this.waiting(env, t);
    }
    waiting(env, t) {
      this.lowest = Math.min(this.lowest, env);
      const rising = this.lowest < this.threshold || env > 2 * this.lowest;
      this.count = env > this.threshold && rising ? this.count + 1 : 0;
      if (this.count < this.samples(0.03)) return NOTHING;
      this.active = true; this.long = false;
      this.onset = this.n - this.count + 1;
      this.count = 0; this.burst = env;
      return [{ type: "clench_start", t, t_onset: t - (this.n - this.onset) / this.fs }];
    }
    ongoing(env, t) {
      this.burst = Math.max(this.burst, this.burst + (env - this.burst) / (0.1 * this.fs));
      this.count = env < Math.max(0.6 * this.threshold, 0.25 * this.burst) ? this.count + 1 : 0;
      const lasted = (this.n - this.onset) / this.fs;
      if (this.count >= this.samples(0.04)) {
        const duration = Math.max(0, lasted - this.count / this.fs - this.window);
        this.active = false; this.count = 0; this.lowest = env;
        const kind = this.long || duration >= this.sustainedAfter ? "sustained" : "short";
        return [{ type: "clench", t, t_onset: t - lasted, duration, kind }];
      }
      if (!this.long && this.count === 0 && lasted >= this.sustainedAfter + this.window + 0.04) {
        this.long = true;
        return [{ type: "sustained", t, t_onset: t - lasted }];
      }
      return NOTHING;
    }
  }

  class TensionTimer {
    constructor({ seconds = 30, gap = 1, speed = 1 } = {}) {
      if (!(seconds > 0 && gap >= 0 && speed > 0)) throw new Error("seconds and speed must be positive, gap must not be negative");
      this.seconds = seconds; this.gap = gap; this.speed = speed;
      this.elapsed = 0; this.relaxed = 0; this.last = null; this.alerted = false;
    }
    push(tense, t) {
      const dt = this.last === null ? 0 : Math.max(0, t - this.last);
      this.last = t;
      if (tense) { this.relaxed = 0; this.elapsed += dt * this.speed; }
      else {
        this.relaxed += dt;
        if (this.relaxed > this.gap) this.restart();
      }
      if (this.elapsed >= this.seconds && !this.alerted) {
        this.alerted = true;
        return [{ type: "tension", t, seconds: this.seconds }];
      }
      return NOTHING;
    }
    restart() { this.elapsed = 0; this.alerted = false; }
  }

  // ---------------------------------------------------------------- brain
  class AlphaDetector extends Detector {
    constructor(fs, { mains = 50, window = 2, calibrate = 10, closeAt = 1.8, openAt = 1.2, smooth = 1 } = {}) {
      super(fs);
      if (!(closeAt > openAt && openAt > 0)) throw new Error("closeAt must be larger than openAt");
      this.closeAt = closeAt; this.openAt = openAt;
      this.ratio = 1; this.closed = false;
      this.bands = [[8, 13], [4, 6.5], [16, 30]].map(([low, high]) => band(fs, { low, high, notch: mains, order: 4 }));
      const size = this.samples(window);
      this.powers = this.bands.map(() => new Mean(size));
      this.warm = size; this.ready = Math.max(size + 1, this.samples(calibrate));
      this.rate = smooth > 0 ? Math.min(1, 1 / (smooth * fs)) : 1;
      this.score = null; this.baseline = 0;
    }
    get calibrated() { return this.n >= this.ready; }
    step(x, t) {
      const [alpha, theta, beta] = this.bands.map((f, i) => this.powers[i].push(f.push(x) ** 2));
      if (this.n < this.warm) return NOTHING;
      const value = Math.log(Math.max(alpha, 1e-9)) - 0.5 * Math.log(Math.max(theta + beta, 1e-9));
      this.score = this.score === null ? value : this.score + (value - this.score) * this.rate;
      if (this.n < this.ready) {
        this.baseline += (value - this.baseline) / (this.n - this.warm + 1);
        return NOTHING;
      }
      this.ratio = Math.exp(this.score - this.baseline);
      if (this.closed) {
        if (this.ratio < this.openAt) {
          this.closed = false;
          return [{ type: "eyes_open", t, ratio: this.ratio }];
        }
      } else {
        if (this.ratio > this.closeAt) {
          this.closed = true;
          return [{ type: "eyes_closed", t, ratio: this.ratio }];
        }
        this.baseline += (this.score - this.baseline) / (30 * this.fs);
      }
      return NOTHING;
    }
  }

  return { AlphaDetector, DoubleBlink, EyeDetector, HeartDetector, MuscleDetector, TensionTimer, band, preprocess };
})();
if (typeof module !== "undefined") module.exports = ExgDetect;
