"use strict";
const LookOutStage = (() => {
  function rgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  const C = {
    ink: "#1c1433", paper: "#fffdf8", iris: "#19a7a0", lid: "#f3a58a", red: "#ff4f6d",
    carrot: "#ff7a1a", gold: "#ffd23c", leaf: "#1f9d63", onion: "#f6b93b", stripe: "#e0902a",
    drops: "#37c3e6", sign: "#ffe14d", glint: "#ffffff", lens: "#393055", crease: "#c9705a",
  };
  const worlds = [
    { sky: "#b3a1f7", road: "#8f7ae6", seam: "#a08cf0", ground: "#6f58cc",
      shadow: "#6552bd", hill: "#927ce0", bush: "#6351ac", petal: "#d6c6ff", cloud: "#d8ceff" },
    { sky: "#ff9e8f", road: "#c4587c", seam: "#d97592", ground: "#8f3a66",
      shadow: "#8b375d", hill: "#bd5478", bush: "#74305c", petal: "#ffbea4", cloud: "#ffcfaa" },
    { sky: "#25306b", road: "#4453a8", seam: "#5d6cc4", ground: "#1a2350",
      shadow: "#293577", hill: "#343f82", bush: "#303c79", petal: "#a8acf5", cloud: "#394680" },
  ];
  for (const palette of [C, ...worlds]) {
    for (const key in palette) palette[key] = rgb(palette[key]);
  }
  if (typeof LookOutProps !== "undefined") LookOutProps.setup({ C });

  const PI = Math.PI, TAU = 2 * PI;
  const { sin, cos, sqrt, min, max, abs } = Math;
  const clamp = x => min(1, max(0, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = t => t * t * (3 - 2 * t);
  const resting = scene => scene === "over" || scene === "home";
  const angle = scene => scene === "front" ? PI : resting(scene) ? PI - .48 : 0;
  const D = 30, crest = 34, compression = .009;
  const horizon = 49, fall = .016;
  const INNER = 2.4, EDGE = 3.72;  // at a corner: from the inner lane, where the runner turns, and from the kerb to the middle

  function camera(out, aspect, turn, sit, home) {
    const portrait = smooth(clamp((1.45 - aspect) / .85));
    const face = smooth(clamp(turn / 2.5));
    const lane = mix(.125, .116, portrait);
    const wide = smooth(clamp((aspect - 1.3) / .4));
    const standing = min(.15 + .047 * wide, .264 * aspect);
    const close = mix(mix(standing, min(.239, .296 * aspect), sit), min(.182, .223 * aspect), home);
    const scale = mix(min(.132, aspect * lane), close, face);
    const pitch = mix(.45, .125 + .04 * sit, face);
    const c = cos(pitch), s = sin(pitch);
    const bend = s / (2 * c * crest + crest * crest / D);
    const drop = bend * crest * crest;
    const rise = (s * crest - c * drop) / (1 + (c * crest + s * drop) / D);
    const base = .9 - .063 * portrait;
    const stretch = mix((base - .27) / (scale * rise), 1, face);
    out.s = s;
    out.c = c;
    out.bend = bend;
    out.stretch = stretch;
    // Keep the lanes spread across a wide screen and the runner round.
    out.fx = mix(lane, scale / aspect, face);
    out.round = scale / (aspect * out.fx);
    out.fy = scale;
    out.base = mix(base, mix(.93 - .02 * wide, .87 + .031 * home, sit), face);
    out.aside = wide * face;
    out.right = cos(turn);
    out.side = sin(turn);
    out.face = face;
    return out;
  }

  function project(x, y, z, aspect, scene = "run") {
    const p = camera({}, aspect, angle(scene), +resting(scene), +(scene === "home"));
    const out = {};
    screen(p, x, y, z, out);
    return out;
  }

  function screen(p, x, y, z, out) {
    const across = p.right * x - p.side * z;
    const ahead = p.side * x + p.right * z;
    const t = ahead / (1 + compression * max(0, ahead));
    const h = y - p.stretch * p.bend * t * t - fall * max(0, ahead - horizon) ** 2;
    const w = 1 + (p.c * t - p.s * h / p.stretch) / D;
    out.x = .5 + p.fx * across / w;
    out.y = p.base - p.fy * (p.c * h + p.s * p.stretch * t) / w;
    return w;
  }

  // The road points along +z, so the visible faces wind clockwise.
  // style.x marks the runner. style.y selects ordinary paint, eye, flat paint, onion or ground.
  const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 smoothNormal;
layout(location=3) in vec4 modelX;
layout(location=4) in vec4 modelY;
layout(location=5) in vec4 modelZ;
layout(location=6) in vec4 paint;
layout(location=7) in vec2 style;
uniform vec4 lens;
uniform vec4 view;
uniform vec3 orbit;
uniform vec2 pixel;
uniform bool hull;
out vec3 local;
out vec3 lightNormal;
out float fog;
flat out vec3 color;
flat out vec2 surface;

void main() {
  if (hull && paint.a == 0.) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  mat3 model = transpose(mat3(modelX.xyz, modelY.xyz, modelZ.xyz));
  vec3 center = vec3(modelX.w, modelY.w, modelZ.w);
  vec3 pos = model * point + center;
  pos.x -= orbit.z;
  mat2 yaw = mat2(orbit.x, orbit.y, -orbit.y, orbit.x);
  vec2 road = style.y == 4. ? vec2(pos.x + orbit.z, pos.z) : yaw * pos.xz;
  float squeeze = 1. + ${compression} * max(road.y, 0.);
  float t = road.y / squeeze;
  float beyond = max(0., road.y - ${horizon}.0);
  float h = pos.y - view.z * view.w * t * t - ${fall} * beyond * beyond;
  float depth = view.x * t - view.y * h / view.z;
  float w = 1. + depth / ${D}.0;
  vec2 xy = vec2(road.x, view.x * h + view.y * view.z * t);
  xy = xy * lens.xy + w * lens.zw;
  gl_Position = vec4(xy, w - 1.12, w);
  mat3 adj = mat3(cross(model[1], model[2]), cross(model[2], model[0]), cross(model[0], model[1]));
  vec3 n = adj * (hull ? smoothNormal : normal);
  // Give both faces of a box corner an equal vote, even on thin chart paper.
  if (hull && dot(smoothNormal, smoothNormal) > 1.5) {
    n = mat3(normalize(adj[0]), normalize(adj[1]), normalize(adj[2])) * smoothNormal;
  }
  n.xz = yaw * n.xz;
  // Follow the local slope of the curved road, including at the crest.
  n.z = (n.z + 2. * ${fall} * beyond * n.y) * squeeze * squeeze / view.z + 2. * view.w * t * n.y;
  n.yz = mat2(view.x, -view.y, view.y, view.x) * n.yz;
  lightNormal = normalize(n);
  if (hull) {
    vec2 dir = n.xy - (xy / max(.1, w) - lens.zw) / lens.xy * n.z / (${D}.0 * view.z);
    dir.x *= lens.y * pixel.x / (lens.x * pixel.y);
    float width = max(1.35, paint.a / max(1., w));
    gl_Position.xy += pixel * w * width * dir / max(length(dir), .000001);
    gl_Position.z += .00004 * w;
  }
  local = point;
  color = paint.rgb;
  surface = style;
  float distanceZ = style.y == 2. || style.y == 4. ? road.y : dot(orbit.yx, center.xz - vec2(orbit.z, 0.));
  fog = smoothstep(34., 57., distanceZ);
}`;

  const fragment = `#version 300 es
precision highp float;
in vec3 local;
in vec3 lightNormal;
in float fog;
flat in vec3 color;
flat in vec2 surface;
uniform bool hull;
uniform vec3 ink, sky, cyan, iris, lidColor, white, stripe;
uniform vec3 effect;
uniform vec3 eye, band;
uniform vec2 look;
uniform float wave;
out vec4 result;

vec3 eyeball() {
  vec3 p = normalize(local);
  if (p.y > .405 && p.y < .709) {
    if (p.y < .444 || p.y > .675) return ink;
    return p.y > .604 && p.y < .636 ? mix(band, white, .62) : band;
  }
  // The band stays tied at the back as the iris turns.
  bool back = p.z < -.43 && p.y < -.25;
  vec2 cheek = p.xy;
  p.xz = mat2(look.x, look.y, -look.y, look.x) * p.xz;
  if (p.z < .54) {
    if (back) {
      float x = abs(cheek.x);
      float y = cheek.y + .37 + .09 * sign(cheek.x) + .12 * sin(7. * x);
      if (x > .27 && x < .56 && abs(y) < .016 ||
          x > .38 && x < .49 && abs(y + 1.06 * (x - .38)) < .012) return vec3(.95,.35,.34);
    }
    return color;
  }
  float edge = 1.1 - 2.2 * eye.x - .18 * p.x * p.x;
  if (eye.x > .92 && abs(p.y + .23 - .24 * p.x * p.x) < .033) return ink;
  if (p.y > edge) return p.y < edge + .055 ? ink : lidColor;
  if (eye.y > .5 && p.y < .405 && p.z < .71 && p.z > .565) {
    if (p.z < .59 || p.z > .69) return ink;
    return p.z < .617 || (p.x > .38 && p.y > .14) ? white : cyan;
  }
  if (p.z < .69 - .066 * eye.z) return color;
  if (distance(p.xy, vec2(.185,.22)) < .128 || distance(p.xy, vec2(-.15,-.09)) < .057) return white;
  if (p.z < .747 - .066 * eye.z || p.z > .922 + .031 * eye.z) return ink;
  return iris;
}

void main() {
  vec3 rgb = color;
  if (hull) rgb = ink;
  else if (surface.y != 2. && surface.y != 4.) {
    if (surface.y == 1.) rgb = eyeball();
    if (surface.y == 3. && cos(10. * atan(local.x, local.z)) < -.74) rgb = stripe;
    if (dot(normalize(lightNormal), vec3(-.48,.73,-.49)) < .045) rgb *= .82;
  }
  if (surface.y == 2. && wave > -5.) {
    rgb = mix(rgb, white, .18 * (1. - smoothstep(0., 3.6, abs(local.z - wave))));
  }
  rgb = mix(rgb, sky, fog);
  rgb = mix(rgb, cyan, effect.x);
  rgb *= 1. - mix(effect.y, effect.z, surface.x);
  // Let the wall show through in the distance.
  result = vec4(rgb, min(1., (1. - fog) * 5.));
}`;

  const skyVertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 point;
layout(location=3) in vec4 modelX;
layout(location=4) in vec4 modelY;
layout(location=6) in vec4 paint;
layout(location=7) in vec2 style;
out vec3 color;
void main() {
  vec4 p = vec4(point, 1.);
  // A square and a circle share the same fan, preserving paint order.
  if (style.y == 1.) p.xy *= .5 / max(.001, max(abs(p.x), abs(p.y)));
  gl_Position = vec4(dot(modelX, p), dot(modelY, p), 0., 1.);
  color = paint.rgb;
}`;
  const skyFragment = `#version 300 es
precision highp float;
in vec3 color;
uniform vec3 cyan;
uniform vec3 effect;
uniform float opacity;
out vec4 result;
void main() {
  result = vec4(mix(color, cyan, effect.x) * (1. - effect.y), opacity);
}`;

  function program(gl, vs, fs) {
    const handle = gl.createProgram();
    for (const source of [vs, fs]) {
      const shader = gl.createShader(source === vs ? gl.VERTEX_SHADER : gl.FRAGMENT_SHADER);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(handle, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(handle);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(handle));
    const u = { handle };
    for (let i = 0; i < gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS); i++) {
      const name = gl.getActiveUniform(handle, i).name;
      u[name] = gl.getUniformLocation(handle, name);
    }
    return u;
  }

  // Coordinates, lighting normal and the shared normal at each ink corner.
  class Mesh {
    constructor() {
      this.vertices = [];
      this.indices = [];
    }
    point(x, y, z, nx, ny, nz, ax = nx, ay = ny, az = nz) {
      this.vertices.push(x, y, z, nx, ny, nz, ax, ay, az);
    }
    quad(a, b, c, d) {
      this.indices.push(a, b, c, a, c, d);
    }
  }

  function lathe(profile, n) {
    const m = new Mesh();
    for (let j = 0; j < profile.length; j++) {
      const [y, r] = profile[j];
      const low = profile[max(0, j - 1)], high = profile[min(profile.length - 1, j + 1)];
      const dx = high[0] - low[0], dy = low[1] - high[1], length = Math.hypot(dx, dy);
      for (let i = 0; i < n; i++) {
        const x = cos(TAU * i / n), z = sin(TAU * i / n);
        const u = r ? dx / length : 0;
        m.point(r * x, y, r * z, x * u, dy / length, z * u);
        const a = j * n + i, b = j * n + (i + 1) % n;
        if (j) m.quad(a - n, a, b, b - n);
      }
    }
    return m;
  }

  function sphere(n) {
    const profile = [];
    for (let i = 0; i <= n / 2; i++) {
      const t = PI * (2 * i / n - .5);
      profile.push([.5 * sin(t), i && i < n / 2 ? .5 * cos(t) : 0]);
    }
    return lathe(profile, n);
  }

  function rounded(radius) {
    const m = new Mesh(), steps = radius ? 5 : 1, n = 4 * steps;
    for (let i = 0; i < n; i++) {
      const side = Math.floor(i / steps);
      const a = PI / 2 * (side + (radius ? i % steps / (steps - 1) : .5));
      const nx = cos(a), ny = sin(a);
      const x = (side === 0 || side === 3 ? 1 : -1) * (.5 - radius) + radius * nx;
      const y = (side < 2 ? 1 : -1) * (.5 - radius) + radius * ny;
      for (const s of [-1, 1]) {
        m.point(x, y, s * .5, 0, 0, s, nx, ny, s);
        m.point(x, y, s * .5, nx, ny, 0, nx, ny, s);
      }
      const j = i * 4, k = (i + 1) % n * 4;
      m.quad(j + 1, k + 1, k + 3, j + 3);
      if (i > 0 && i < n - 1) m.indices.push(0, k, j, 2, j + 2, k + 2);
    }
    return m;
  }

  function ring(n, thickness) {
    const m = new Mesh();
    for (let i = 0; i < n; i++) {
      const x = cos(TAU * i / n), y = sin(TAU * i / n);
      for (let j = 0; j < 8; j++) {
        const u = cos(PI * j / 4), v = sin(PI * j / 4);
        const r = .5 - thickness + thickness * u;
        m.point(x * r, y * r, thickness * v, x * u, y * u, v);
        const a = i * 8, b = (i + 1) % n * 8, k = (j + 1) % 8;
        m.quad(a + j, b + j, b + k, a + k);
      }
    }
    return m;
  }

  function disc(n, star = false) {
    const m = new Mesh();
    m.point(0, 0, 0, 0, 0, -1);
    for (let i = 0; i < n; i++) {
      const r = star && i % 2 ? .23 : .5;
      m.point(-sin(TAU * i / n) * r, cos(TAU * i / n) * r, 0, 0, 0, -1);
      m.indices.push(0, 1 + (i + 1) % n, 1 + i);
    }
    return m;
  }

  function strip(segments = 1) {
    const m = new Mesh();
    for (let i = 0; i <= 256; i++) {
      for (let x = 0; x <= segments; x++) {
        m.point(x / segments - .5, 0, i * .5 - 64, 0, 1, 0);
        const j = i * (segments + 1) + x;
        if (i && x) m.quad(j - segments - 2, j - 1, j, j - segments - 1);
      }
    }
    return m;
  }

  const LOOK = [6, 4, 4, 8, 9], BEST = [10, 0, 11, 3];
  const letters = [
    [31, 16, 30, 16, 31], [31, 16, 30, 16, 16], [30, 17, 30, 16, 16], [31, 4, 4, 4, 4],
    [14, 17, 17, 17, 14], [31, 2, 4, 8, 31], [16, 16, 16, 16, 31], [30, 17, 17, 17, 30],
    [17, 18, 28, 18, 17], [4, 4, 4, 0, 4], [30, 17, 30, 17, 30], [15, 16, 14, 1, 30],
  ];

  function letter(rows) {
    const m = new Mesh();
    for (let i = 0; i < 5; i++) {
      let j = 0;
      while (j < 5) {
        const start = j;
        while (j < 5 && rows[i] & (16 >> j)) j++;
        if (j > start) {
          const a = m.vertices.length / 9;
          for (const y of [i, i + 1]) {
            for (const x of [start, j]) m.point(x / 5 - .5, .5 - y / 5, 0, 0, 0, -1);
          }
          m.quad(a, a + 1, a + 3, a + 2);
        }
        j++;
      }
    }
    return m;
  }

  // A notched strip of cloth. The two sides curl in opposite directions.
  function ribbon(side) {
    const m = new Mesh();
    for (let i = 0; i <= 12; i++) {
      for (let j = 0; j < 3; j++) {
        const t = i / 12 - (i === 12 && j === 1 ? .12 : 0);
        const y = .066 * sin(7 * t) + (j - 1) * (.061 + .045 * t);
        m.point(side * t, y, -.06 * sin(4 * t), 0, 0, -1);
        const k = i * 3 + j;
        if (i && j) {
          m.quad(k - 4, k - 3, k, k - 1);
          m.quad(k - 1, k, k - 3, k - 4);
        }
      }
    }
    return m;
  }

  const stride = 18;
  class Batch {
    constructor(mesh, capacity) {
      this.mesh = mesh;
      this.data = new Float32Array(stride * capacity);
      this.clear();
    }
    clear() {
      this.used = 0;
      this.outlined = false;
    }
    setup(gl) {
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.mesh.vertices), gl.STATIC_DRAW);
      for (let i = 0; i < 3; i++) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(this.mesh.indices), gl.STATIC_DRAW);
      this.buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
      for (let i = 3; i < 8; i++) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, i === 7 ? 2 : 4, gl.FLOAT, false, stride * 4, (i - 3) * 16);
        gl.vertexAttribDivisor(i, 1);
      }
    }
    render(gl, hull) {
      if (!this.used || (hull && !this.outlined)) return;
      gl.bindVertexArray(this.vao);
      if (!hull) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.used);
      }
      gl.drawElementsInstanced(gl.TRIANGLES, this.mesh.indices.length, gl.UNSIGNED_SHORT, 0, this.used / stride);
    }
  }

  function geometry() {
    const tube = [[-.5, 0], [-.5, .45], [-.46, .5], [.46, .5], [.5, .45], [.5, 0]];
    return {
      road: new Batch(strip(8), 12), strip: new Batch(strip(), 64), blob: new Batch(disc(28), 384),
      bud: new Batch(sphere(10), 768), ball: new Batch(sphere(16), 640), globe: new Batch(sphere(56), 96),
      box: new Batch(rounded(0), 512), panel: new Batch(rounded(.105), 384),
      tube: new Batch(lathe(tube, 16), 768), hoop: new Batch(ring(48, .033), 128),
      carrot: new Batch(lathe([[-.5, 0], [-.47, .09], [.31, .5], [.43, .48], [.5, .32], [.5, 0]], 16), 128),
      onion: new Batch(lathe([[-.5, 0], [-.47, .25], [-.37, .41], [-.2, .49], [0, .5],
        [.15, .45], [.31, .26], [.42, .1], [.5, .055], [.5, 0]], 32), 64),
      mound: new Batch(sphere(36), 256),
      contact: new Batch(lathe([[.045, 0], [.081, .19], [.175, .365], [.33, .485],
        [.35, .46], [.21, .345], [.119, .18], [.085, 0]], 36), 32),
      left: new Batch(ribbon(-1), 2), right: new Batch(ribbon(1), 2),
      star: new Batch(disc(10, true), 64), arrow: new Batch(disc(3), 12),
    };
  }

  // Affine rows go straight into the instance buffer. A short stack handles
  // nested poses like the foot, sole and laces of a tilted shoe.
  function transform(out, k, parent, x, y, z, sx, sy, sz, roll, yaw, pitch) {
    const a = cos(roll), b = sin(roll), c = cos(yaw), d = sin(yaw), e = cos(pitch), f = sin(pitch);
    for (let i = 0; i < 12; i += 4) {
      const u = parent[i], v = parent[i + 1], w = parent[i + 2];
      const right = u * c - w * d, forward = u * d + w * c;
      const up = v * a - right * b;
      out[k++] = sx * (right * a + v * b);
      out[k++] = sy * (up * e + forward * f);
      out[k++] = sz * (forward * e - up * f);
      out[k++] = u * x + v * y + w * z + parent[i + 3];
    }
  }

  function hash(i) {
    let n = Math.imul(i ^ 0x27d4eb2d, 0x45d9f3b);
    n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  class Stage {
    constructor(canvas, { reduced = false } = {}) {
      this.canvas = canvas;
      this.reduced = reduced;
      this.gl = canvas.getContext("webgl2", { antialias: true, alpha: false });
      if (!this.gl) throw new Error("Look Out needs WebGL 2.");
      this.m = geometry();
      const extra = LookOutProps.extra({ lathe, rounded, ring, disc, sphere, Mesh });
      for (const name in extra) this.m[name] = new Batch(extra[name], 96);
      this.glyph = letters.map(rows => new Batch(letter(rows), 256));
      this.batches = Object.values(this.m).concat(this.glyph);
      this.wall = new Batch(disc(32), 64);
      this.skirt = {};
      this.paint = new Float32Array(3);
      this.lines = new Batch(disc(4), 32);
      this.stack = Array.from({ length: 10 }, () => new Float32Array(12));
      this.stack[0].set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
      this.level = this.actor = 0;
      this.camera = {};
      this.palette = {};
      for (const key in worlds[0]) this.palette[key] = worlds[0][key].slice();
      this.sky = "#b3a1f7";
      this.theme = -1;
      this.calm = 0;
      this.clock = this.motion = this.turn = this.sit = this.age = 0;
      this.idle = this.sway = 0;
      this.scene = "";
      this.crash = this.land = this.jump = this.save = 10;
      this.whip = this.punch = this.wave = this.burst = this.broken = this.flight = 10;
      this.chase = this.chaser = 0;  // how close the finger is, and its place across the road
      this.signs = [];
      this.meter = { x: .18, y: .05 };  // where the page shows the eaten carrots: from the middle and from the top, as a share of the picture
      this.bend = null;  // the last corner: its side, and where it was
      this.nudge = 0;
      this.best = 0;     // where the best run ended. The page sets it
      this.gold = new Int32Array(128).fill(-1);
      this.fadingGold = new Int32Array(128).fill(-1);
      this.breakAt = 0;
      this.crumbs = new Float64Array(16 * 5);
      this.trail = Array.from({ length: 128 }, () => ({}));
      this.visible = new Array(this.trail.length).fill(null);
      this.trailCount = 0;
      this.next = 0;
      this.lost = false;
      canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); this.lost = true; });
      canvas.addEventListener("webglcontextrestored", () => { this.setup(); this.lost = false; });
      this.setup();
    }

    setup() {
      const gl = this.gl;
      this.resize();
      this.solid = program(gl, vertex, fragment);
      this.background = program(gl, skyVertex, skyFragment);
      for (const b of this.batches) b.setup(gl);
      this.wall.setup(gl);
      this.lines.setup(gl);
      gl.frontFace(gl.CW);
      gl.enable(gl.DEPTH_TEST);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.background.handle);
      gl.uniform3fv(this.background.cyan, C.drops);
      gl.useProgram(this.solid.handle);
      gl.uniform3fv(this.solid.ink, C.ink);
      gl.uniform3fv(this.solid.cyan, C.drops);
      gl.uniform3fv(this.solid.band, C.carrot);
      gl.uniform3fv(this.solid.iris, C.iris);
      gl.uniform3fv(this.solid.lidColor, C.lid);
      gl.uniform3fv(this.solid.stripe, C.stripe);
      gl.uniform3fv(this.solid.white, C.glint);
    }

    resize() {
      const c = this.canvas, dpr = min(2, globalThis.devicePixelRatio || 1);
      const w = max(1, c.clientWidth), h = max(1, c.clientHeight);
      this.width = w;
      this.height = h;
      const width = max(1, Math.round(w * dpr)), height = max(1, Math.round(h * dpr));
      if (c.width !== width) c.width = width;
      if (c.height !== height) c.height = height;
      this.gl.viewport(0, 0, this.gl.drawingBufferWidth, this.gl.drawingBufferHeight);
    }

    event(e) {
      if (e.type === "stare" && e.state === "broken") {
        this.fadingGold.set(this.gold);
        this.broken = this.reduced ? 10 : 0;
        this.breakAt = this.lastDistance || 0;
      }
      if (e.type === "turn") {
        const late = max(0, (this.lastDistance || 0) - e.z);
        this.bend = { side: e.lane, at: e.z, late, age: this.reduced ? 1 : 0 };
      }
      if (e.type === "home") {
        this.chase = 0;
        this.bend = null;
      }
      if (this.reduced) return;
      switch (e.type) {
        case "near": this.whip = 0; break;
        case "heal": this.burst = this.save = 0; break;
        case "fly": this.save = this.punch = this.jump = this.whip = this.flight = 0; break;
        case "stare": if (e.state === "held") this.burst = 0; break;
        case "place": this.wave = 0; break;
        case "land": this.land = 0; break;
        case "jump": this.jump = 0; break;
        case "crash": this.crash = 0; break;
        case "shield": this.save = 0; break;
        case "saved": this.save = this.punch = 0; break;
        case "carrot": {
          const i = this.next;
          this.crumbs[i] = .42;
          this.crumbs[i + 1] = e.x;
          this.crumbs[i + 2] = e.y;
          this.crumbs[i + 3] = e.z;
          this.crumbs[i + 4] = +(this.gold.includes(e.id) || e.kind === "gold");
          this.next = (i + 5) % this.crumbs.length;
          break;
        }
      }
    }

    push(x, y, z, roll = 0, yaw = 0, pitch = 0, sx = 1, sy = 1, sz = 1) {
      const parent = this.stack[this.level];
      transform(this.stack[++this.level], 0, parent, x, y, z, sx, sy, sz, roll, yaw, pitch);
    }

    pop() { this.level--; }

    part(batch, color, x, y, z, w, h, d, line = 0, roll = 0, yaw = 0, pitch = 0, kind = 0) {
      const data = batch.data, i = batch.used;
      if (i >= data.length) return;
      transform(data, i, this.stack[this.level], x, y, z, w, h, d, roll, yaw, pitch);
      data[i + 12] = color[0];
      data[i + 13] = color[1];
      data[i + 14] = color[2];
      data[i + 15] = line;
      data[i + 16] = this.actor;
      data[i + 17] = kind;
      batch.used += stride;
      if (line) batch.outlined = true;
    }

    rod(color, x, y, z, u, v, w, width, line = 0) {
      const a = u - x, b = v - y, c = w - z, run = sqrt(a * a + c * c);
      this.part(this.m.tube, color, (x + u) / 2, (y + v) / 2, (z + w) / 2,
        width, sqrt(run * run + b * b), width, line, 0, Math.atan2(a, c), Math.atan2(run, b));
    }

    shadow(x, z, w, d) {
      this.part(this.m.blob, this.palette.shadow, x, .012, z, w, d, 1, 0, 0, 0, PI / 2, 2);
    }

    glasses(worn) {
      const m = this.m;
      this.part(m.panel, C.ink, 0, .075, 0, .42, .11, .09);
      for (let side = -1; side <= 1; side += 2) {
        const x = side * .4;
        this.push(x, 0, worn ? -.07 : 0, .045 * side, worn ? side * .36 : 0);
        this.part(m.panel, C.ink, 0, 0, 0, .72, .55, .115, 2.5);
        this.part(m.panel, C.lens, 0, .008, .057, .6, .43, .016);
        this.part(m.panel, C.glint, -.14, .056, .07, .066, .223, .014, 0, .57);
        this.part(m.panel, C.glint, -.03, .096, .07, .034, .13, .014, 0, .57);
        this.pop();
        if (worn) {
          this.rod(C.ink, side * .713, .105, -.19, side * .75, .075, -.98, .105, 2);
          this.rod(C.ink, side * .75, .075, -.98, side * .46, .03, -1.38, .1, 2);
          this.rod(C.ink, side * .46, .03, -1.38, 0, .03, -1.48, .1, 2);
        }
      }
    }

    leg(side, phase, bounce, duck, air) {
      const m = this.m, wave = sin(phase), lift = max(0, cos(phase));
      const sit = this.sit, slide = max(sit, duck);
      const hip = mix(.68 + bounce, .39, slide);
      const heel = max(0, -side * this.sway);
      const ankleY = mix(mix(.157 + .28 * lift + .025 * abs(wave), side > 0 ? .36 : .22, air),
        .157 + .089 * heel, this.idle);
      const ankleZ = mix(.405 * wave, side > 0 ? .38 : -.5, air) * (1 - this.idle);
      const x = side * mix(.262, mix(.837, .355, sit), slide);
      const y = mix(ankleY, .192, slide), z = mix(ankleZ, mix(.25, .79, sit) + .1 * side, slide);
      const kneeY = (hip + y) / 2 + .12 * wave * (1 - slide) + .16 * air;
      const kneeZ = (z + .03) / 2 + mix(.14 + .13 * lift, .045, slide);
      this.rod(C.ink, x, hip, 0, x, kneeY, kneeZ, .107, 1.9);
      this.part(m.ball, C.ink, x, kneeY, kneeZ, .14, .14, .14);
      this.rod(C.ink, x, kneeY, kneeZ, x, y, z, .107, 1.9);
      const toe = mix(lift * .86 - .19 * wave, side > 0 ? -.41 : .65, air);
      this.push(x, y, z, .05 * side, (.15 + .46 * duck) * side, mix(mix(toe, heel * .29, this.idle), -.81, slide));
      this.part(m.tube, C.paper, 0, .11, 0, .19, .19, .19, 2.1);
      this.part(m.tube, C.red, 0, .15, 0, .2, .04, .2);
      this.part(m.ball, C.red, 0, -.008, .064, .348, .27, .54, 3.6);
      this.part(m.ball, C.paper, 0, -.1, .072, .372, .116, .583, 3);
      for (let i = 0; i < 2; i++) {
        this.part(m.panel, C.paper, 0, .104 - i * .02, .14 + i * .067, .166, .033, .04, 0, 0, 0, .34);
      }
      this.pop();
    }

    headband(r, phase, duck) {
      const m = this.m, still = this.reduced;
      const whip = max(0, 1 - this.whip * 3.5);
      // The tails blow away from the side the eye looks to, and their dark rim stays behind them.
      const drift = (still ? 0 : .37 * Math.tanh(r.vx / 14) * (1 - this.sit)) + .55 * this.lane * (1 - this.camera.face);
      const rim = .027 * (1 - 2 * this.camera.face);
      const lift = still ? 0 : -.036 * max(-10, r.vy) * (1 - this.sit);
      this.push(0, .39, -.636);
      for (let side = -1; side <= 1; side += 2) {
        const cloth = side < 0 ? m.left : m.right;
        const flutter = still ? 0 : (.13 + .33 * whip) * sin(phase * 1.43 + side) * (1 - this.sit);
        const roll = side * (lift + flutter + .23 * duck - .14 + .14 * side);
        const yaw = side * .65 + drift;
        this.push(0, 0, 0, roll, yaw, 0, .82 + .11 * side, 1, 1);
        this.part(cloth, C.ink, 0, -.008, rim, 1.045, 1.34, 1);
        this.part(cloth, C.carrot, 0, 0, 0, 1, 1, 1);
        this.pop();
      }
      this.part(m.ball, C.carrot, 0, 0, -.029, .319, .265, .238, 2.9, -.31);
      this.pop();
    }

    look(world, gaze, dt) {
      const r = world.runner, face = this.camera.face;
      const side = r.lane;
      if (side !== this.lane) {
        this.lane = side;
        this.steered = 0;
      }
      this.steered += dt;
      const overshoot = this.reduced ? 0 : .147 * sin(PI * clamp(this.steered / .26));
      const target = side ? 2.2 * side + .12 * gaze + side * overshoot : 2.3 * gaze;
      let yaw = mix(target, -1.31 * gaze, face);
      const straight = !this.reduced && this.scene === "run" && world.phase === "run" &&
        world.stare == null && !side && abs(gaze) < .2 && !r.duck && r.grounded;
      if (straight && world.time >= this.nextPeek) {
        let clear = true;
        for (let i = 0; i < world.items.length; i++) {
          const item = world.items[i];
          if (item.z >= world.distance + 2 * world.speed) break;
          if (item.z + item.length >= world.distance &&
            (item.kind === "chart" || item.kind === "finger" || item.kind === "onion" || item.kind === "mascara")) {
            clear = false;
            break;
          }
        }
        if (clear) {
          if (this.peek < 0) this.peek = world.time;
          const t = world.time - this.peek;
          yaw = mix(yaw, this.shoulder * 2.72, smooth(clamp(min(t, .72 - t) / .23)));
          if (t < .72) return yaw;
        }
      }
      if (this.peek >= 0) {
        this.nextPeek = this.peek + 9;
        this.peek = -1;
        this.shoulder *= -1;
      }
      return yaw;
    }

    runner(r, phase) {
      const sit = this.sit, duck = clamp(r.duck) * (1 - sit), height = r.y * (1 - smooth(clamp(sit * 2.5)));
      const air = clamp(height * 3), step = 1 - max(air, duck, sit);
      const bounce = mix(.072 * sin(phase) ** 2, .037 * this.sway ** 2, this.idle) * step;
      const land = max(0, 1 - this.land * 5), jump = max(0, 1 - this.jump * 5);
      const squash = (.19 * land - .115 * jump - .055 * air) * (1 - duck);
      const wide = 1 + .6 * squash + .145 * duck;
      const tall = 1 - squash - .49 * duck;
      const y = mix(mix(1.193 + bounce - .49 * squash, .455, duck), .728, sit);
      const lean = this.reduced ? 0 : Math.tanh(r.vx / 12 + this.nudge) * (1 - sit);
      const x = r.x + this.nudge;
      const roll = mix(.057 * sin(phase), -.073 * this.sway, this.idle) * step - .245 * lean
        + sit * .08 + .34 * sin(21 * this.crash) * max(0, 1 - 2 * this.crash);
      const round = this.camera.round;
      this.shadow(x, 0, round * (1.64 + .35 * duck - .19 * air), 1.26 + duck);
      this.actor = 1;
      this.push(x, height, 0, 0, 0, 0, round, 1, 1);
      this.leg(-1, phase, bounce, duck, air);
      this.leg(1, phase + PI, bounce, duck, air);
      const tremble = this.staring && !this.reduced ? .019 * sin(this.clock * 47) : 0;
      this.push(.133 * lean + tremble + .119 * this.sway * this.idle, y, -.09 * duck, roll + tremble, 0, 0, wide, tall, 1);
      this.headband(r, phase, duck);
      this.part(this.m.globe, C.paper, 0, 0, 0, 1.474, 1.474, 1.474, 3.7, 0, 0, 0, 1);
      if (this.fitted) this.tears();
      if (r.shield && !sit) {
        this.push(0, .026, .776);
        this.glasses(true);
        this.pop();
      }
      this.pop();
      this.pop();
      this.actor = 0;
    }

    sleep(r) {
      const t = this.sit, breath = this.reduced ? 0 : .028 * sin(this.age * 2.4);
      LookOutProps.bed(this, 0);
      this.actor = 1;
      const hop = this.reduced ? 0 : .68 * sin(PI * t);
      this.push(r.x * (1 - t), mix(1.193 + r.y, 1.405 + breath, t) + hop, -.09 * t,
        -.12 * t, 0, -.185 * t, this.camera.round, 1 + breath, 1);
      this.headband(r, 0, 0);
      this.part(this.m.globe, C.paper, 0, 0, 0, 1.474, 1.474, 1.474, 3.7, 0, 0, 0, 1);
      this.pop();
      if (this.age > 1 || this.reduced) {
        this.push(0, 0, 0, 0, this.turn);
        for (let i = 0; i < 3; i++) {
          const elapsed = (this.age - 1) / 2.7 - i / 3;
          if (!this.reduced && elapsed <= 0) break;
          const rise = this.reduced ? (i + .5) / 3 : elapsed % 1;
          const size = (.14 + .12 * rise) * smooth(clamp(min(rise, 1 - rise) * 7));
          this.part(this.glyph[5], C.paper, .55 + .42 * rise + .07 * sin(9 * rise),
            2.01 + .91 * rise, -.45, size, size, 1, 0, .16 * cos(9 * rise), 0, 0, 2);
        }
        this.pop();
      }
      this.actor = 0;
    }

    carrot(x, y, z, t, size, gold, flying = false) {
      const m = this.m, width = size * this.camera.round;
      if (!flying) this.shadow(x, z, .593 * width, .38 * size);
      this.push(x, y, z, 0, 0, 0, width, size, size);
      if (gold && !flying) {
        const shine = this.reduced ? .25 : .23 + .094 * sin(3 * t);
        this.part(m.star, C.glint, .27, .176, -.1, shine, shine, 1, 0, t, 0, 0, 2);
      }
      this.push(0, 0, 0, -.435, t);
      this.part(m.carrot, gold ? C.gold : C.carrot, 0, -.063, 0, .338, .642, .338, 2.1);
      for (let side = -1; side <= 1; side += 2) {
        this.part(m.box, C.ink, side * .067, .102, side * .126, .102, .022, .028);
        this.part(m.box, C.ink, -side * .035, -.086, side * .094, .076, .019, .022);
      }
      for (let i = -1; i <= 1; i++) {
        this.part(m.ball, C.leaf, .089 * i, .331 - .031 * abs(i), .032 * i, .094, .26, .092, 2, -.71 * i);
      }
      this.pop();
      this.pop();
    }

    bottle(x, y, z, t) {
      const m = this.m;
      this.shadow(x, z, .872, .55);
      this.push(x, y, z, -.181 + .064 * sin(t), 0, 0, this.camera.round, 1, 1);
      this.part(m.tube, C.drops, 0, -.123, 0, .644, .754, .644, 3.4);
      this.part(m.tube, C.paper, 0, .31, 0, .526, .196, .526, 2.8);
      this.part(m.carrot, C.paper, 0, .502, 0, .257, .337, .257, 2.5, PI);
      this.part(m.ball, C.paper, 0, -.114, -.305, .428, .428, .088, 1.8);
      this.part(m.onion, C.drops, 0, -.113, -.352, .198, .285, .047);
      this.pop();
    }

    eyeSign(open, side) {
      const m = this.m;
      this.push(0, 0, 0, 0, 0, 0, 1, open, 1);
      this.part(m.globe, C.paper, 0, 0, 0, 1.38, .86, .24, 3);
      this.push(.115 * side, 0, -.118);
      const round = this.camera.round;
      this.part(m.ball, C.iris, 0, 0, 0, .72 * round, .72, .083, 2.5);
      this.part(m.ball, C.ink, 0, 0, -.039, .39 * round, .39, .067);
      this.part(m.ball, C.glint, -.091 * round, .109, -.076, .146 * round, .146, .036);
      this.pop();
      this.pop();
      for (let i = -1; i <= 1; i++) {
        this.rod(C.ink, .37 * i, .33 * open, 0, .49 * i, .612 * open, 0, .078);
      }
    }

    sign(x, z, side, variant) {
      const m = this.m;
      this.shadow(x, z, 1.384, .55);
      this.push(x, 0, z, -.067 * side, side * .215);
      this.part(m.tube, C.ink, 0, .63, 0, .134, 1.26, .134);
      this.part(m.panel, C.sign, 0, 1.57, 0, 1.755, 1.24, .143, 3.4);
      if (variant >= 4) {
        const blink = this.reduced ? 0 : clamp(1 - abs((this.motion + variant) % 1.55 - .78) * 6);
        this.push(0, 1.518, -.111);
        this.eyeSign(1 - .916 * blink, side);
        this.pop();
      } else {
        for (let i = 0; i < LOOK.length; i++) {
          this.part(this.glyph[LOOK[i]], C.ink, (i - 1.91) * .311, 1.864, -.08, .246, .296, 1, 0, 0, 0, 0, 2);
        }
        this.part(m.box, C.ink, -.147 * side, 1.356, -.089, .99, .196, .023);
        this.part(m.arrow, C.ink, .356 * side, 1.356, -.108, .692, .714, 1, 0, -side * PI / 2, 0, 0, 2);
      }
      this.pop();
    }

    // Keep a stable sample of each trail. Add the intervening carrots only
    // when their projected silhouettes have room, including on a jump arc.
    trailItems(world, low, high) {
      const p = this.camera, m = this.stack[this.level], aspect = this.width / this.height;
      let count = this.trailCount;
      for (let pass = 0; pass < 2; pass++) {
        for (let j = 0; j < world.items.length; j++) {
          const item = world.items[j], z = item.z - world.distance;
          if (z > horizon || item.z >= high || count === this.trail.length) break;
          if (item.z < low) continue;
          if (item.taken || z < -1 || (item.kind !== "carrot" && item.kind !== "gold")) continue;
          if (this.visible.includes(item) !== (pass === 0)) continue;
          const spot = this.trail[count];
          const y = item.kind === "gold" ? .82 + (item.y - .82) * min(1, .105 / (p.fy * (1 + .09 * max(0, z)))) : item.y;
          const w = screen(p, m[0] * item.x + m[2] * z + m[3] - p.x, y, m[8] * item.x + m[10] * z + m[11], spot);
          const size = mix(.74, .49, clamp(z / 27));
          spot.radius = .45 * size * p.fy / w + 1.45 / this.height;
          if (w <= 0 || abs(spot.x + p.dx - .5) > .5 + spot.radius / aspect) continue;
          let fits = true;
          for (let i = 0; i < count; i++) {
            const other = this.trail[i];
            const dx = (other.x - spot.x) * aspect, dy = other.y - spot.y, radius = spot.radius + other.radius;
            if (dx * dx + dy * dy < radius * radius) {
              fits = false;
              break;
            }
          }
          if (!fits) continue;
          spot.item = item;
          count++;
          const t = this.motion * 3.4 + item.z * .413;
          const gold = this.broken < 1 && item.z > this.breakAt + this.broken * 84 && this.fadingGold.includes(item.id);
          this.carrot(item.x, y, z, t, size, item.kind === "gold" || gold);
        }
      }
      this.trailCount = count;
    }

    /** Draws the road piece by piece. Each corner turns everything behind it by a quarter. */
    course(world) {
      const now = world.distance, bend = this.bend, back = this.turn > .92;
      const passed = bend && now - bend.at < 24;
      // The next doorway also divides the objects on the table.
      this.doorZ = Infinity;
      this.signs.length = 0;  // side and distance of each, so that nothing stands in front of them
      for (let i = 0; i < world.items.length; i++) {
        const item = world.items[i];
        if (item.kind === "decoy") this.signs.push(item.lane, item.z - now);
        if (item.kind === "door" && item.z >= now && this.doorZ === Infinity) {
          this.doorZ = item.z - now;
          this.beyond = item.variant;
        }
      }
      this.gold.fill(-1);
      this.goldCount = 0;
      for (let i = 0; i < this.trailCount; i++) this.visible[i] = this.trail[i].item;
      this.visible.fill(null, this.trailCount);
      this.trailCount = 0;
      this.level = 0;
      if (passed) {
        // Pivot about the inner lane. Only a late turn starts beyond the corner.
        const swing = PI / 2 * (1 - smooth(clamp(bend.age / .42))), z = bend.at - now;
        const a = 1 - cos(swing), b = sin(swing);
        this.push(bend.side * (INNER * a + bend.late * b), 0, INNER * b - bend.late * a, 0, bend.side * swing);
        this.push(0, 0, z - INNER, 0, -bend.side * PI / 2);
        this.junction(bend.side);
        this.surface(-40, -EDGE);
        this.pop();
      }
      let from = passed ? bend.at - now - INNER + EDGE : back ? -62 : -20, low = passed ? bend.at : -Infinity;
      for (let i = 0; i < world.items.length; i++) {
        const corner = world.items[i];
        if (corner.z >= now + 62) break;
        if (corner.kind !== "turn" || corner.passed) continue;
        const z = corner.z - now, side = corner.lane;
        this.piece(world, from, z + INNER - EDGE, low, corner.z);
        this.push(0, 0, z + INNER);
        this.junction(side);
        this.pop();
        this.push(side * (INNER - z), 0, z + INNER, 0, side * PI / 2);
        from = z - INNER + EDGE; low = corner.z;
      }
      this.piece(world, from, 64, low, Infinity);
      this.level = 0;
    }

    piece(world, from, to, low, high) {
      if (to > from) this.surface(from, to);
      this.verges(world.distance, from, to);
      if (this.turn > .92 || this.scene === "home") return;
      const best = this.best - world.distance;
      if (this.best && best > from && best < min(to, 62) && this.best >= low && this.best < high) this.record(best);
      this.items(world, low, high);
      this.trailItems(world, low, high);
    }

    /** The place where two roads meet, seen on the way in, with a sign at its end. */
    junction(side) {
      const m = this.m;
      this.part(m.road, this.palette.road, 0, 0, 0, 2 * EDGE, 1, 2 * EDGE / 128, 0, 0, 0, 0, 2);
      const kerb = 2 * EDGE / 128;
      this.part(m.strip, this.palette.seam, -side * 3.612, .004, 0, .143, 1, kerb, 0, 0, 0, 0, 2);
      this.push(0, 0, 3.612, 0, PI / 2);
      this.part(m.strip, this.palette.seam, 0, .004, 0, .143, 1, kerb, 0, 0, 0, 0, 2);
      this.pop();
      this.part(m.strip, this.palette.bush, -side * 3.706, .005, 0, .054, 1, kerb, 0, 0, 0, 0, 2);
      this.push(0, 0, 3.706, 0, PI / 2);
      this.part(m.strip, this.palette.bush, 0, .005, 0, .054, 1, kerb, 0, 0, 0, 0, 2);
      this.pop();
      // At the end of a run the camera stands behind the sign.
      if (this.turn > .92) return;
      this.push(0, 0, EDGE + 1.1);
      this.shadow(0, 0, 7.4, 1.1);
      for (let i = -1; i <= 1; i += 2) this.part(m.tube, C.ink, 2.6 * i, .5, .1, .24, 1, .24);
      this.part(m.panel, C.red, 0, 1.6, 0, 7.4, 1.75, .2, 4);
      // Chevrons: two bars each. They light up one after the other towards the side to look to.
      const beat = this.reduced ? -1 : Math.floor(this.motion * 5) % 4;
      for (let i = -1; i <= 1; i++) {
        const color = i * side + 1 === beat ? C.gold : C.paper;
        for (let half = -1; half <= 1; half += 2) {
          this.part(m.box, color, 2.2 * i, 1.6 + half * .25, -.12, .82, .3, .04, 0, -side * half * PI / 4);
        }
      }
      this.pop();
    }

    /** A ribbon across the road, where the best run ended. */
    record(z) {
      const m = this.m;
      for (let side = -1; side <= 1; side += 2) this.part(m.tube, C.paper, side * 4.1, 1.7, z, .2, 3.4, .2, 3);
      this.part(m.panel, C.carrot, 0, 3.1, z, 8.2, .95, .1, 3.4);
      for (let i = 0; i < BEST.length; i++) this.part(this.glyph[BEST[i]], C.paper, (i - 1.5) * .72, 3.1, z - .08, .56, .56, 1, 0, 0, 0, 0, 2);
    }

    items(world, low, high) {
      const items = world.items;
      for (let i = 0; i < items.length; i++) {
        const item = items[i], z = item.z - world.distance;
        if (z > 62 || item.z >= high) break;
        if (item.taken || z + item.length < -4 || item.z < low) continue;
        const x = item.x, y = item.y, v = item.variant;
        switch (item.kind) {
          case "door": LookOutProps.door(this, z, v); break;
          case "bed": LookOutProps.bed(this, z); break;
          case "chart": LookOutProps.block(this, x, z, item.length, v, item.place); break;
          case "finger": this.poke(x, z + item.length / 2, v, 1.4 - z * world.slow / world.speed); break;
          case "onion": LookOutProps.hurdle(this, x, z + item.length / 2, v, item.place); break;
          case "mascara": LookOutProps.beam(this, x, y, z + item.length / 2, item.place); break;
          case "decoy": this.sign(x, z, item.lane, v); break;
          case "gate": this.gate(z, v); break;
          case "sponge": LookOutProps.bouncer(this, x, z, abs(z) < 3 ? clamp(1 - this.flight / .3) : 0); break;
          case "gold": this.gold[this.goldCount++] = item.id; break;
          case "drops": {
            const t = this.motion * 3.4 + item.z * .413;
            this.bottle(x, y + .089 * sin(t), z, t);
            break;
          }
          case "shades": {
            const t = this.motion * 3.4 + item.z * .413;
            this.shadow(x, z, 1.46, .56);
            this.push(x, y + .089 * sin(t), z, .083 * sin(t), PI + .29 * sin(t * .74), 0, this.camera.round, 1, 1);
            this.glasses(false);
            this.pop();
            break;
          }
        }
      }
    }

    verge(side, index, z) {
      if (abs(z - this.doorZ) < 2) return;
      for (let i = 0; i < this.signs.length; i += 2) if (this.signs[i] === side && abs(this.signs[i + 1] - z) < 3.5) return;
      const seed = index * 13 + side, r = hash(seed);
      const tall = r > .61, x = side * ((tall ? 5.5 : 4.84) + .78 * hash(seed + 2));
      const p = this.camera, at = this.stack[this.level];
      const ahead = (at[8] * x + at[10] * z + at[11]) * p.right + (at[0] * x + at[2] * z + at[3] - p.x) * p.side;
      if (ahead < 0 || ahead > 53) return;
      const place = z >= this.doorZ ? this.beyond : this.theme;
      if (tall) LookOutProps.tall(this, x, z, side, (r - .61) / .39, place);
      else LookOutProps.low(this, x, z, side, r / .61, place);
    }

    gate(z, end) {
      const m = this.m;
      const height = min(4.8, .3 / this.camera.fy) + 6 * smooth(clamp((11 - z) / 11));
      for (let side = -1; side <= 1; side += 2) {
        this.part(m.tube, C.ink, side * 4.45, height / 2, z, .211, height, .211, 2.5);
        this.part(m.tube, C.lens, side * 4.45, .37, z, .425, .74, .425, 2.4);
        if (end) this.part(m.hoop, C.lens, side * 2.33, height, z, 4.39, 2.7, 4.4, 3.7);
      }
      this.part(m.panel, C.ink, 0, height, z, end ? 1.328 : 8.9, .188, .247);
      if (!end) {
        this.push(0, height, z - .16, 0, 0, 0, 2.47, 2.47, 2.47);
        this.eyeSign(1, 0);
        this.pop();
      }
    }

    surface(from, to) {
      const m = this.m, z = (from + to) / 2, d = (to - from) / 128;
      this.part(m.road, this.palette.road, 0, 0, z, 7.44, 1, d, 0, 0, 0, 0, 2);
      for (let side = -1; side <= 1; side += 2) {
        this.part(m.strip, this.palette.seam, side * 1.2, .004, z, .062, 1, d, 0, 0, 0, 0, 2);
        this.part(m.strip, this.palette.seam, side * 3.612, .004, z, .143, 1, d, 0, 0, 0, 0, 2);
        this.part(m.strip, this.palette.bush, side * 3.706, .005, z, .054, 1, d, 0, 0, 0, 0, 2);
      }
    }

    verges(distance, from, to) {
      if (this.camera.right < .64) return;
      const start = Math.floor(distance / 6.8);
      for (let i = -1; i <= 10; i++) {
        const index = start + i, z = index * 6.8 - distance;
        for (let side = -1; side <= 1; side += 2) {
          const at = z + (side < 0 ? 1.24 * hash(index) : 2.34 + hash(index + 6));
          if (at > from + 2 && at < to - 2) this.verge(side, index, at);
        }
      }
    }

    tears() {
      for (let i = 0; i < 2; i++) {
        const t = this.reduced ? .42 : clamp((this.age - 1.83 - .18 * i) / 1.73);
        const size = smooth(clamp(t * 6)) * (1 - smooth(clamp((t - .8) * 5)));
        if (!size) continue;
        const x = (i ? 1 : -1) * (.451 + .058 * t), y = -.284 - .48 * t * t;
        const z = sqrt(max(.17, .574 - x * x - y * y));
        this.push(x, y, z, 0, 0, 0, size, size, size);
        this.part(this.m.onion, C.drops, 0, 0, 0, .16, .255, .158, 2.2);
        this.part(this.m.bud, C.glint, -.028, .015, .066, .047, .068, .035);
        this.pop();
      }
    }

    finger(world, scene, dt) {
      const r = world.runner, still = this.reduced, round = this.camera.round;
      const hunting = scene === "run" && world.phase === "run" && !world.lesson;
      const close = !hunting ? 0 : r.hurt < 1.5 || world.time < 1.9 ? 1 : world.lives === 1 ? .93 : 0;
      this.chase = mix(this.chase, close, 1 - Math.exp(-dt * (close ? 7 : 2.6)));
      this.chaser = mix(this.chaser, r.x, 1 - Math.exp(-dt * 5));
      if (scene === "front" && this.idle > .01) {
        const reach = still ? .7 : .5 + .5 * sin(this.clock * 2.3);
        const shake = still ? 0 : .019 * sin(this.clock * 38);
        const away = 3 * (1 - this.idle);
        if (this.width / this.height < 1.65) {
          this.push(r.x - .9 + shake, .656 + .173 * reach - away, 4.25, 0, 2.47, -1.12);
        } else {
          this.push(r.x - 1.38 + .205 * reach - away, .84 + .08 * reach + shake, 2.36, .25, 2.24, -.86);
        }
        this.hand(true);
        this.pop();
      } else if (scene === "over" && !still && this.age > .78 && this.age < 2.14) {
        // Glide in along the iris axis, leave the lens behind, then withdraw.
        const away = 1 - smooth(clamp((this.age - .78) / .67)) + smooth(clamp((this.age - 1.56) / .58));
        this.push(r.x + 1.85 * away, .685 - 1.02 * away, .89 + 5.5 * away, 0, PI + .65 * away, -.13 - .16 * away);
        this.hand(!this.fitted);
        this.pop();
      } else if (scene === "run" && this.chase > .02) {
        const jab = still ? 0 : max(0, sin(this.clock * 7.5)) ** 3, sway = still ? 0 : .07 * sin(this.clock * 5);
        const tip = mix(-6.5, -1.49, this.chase) + .2 * jab;
        this.shadow(this.chaser, tip - 1.5, .9, 3);
        this.push(this.chaser, .57 + .1 * jab, tip, 0, sway - .1 * (this.chaser - r.x), -.09, round, 1, 1);
        this.hand(true);
        this.pop();
      }
    }

    /** A finger that hovers over a lane and stabs the road 1.2 s before the runner gets there. */
    poke(x, z, v, since) {
      const m = this.m, down = this.reduced ? 1 : clamp(since / .2) ** 2;
      const bob = .22 * sin(this.motion * 5 + v) * (1 - down), lean = x < 0 || (!x && v % 2) ? -1 : 1;
      const jolt = this.reduced ? 0 : .16 * max(0, 1 - abs(since - .27) / .07);
      const lift = 9 * clamp((-.3 - z) / 2.6) ** 2;  // and up again, behind the runner
      this.shadow(x, z, 1.2 + .9 * down, .8 + .5 * down);
      // A target shows from far which lane to leave.
      for (let i = 0; lift < 1 && i < 3; i++) {
        const size = (2.1 - .68 * i) * (1 - lift);
        this.part(m.blob, i % 2 ? C.paper : C.red, x, .016 + .007 * i, z, size, 1.25 * size, 1, 0, 0, 0, PI / 2, 2);
      }
      this.push(x, .64 + mix(1.35 + bob, jolt, down) + lift, z, 0, PI);
      this.push(0, 0, 0, .1 * lean, 0, PI / 2, 1.75, 1.75, 1.75);
      this.digit(10, true);
      this.pop();
      this.pop();
      if (!this.reduced && since > .18 && since < .55) {
        const t = (since - .18) / .37;
        for (let i = 0; i < 7; i++) {
          const a = i * TAU / 7, size = .42 * (1 - t);
          this.part(m.ball, this.palette.petal, x + cos(a) * (.6 + t), .12 + .4 * t, z - .3 + sin(a) * (.4 + .6 * t), size, size, size);
        }
      }
    }

    /** A finger that points along +z, with its tip at 0. */
    digit(length, carrying) {
      const m = this.m, skin = C.lid;
      if (carrying) {
        this.part(m.contact, C.drops, 0, 0, 0, 1, 1, 1, 2.7, 0, 0, PI / 2);
        this.part(m.hoop, C.paper, 0, 0, .335, 1.01, 1.01, 1.1, 2.1);
        this.part(m.ball, C.glint, -.14, .365, .19, .188, .05, .07, 0, .38);
      }
      this.part(m.mound, skin, 0, 0, -.33, .56, .52, .8, 3.7);
      this.rod(skin, 0, 0, -.4, 0, .06, -1.25, .55, 3.7);
      this.part(m.mound, skin, 0, .06, -1.27, .64, .62, .6, 3.7);
      this.rod(skin, 0, .06, -1.25, 0, .14, -length, .62, 3.7);
      this.push(0, .235, -.41, 0, 0, .02);
      this.part(m.mound, C.red, 0, 0, 0, .43, .2, .62, 2.6);
      this.part(m.ball, C.glint, -.1, .085, .04, .07, .03, .24);
      this.pop();
      for (let i = 0; i < 3; i++) this.part(m.panel, C.crease, 0, .375 + .01 * i, -1.16 - .12 * i, i === 1 ? .34 : .24, .03, .035);
    }

    hand(carrying) {
      const m = this.m, skin = C.lid;
      this.digit(2.5, carrying);
      for (let i = 0; i < 3; i++) this.part(m.mound, skin, .68 + .56 * i, -.05, -2.1 - .12 * i, .64, .7, .9, 3.7);
      this.rod(skin, -.95, -.1, -2.9, -.62, -.1, -1.95, .55, 3.7);
      this.part(m.mound, skin, -.6, -.1, -1.9, .56, .52, .66, 3.7);
      this.part(m.mound, skin, .45, .05, -3.1, 2.3, 1, 2, 3.7);
      if (this.scene === "over") this.rod(skin, .44, .03, -3.28, .18, -2, -7, 1.26, 3.7);
    }

    effects(world, dt) {
      const r = world.runner, x = r.x, y = r.y + 1, m = this.m;
      const p = this.camera;
      for (let i = 0; i < this.crumbs.length; i += 5) {
        if (this.crumbs[i] <= 0) continue;
        const t = 1 - (this.crumbs[i] -= dt) / .42;
        if (t >= 1) continue;
        const z = mix(this.crumbs[i + 3] - world.distance, 0, t);
        const rise = p.base - this.meter.y;
        const score = rise / (p.fy * p.c + rise * p.s / (D * p.stretch));
        const goal = p.x + this.meter.x * (1 - score * p.s / (D * p.stretch)) / p.fx;
        const u = mix(this.crumbs[i + 1], goal, t);
        const v = mix(this.crumbs[i + 2], score, 1 - (1 - t) ** 2);
        this.carrot(u, v, z, t * 5, .49 - .29 * t, this.crumbs[i + 4], true);
      }
      if (this.burst < .54) {
        const t = this.burst / .54;
        for (let i = 0; i < 22; i++) {
          const a = 2.4 * i, size = (.12 + .084 * hash(i)) * (1 - t);
          const u = x + p.round * cos(a) * (.46 + t * 1.73);
          const v = y + (4.8 + 1.5 * sin(a)) * t - 4 * t * t;
          this.part(m.panel, C.gold, u, v, -.7 + .51 * sin(a), size * p.round, size, size, 1.5, a + t * 6);
        }
      }
      if (this.land < .31) {
        const t = this.land / .31;
        for (let i = 0; i < 8; i++) {
          const a = i * 2.4, size = (.355 + .09 * sin(a)) * (1 - t);
          this.part(m.ball, this.palette.petal, x + cos(a) * (.37 + t), .109 + t * .31, sin(a) * .38 - t * 1.28, size, size, size);
        }
      }
      this.actor = 1;
      if (this.save < .39) {
        const t = this.save / .39, size = .74 + 2.61 * t;
        this.part(m.hoop, C.paper, x, y - .43 * t, 0, size, size, 1.56, 1.7, 0, 0, PI / 2);
      }
      if (this.crash < .58 && this.scene === "run") {
        const t = this.crash / .58;
        for (let i = 0; i < 5; i++) {
          const a = this.clock * 3 + i * TAU / 5;
          const u = x + cos(a) * (.52 + t);
          const v = y + .62 + t * (.86 + sin(a)) - .59 * t * t;
          const size = .291 * (1 - t);
          this.part(m.star, C.ink, u, v, .445 * sin(a), size * 1.32, size * 1.32, 1, 0, a, this.turn);
          this.part(m.star, C.sign, u - .011 * this.camera.side, v, .445 * sin(a) - .011 * this.camera.right,
            size, size, 1, 0, a, this.turn, 0, 2);
        }
      }
      this.actor = 0;
    }

    rect(x, y, w, h, color = this.paint, roll = 0) {
      this.part(this.wall, color, x, y, 0, w, h, 1, 0, roll, 0, 0, 1);
    }

    oval(x, y, w, h, color = this.paint) {
      this.part(this.wall, color, x, y, 0, w, h, 1);
    }

    shelf() {
      const sky = this.palette.sky;
      this.rect(0, -.091, .6, .027);
      for (let pair = -1; pair <= 1; pair += 2) {
        const x = pair * .136;
        this.rect(x, -.011, .225, .019);
        this.rect(x, -.138, .023, .079);
        for (let i = -1; i <= 1; i += 2) {
          const u = x + i * .057;
          this.oval(u, -.03, .105, .095);
          this.oval(u, -.03, .074, .066, sky);
        }
      }
    }

    posters() {
      const sky = this.palette.sky;
      for (let i = 0; i < 2; i++) {
        const x = i ? .139 : -.139, y = i ? -.027 : .027;
        this.rect(x, y, .238, .302);
        this.rect(x, y, .2, .264, sky);
        this.oval(x, y + .032, .163, .103);
        this.oval(x, y + .032, .071, .071, sky);
        this.rect(x, y - .068, .122, .014);
      }
    }

    window(bath) {
      const sky = this.palette.sky;
      this.rect(0, 0, .502, .36);
      this.rect(0, 0, .448, .309, sky);
      this.rect(0, -.181, .576, .029);
      if (bath) {
        this.oval(.111, .034, .142, .142);
        this.oval(.146, .061, .132, .132, sky);
      } else {
        this.oval(-.114, -.116, .166, .166);
        this.rect(0, -.207, .38, .023, sky);
      }
      this.rect(0, 0, .021, .329);
    }

    pans() {
      this.rect(0, .181, .567, .024);
      for (let i = -1; i <= 1; i += 2) {
        const x = i * .125, y = -.067 + .029 * i, d = .206 - .031 * i;
        this.rect(x, (y + .18) / 2, .04, .185 - y);
        this.oval(x, y, d, d);
        this.oval(x, y, d * .77, d * .77, this.palette.sky);
        this.oval(x, y, d * .7, d * .7);
      }
    }

    mirror() {
      this.oval(0, 0, .39, .39);
      this.oval(0, 0, .336, .336, this.palette.sky);
      this.rect(-.046, .033, .03, .195, this.paint, -.55);
      this.rect(.024, .028, .015, .105, this.paint, -.55);
    }

    backdrop(speed) {
      const p = this.camera, aspect = this.width / this.height, sky = this.palette.sky;
      screen(p, p.side * horizon, 0, p.right * horizon, this.skirt);
      const floor = 1 - 2 * this.skirt.y;
      const drift = .04 * min(aspect, 1) * sin((this.reduced ? 0 : .18 * this.clock) + this.turn);
      const room = this.fade < .5 ? this.oldTheme : this.theme;
      const light = smooth(abs(2 * this.fade - 1));
      for (let i = 0; i < 3; i++) this.paint[i] = mix(sky[i], this.palette.cloud[i], light);
      this.wall.clear();
      this.push(0, 0, 0, 0, 0, 0, 1 / aspect, 1, 1);
      if (room === 2) {
        for (let i = -3; i <= 3; i++) this.rect(i * aspect / 3.5 + drift, (1 + floor) / 2, .009, 1 - floor);
        for (let i = 1; i <= 2; i++) this.rect(0, mix(floor, 1, i / 3), 2 * aspect, .009);
      }
      const size = min(1 + .36 * p.face, 1.09 * aspect);
      const center = floor + min(.29 + .23 * p.face, (1 - floor) / 2);
      for (let side = -1; side <= 1; side += 2) {
        this.push(side * .63 * aspect + drift, center, 0, 0, 0, 0, size, size, 1);
        if (!room) {
          if (side < 0) this.shelf();
          else this.posters();
        } else if (side > 0) this.window(room === 2);
        else if (room === 1) this.pans();
        else this.mirror();
        this.pop();
      }
      this.rect(0, floor, 2 * aspect, .052, this.palette.cloud);
      this.pop();
      this.lines.clear();
      if (speed <= 14 || this.reduced || this.turn || this.staring) return;
      for (let i = 0; i < 18; i++) {
        const t = (hash(i) + this.motion * 1.61) % 1, side = i % 2 ? 1 : -1;
        const x = side * (.747 + .437 * t);
        const y = .33 - (hash(i + 23) * 1.28 + .14) * abs(x);
        this.part(this.lines, C.paper, x, y, 0, .369 * t, .006, 1, 0, side * Math.atan((y - .33) / abs(x)));
      }
    }

    colors(world, scene, dt) {
      const theme = scene === "home" ? 2 : world.place ?? 0;
      const fresh = this.previous !== world;
      this.staring = scene === "run" && world.stare != null;
      const calm = this.staring ? .175 : scene === "home" ? .14 : 0;
      this.calm = fresh ? calm : mix(this.calm, calm, min(1, dt * 10));
      if (fresh || this.theme !== theme) {
        this.oldTheme = fresh ? theme : this.theme;
        this.theme = theme;
        this.fade = fresh ? 1 : 0;
      }
      this.fade = min(1, this.fade + dt / .6);
      const t = smooth(this.fade), old = worlds[this.oldTheme], target = worlds[theme];
      for (const key in target) {
        for (let i = 0; i < 3; i++) {
          this.palette[key][i] = mix(old[key][i], target[key][i], t) * (1 - this.calm);
        }
      }
    }

    frame(world, scene, dt) {
      const r = world.runner;
      this.colors(world, scene, dt);
      if (this.bend) this.bend.age += dt;
      if (this.previous !== world) {
        this.bend = null;
        this.crumbs.fill(0);
        this.fadingGold.fill(-1);
        this.crash = this.land = this.jump = this.save = this.burst = this.wave = this.flight = 10;
        this.chase = 0;
        this.chaser = r.x;
        this.nextPeek = 9;
        this.peek = -1;
        this.shoulder = 1;
        this.lane = r.lane;
        this.steered = 1;
      }
      if (this.scene !== scene || (this.previous !== world && resting(scene))) {
        // A still preview can start partway through the scene.
        this.age = this.previous ? 0 : world.time;
        this.from = this.turn;
        this.wasSitting = this.sit;
        this.transition = this.scene && !this.reduced ? 0 : 1;
        this.scene = scene;
      }
      this.age += dt;
      this.transition = min(1, this.transition + dt / .9);
      const blend = smooth(this.transition);
      this.turn = mix(this.from, angle(scene), blend);
      this.sit = mix(this.wasSitting, +resting(scene), blend);
      this.idle = scene === "front" ? blend : 0;
      this.fitted = scene === "over" && (this.reduced || this.age >= 1.45);
      const home = scene === "home" ? this.sit : 0;
      const p = camera(this.camera, this.width / this.height, this.turn, this.sit, home);
      if (!this.previous) {
        this.clock = this.motion = world.time;
        this.stride = mix(world.distance * 1.314, this.clock * 2, p.face);
      } else {
        this.clock += dt;
        this.motion += dt * world.slow;
        const travel = this.previous === world ? world.distance - this.lastDistance : 0;
        this.stride += mix(travel * 1.314, dt * 2, p.face);
      }
      this.sway = this.reduced ? 0 : sin(3.4 * this.clock);
      this.previous = world;
      this.lastDistance = world.distance;
      this.land += dt;
      this.jump += dt;
      this.crash += dt;
      this.flight += dt;
      this.save += dt;
      this.burst += dt;
      this.broken += dt;
      this.whip += dt;
      this.punch += dt;
      this.wave += dt;
      const zoom = 1 + .033 * sin(PI * clamp(this.punch / .213));
      p.fx *= zoom;
      p.fy *= zoom;
      const phase = this.stride;
      const shake = this.reduced ? 0 : max(0, 1 - this.crash / .265);
      p.x = r.x * mix(.06, 1, p.face) * (1 - home);
      // On a wide screen the runner stands beside the text.
      const aside = (.33 + .032 * this.sit - .036 * home) * p.aside;
      p.dx = aside + .011 * shake * sin(108 * this.crash);
      p.base += shake * .013 * cos(84 * this.crash);
      p.base -= .065 * smooth(clamp(this.chase)) * (1 - p.face);  // room for the finger
      if (!this.reduced) p.base += .003 * cos(2 * phase) * (1 - p.face);
      return phase;
    }

    draw(world, { gaze = 0, lid = 0, scene = "run" }, dt) {
      if (this.lost) return;
      dt = Number.isFinite(dt) ? min(10, max(0, dt)) : 0;
      const phase = this.frame(world, scene, dt);
      const r = world.runner, p = this.camera;
      for (let i = 0; i < this.batches.length; i++) this.batches[i].clear();
      this.backdrop(world.speed);
      this.part(this.m.strip, this.palette.ground, 0, -.012, 0, 144, 1, 1, 0, 0, 0, 0, 4);
      this.course(world);
      gaze = max(-1, min(1, gaze));
      // One pirouette in the air after a contact lens.
      const spin = r.grounded ? 0 : TAU * smooth(clamp((this.flight - .1) / 1.1));
      const yaw = resting(scene) ? 0 : this.look(world, gaze, dt) + spin;
      // A look takes up to 0.4 s to confirm. Lean that way at once, so that the runner seems to follow the eyes.
      const pull = scene === "run" && world.phase === "run" ? .6 * (gaze - r.lane) : 0;
      this.nudge = mix(this.nudge, max(-.6, min(.6, pull)), min(1, dt * 16));
      if (scene === "home") this.sleep(r);
      else {
        this.runner(r, phase);
        this.finger(world, scene, dt);
        this.effects(world, dt);
      }

      const gl = this.gl, u = this.solid, sky = this.background;
      const tint = .14 * clamp(world.drops * 2), dim = world.phase === "close" ? .413 : 0;
      const flash = r.safe <= 0 || this.sit ? 0 : this.reduced ? .2 : sin(31 * r.safe) > 0 ? .37 : 0;
      const skyColor = this.palette.sky, tintColor = C.drops;
      const red = mix(skyColor[0], tintColor[0], tint) * (1 - dim);
      const green = mix(skyColor[1], tintColor[1], tint) * (1 - dim);
      const blue = mix(skyColor[2], tintColor[2], tint) * (1 - dim);
      const hex = (Math.round(255 * red) << 16) | (Math.round(255 * green) << 8) | Math.round(255 * blue);
      if (hex !== this.skyHex) {
        this.skyHex = hex;
        this.sky = "#" + hex.toString(16).padStart(6, "0");
      }
      gl.clearColor(red, green, blue, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(sky.handle);
      gl.uniform3f(sky.effect, tint, dim, flash);
      gl.uniform1f(sky.opacity, 1);
      this.wall.render(gl, false);

      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      gl.useProgram(u.handle);
      gl.uniform4f(u.lens, 2 * p.fx, 2 * p.fy, 2 * p.dx, 1 - 2 * p.base);
      gl.uniform4f(u.view, p.c, p.s, p.stretch, p.bend);
      gl.uniform3f(u.orbit, p.right, p.side, p.x);
      gl.uniform2f(u.pixel, 2 / this.width, 2 / this.height);
      gl.uniform3f(u.effect, tint, dim, flash);
      gl.uniform3fv(u.sky, skyColor);
      const blink = r.safe > 0 && !this.sit ? clamp(4 * sin(19 * r.safe) - 2.6) : 0;
      gl.uniform2f(u.look, cos(yaw), sin(yaw));
      if (scene === "home") lid = this.reduced ? 1 : smooth(clamp(this.age / 1.5));
      if (scene === "over") lid = this.reduced ? 0 : clamp(1 - abs((this.age % 3.24) - 1.77) * 7);
      gl.uniform3f(u.eye, this.staring ? 0 : max(clamp(lid), blink), +this.fitted, +this.staring);
      gl.uniform1f(u.wave, this.wave < .83 ? this.wave * 68 - 3 : -10);
      for (let pass = 0; pass < 2; pass++) {
        gl.cullFace(pass ? gl.FRONT : gl.BACK);
        gl.uniform1i(u.hull, pass);
        for (let i = 0; i < this.batches.length; i++) this.batches[i].render(gl, pass);
      }
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      if (this.lines.used) {
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.BLEND);
        gl.useProgram(sky.handle);
        gl.uniform1f(sky.opacity, .165 * clamp((world.speed - 14) / 3));
        this.lines.render(gl, false);
        gl.disable(gl.BLEND);
      }
    }
  }

  Stage.project = project;
  return Stage;
})();

if (typeof module !== "undefined") module.exports = LookOutStage;
