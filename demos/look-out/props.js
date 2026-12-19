"use strict";
const LookOutProps = (() => {
  const { PI, abs, max, min, cos, sin } = Math;
  const clamp = x => min(1, max(0, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = t => t * t * (3 - 2 * t);
  const porcelain = [0, 0, 0];
  const violet = [.37, .25, .65], lilac = [.79, .71, 1];
  const line = 3.6;
  const letters = ["optE", "optF", "optP", "optT", "optO", "optZ", "optL", "optD", "optC"];
  let C, pink, foam, honey;

  function setup(colors) {
    C = colors.C;
    pink = C.paper.map((v, i) => mix(v, C.red[i], .37));
    foam = C.paper.map((v, i) => mix(v, C.drops[i], .29));
    honey = C.paper.map((v, i) => mix(v, C.gold[i], .46));
  }

  // Trace straight lines and quadratic curves once, when the stage is built.
  function outline(Mesh, path, depth = 0) {
    const m = new Mesh(), points = [];
    for (const p of path) {
      if (p.length === 2) points.push(p);
      else {
        const [x, y] = points[points.length - 1];
        for (let i = 1; i <= 8; i++) {
          const t = i / 8, u = 1 - t;
          points.push([x * u * u + 2 * u * t * p[0] + t * t * p[2],
            y * u * u + 2 * u * t * p[1] + t * t * p[3]]);
        }
      }
    }
    const n = points.length;
    const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let area = 0;
    for (let i = 1; i < n - 1; i++) area += cross(points[0], points[i], points[i + 1]);
    if (area < 0) points.reverse();
    const normals = points.map(([x, y], i) => {
      const [u, v] = points[(i + 1) % n], d = Math.hypot(u - x, v - y);
      return [(v - y) / d, (x - u) / d];
    });
    for (let i = 0; i < n; i++) {
      const [x, y] = points[i], [nx, ny] = normals[i], [px, py] = normals[(i + n - 1) % n];
      const len = Math.hypot(nx + px, ny + py), ax = (nx + px) / len, ay = (ny + py) / len;
      // Only the sides and back expand. The front stays flat between the tines.
      m.point(x, y, -depth / 2, 0, 0, -1);
      if (!depth) continue;
      m.point(x, y, depth / 2, 0, 0, 1, ax, ay, 1);
      for (const sign of [-1, 1]) {
        m.point(x, y, sign * depth / 2, ax, ay, 0, ax, ay, sign);
      }
      const a = 4 * i, b = 4 * ((i + 1) % n);
      m.quad(a + 2, b + 2, b + 3, a + 3);
    }
    // Clip ears so the faces also fit between the fork tines and inside the arch.
    const ids = points.map((_, i) => i);
    while (ids.length > 2) {
      const count = ids.length;
      let best = -1, score = 0;
      for (let j = 0; j < count; j++) {
        const a = ids[(j + count - 1) % count], b = ids[j], c = ids[(j + 1) % count];
        const u = points[a], v = points[b], w = points[c];
        // Slivers can turn inside out when the ink expands.
        const area = cross(u, v, w);
        if (area <= 1e-10) continue;
        const quality = area / ((u[0] - w[0]) ** 2 + (u[1] - w[1]) ** 2);
        if (quality <= score) continue;
        if (ids.some(k => k !== a && k !== b && k !== c && cross(u, v, points[k]) >= -1e-10 &&
          cross(v, w, points[k]) >= -1e-10 && cross(w, u, points[k]) >= -1e-10)) continue;
        score = quality;
        best = j;
      }
      if (best < 0) throw new Error("Invalid prop outline");
      const a = ids[(best + count - 1) % count], b = ids[best], c = ids[(best + 1) % count];
      if (depth) m.indices.push(a * 4, c * 4, b * 4, a * 4 + 1, b * 4 + 1, c * 4 + 1);
      else m.indices.push(a, c, b);
      ids.splice(best, 1);
    }
    return m;
  }

  // A soft box with flat faces for a label or embroidery.
  function padded(Mesh, width, height, depth, corner, front, back = front) {
    const m = new Mesh(), n = 32;
    for (let j = 0; j < 8; j++) {
      const bevel = j < 4 ? front : back;
      const b = (j < 4 ? j - 3 : j - 4) * PI / 6;
      const z = (j < 4 ? -1 : 1) * (depth / 2 - bevel) + bevel * sin(b);
      const r = corner - bevel * (1 - cos(b));
      for (let i = 0; i < n; i++) {
        const q = Math.floor(i / 8), a = (q + i % 8 / 7) * PI / 2;
        const x = (q === 0 || q === 3 ? 1 : -1) * (width / 2 - corner);
        const y = (q < 2 ? 1 : -1) * (height / 2 - corner);
        m.point(x + r * cos(a), y + r * sin(a), z, cos(a) * cos(b), sin(a) * cos(b), sin(b));
        const k = j * n + i, l = j * n + (i + 1) % n;
        if (j) m.quad(k - n, l - n, l, k);
      }
    }
    // Fan from the centre so no thin triangles cut across a rounded corner.
    m.point(0, 0, -depth / 2, 0, 0, -1);
    m.point(0, 0, depth / 2, 0, 0, 1);
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      m.indices.push(8 * n, next, i, 8 * n + 1, 7 * n + i, 7 * n + next);
    }
    return m;
  }

  // One unit of ink on a five-unit optotype.
  function optotype(Mesh, letter) {
    const m = new Mesh();
    function point(x, y) { m.point(x / 5 - .5, y / 5 - .5, 0, 0, 0, -1); }
    function bar(x, y, w, h) {
      const i = m.vertices.length / 9;
      point(x, y); point(x, y + h); point(x + w, y + h); point(x + w, y);
      m.quad(i, i + 1, i + 2, i + 3);
    }
    function bowl(x, y, r, start, end) {
      for (let i = 0; i <= 32; i++) {
        const a = mix(start, end, i / 32), k = m.vertices.length / 9;
        point(x + r * cos(a), y + r * sin(a));
        point(x + (r - 1) * cos(a), y + (r - 1) * sin(a));
        if (i) m.quad(k - 2, k - 1, k + 1, k);
      }
    }
    switch (letter) {
      case "C": bowl(2.5, 2.5, 2.5, .24 * PI, 1.76 * PI); break;
      case "O": bowl(2.5, 2.5, 2.5, 0, 2 * PI); break;
      case "D": case "P": {
        const r = letter === "D" ? 2.5 : 1.65;
        bar(0, 0, 1, 5);
        bar(1, 4, 4 - r, 1); bar(1, 5 - 2 * r, 4 - r, 1);
        bowl(5 - r, 5 - r, r, -PI / 2, PI / 2);
        break;
      }
      case "T": bar(0, 4, 5, 1); bar(2, 0, 1, 4); break;
      case "Z":
        bar(0, 0, 5, 1); bar(0, 4, 5, 1);
        point(0, 1); point(3.4, 4); point(5, 4); point(1.6, 1);
        m.quad(8, 9, 10, 11);
        break;
      default:
        bar(0, 0, 1, 5);
        if (letter !== "F") bar(1, 0, 4, 1);
        if (letter !== "L") { bar(1, 4, 4, 1); bar(1, 2, 3.45, 1); }
    }
    return m;
  }

  function extra({ lathe, rounded, ring, Mesh }) {
    const shape = (path, depth) => outline(Mesh, path, depth);
    const box = (w, h, d, r, b) => padded(Mesh, w, h, d, r, b);
    const fork = [[-1.09, 0], [-1.09, .16, -.91, .16], [-.64, .16, -.24, .091],
      [.076, .051, .18, .166], [.27, .26, .42, .26]];
    for (let i = 0; i < 3; i++) {
      const y = .26 - .21 * i;
      fork.push([1.035, y], [1.135, y - .05, 1.035, y - .10], [.50, y - .10]);
      if (i < 2) fork.push([.36, y - .155, .50, y - .21]);
    }
    fork.push([.42, -.26], [.27, -.26, .18, -.166], [.076, -.051, -.24, -.091],
      [-.64, -.16, -.91, -.16], [-1.09, -.16, -1.09, -.02]);
    // Both feet share one instance, including their uprights.
    const feet = lathe([[0, 0], [0, .154], [.027, .166], [.113, .166], [.15, .135],
      [.151, .079], [.485, .079], [.485, 0]], 16);
    const half = feet.vertices.length;
    for (let i = 0; i < half; i += 9) {
      feet.vertices[i] -= .69;
      feet.vertices.push(feet.vertices[i] + 1.38, ...feet.vertices.slice(i + 1, i + 9));
    }
    feet.indices.push(...feet.indices.map(i => i + half / 9));
    const bulb = lathe([[.047, 0], [.059, .12], [.084, .23], [.129, .33], [.194, .411],
      [.273, .46], [.36, .491], [.447, .5], [.537, .49], [.615, .46], [.683, .409],
      [.74, .337], [.794, .241], [.84, .157], [.891, .092], [.948, .052], [.975, .045], [.975, 0]], 56);
    // Paint every seventh strip of skin a darker gold, all the way round.
    const stripes = new Mesh(), skin = bulb.indices;
    stripes.vertices = bulb.vertices;
    bulb.indices = [];
    for (let i = 0; i < skin.length; i += 6) {
      const face = (i / 6) % 7 === 3 ? stripes : bulb;
      face.indices.push(...skin.slice(i, i + 6));
    }
    const brush = [[.135, 0], [.14, .119], [.158, .16]];
    for (let i = 0; i <= 30; i++) {
      const t = i / 30;
      brush.push([.175 + .826 * t, .184 - .072 * t * t - .017 * cos(10 * PI * t)]);
    }
    brush.push([1.033, .093], [1.065, .074], [1.084, .043], [1.09, 0]);
    const meshes = {
      feet, bulb, stripes,
      brush: lathe(brush, 16),
      fork: shape(fork, .084),
      arch: shape([[-4.51, 0], [-4.51, 2.96], [-4.51, 4, -3.5, 4], [3.5, 4],
        [4.51, 4, 4.51, 2.96], [4.51, 0], [4.2, 0], [4.2, 2.96],
        [4.2, 3.63, 3.5, 3.63], [-3.5, 3.63], [-4.2, 3.63, -4.2, 2.96], [-4.2, 0]], .42),
      pot: shape([[-.75, .09], [.75, .09], [.75, -.22], [.75, -.57, .36, -.57],
        [-.36, -.57], [-.75, -.57, -.75, -.22]]),
      duck: shape([[-.78, .30], [-.78, .73, -.36, .73], [.038, .73, .04, .29],
        [.04, .17, -.01, .116], [.39, .14, .65, .07], [.94, .34, .88, .02],
        [.83, -.62, .03, -.62], [-.69, -.62, -.69, -.26], [-.69, -.105, -.55, -.028],
        [-.78, .07, -.78, .27]]),
      drop: shape([[0, .53], [.09, .375, .29, .15], [.56, -.16, .30, -.39],
        [0, -.64, -.30, -.39], [-.56, -.16, -.29, .15], [-.09, .375]]),
      flame: shape([[-.12, .55], [.17, .41, .16, .082], [.28, .14, .30, .28],
        [.56, -.063, .34, -.34], [.21, -.51, 0, -.51], [-.43, -.51, -.43, -.13],
        [-.43, .073, -.30, .19], [-.31, .044, -.205, -.012], [-.065, .16, -.12, .538]]),
      sauce: shape([[-.96, .23], [-.96, .921], [-.96, 1.116, -.755, 1.218],
        [-.317, 1.434], [-.177, 1.503, -.177, 1.617], [-.177, 1.804], [.177, 1.804],
        [.177, 1.617], [.177, 1.503, .317, 1.434], [.755, 1.218], [.96, 1.116, .96, .921],
        [.96, .23], [.96, 0, .712, 0], [-.712, 0], [-.96, 0, -.96, .21]], .64),
      nozzle: lathe([[0, 0], [0, .265], [.026, .284], [.152, .284], [.18, .261],
        [.182, .125], [.203, .112], [.414, .066], [.519, .066], [.542, .05], [.542, 0]], 24),
      pump: shape([[-.43, -.03], [-.43, .11, -.24, .11], [.51, .11],
        [.78, .11, .91, -.125], [.965, -.224, .836, -.263], [.74, -.287, .676, -.19],
        [.61, -.11, .475, -.11], [-.335, -.11], [-.43, -.11, -.43, -.044]], .24),
      curl: shape([[-.107, .903], [-.067, 1.15, .141, 1.116], [.246, 1.097, .204, 1.015],
        [.164, .97, .132, 1.028], [.089, 1.088, .054, .924]], .085),
      flask: lathe([[0, 0], [0, .41], [.06, .48], [.19, .5], [1.29, .5], [1.47, .47],
        [1.63, .39], [1.79, .2], [1.92, .135], [2.36, .135], [2.36, 0]], 24),
      medal: lathe([[-.107, 0], [-.107, .976], [-.085, 1], [.085, 1], [.107, .976], [.107, 0]], 56),
      chart: box(1.96, 1.99, .22, .259, .047),
      shampoo: box(1.94, 1.79, .87, .49, .205),
      caseBase: padded(Mesh, 1.94, .91, .424, .359, .028, .166),
      caseLid: padded(Mesh, 1.94, .91, .536, .359, .221, .028),
      caseSeam: rounded(.39, 1.94 / .91),
      soap: box(1.81, .835, .85, .37, .18),
      headboard: box(2.32, 1.625, .235, .43, .09),
      pillow: box(1.96, .955, .609, .354, .26),
      quilt: box(2.445, .718, 1.69, .202, .154),
      fold: box(2.46, .423, .58, .196, .158),
      pad: box(2.2, 1.83, .414, .355, .113),
      cushion: rounded(.29),
      rim: ring(32, .076),
    };
    for (const name of letters) meshes[name] = optotype(Mesh, name[3]);
    return meshes;
  }

  // Conservative screen height of one metre on the way to the crest.
  function pixels(s, z) {
    return .9 * s.height * s.camera.fy / (1 + .03 * max(0, z));
  }

  // Depth is more compressed than height, especially on the crest.
  function depthPixels(s, z) {
    return .05 * s.height * Math.exp(-.087 * max(0, z));
  }

  function print(s, mesh, paint, x, y, z, w, h, roll = 0) {
    s.part(mesh, paint, x, y, z, w, h, 1, 0, roll, 0, 0, 2);
  }

  function chart(s, variant, i, at, gap, joined, aspect, px, stroke) {
    const m = s.m;
    s.part(m.feet, C.red, 0, -.005, 0, 1, 1, 1.27, stroke);
    if (joined && stroke) {
      for (let side = -1; side <= 1; side += 2) {
        s.part(m.box, C.red, side * .69, .26, gap / 2, .11, .125, gap);
      }
    }
    s.part(m.chart, C.paper, 0, 1.41, 0, 1, 1, 1, stroke, 0, 0, 0, 2);
    // The previous board starts sinking at -.11. Only print on the exposed face.
    const exposed = i ? clamp((gap - at - .11) / .45) : 1;
    if (!exposed) return;
    for (let row = 1; row <= 3; row++) {
      const size = row === 1 ? .68 : row === 2 ? .435 : .304;
      const y = row === 1 ? 1.906 : row === 2 ? 1.207 : .706;
      const near = row === 1 ? 1 : clamp(((row === 2 ? 38 : 20) - at) / 6);
      const scale = smooth(min(exposed, near, clamp((px * size - 7.5) / 2)));
      if (!scale) break;
      for (let j = 0; j < row; j++) {
        const glyph = letters[(variant + i + row * (row - 1) / 2 + j) % letters.length];
        const x = (j - (row - 1) * .5) * size * 1.47 * aspect;
        print(s, m[glyph], C.ink, x, y, -.119, size * aspect * scale, size * scale);
      }
    }
  }

  function sauce(s, aspect, px, stroke, label) {
    const m = s.m;
    s.part(m.sauce, C.red, 0, 0, 0, 1, 1, 1, stroke);
    s.part(m.nozzle, C.leaf, 0, 1.765, 0, 1, 1, 1.72, stroke);
    if (!label) return;
    print(s, m.blob, C.paper, 0, .685, -.331, 1.189 * aspect, 1.111);
    print(s, m.flame, C.red, 0, .681, -.342, .934 * aspect, .865);
    print(s, m.drop, C.gold, 0, .52, -.353, .411 * aspect, .394);
    if (px > 17) print(s, m.blob, C.paper, -.708, .968, -.331, .103, .316, -.29);
  }

  function shampoo(s, aspect, px, stroke, label) {
    const m = s.m;
    s.part(m.shampoo, C.drops, 0, .895, 0, 1, 1, 1, stroke);
    s.part(m.tube, C.paper, 0, 1.84, 0, .72, .224, .558, stroke);
    s.part(m.tube, C.iris, 0, 2.048, 0, .265, .265, .192, stroke);
    s.part(m.pump, C.paper, 0, 2.275, 0, 1, 1, 1.346, stroke);
    if (!label) return;
    print(s, m.blob, C.paper, 0, .889, -.445, 1.405 * aspect, 1.335);
    print(s, m.drop, C.drops, 0, .891, -.456, 1.034 * aspect, 1.079);
    if (px > 17) {
      print(s, m.blob, C.glint, -.225 * aspect, .816, -.468, .135 * aspect, .227, -.4);
      print(s, m.blob, C.glint, -.696, 1.26, -.445, .102, .352, -.28);
    }
  }

  function block(s, x, z, length, variant, place) {
    const count = max(1, Math.ceil(length / 1.9));
    const gap = (length - .28) / max(1, count - 1);
    const width = mix(.86, 1, s.camera.round), aspect = s.camera.round / width;
    for (let i = 0; i < count; i++) {
      const at = z + .14 + i * gap;
      if (at <= -.95 || at > 62) continue;
      const down = 2.6 * (1 - clamp((at + .95) / .84));  // Sink beside the runner.
      const px = pixels(s, at);
      s.shadow(x, at, 2.21 * width, .95);
      s.push(x, -down, at, 0, 0, 0, width, 1, 1);
      // Keep a single outer contour where the intervening outlines would merge.
      const joined = i < count - 1, label = !i || at < 6;
      const stroke = i && joined && gap * depthPixels(s, at) < 4.5 ? 0 : line;
      if (place === 1) sauce(s, aspect, px, stroke, label);
      else if (place === 2) shampoo(s, aspect, px, stroke, label);
      else chart(s, variant, i, at, gap, joined, aspect, px, stroke);
      s.pop();
    }
  }

  function glassesCase(s, px) {
    const m = s.m;
    s.part(m.caseBase, violet, 0, .212, 0, 1, 1, 1, line, 0, 0, PI / 2);
    s.part(m.caseLid, lilac, 0, .747, 0, 1, 1, 1, line, 0, 0, PI / 2);
    s.part(m.caseSeam, C.ink, 0, .451, 0, 1.939, .909, .082, 0, 0, 0, PI / 2);
    s.part(m.cushion, C.gold, 0, .422, -.472, .32, .18, .09, line);
    if (px < 32) return;
    s.part(m.box, violet, 0, .775, -.47, .148, .067, .026);
    for (let side = -1; side <= 1; side += 2) {
      s.part(m.rim, violet, side * .193, .726, -.47, .312, .305, .22);
    }
  }

  function soap(s, px) {
    const m = s.m;
    s.part(m.soap, pink, 0, .415, 0, 1, 1, 1, line);
    print(s, m.drop, C.red, 0, .431, -.435, .452, .496);
    if (px > 27) print(s, m.drop, pink, 0, .416, -.446, .305, .32);
    for (let side = -1; side <= 1; side += 2) {
      s.part(m.ball, foam, side * .696, .136, -.316, .42, .29, .338, line);
      s.part(m.ball, foam, side * .513, .094, -.42, .264, .206, .21);
    }
    for (let i = 0; i < 2; i++) {
      const x = i ? .576 : .309, y = i ? .843 : .947, size = i ? .25 : .353;
      s.part(m.ball, foam, x, y, -.094, size, size, size, line);
      if (px * size > 6) print(s, m.blob, C.glint, x - .14 * size, y + .14 * size,
        -.094 - .505 * size, .272 * size, .272 * size);
    }
  }

  function hurdle(s, x, z, variant, place) {
    const m = s.m, px = pixels(s, z), width = mix(place === 1 ? .28 : .66, 1, s.camera.round);
    s.shadow(x, z, (place === 1 ? 1.62 : 1.965) * width, .94);
    s.push(x, min(0, z + .65), z, 0, (variant - 3.5) * .025, 0, width, 1, 1);
    if (place === 0) glassesCase(s, px);
    else if (place === 2) soap(s, px);
    else {
      s.part(m.bulb, C.onion, 0, 0, 0, 1.45, 1, .91, line);
      s.part(m.stripes, C.stripe, 0, 0, 0, 1.45, 1, .91, line);
      s.part(m.curl, C.stripe, 0, 0, 0, 1, 1, 1, line);
      s.part(m.ball, honey, -.4, .64, -.313, .119, .231, .084, 0, -.78, -.65, .57, 2);
      if (px > 20) {
        for (let i = -1; i <= 1; i++) {
          s.part(m.ball, C.stripe, .098 * i, .085, -.174, .065, .17, .08, 0, .655 * i, 0, .45);
        }
      }
    }
    s.pop();
  }

  function penlight(s, px) {
    const m = s.m;
    s.part(m.tube, C.red, -.36, 0, 0, .388, 1.444, .388, line, PI / 2);
    s.part(m.tube, C.lens, -1.01, 0, 0, .412, .16, .412, line, PI / 2);
    s.part(m.tube, C.lens, .364, 0, 0, .461, .324, .461, line, PI / 2);
    s.part(m.ball, C.sign, .503, 0, 0, .441, .38, .38, line);
    if (px > 20) {
      s.part(m.cushion, C.paper, -.57, .12, -.135, .562, .086, .092);
      s.part(m.ball, C.glint, .591, .053, -.153, .122, .102, .064);
    }
    for (let i = -1; i <= 1; i++) {
      s.part(m.cushion, C.sign, .98 - .079 * abs(i), .204 * i, 0, .33, .099, .079, 0, .63 * i);
    }
  }

  function beam(s, x, y, z, place) {
    const m = s.m, px = pixels(s, z);
    s.shadow(x, z, 2.18, .56);
    s.push(x, y + .218 + min(0, z + .65), z);
    if (place === 0) penlight(s, px);
    else if (place === 1) s.part(m.fork, C.paper, 0, 0, 0, 1, 1, 1, line);
    else {
      s.part(m.tube, C.red, -.674, 0, 0, .43, .83, .43, line, PI / 2);
      s.part(m.tube, C.ink, -.345, 0, 0, .455, .106, .455, 0, PI / 2);
      if (px > 22) s.part(m.tube, C.paper, -.448, 0, 0, .452, .085, .452, 0, PI / 2);
      s.part(m.tube, lilac, -.035, 0, 0, .104, .529, .104, line, PI / 2);
      s.part(m.brush, C.ink, 0, 0, 0, 1, 1, 1, line, -PI / 2, 0, 0, 2);
    }
    s.pop();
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
    const fy = s.camera.fy, lift = smooth(clamp((17 - z) / 17));
    const height = mix(min(5.9, .51 / fy), 1.26 / fy + 2, lift);
    s.part(m.arch, paint, 0, 0, z, 1, height / 4, 1, line);
    for (let side = -1; side <= 1; side += 2) {
      s.part(m.cushion, C.paper, side * 4.355, .162, z, .48, .34, .552, line);
    }
    // Allow for the HUD on short screens and the higher view during a chase.
    const short = clamp((640 - s.height) / 320);
    const size = .83 - .14 * short, x = -2.74;
    const cord = .84 + .63 * short + .76 * smooth(s.chase);
    const y = height * .9075 - cord - size;
    s.part(m.tube, C.ink, x, y + size + cord / 2, z, .091, cord + .14, .091);
    s.push(x, y, z, 0, 0, 0, size * s.camera.round, size, 1);
    s.part(m.medal, paint, 0, 0, 0, 1, 1, 1, line, 0, 0, PI / 2);
    print(s, m.blob, C.paper, 0, 0, -.118, 1.81, 1.81);
    if (kitchen) {
      print(s, m.blob, C.ink, 0, .517, -.131, .336, .244);
      print(s, m.blob, C.red, 0, .173, -.142, 1.31, .582);
      print(s, m.pot, C.red, 0, .019, -.153, .89, 1);
      s.part(m.cushion, C.ink, 0, .115, -.168, 1.641, .128, .016);
      if (pixels(s, z) > 18) print(s, m.blob, C.glint, -.46, -.18, -.18, .104, .294);
    } else {
      print(s, m.duck, C.gold, .051, -.038, -.13, .858, .9);
      print(s, m.blob, C.onion, .171, -.306, -.14, .64, .32, .16);
      print(s, m.blob, C.carrot, -.63, .132, -.15, .383, .169);
      print(s, m.blob, C.ink, -.391, .289, -.16, .14, .151);
    }
    s.pop();
  }

  // Keep the pillow behind the eye as the camera comes round.
  function bed(s, z) {
    const m = s.m;
    s.push(0, 0, z, 0, PI * (s.camera.face || 0));
    s.shadow(0, -.191, 2.99, 3.89);
    s.part(m.headboard, C.lens, 0, 1.118, 1.076, 1, 1, 1, line);
    for (let side = -1; side <= 1; side += 2) {
      const x = side * 1.101;
      s.part(m.tube, C.lens, x, .926, 1.076, .206 * s.camera.round, 1.868, .206, line);
      s.part(m.mound, C.gold, x, 1.883, 1.076, .366 * s.camera.round, .369, .366, line);
      s.part(m.tube, C.lens, x, .19, -1.465, .205, .391, .205, line);
    }
    // End the mattress under the fold. The duvet overlaps the rail on three sides.
    s.part(m.panel, C.lens, 0, .346, -.303, 2.438, .237, 3.029, line);
    s.part(m.cushion, C.paper, 0, .56, .338, 2.23, .316, 1.644);
    s.part(m.pillow, C.paper, 0, 1.061, .606, 1, 1, 1, line, .033, 0, .254);
    s.part(m.quilt, C.carrot, 0, .739, -1.002, 1, 1, 1, line);
    s.part(m.fold, C.gold, 0, 1.012, -.431, 1, 1, 1, line);
    if (pixels(s, z) > 17) {
      for (let i = -1; i <= 1; i++) {
        print(s, m.star, C.sign, i * .694, .762, -1.859, .359 * s.camera.round, .343, -.125 * i);
      }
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

  function bouncer(s, x, z, squash) {
    const m = s.m, h = 1 - .55 * squash;
    s.shadow(x, z, 2.5, 2.2);
    s.push(x, 0, z, 0, 0, 0, 1 + .12 * squash, h, 1);
    s.part(m.pad, C.leaf, 0, .133, 0, .974, .964, .67, line, 0, 0, PI / 2);
    s.part(m.pad, C.gold, 0, .416, 0, 1, 1, 1, line, 0, 0, PI / 2);
    const px = pixels(s, z);
    if (px > 17) {
      for (let i = -1; i <= 1; i++) {
        print(s, m.blob, C.stripe, .571 * i, .419, -.924, i ? .135 : .193, i ? .118 : .149);
      }
    }
    // The top turns edge-on at the crest.
    const top = depthPixels(s, z);
    if (top > 6.3) {
      for (let i = -1; i <= 1; i++) {
        const d = i ? .241 : .314;
        s.part(m.blob, C.stripe, .62 * i, .635, -.347, d, d, 1, 0, 0, 0, PI / 2, 2);
        if (top > 7.2) s.part(m.blob, C.stripe, .577 * i + .104, .635, .327, .212, .212, 1, 0, 0, 0, PI / 2, 2);
      }
    }
    s.pop();
  }

  return { setup, extra, block, hurdle, beam, door, bed, bouncer, tall, low };
})();

if (typeof module !== "undefined") module.exports = LookOutProps;
