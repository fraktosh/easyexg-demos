"use strict";
const LookOutStage = (() => {
  const paint = {
    sky: "#b3a1f7", road: "#8f7ae6", seam: "#a08cf0", ground: "#6f58cc", ink: "#1c1433",
    paper: "#fffdf8", iris: "#19a7a0", lid: "#f3a58a", nerve: "#ff8fa3", red: "#ff4f6d",
    carrot: "#ff7a1a", leaf: "#1f9d63", onion: "#f6b93b", stripe: "#e0902a", drops: "#37c3e6",
    sign: "#ffe14d", shadow: "#6552bd", hill: "#927ce0", bush: "#6351ac", petal: "#d6c6ff",
    cloud: "#d8ceff", glint: "#ffffff", lens: "#393055",
  };
  for (const key in paint) {
    const n = parseInt(paint[key].slice(1), 16);
    paint[key] = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const C = paint, PI = Math.PI, TAU = 2 * PI;
  const { sin, cos, sqrt, min, max, abs } = Math;
  const clamp = x => min(1, max(0, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = t => t * t * (3 - 2 * t);
  const angle = scene => scene === "front" ? PI : scene === "over" ? PI - .48 : 0;
  const D = 34, crest = 38, compression = .009;
  const horizon = 39, fall = .007;

  function camera(out, aspect, turn, sit) {
    const portrait = clamp((1.55 - aspect) / 1.1);
    const face = smooth(clamp(turn / 2.5));
    const scale = mix(min(.222, aspect * mix(.124, .112, portrait)), min(.214 + .025 * sit, .335 * aspect), face);
    const pitch = mix(.247 + .23 * portrait, .125 + .04 * sit, face);
    const c = cos(pitch), s = sin(pitch);
    const bend = s / (2 * c * crest + crest * crest / D);
    const drop = bend * crest * crest;
    const rise = (s * crest - c * drop) / (1 + (c * crest + s * drop) / D);
    const stretch = mix((.54 - .04 * portrait) / (scale * rise), 1, face);
    out.s = s;
    out.c = c;
    out.bend = bend;
    out.stretch = stretch;
    out.fx = scale / aspect;
    out.fy = scale;
    out.base = mix(.89 - .07 * portrait, .91 - .04 * sit, face);
    out.right = cos(turn);
    out.side = sin(turn);
    out.face = face;
    return out;
  }

  function project(x, y, z, aspect, scene = "run") {
    const p = camera({}, aspect, angle(scene), +(scene === "over"));
    const across = p.right * x - p.side * z;
    const ahead = p.side * x + p.right * z;
    const t = ahead / (1 + compression * max(0, ahead));
    const h = y - p.stretch * p.bend * t * t - fall * max(0, ahead - horizon) ** 2;
    const w = 1 + (p.c * t - p.s * h / p.stretch) / D;
    return { x: .5 + p.fx * across / w, y: p.base - p.fy * (p.c * h + p.s * p.stretch * t) / w };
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
  float t = road.y / (1. + ${compression} * max(road.y, 0.));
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
  n.z /= view.z;
  n.yz = mat2(view.x, -view.y, view.y, view.x) * n.yz;
  lightNormal = normalize(n);
  if (hull) {
    vec2 dir = n.xy - (xy / max(.1, w) - lens.zw) / lens.xy * n.z / (${D}.0 * view.z);
    float width = max(1.5, paint.a / max(1., w));
    gl_Position.xy += pixel * w * width * dir / max(length(dir), .000001);
    gl_Position.z += .00004 * w;
  }
  local = point;
  color = paint.rgb;
  surface = style;
  float distanceZ = style.y == 2. || style.y == 4. ? road.y : dot(orbit.yx, center.xz - vec2(orbit.z, 0.));
  fog = smoothstep(38., 62., distanceZ);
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
uniform vec2 eye;
out vec4 result;

vec3 eyeball() {
  vec3 p = normalize(local);
  float edge = 1.1 - 2.2 * eye.x - .18 * p.x * p.x;
  if (eye.x > .92 && abs(p.y + .23 - .24 * p.x * p.x) < .033) return ink;
  if (p.y > edge) return p.y < edge + .055 ? ink : lidColor;
  if (p.z < .69) return color;
  if (eye.y > .5) {
    float r = length(p.xy);
    float a = atan(p.y, p.x);
    return r < .67 && (r < .08 || cos(a - 22. * r) > .12) ? ink : color;
  }
  if (distance(p.xy, vec2(.185,.22)) < .128 || distance(p.xy, vec2(-.15,-.09)) < .057) return white;
  if (p.z < .747 || p.z > .922) return ink;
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
  rgb = mix(rgb, sky, fog);
  rgb = mix(rgb, cyan, effect.x);
  rgb *= 1. - mix(effect.y, effect.z, surface.x);
  result = vec4(rgb, 1.);
}`;

  const skyVertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 point;
layout(location=3) in vec4 modelX;
layout(location=4) in vec4 modelY;
layout(location=6) in vec4 paint;
out vec3 color;
void main() {
  vec4 p = vec4(point, 1.);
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

  const letters = [
    [31, 16, 30, 16, 31], [31, 16, 30, 16, 16], [30, 17, 30, 16, 16], [31, 4, 4, 4, 4],
    [14, 17, 17, 17, 14], [31, 2, 4, 8, 31], [16, 16, 16, 16, 31], [30, 17, 17, 17, 30],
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
      road: new Batch(strip(8), 1), strip: new Batch(strip(), 8), blob: new Batch(disc(28), 384),
      bud: new Batch(sphere(10), 768), ball: new Batch(sphere(16), 640), globe: new Batch(sphere(56), 2),
      box: new Batch(rounded(0), 512), panel: new Batch(rounded(.105), 384),
      tube: new Batch(lathe(tube, 16), 768), hoop: new Batch(ring(48, .033), 12),
      carrot: new Batch(lathe([[-.5, 0], [-.47, .09], [.31, .5], [.43, .48], [.5, .32], [.5, 0]], 16), 128),
      onion: new Batch(lathe([[-.5, 0], [-.47, .25], [-.37, .41], [-.2, .49], [0, .5],
        [.15, .45], [.31, .26], [.42, .1], [.5, .055], [.5, 0]], 32), 64),
      star: new Batch(disc(10, true), 64),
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
      this.glyph = letters.map(rows => new Batch(letter(rows), 256));
      this.batches = Object.values(this.m).concat(this.glyph);
      this.clouds = new Batch(disc(32), 64);
      this.lines = new Batch(disc(4), 32);
      this.stack = Array.from({ length: 10 }, () => new Float32Array(12));
      this.stack[0].set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
      this.level = this.actor = 0;
      this.camera = {};
      this.clock = this.motion = this.turn = this.sit = 0;
      this.scene = "";
      this.crash = this.land = this.jump = this.save = 10;
      this.crumbs = new Float64Array(32 * 4);
      this.next = 0;
      this.lost = false;
      canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); this.lost = true; });
      canvas.addEventListener("webglcontextrestored", () => { this.setup(); this.lost = false; });
      this.resize();
      this.setup();
    }

    setup() {
      const gl = this.gl;
      this.solid = program(gl, vertex, fragment);
      this.sky = program(gl, skyVertex, skyFragment);
      for (const b of this.batches) b.setup(gl);
      this.clouds.setup(gl);
      this.lines.setup(gl);
      gl.frontFace(gl.CW);
      gl.enable(gl.DEPTH_TEST);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.sky.handle);
      gl.uniform3fv(this.sky.cyan, C.drops);
      gl.useProgram(this.solid.handle);
      gl.uniform3fv(this.solid.ink, C.ink);
      gl.uniform3fv(this.solid.sky, C.sky);
      gl.uniform3fv(this.solid.cyan, C.drops);
      gl.uniform3fv(this.solid.iris, C.iris);
      gl.uniform3fv(this.solid.lidColor, C.lid);
      gl.uniform3fv(this.solid.stripe, C.stripe);
      gl.uniform3fv(this.solid.white, C.glint);
    }

    resize() {
      const c = this.canvas, dpr = min(2, globalThis.devicePixelRatio || 1);
      const w = max(1, c.clientWidth), h = max(1, c.clientHeight);
      if (w === this.width && h === this.height && dpr === this.dpr) return;
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }

    event(e) {
      switch (e.type) {
        case "land": this.land = 0; break;
        case "jump": this.jump = 0; break;
        case "crash": this.crash = 0; break;
        case "shield":
        case "saved": this.save = 0; break;
        case "carrot": {
          const i = this.next;
          this.crumbs[i] = .42;
          this.crumbs[i + 1] = e.x;
          this.crumbs[i + 2] = e.y;
          this.crumbs[i + 3] = e.z;
          this.next = (i + 4) % this.crumbs.length;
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
      this.part(this.m.blob, C.shadow, x, .012, z, w, d, 1, 0, 0, 0, PI / 2, 2);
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
      const ankleY = mix(.157 + .28 * lift + .025 * abs(wave), side > 0 ? .36 : .22, air);
      const ankleZ = mix(.405 * wave, side > 0 ? .38 : -.5, air);
      const x = side * mix(.262, .355, slide);
      const y = mix(ankleY, .155, slide), z = mix(ankleZ, .79 + .1 * side, slide);
      const kneeY = (hip + y) / 2 + .12 * wave * (1 - slide) + .16 * air;
      const kneeZ = (z + .03) / 2 + mix(.14 + .13 * lift, .045, slide);
      this.rod(C.ink, x, hip, 0, x, kneeY, kneeZ, .107, 1.9);
      this.part(m.ball, C.ink, x, kneeY, kneeZ, .14, .14, .14);
      this.rod(C.ink, x, kneeY, kneeZ, x, y, z, .107, 1.9);
      const toe = mix(lift * .86 - .19 * wave, side > 0 ? -.41 : .65, air);
      this.push(x, y, z, .05 * side, .15 * side, mix(toe, -.81, slide));
      this.part(m.tube, C.paper, 0, .11, 0, .19, .19, .19, 2.1);
      this.part(m.tube, C.red, 0, .15, 0, .2, .04, .2);
      this.part(m.ball, C.red, 0, -.008, .064, .348, .27, .54, 3.6);
      this.part(m.ball, C.paper, 0, -.1, .072, .372, .116, .583, 3);
      for (let i = 0; i < 2; i++) {
        this.part(m.panel, C.paper, 0, .104 - i * .02, .14 + i * .067, .166, .033, .04, 0, 0, 0, .34);
      }
      this.pop();
    }

    tail(phase, duck) {
      let x = 0, y = -.04, z = -.6;
      for (let i = 1; i <= 10; i++) {
        const t = i / 10, a = phase - 4.5 * t;
        const u = t * (.25 * sin(a) + .35);
        const v = -.04 + .35 * sin(t * 4.36) + .175 * t * sin(phase * 2 - 5 * t) + duck * t * .34;
        const w = -.6 - t * 1.08, size = .188 - .059 * t;
        this.rod(C.nerve, x, y, z, u, v, w, size, 2.8);
        this.part(this.m.ball, C.nerve, u, v, w, size, size, size, 2.8);
        x = u; y = v; z = w;
      }
      this.part(this.m.ball, C.nerve, x, y, z, .213, .197, .19, 3);
    }

    runner(r, gaze, phase) {
      const sit = this.sit, duck = clamp(r.duck) * (1 - sit), height = r.y * (1 - sit);
      const air = clamp(height * 3), step = 1 - max(air, duck, sit);
      const bounce = .086 * sin(phase) ** 2 * step;
      const land = max(0, 1 - this.land * 5), jump = max(0, 1 - this.jump * 5);
      const squash = .17 * land - .115 * jump - .055 * air;
      const wide = 1 + .6 * squash + .145 * duck;
      const tall = 1 - squash - .49 * duck;
      const y = mix(mix(1.193 + bounce - .49 * squash, .455, duck), .728, sit);
      const roll = .057 * sin(phase) * step - .13 * clamp(abs(r.vx) / 16) * Math.sign(r.vx)
        + sit * (.16 + .085 * sin(this.clock * 3)) + .34 * sin(21 * this.crash) * max(0, 1 - 2 * this.crash);
      this.shadow(r.x, 0, 1.64 + .35 * duck - .19 * air, 1.26 + duck);
      this.actor = 1;
      this.push(r.x, height, 0);
      this.leg(-1, phase, bounce, duck, air);
      this.leg(1, phase + PI, bounce, duck, air);
      this.push(0, y, -.09 * duck, roll, 0, 0, wide, tall, 1);
      this.tail(phase, duck);
      const look = gaze * (1 - sit) * (1 - 2 * this.camera.face);
      this.part(this.m.globe, C.paper, 0, 0, 0, 1.474, 1.474, 1.474, 4.6, 0, 1.31 * look, -.13, 1);
      if (r.shield) {
        this.push(0, .026, .776);
        this.glasses(true);
        this.pop();
      }
      this.pop();
      this.pop();
      this.actor = 0;
    }

    chart(x, z, length, variant) {
      const m = this.m, count = max(1, Math.ceil(length / 1.9));
      const gap = (length - .28) / max(1, count - 1);
      for (let i = 0; i < count; i++) {
        const at = z + .14 + i * gap;
        if (at <= -.95 || at > 62) continue;
        const h = clamp((at + .95) / .84);
        this.shadow(x, at, 2.25, .83);
        this.push(x, 0, at, 0, 0, 0, 1, h, 1);
        for (let side = -1; side <= 1; side += 2) {
          const foot = side * .724;
          this.part(m.tube, C.red, foot, .426, 0, .162, .84, .162, 3.1);
          this.part(m.panel, C.red, foot, .075, 0, .268, .145, .49, 2.7);
          if (i < count - 1) this.part(m.box, C.red, foot, .35, gap / 2, .12, .15, gap, 2.6);
        }
        this.part(m.panel, C.paper, 0, 1.562, 0, 2, 2.076, .25, 3.8);
        for (let row = 1; row <= 4; row++) {
          const size = row === 1 ? .61 : row === 2 ? .367 : row === 3 ? .241 : .17;
          const y = row === 1 ? 2.138 : row === 2 ? 1.534 : row === 3 ? 1.12 : .809;
          for (let j = 0; j < row; j++) {
            const glyph = this.glyph[(variant + i + row * (row - 1) / 2 + j) % 8];
            this.part(glyph, C.ink, (j - (row - 1) * .5) * size * 1.51, y, -.13, size, size, 1, 0, 0, 0, 0, 2);
          }
        }
        this.pop();
      }
    }

    onion(x, z, variant) {
      const m = this.m;
      this.shadow(x, z, 1.75, .94);
      this.push(x, min(0, z + .65), z, 0, (variant - 3.5) * .034);
      this.part(m.onion, C.onion, 0, .545, 0, 1.52, 1.09, .91, 3.6, 0, 0, 0, 3);
      for (let i = -1; i <= 1; i++) {
        this.rod(C.stripe, 0, 1, 0, i * .146, 1.21 - .053 * abs(i), .04 * i, .066, 1.75);
      }
      this.pop();
    }

    mascara(x, y, z) {
      const m = this.m;
      this.shadow(x, z, 2.18, .56);
      this.push(x, y + .218 + min(0, z + .65), z);
      this.part(m.tube, C.red, -.674, 0, 0, .43, .83, .43, 3.6, PI / 2);
      this.part(m.tube, C.ink, -.36, 0, 0, .438, .067, .438, 0, PI / 2);
      this.part(m.tube, C.paper, -.455, 0, 0, .434, .044, .434, 0, PI / 2);
      this.part(m.tube, C.ink, .37, 0, 0, .099, 1.29, .099, 2, PI / 2);
      this.part(m.ball, C.ink, .617, 0, 0, .91, .269, .27);
      for (let i = 0; i < 11; i++) {
        const h = .46 - .16 * ((i - 4) / 6) ** 2;
        this.part(m.ball, C.ink, .236 + .074 * i, 0, 0, .052, h, h, 0, -.14);
      }
      this.pop();
    }

    carrot(x, y, z, t) {
      const m = this.m;
      this.shadow(x, z, .593, .38);
      this.push(x, y + .046 * sin(t * 2), z, 0, t, 0);
      this.push(0, 0, 0, -.435);
      this.part(m.carrot, C.carrot, 0, -.063, 0, .338, .642, .338, 2.9);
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
      this.push(x, y, z, -.181 + .064 * sin(t));
      this.part(m.tube, C.drops, 0, -.123, 0, .644, .754, .644, 3.4);
      this.part(m.tube, C.paper, 0, .31, 0, .526, .196, .526, 2.8);
      this.part(m.carrot, C.paper, 0, .502, 0, .257, .337, .257, 2.5, PI);
      this.part(m.ball, C.paper, 0, -.114, -.305, .428, .428, .088, 1.8);
      this.part(m.onion, C.drops, 0, -.113, -.352, .198, .285, .047);
      this.pop();
    }

    sign(x, z, side) {
      const m = this.m;
      this.shadow(x, z, 1.384, .55);
      this.push(x, 0, z, -.09 * side, side * .215);
      this.part(m.tube, C.ink, 0, .63, 0, .134, 1.26, .134);
      this.part(m.panel, C.sign, 0, 1.57, 0, 1.685, 1.11, .143, 3.4);
      this.part(m.box, C.ink, 0, 1.57, -.087, 1, .143, .036);
      for (let i = -1; i <= 1; i += 2) {
        this.part(m.box, C.ink, .31 * side, 1.57 + i * .148, -.087, .511, .145, .036, -side * i * .754);
      }
      this.pop();
    }

    items(world) {
      const items = world.items;
      if (!items || this.turn > .92) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i], z = item.z - world.distance;
        if (z > 62) break;
        if (item.taken || z + item.length < -4) continue;
        const x = item.x, y = item.y, v = item.variant;
        const t = this.motion * 3.4 + item.z * .413;
        switch (item.kind) {
          case "chart": this.chart(x, z, item.length, v); break;
          case "onion": this.onion(x, z + item.length / 2, v); break;
          case "mascara": this.mascara(x, y, z + item.length / 2); break;
          case "decoy": this.sign(x, z, item.lane); break;
          case "carrot": this.carrot(x, y, z, t); break;
          case "drops": this.bottle(x, y + .089 * sin(t), z, t); break;
          case "shades":
            this.shadow(x, z, 1.46, .56);
            this.push(x, y + .089 * sin(t), z, .083 * sin(t), PI + .29 * sin(t * .74));
            this.glasses(false);
            this.pop();
            break;
        }
      }
    }

    flower(x, z, scale, lean) {
      const m = this.m;
      this.push(x, 0, z, lean, 0, 0, scale, scale, scale);
      this.part(m.tube, C.bush, 0, .265, 0, .046, .53, .046);
      for (let side = -1; side <= 1; side += 2) {
        this.part(m.bud, C.bush, side * .095, .193, 0, .111, .448, .091, 1.6, -side * .53);
        this.part(m.bud, C.sky, side * .114, .551, 0, .185, .275, .2, 1.7, -side * 1.15);
      }
      this.part(m.bud, C.petal, 0, .683, 0, .196, .332, .164, 1.9);
      this.part(m.bud, C.bush, 0, .548, -.05, .18, .178, .231, 1.5);
      this.pop();
    }

    verge(side, index, z) {
      const m = this.m, seed = index * 13 + side;
      const r = hash(seed), x = side * (4.31 + .91 * r);
      if (r < .29) {
        if (abs(z) > 55) return;
        this.flower(x, z, .95, side * .15);
        this.flower(x + side * .462, z + .21, .68, -side * .21);
        if (r < .15) this.flower(x + side * .17, z - .51, .488, -.06);
      } else if (r < .63) {
        this.part(m.ball, C.bush, x + side * .61, .18, z, 1.96, 1.75, 1.55, 2.5);
        this.part(m.ball, C.bush, x - side * .13, .135, z - .33, 1.13, .934, .96, 2.1);
      }
      if (index % 3 === 0) {
        const hill = hash(seed + 4);
        this.part(m.ball, C.hill, side * (8.6 + hill * 3), -.46, z, 6 + hill * 3, (4 + r * 4) * (1 - .47 * this.sit), 6.1, 2.6);
      }
    }

    arch(z) {
      const m = this.m;
      this.part(m.panel, C.ink, 0, 4.57, z, 1.328, .241, .247);
      for (let side = -1; side <= 1; side += 2) {
        this.part(m.hoop, C.lens, side * 2.33, 4.637, z, 4.39, 3.034, 4.4, 3);
        this.part(m.tube, C.ink, side * 4.45, 2.34, z, .287, 4.68, .287, 2.5);
        this.part(m.tube, C.lens, side * 4.45, .37, z, .425, .74, .425, 2.4);
      }
    }

    road(distance) {
      const m = this.m;
      this.part(m.road, C.road, 0, 0, 0, 7.44, 1, 1, 0, 0, 0, 0, 2);
      this.part(m.strip, C.ground, 0, -.012, 0, 144, 1, 1, 0, 0, 0, 0, 4);
      for (let side = -1; side <= 1; side += 2) {
        this.part(m.strip, C.seam, side * 1.2, .004, 0, .062, 1, 1, 0, 0, 0, 0, 2);
        this.part(m.strip, C.seam, side * 3.612, .004, 0, .143, 1, 1, 0, 0, 0, 0, 2);
        this.part(m.strip, C.bush, side * 3.706, .005, 0, .054, 1, 1, 0, 0, 0, 0, 2);
      }
      const start = Math.floor(distance / 4.6), sign = this.camera.right < 0 ? -1 : 1;
      if (abs(this.camera.right) < .64) return;
      for (let i = -2; i <= 17; i++) {
        const index = start + i * sign, z = index * 4.6 - distance;
        this.verge(-1, index, z + 1.24 * hash(index));
        this.verge(1, index, z + 2.34 + hash(index + 6));
        if (index % 47 === 19 && sign > 0) this.arch(z);
      }
    }

    effects(world, dt) {
      const r = world.runner, x = r.x, y = r.y + 1, m = this.m;
      for (let i = 0; i < this.crumbs.length; i += 4) {
        if (this.crumbs[i] <= 0) continue;
        const t = 1 - (this.crumbs[i] -= dt) / .42;
        if (t >= 1) continue;
        const z = (this.crumbs[i + 3] - world.distance) * .33;
        for (let j = 0; j < 6; j++) {
          const a = j * 2.4 + i, size = (.115 + .04 * sin(a)) * (1 - t);
          const u = this.crumbs[i + 1] + cos(a) * t * 1.19;
          const v = this.crumbs[i + 2] + (2.5 + sin(a)) * t - 2.6 * t * t;
          this.part(m.panel, C.carrot, u, v, z + .25 * sin(a), size, size, size, 1.7, a + 5 * t);
        }
      }
      if (this.land < .31) {
        const t = this.land / .31;
        for (let i = 0; i < 8; i++) {
          const a = i * 2.4, size = (.355 + .09 * sin(a)) * (1 - t);
          this.part(m.ball, C.petal, x + cos(a) * (.37 + t), .109 + t * .31, sin(a) * .38 - t * 1.28, size, size, size);
        }
      }
      this.actor = 1;
      if (this.save < .39) {
        const t = this.save / .39, size = .74 + 2.61 * t;
        this.part(m.hoop, C.paper, x, y - .43 * t, 0, size, size, 1.56, 1.7, 0, 0, PI / 2);
      }
      if (this.crash < .58 || this.sit > .25) {
        const t = min(1, this.crash / .58), sit = this.sit;
        for (let i = 0; i < 5; i++) {
          const a = this.clock * 3 + i * TAU / 5;
          const u = x + cos(a) * (.52 + t - .74 * sit);
          const v = mix(y + .62 + t * (.86 + sin(a)) - .59 * t * t, 1.735 + .12 * sin(a), sit);
          const size = .291 * max(1 - t, sit * .76);
          this.part(m.star, C.ink, u, v, .445 * sin(a), size * 1.32, size * 1.32, 1, 0, a, this.turn);
          this.part(m.star, C.sign, u - .011 * this.camera.side, v, .445 * sin(a) - .011 * this.camera.right,
            size, size, 1, 0, a, this.turn, 0, 2);
        }
      }
      this.actor = 0;
    }

    backdrop(speed) {
      const aspect = this.width / this.height;
      this.clouds.clear();
      this.lines.clear();
      for (let i = 0; i < 6; i++) {
        const size = .102 + .056 * hash(i + 2);
        const x = ((i + .19) * .43 + .008 * this.clock + this.turn * .27) % 2.6 - 1.3;
        const y = .498 + .381 * hash(i + 8);
        this.part(this.clouds, C.cloud, x, y, 0, 3.9 * size / aspect, .535 * size, 1);
        this.part(this.clouds, C.cloud, x - .37 * size / aspect, y + .276 * size, 0, 1.55 * size / aspect, 1.05 * size, 1);
        this.part(this.clouds, C.cloud, x + .486 * size / aspect, y + .156 * size, 0, 1.18 * size / aspect, .74 * size, 1);
      }
      if (speed <= 14 || this.reduced || this.turn) return;
      for (let i = 0; i < 18; i++) {
        const t = (hash(i) + this.motion * 1.61) % 1, side = i % 2 ? 1 : -1;
        const x = side * (.747 + .437 * t);
        const y = .33 - (hash(i + 23) * 1.28 + .14) * abs(x);
        this.part(this.lines, C.paper, x, y, 0, .369 * t, .006, 1, 0, side * Math.atan((y - .33) / abs(x)));
      }
    }

    frame(world, scene, dt) {
      const r = world.runner;
      if (this.scene !== scene) {
        this.from = this.turn;
        this.wasSitting = this.sit;
        this.transition = this.scene && !this.reduced ? 0 : 1;
        this.scene = scene;
      }
      this.transition = min(1, this.transition + dt / .9);
      const blend = smooth(this.transition);
      this.turn = mix(this.from, angle(scene), blend);
      this.sit = mix(this.wasSitting, +(scene === "over"), blend);
      const p = camera(this.camera, this.width / this.height, this.turn, this.sit);
      if (!this.previous) {
        this.clock = this.motion = world.time;
        this.stride = mix(world.distance * 1.314, this.clock * 11.2, p.face);
      } else {
        this.clock += dt;
        this.motion += dt * world.slow;
        const travel = this.previous === world ? world.distance - this.lastDistance : 0;
        this.stride += mix(travel * 1.314, dt * 11.2, p.face);
      }
      this.previous = world;
      this.lastDistance = world.distance;
      this.land += dt;
      this.jump += dt;
      this.crash += dt;
      this.save += dt;
      const phase = this.stride;
      const shake = this.reduced ? 0 : max(0, 1 - this.crash / .265);
      p.x = r.x * mix(.25, 1, p.face);
      p.dx = .011 * shake * sin(108 * this.crash);
      p.base += shake * .013 * cos(84 * this.crash);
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
      this.road(world.distance);
      this.items(world);
      this.runner(r, max(-1, min(1, gaze)), phase);
      this.effects(world, dt);

      const gl = this.gl, u = this.solid, sky = this.sky;
      const tint = .228 * clamp(world.drops * 2), dim = world.phase === "close" ? .413 : 0;
      const flash = r.safe > 0 && !this.sit && sin(31 * r.safe) > 0 ? .37 : 0;
      const skyColor = C.sky, tintColor = C.drops;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(mix(skyColor[0], tintColor[0], tint) * (1 - dim),
        mix(skyColor[1], tintColor[1], tint) * (1 - dim), mix(skyColor[2], tintColor[2], tint) * (1 - dim), 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(sky.handle);
      gl.uniform3f(sky.effect, tint, dim, flash);
      gl.uniform1f(sky.opacity, 1);
      this.clouds.render(gl, false);

      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.useProgram(u.handle);
      gl.uniform4f(u.lens, 2 * p.fx, 2 * p.fy, 2 * p.dx, 1 - 2 * p.base);
      gl.uniform4f(u.view, p.c, p.s, p.stretch, p.bend);
      gl.uniform3f(u.orbit, p.right, p.side, p.x);
      gl.uniform2f(u.pixel, 2 / this.width, 2 / this.height);
      gl.uniform3f(u.effect, tint, dim, flash);
      const blink = r.safe > 0 && !this.sit ? clamp(4 * sin(19 * r.safe) - 2.6) : 0;
      gl.uniform2f(u.eye, max(clamp(lid), blink), this.sit);
      for (let pass = 0; pass < 2; pass++) {
        gl.cullFace(pass ? gl.FRONT : gl.BACK);
        gl.uniform1i(u.hull, pass);
        for (let i = 0; i < this.batches.length; i++) this.batches[i].render(gl, pass);
      }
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
