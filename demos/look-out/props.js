"use strict";
const LookOutProps = (() => {
  const { PI, abs, max, min } = Math;
  const clamp = x => min(1, max(0, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = t => t * t * (3 - 2 * t);
  const porcelain = [0, 0, 0];
  let C, pink, foam, violet;

  function setup(colors) {
    C = colors.C;
    pink = C.paper.map((v, i) => mix(v, C.red[i], .34));
    foam = C.paper.map((v, i) => mix(v, C.drops[i], .29));
    violet = C.lens.map((v, i) => mix(v, C.ink[i], .28));
  }

  function extra({ lathe, rounded, ring, Mesh }) {
    const flame = new Mesh();
    const edge = [[-.14, .5], [.14, .25], [.16, .055], [.35, .21], [.42, -.1], [.37, -.29],
      [.23, -.44], [0, -.5], [-.22, -.46], [-.38, -.31], [-.42, -.1], [-.34, .16], [-.19, .04], [-.12, .24]];
    flame.point(0, -.19, 0, 0, 0, -1);
    for (let i = 0; i < edge.length; i++) {
      flame.point(edge[i][0], edge[i][1], 0, 0, 0, -1);
      flame.indices.push(0, i + 1, 1 + (i + 1) % edge.length);
    }
    return {
      flame,
      flask: lathe([[0, 0], [0, .41], [.06, .48], [.19, .5], [1.29, .5], [1.47, .47],
        [1.63, .39], [1.79, .2], [1.92, .135], [2.36, .135], [2.36, 0]], 20),
      cushion: rounded(.29),
      rim: ring(20, .076),
    };
  }

  function chart(s, variant, i, at, gap, joined) {
    const m = s.m;
    for (let side = -1; side <= 1; side += 2) {
      const foot = side * .724;
      s.part(m.tube, C.red, foot, .426, 0, .162, .84, .162, 3.1);
      s.part(m.panel, C.red, foot, .075, 0, .268, .145, .49, 2.7);
      if (joined) s.part(m.box, C.red, foot, .35, gap / 2, .12, .15, gap, 2.6);
    }
    s.part(m.panel, C.paper, 0, 1.562, 0, 2, 2.076, .25, 3.8);
    // Distant letters behind the first chart would look like stripes.
    if (!s.glyph || (i && at > 4.5)) return;
    for (let row = 1; row <= 4; row++) {
      const size = row === 1 ? .61 : row === 2 ? .367 : row === 3 ? .241 : .17;
      const y = row === 1 ? 2.138 : row === 2 ? 1.534 : row === 3 ? 1.12 : .809;
      for (let j = 0; j < row; j++) {
        const glyph = s.glyph[(variant + i + row * (row - 1) / 2 + j) % 8];
        s.part(glyph, C.ink, (j - (row - 1) * .5) * size * 1.51, y, -.13, size, size, 1, 0, 0, 0, 0, 2);
      }
    }
  }

  function sauce(s) {
    const m = s.m;
    s.part(m.flask, C.red, 0, 0, 0, 2, 1, 1, 3.8);
    s.part(m.tube, C.leaf, 0, 2.39, 0, .69, .42, .61, 3.5);
    s.part(m.tube, C.leaf, 0, 2.2, 0, .75, .09, .67, 3);
    s.part(m.panel, C.paper, 0, .82, -.43, 1.28, 1.15, .18, 3);
    s.part(m.flame, C.red, 0, .82, -.53, .95, .97, 1, 0, 0, 0, 0, 2);
    s.part(m.flame, C.gold, 0, .62, -.54, .43, .53, 1, 0, 0, 0, 0, 2);
  }

  function shampoo(s) {
    const m = s.m;
    s.part(m.cushion, C.drops, 0, .95, 0, 2, 1.9, .86, 3.8);
    s.part(m.tube, C.paper, 0, 1.98, 0, .82, .24, .68, 3.4);
    s.part(m.tube, C.iris, 0, 2.27, 0, .29, .38, .29, 3);
    s.part(m.panel, C.paper, .23, 2.49, 0, 1.13, .22, .36, 3.5);
    s.part(m.panel, C.paper, .77, 2.41, 0, .36, .21, .35, 3, -.55);
    s.part(m.ball, C.paper, 0, .94, -.43, 1.3, 1.47, .18, 3);
    s.part(m.onion, C.drops, 0, .97, -.53, .71, 1.06, .13, 3);
    s.part(m.ball, C.glint, -.16, .88, -.581, .114, .23, .03, 0, -.36);
  }

  function block(s, x, z, length, variant, place) {
    const count = max(1, Math.ceil(length / 1.9));
    const gap = (length - .28) / max(1, count - 1);
    for (let i = 0; i < count; i++) {
      const at = z + .14 + i * gap;
      if (at <= -.95 || at > 62) continue;
      const down = 2.6 * (1 - clamp((at + .95) / .84));  // beside the runner it sinks into the floor
      s.shadow(x, at, 2.25, .83);
      s.push(x, -down, at, 0, 0, 0, mix(.55, 1, s.camera.round), 1, 1);
      if (place === 1) sauce(s);
      else if (place === 2) shampoo(s);
      else chart(s, variant, i, at, gap, i < count - 1);
      s.pop();
    }
  }

  function glassesCase(s) {
    const m = s.m;
    s.part(m.cushion, violet, 0, .24, 0, 1.93, .46, .9, 3.5);
    s.part(m.cushion, C.lens, 0, .67, 0, 1.93, .56, .9, 3.7);
    s.part(m.panel, C.red, 0, .43, 0, 1.94, .1, .93, 3);
    s.part(m.panel, C.red, 0, .43, -.47, .31, .19, .06, 3);
    s.part(m.box, pink, 0, .73, -.46, .17, .039, .02);
    for (let side = -1; side <= 1; side += 2) {
      s.part(m.rim, pink, side * .174, .702, -.46, .27, .215, .17);
    }
  }

  function bubble(s, x, y, z, size) {
    s.part(s.m.ball, foam, x, y, z, size, size, size, 3);
    s.part(s.m.ball, C.glint, x - .19 * size, y + .22 * size, z - .35 * size,
      .26 * size, .26 * size, .19 * size);
  }

  function soap(s) {
    const m = s.m;
    s.part(m.cushion, pink, 0, .375, 0, 1.76, .75, .88, 3.7);
    s.part(m.cushion, C.paper, -.31, .588, -.443, .61, .069, .018);
    bubble(s, .39, .795, -.15, .5);
    bubble(s, .68, .71, -.28, .26);
    bubble(s, -.08, 1.06, 0, .231);
  }

  function hurdle(s, x, z, variant, place) {
    const m = s.m;
    s.shadow(x, z, 1.75, .94);
    s.push(x, min(0, z + .65), z, 0, (variant - 3.5) * .034, 0, mix(.51, 1, s.camera.round), 1, 1);
    if (place === 0) glassesCase(s);
    else if (place === 2) soap(s);
    else {
      s.part(m.onion, C.onion, 0, .545, 0, 1.52, 1.09, .91, 3.6, 0, 0, 0, 3);
      for (let i = -1; i <= 1; i++) {
        s.rod(C.stripe, 0, 1, 0, i * .146, 1.21 - .053 * abs(i), .04 * i, .066, 1.75);
      }
    }
    s.pop();
  }

  function penlight(s) {
    const m = s.m;
    s.part(m.tube, C.red, -.27, 0, 0, .388, 1.62, .388, 3.6, PI / 2);
    s.part(m.tube, C.lens, -.99, 0, 0, .412, .16, .412, 3, PI / 2);
    s.part(m.panel, C.paper, -.535, .143, -.118, .59, .065, .099);
    s.part(m.tube, C.lens, .48, 0, 0, .461, .28, .461, 3.5, PI / 2);
    s.part(m.ball, C.sign, .64, 0, 0, .45, .369, .369, 3.1);
    s.part(m.ball, C.glint, .731, .063, -.137, .119, .094, .058);
    for (let i = -1; i <= 1; i++) {
      s.part(m.panel, C.gold, 1.016 - .061 * abs(i), i * .18, 0, .161, .061, .06, 0, .56 * i);
    }
  }

  function fork(s) {
    const m = s.m;
    s.part(m.cushion, C.paper, -.665, 0, 0, .85, .29, .17, 3.5);
    s.part(m.panel, C.paper, -.072, 0, 0, .63, .17, .15, 3.2);
    s.part(m.cushion, C.paper, .328, 0, 0, .42, .535, .162, 3.6);
    for (let i = 0; i < 4; i++) {
      s.part(m.panel, C.paper, .77, (i - 1.5) * .15, 0, .635, .085, .131, 3);
    }
  }

  function beam(s, x, y, z, place) {
    const m = s.m;
    s.shadow(x, z, 2.18, .56);
    s.push(x, y + .218 + min(0, z + .65), z);
    if (place === 0) penlight(s);
    else if (place === 1) fork(s);
    else {
      s.part(m.tube, C.red, -.674, 0, 0, .43, .83, .43, 3.6, PI / 2);
      s.part(m.tube, C.ink, -.36, 0, 0, .438, .067, .438, 0, PI / 2);
      s.part(m.tube, C.paper, -.455, 0, 0, .434, .044, .434, 0, PI / 2);
      s.part(m.tube, C.ink, .37, 0, 0, .099, 1.29, .099, 2, PI / 2);
      s.part(m.ball, C.ink, .617, 0, 0, .91, .269, .27);
      for (let i = 0; i < 11; i++) {
        const h = .46 - .16 * ((i - 4) / 6) ** 2;
        s.part(m.ball, C.ink, .236 + .074 * i, 0, 0, .052, h, h, 0, -.14);
      }
    }
    s.pop();
  }

  function pot(s) {
    const m = s.m;
    s.part(m.panel, C.ink, 0, .12, 0, 2.26, .221, .16);
    s.part(m.cushion, C.red, 0, -.235, 0, 1.68, 1.025, .3, 3.5);
    s.part(m.ball, C.ink, 0, .656, 0, .43, .346, .22);
    s.part(m.ball, C.red, 0, .318, 0, 1.596, .54, .338, 3.5);
    s.part(m.panel, C.ink, 0, .29, -.156, 1.91, .136, .095);
    s.part(m.panel, C.paper, -.553, -.184, -.156, .116, .38, .025);
  }

  function duck(s, side, body, wing, bill, eye) {
    const m = s.m;
    s.part(m.ball, body, .761 * side, .706, 0, .493, .927, .61, 3, -.63 * side);
    s.part(m.ball, body, .042 * side, .54, 0, 1.79, 1.08, 1.03, 3.4);
    s.part(m.ball, wing, .188 * side, .535, -.452, .971, .469, .196, 2.4, .21 * side);
    s.part(m.ball, body, -.445 * side, 1.217, 0, 1.041, 1.041, 1.041, 3.4);
    s.part(m.ball, bill, -.94 * side, 1.11, -.07, .653, .277, .485, 3);
    s.part(m.ball, eye, -.654 * side, 1.33, -.455, .161, .204, .103);
  }

  function door(s, z, place) {
    const m = s.m, kitchen = place === 1, paint = kitchen ? C.carrot : C.drops;
    // Lift the whole sign off the screen, including on a tall phone.
    const fy = s.camera.fy || .132;
    const height = mix(min(4.8, .3 / fy), 1 / fy + 1.09, smooth(clamp((11 - z) / 11)));
    for (let side = -1; side <= 1; side += 2) {
      const x = side * 4.34;
      s.part(m.panel, paint, x, height / 2, z, .443, height, .55, 3.7);
      s.part(m.panel, C.paper, x, .27, z, .661, .54, .719, 3.4);
    }
    s.part(m.panel, paint, 0, height, z, 9.39, .505, .64, 3.7);
    s.push(0, height, z - .49, 0, 0, 0, mix(.48, 1, s.camera.round), 1, 1);
    s.part(m.cushion, C.paper, 0, 0, 0, 3.03, 2.18, .29, 3.8);
    s.push(0, kitchen ? 0 : -.856, -.21, 0, 0, 0, 1, 1, .38);
    if (kitchen) pot(s);
    else duck(s, 1, C.gold, C.onion, C.carrot, C.ink);
    s.pop();
    s.pop();
  }

  // The eye rests at z = 0. Keep the pillow behind it as the camera comes round.
  function bed(s, z) {
    const m = s.m;
    s.push(0, 0, z, 0, PI * (s.camera.face || 0));
    s.shadow(0, .067, 2.97, 3.88);
    for (let side = -1; side <= 1; side += 2) {
      const x = side * 1.091;
      s.part(m.tube, C.lens, x, .929, 1.071, .22, 1.858, .22, 3.5);
      s.part(m.ball, C.gold, x, 1.91, 1.071, .335, .335, .335, 3);
      s.part(m.tube, C.lens, x, .238, -1.319, .22, .476, .22, 3.5);
    }
    s.part(m.cushion, C.lens, 0, 1.1, 1.071, 2.15, 1.54, .198, 3.7);
    s.part(m.panel, C.lens, 0, .358, -.25, 2.405, .219, 3.005, 3.5);
    s.part(m.cushion, C.paper, 0, .56, -.25, 2.323, .324, 2.938, 3.2);
    s.part(m.cushion, C.paper, 0, 1.03, .598, 1.895, .886, .547, 3.1, .054, 0, .36);
    s.part(m.cushion, C.carrot, 0, .767, -.985, 2.414, .638, 1.611, 3.7);
    s.part(m.cushion, C.gold, 0, 1.049, -.433, 2.421, .316, .485, 3.3);
    for (let i = -1; i <= 1; i++) {
      s.part(m.star, C.sign, i * .696, .799, -1.8, .297, .297, 1, 0, .27 * i, 0, 0, 2);
    }
    s.pop();
  }

  // Keep white objects subdued even as the room changes colour.
  function pale(s) {
    const { hill, petal } = s.palette;
    for (let i = 0; i < 3; i++) porcelain[i] = mix(hill[i], petal[i], .31);
    return porcelain;
  }

  function stand(s) {
    const m = s.m, { hill, bush, petal } = s.palette;
    s.part(m.tube, bush, 0, .106, 0, 1.32, .212, .92, 2.8);
    s.part(m.tube, hill, 0, 1.086, 0, .162, 2.071, .162, 2.6);
    s.part(m.panel, bush, 0, 2.091, -.075, .55, .143, .15, 2.6);
    for (let side = -1; side <= 1; side += 2) {
      s.part(m.rim, bush, side * .603, 2, -.12, 1.073, .93, 1.053, 2.8);
      s.part(m.panel, petal, side * .603 - .151, 2.095, -.13, .077, .33, .081, 0, -.532);
    }
  }

  function plant(s) {
    const m = s.m, { hill, bush, petal } = s.palette;
    s.part(m.tube, hill, 0, .456, 0, 1.199, .912, 1.199, 3);
    s.part(m.tube, bush, 0, .878, 0, 1.386, .247, 1.386, 2.8);
    for (let i = -2; i <= 2; i++) {
      s.part(m.ball, i % 2 ? hill : bush, .341 * i, 1.727 - .226 * abs(i), abs(i) * .15,
        .521, 1.837 - .203 * abs(i), .402, 2.7, -.526 * i);
    }
    s.part(m.bud, petal, -.091, 2.04, -.187, .075, .471, .056);
  }

  function pan(s, side) {
    const m = s.m, { hill, bush, petal } = s.palette;
    s.part(m.panel, bush, side * .482, 2.22, 0, .331, 1.879, .221, 3, -.345 * side);
    s.part(m.ball, petal, side * .728, 2.914, -.111, .129, .129, .034);
    s.part(m.tube, bush, 0, .962, 0, 1.924, .386, 1.924, 3.2, 0, 0, PI / 2);
    s.part(m.tube, hill, 0, .962, -.19, 1.602, .078, 1.602, 2.4, 0, 0, PI / 2);
  }

  function mill(s) {
    const m = s.m, { hill, bush, petal } = s.palette;
    s.part(m.tube, bush, 0, .133, 0, 1.197, .266, 1.197, 3);
    s.part(m.carrot, hill, 0, 1.091, 0, 1.114, 1.93, 1.114, 3, PI);
    s.part(m.tube, hill, 0, 1.473, 0, .612, .852, .612, 2.6);
    s.part(m.tube, bush, 0, 1.84, 0, 1.024, .271, 1.024, 2.8);
    s.part(m.ball, hill, 0, 2.303, 0, 1.231, 1.106, 1.231, 3.1);
    s.part(m.tube, petal, 0, 2.923, 0, .25, .199, .25, 2.6);
  }

  function cup(s, handle) {
    const m = s.m, { hill, bush } = s.palette;
    if (handle) s.part(m.rim, hill, .557 * handle, .582, 0, .756, .781, .898, 2.6);
    s.part(m.tube, handle ? hill : pale(s), 0, .551, 0, 1.136, 1.102, 1.136, 3);
    s.part(m.tube, bush, 0, 1.101, 0, .974, .022, .974);
  }

  function toothbrush(s, side) {
    const m = s.m, { hill, bush, petal } = s.palette;
    cup(s, 0);
    s.push(0, 1.1, 0, -.221 * side);
    s.part(m.panel, bush, 0, .761, 0, .221, 1.937, .17, 2.6);
    s.part(m.panel, hill, 0, 1.501, 0, .258, .745, .231, 2.7);
    for (let i = 0; i < 3; i++) {
      s.part(m.panel, petal, -.238 * side, 1.312 + i * .196, 0, .32, .167, .202, 1.8);
    }
    s.pop();
  }

  function tall(s, x, z, side, r, place) {
    const size = .856 + .287 * r, { bush, petal } = s.palette;
    s.shadow(x, z, 1.67 * size, .937 * size);
    s.push(x, 0, z, 0, .151 * side, 0, size * s.camera.round, size, size);
    if (place === 0) {
      if (r < .5) stand(s);
      else plant(s);
    } else if (place === 1) {
      if (r < .5) pan(s, side);
      else mill(s);
    } else if (r < .5) toothbrush(s, side);
    else duck(s, side, pale(s), bush, petal, bush);
    s.pop();
  }

  function spray(s, side) {
    const m = s.m, { hill, bush, petal } = s.palette;
    s.part(m.flask, hill, 0, 0, 0, 1.026, .604, .873, 2.8);
    s.part(m.panel, bush, -.127 * side, 1.493, 0, .865, .294, .328, 2.8);
    s.part(m.panel, petal, -.656 * side, 1.493, 0, .215, .241, .31, 2.1);
    s.part(m.panel, bush, -.418 * side, 1.229, 0, .123, .419, .123, 2.1, -.485 * side);
  }

  function tissues(s) {
    const m = s.m, { hill, bush, petal } = s.palette;
    s.part(m.panel, hill, 0, .392, 0, 1.678, .784, .97, 3);
    s.part(m.ball, bush, 0, .781, 0, 1.07, .061, .415);
    s.part(m.panel, petal, -.121, 1.081, 0, .521, .747, .083, 2.5, .375);
    s.part(m.panel, petal, .187, .998, -.044, .442, .566, .086, 2.5, -.527);
  }

  function tomato(s) {
    const m = s.m, { hill, bush } = s.palette;
    s.part(m.ball, hill, 0, .533, 0, 1.392, 1.087, 1.25, 3);
    s.part(m.bud, bush, .065, 1.144, 0, .145, .391, .145, 2, -.373);
    for (let i = -1; i <= 1; i++) {
      s.part(m.bud, bush, .285 * i, 1.025, i ? 0 : -.277, .248, .729, .164, 2, -1.36 * i, 0, i ? 0 : 1.266);
    }
  }

  function roll(s, side) {
    const m = s.m, paper = pale(s);
    s.push(0, 0, 0, 0, -.83 * side);
    s.part(m.tube, paper, 0, .624, 0, 1.24, 1.13, 1.24, 3, 0, 0, PI / 2);
    s.part(m.tube, s.palette.bush, 0, .624, -.565, .518, .025, .518, 2.2, 0, 0, PI / 2);
    s.part(m.panel, paper, -.583 * side, .04, 0, 1.126, .051, 1.117, 2.6);
    s.pop();
  }

  function sponge(s) {
    const m = s.m, { bush } = s.palette;
    s.part(m.panel, bush, 0, .107, 0, 1.551, .214, .967, 2.8);
    s.part(m.cushion, pale(s), 0, .432, 0, 1.564, .522, .979, 3);
    for (let i = -1; i <= 1; i++) {
      const w = i ? .143 : .193;
      s.part(m.bud, bush, .456 * i, i ? .478 : .377, -.49, w, w, .03);
      s.part(m.bud, bush, .388 * i, .693, i ? -.169 : .163, w, .03, w);
    }
  }

  function low(s, x, z, side, r, place) {
    const size = .817 + .238 * r;
    s.shadow(x, z, 1.68 * size, 1.157 * size);
    s.push(x, 0, z, 0, .231 * side, 0, size * s.camera.round, size, size);
    if (place === 0) {
      if (r < .5) spray(s, side);
      else tissues(s);
    } else if (place === 1) {
      if (r < .5) cup(s, side);
      else tomato(s);
    } else if (r < .5) roll(s, side);
    else sponge(s);
    s.pop();
  }

  /** A sponge as big as a trampoline. `squash` is 1 while somebody lands on it. */
  function bouncer(s, x, z, squash) {
    const m = s.m, pulse = s.reduced ? 0 : .04 * Math.sin(s.motion * 9), h = .62 * (1 + pulse) * (1 - .55 * squash);
    s.shadow(x, z, 2.5, 2.2);
    s.push(x, 0, z, 0, 0, 0, 1 + .12 * squash - .5 * pulse, 1, 1);
    s.part(m.cushion, C.leaf, 0, h * .22, 0, 2.16, h * .44, 1.75, 3.4);
    s.part(m.cushion, C.gold, 0, h * .68, 0, 2.2, h * .66, 1.8, 3.6);
    for (let i = 0; i < 9; i++) {
      const u = (i * .618 + .2) % 1 - .5, v = (i * .383 + .1) % 1 - .5, size = .17 + .09 * (i % 3);
      s.part(m.ball, C.stripe, 1.75 * u, h * 1.01, 1.35 * v, size, .07, size);
      if (i < 5) s.part(m.ball, C.stripe, .44 * (i - 2) + .1, h * (.6 + .16 * (i % 2)), -.9, .6 * size, .5 * size, .05);
    }
    s.pop();
  }

  return { setup, extra, block, hurdle, beam, door, bed, bouncer, tall, low };
})();

if (typeof module !== "undefined") module.exports = LookOutProps;

