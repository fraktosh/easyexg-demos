"use strict";

const LookOutEyes = (() => {
  const { EyeDetector, DoubleBlink } = typeof module === "undefined" ? ExgDetect : require("../shared/exgdetect.js");
  const clamp = (x, low, high) => Math.max(low, Math.min(high, x));

  const REST = 7, FAR = 4;  // seconds to follow the drift of the electrodes

  return class LookOutEyes {
    constructor(fs, { mains = 50, flip = false } = {}) {
      this.fs = fs;
      this.mains = mains;
      this.look = 200;  // the usual size, until the first looks show this person's own
      this.known = 0;
      this.flip = flip;
    }

    get flip() { return this.flipped; }
    set flip(value) {
      if (value === this.flipped) return;
      this.flipped = value;
      this.reset();
    }

    reset() {
      this.detector = new EyeDetector(this.fs, { mains: this.mains });
      this.detector.quietUntil = Math.ceil(.5 * this.fs);
      this.double = new DoubleBlink();
      this.last = null;
      this.position = this.middle = this.lane = this.gaze = 0;
      this.candidate = this.shifted = null;
      this.blinkUntil = this.noisyUntil = -Infinity;
      this.rising = false;
    }

    push(uV, t) {
      const out = [];
      if (!Number.isFinite(uV) || !Number.isFinite(t)) return out;
      if (this.last !== null && (t < this.last || t - this.last > .2)) {
        this.steer(0, 0, out);
        this.reset();
      }
      this.last = t;
      const d = this.detector, before = d.restored;
      const events = d.push(this.flip ? -uV : uV, t);
      // The detector adds leak * lowPassed to its integral on every sample.
      const level = d.restored + (d.restored - before) / d.leak;
      if (d.n < .5 * this.fs) {
        this.reference = this.middle = this.smooth = level;
        return out;
      }

      // Wait out an electrode pop. If the level stays away afterwards, the middle has moved there.
      const away = Math.abs(level - this.reference - this.expected()) > Math.max(3 * this.look, 600);
      if (away || Math.abs(level - this.smooth) > 1.4 * Math.max(200, this.look)) this.noisyUntil = t + .35;
      if (!away || Math.abs(level - this.smooth) > 40) this.shifted = null;
      else if (t - (this.shifted ??= t) > .5) this.reference = this.middle = this.smooth - this.expected();
      for (const e of events) {
        const age = e.t - e.t_onset;
        if (e.type === "blink") {
          out.push({ type: "blink", age });
          if (this.double.push(e).length) out.push({ type: "double_blink", age });
          this.blinkUntil = t + .16;
        } else if (e.t_onset >= this.noisyUntil) {
          this.jump(e, age, out);
        }
      }

      this.draw(level, t);
      if (d.sign || t < this.blinkUntil || t < this.noisyUntil) this.candidate = null;
      else this.check(this.smooth - this.middle, t, out);
      return out;
    }

    /** Where the level should be now, seen from the middle. */
    expected() { return this.lane * clamp(Math.abs(this.position), .75 * this.look, 1.25 * this.look); }

    steer(lane, age, out) {
      if (lane === this.lane) return;
      this.lane = lane;
      this.turned = this.last;
      out.push({ type: "steer", lane, age });
    }

    jump(e, age, out) {
      // Drift can inflate the peak over the detector's 350 ms wait.
      // Measure just the steep part of this confirmed movement.
      const seg = this.detector.segment;
      const change = seconds => {
        const span = Math.round(seconds * this.fs);
        let largest = 0;
        for (let i = 1; i < seg.length; i++)
          largest = Math.max(largest, seg[i] - seg[Math.max(0, i - span)]);
        return largest;
      };
      const size = change(.08);
      // A blink's trailing edge can pass for a small, slow look left.
      if (size < .65 * e.amplitude || (size < 300 && change(.04) < .65 * size)) return;
      const sign = e.direction === "right" ? 1 : -1;
      // The first looks tell the most, and a small one would not count otherwise.
      if (!this.lane && this.known < 4 && size > 55 && size <= 600) {
        this.known++;
        this.look += .5 * (size - this.look);
      }
      this.position += sign * size;
      if (size < .4 * this.look) return;
      // Another full outward look can follow a missed return.
      if (this.lane === sign && size > .7 * this.look) this.position = sign * size;
      const lane = Math.abs(this.position) < .5 * this.look ? 0 : Math.sign(this.position);
      if (!this.lane && size <= 600 && Math.abs(this.position - sign * size) < .25 * this.look)
        this.look = clamp(this.look + .08 * (size - this.look), 70, 500);
      if (!lane) this.position = 0;
      this.steer(lane, age, out);
    }

    check(offset, t, out) {
      // Nobody looks to the side for this long. The middle was wrong.
      if (this.lane && t - this.turned > 8) {
        this.reference = this.middle = this.smooth;
        this.position = 0;
        return this.steer(0, 0, out);
      }
      const distance = Math.abs(offset) / this.look;
      const lane = distance < .32 ? 0 : distance > .62 ? Math.sign(offset) : this.lane;
      if (lane === this.lane) {
        this.candidate = null;
        // Follow drift near the middle. During a hold subtract the estimated
        // look first, so a long fixation never becomes the new middle.
        const error = offset - this.expected();
        if (Math.abs(error) < .4 * this.look) {
          // A longer average limits how far a single bad reading can pull us.
          this.reference += (this.smooth - this.expected() - this.reference) / (REST * this.fs);
          this.middle += (error + this.reference - this.middle) / (.5 * this.fs);
        } else {
          // A missed movement or strong drift. Go there slowly rather than never.
          this.reference += error / (FAR * this.fs);
          this.middle += error / (FAR * this.fs);
        }
        return;
      }
      if (this.candidate !== lane) {
        this.candidate = lane;
        this.since = t;
      }
      if (t - this.since < .3) return;
      this.position = lane * clamp(Math.abs(offset), .75 * this.look, 1.25 * this.look);
      this.steer(lane, t - this.since, out);
      this.candidate = null;
    }

    draw(level, t) {
      const delta = level - this.smooth;
      this.smooth += delta / (.012 * this.fs);
      const d = this.detector;
      if (d.sign > 0) {
        // A look accelerates faster than a blink. Compare the latest rise
        // with the whole rise over 45 ms, before the peak gives it away.
        const seg = d.segment, start = Math.max(0, seg.length - 1 - Math.round(.045 * this.fs));
        const rise = seg[seg.length - 1] - seg[start];
        if (delta > .3 * rise + 15 + 600 / this.fs) this.rising = true;
      }
      let target = (level - this.middle) / this.look;
      if (t < this.blinkUntil || (!this.rising && target > this.lane + .15)) target = this.lane;
      this.gaze += (clamp(target, -1, 1) - this.gaze) / (.010 * this.fs);
      if (!d.sign) this.rising = false;
    }
  };
})();

if (typeof module !== "undefined") module.exports = LookOutEyes;
