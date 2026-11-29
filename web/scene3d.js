import { boothGear, standGeometry, TOTEM_PLATE, world } from "./layout.js";
import { basePitch, lightOf, mountAxes, optics, photometry } from "./fixture.js";
import { modelOf, outputOf, sharkBeam, sharkZoom } from "./models.js";

const rad = Math.PI / 180,
  near = 0.1;
const plus = (p, v, t = 1) => p.map((n, i) => n + v[i] * t);
const minus = (a, b) => a.map((n, i) => n - b[i]);
const dot = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0);
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (v) => v.map((n) => n / Math.hypot(...v));
const ring = Array.from({ length: 28 }, (_, i) => [
  Math.cos((i * Math.PI) / 14),
  Math.sin((i * Math.PI) / 14),
]);
// Clip polygons in 3D before projecting. This also handles lights crossing behind the viewer.
function clip(vertices, distance) {
  const out = [];
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i],
      b = vertices[(i + 1) % vertices.length],
      da = distance(a),
      db = distance(b);
    if (da >= 0) out.push(a);
    if ((da < 0) !== (db < 0)) out.push(plus(a, minus(b, a), da / (da - db)));
  }
  return out;
}
function convexHull(points) {
  const sorted = points.sort(([x, y], [a, b]) => x - a || y - b);
  function half(vertices) {
    const side = [];
    for (const p of vertices) {
      while (side.length >= 2) {
        const a = side[side.length - 2], b = side[side.length - 1];
        if ((b[0] - a[0]) * (p[1] - a[1]) > (b[1] - a[1]) * (p[0] - a[0]))
          break;
        side.pop();
      }
      side.push(p);
    }
    side.pop();
    return side;
  }
  return half(sorted).concat(half([...sorted].reverse()));
}

// A moving head's position is where it is mounted: the underside of its base, on the floor,
// a truss top plate or the front of a truss. The head, and the beam, sit above that point
// when upright, or in front of it, out of the truss, when mounted vertically.
export function moverSize(f) {
  return modelOf(f) === "mhl74" ? 0.085 : 0.1;
}
export function headPoint(rig, f) {
  const w = world(rig, f);
  if (f.kind !== "moving") return w;
  const o = optics(f);
  const own = mountAxes(f.position.yaw ?? 0, o.orientation)[2];
  let out = moverSize(f) * 2.73;
  // On its side the base is bolted to a truss: the one it is mounted on, or the one it stands in.
  const inside = (x) =>
    ["totem", "bar"].includes(x.type) && Math.abs(w.x - x.x) <= x.width / 2 && Math.abs(w.y - x.y) <= x.depth / 2 && w.z <= x.z + 0.05;
  const s = o.orientation === "side" && (rig.structures.find((x) => x.id === f.position.mount) || rig.structures.find(inside));
  if (s && s.type === "bar") out += 0.025; // bolted to the T-bar tube
  else if (s) {
    // From a point inside the truss, first step out to its face along the heading.
    const exit = (from, half, dir) => (Math.abs(dir) < 1e-9 ? Infinity : (Math.sign(dir) * half - from) / dir);
    const fx = w.x - s.x, fy = w.y - s.y;
    if (Math.abs(fx) <= s.width / 2 && Math.abs(fy) <= s.depth / 2)
      out += Math.max(0, Math.min(exit(fx, s.width / 2, own[0]), exit(fy, s.depth / 2, own[1])));
  }
  return { x: w.x + own[0] * out, y: w.y + own[1] * out, z: w.z + own[2] * out };
}
export function beamRay(rig, f, state) {
  const w = headPoint(rig, f),
    o = optics(f),
    moving = f.kind === "moving";
  // Pan turns around the head's own up axis, tilt from its own horizontal plane (see mountAxes).
  const pan = (moving ? (state.pan - 0.5) * o.panTravel : 0) * rad;
  const down = ((moving ? basePitch(o) : o.pitch) + (moving ? (state.tilt - 0.5) * o.tiltTravel : 0)) * rad;
  const local = [Math.sin(pan) * Math.cos(down), Math.cos(pan) * Math.cos(down), -Math.sin(down)];
  const axes = mountAxes(f.position.yaw ?? 0, moving ? o.orientation : "upright");
  const d = [0, 1, 2].map((k) => axes[0][k] * local[0] + axes[1][k] * local[1] + axes[2][k] * local[2]);
  const p = [w.x, w.y, w.z],
    t = d[2] < -1e-8 ? -w.z / d[2] : Infinity;
  return {
    p,
    d,
    hit: Number.isFinite(t) ? plus(p, d, t) : null,
    spread: state.zoom != null && modelOf(f) === "shark" ? sharkZoom(state.zoom * 255) : o.spread,
  };
}
// The Shark Beam FX One's three lenses fan out, bounce and turn around the beam axis
// (its Beam channel, see sharkBeam). Split is the tangent of each beam's angle off the axis.
export function lensEffect(f, state, now = performance.now()) {
  if (modelOf(f) !== "shark") return { spin: 0, split: 0, mode: null, opening: 0 };
  const beam = sharkBeam(Math.round((state.lensFx || 0) * 255), now);
  const split = beam.opening < 0.5 ? 0 : Math.tan(((beam.opening / 2) * Math.PI) / 180);
  return { ...beam, split };
}
export function viewpoint(rig, where) {
  const items = rig.fixtures
    .filter((f) => f.position.placed !== false)
    .map((f) => world(rig, f));
  const ys = items.map((f) => f.y),
    xs = items.map((f) => f.x);
  const back = Math.min(0, ...ys),
    front = Math.max(back + 6, ...ys);
  const middle = (Math.min(0, ...xs) + Math.max(0, ...xs)) / 2;
  const booth = rig.structures.find((s) => s.type === "booth") || {
    x: middle,
    y: back,
    depth: 1,
  };
  const floor = rig.structures.find((s) => s.type === "floor") || {
    x: middle,
    y: front,
    depth: 2,
  };
  const atBooth = where === "booth";
  const eye = atBooth
    ? [booth.x, booth.y - booth.depth / 2 - 0.55, 1.65]
    : [floor.x, floor.y + floor.depth * 0.43, 1.65];
  const to = atBooth ? floor : booth;
  return { eye, yaw: Math.atan2(to.x - eye[0], to.y - eye[1]), pitch: -0.15 };
}
export function moveCamera(pose, side, forward) {
  const c = Math.cos(pose.yaw),
    s = Math.sin(pose.yaw);
  pose.eye[0] += -side * c + forward * s;
  pose.eye[1] += side * s + forward * c;
}
// ---- Light buffer and bloom ----
// Beams, floor pools and lens glows are drawn sharp into the picture, and once more into a
// half-resolution light buffer where solid geometry is painted black, so it hides the light
// behind it. That buffer is blurred once and added on top. Without canvas filters (older
// WebKit), the blur is a chain of downscaled copies added back at full size.
export const bloomSettings = { mode: "auto" }; // "auto", "filter" or "downscale"
let filterSupport;
function canFilter() {
  if (bloomSettings.mode !== "auto") return bloomSettings.mode === "filter";
  if (filterSupport !== undefined) return filterSupport;
  filterSupport = false;
  try {
    const c = surface("probe", 16, 3), x = c.getContext("2d");
    x.filter = "blur(2px)";
    if (x.filter === "blur(2px)") {
      x.fillStyle = "#fff";
      x.fillRect(8, 0, 1, 3);
      filterSupport = x.getImageData(5, 1, 1, 1).data[3] > 0;
    }
  } catch {
    filterSupport = false;
  }
  return filterSupport;
}
const surfaces = new Map();
function surface(name, width, height) {
  let c = surfaces.get(name);
  if (!c) {
    c = typeof document !== "undefined" ? document.createElement("canvas") : new OffscreenCanvas(1, 1);
    surfaces.set(name, c);
  }
  if (c.width !== width || c.height !== height) {
    c.width = width;
    c.height = height;
  }
  return c;
}
const isLight = (q) => q.glow || q.radial || q.light;
function tracePath(c, verts) {
  c.beginPath();
  c.moveTo(verts[0][0], verts[0][1]);
  for (let k = 1; k < verts.length; k++) c.lineTo(verts[k][0], verts[k][1]);
  if (verts.length > 2) c.closePath();
}
// One queued item, into the picture (bloom false) or into the light buffer (bloom true).
function paintItem(c, q, bloom) {
  if (q.glow) {
    const { x, y, r, rgb, level } = q.glow;
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    const tone = "rgba(" + rgb.map(Math.round).join(",") + ",";
    g.addColorStop(0, "rgba(255,255,255," + Math.min(0.9, 0.35 + level * 0.55) + ")");
    g.addColorStop(0.18, tone + Math.min(0.85, 0.25 + level * 0.6) + ")");
    g.addColorStop(1, tone + "0)");
    c.globalCompositeOperation = "lighter";
    c.fillStyle = g;
    c.fillRect(x - r, y - r, r * 2, r * 2);
    c.globalCompositeOperation = "source-over";
    return;
  }
  const weight = q.light || q.radial ? (bloom ? q.bloom : q.sharp) ?? 1 : 1;
  if (!(weight > 0)) return;
  if (bloom && !isLight(q)) {
    // Solid geometry in front of a light hides it in the bloom too.
    if (!q.fill || q.verts.length < 3) return;
    tracePath(c, q.verts);
    c.fillStyle = "#000";
    c.fill();
    return;
  }
  tracePath(c, q.verts);
  if (q.radial) {
    // The path is fixed; the gradient is laid out in the ellipse's own frame.
    const { centre, focus = [0, 0], angle, rx, ry, stops } = q.radial;
    c.save();
    c.globalCompositeOperation = "lighter";
    c.globalAlpha = weight;
    c.translate(centre[0], centre[1]);
    c.rotate(angle);
    c.scale(1, ry / rx);
    const g = c.createRadialGradient(focus[0], focus[1], 0, 0, 0, rx);
    for (const [at, colour] of stops) g.addColorStop(at, colour);
    c.fillStyle = g;
    c.fill();
    c.restore();
  } else if (q.fill) {
    c.fillStyle = q.fill;
    if (q.light) {
      c.globalCompositeOperation = bloom || q.light === "lighter" ? "lighter" : "screen";
      c.globalAlpha = weight;
    }
    c.fill();
    if (q.light) {
      c.globalCompositeOperation = "source-over";
      c.globalAlpha = 1;
    }
  }
  if (!bloom && q.stroke) {
    c.strokeStyle = q.stroke;
    c.lineWidth = q.width;
    c.stroke();
  }
}
function bloomPass(ctx, queue) {
  const first = queue.findIndex(isLight);
  if (first < 0) return;
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const w = Math.max(1, Math.ceil(W / 2)), h = Math.max(1, Math.ceil(H / 2));
  const buffer = surface("light", w, h), b = buffer.getContext("2d");
  b.resetTransform();
  b.globalCompositeOperation = "source-over";
  b.globalAlpha = 1;
  b.clearRect(0, 0, w, h);
  const m = ctx.getTransform(), k = w / W;
  b.setTransform(m.a * k, m.b * k, m.c * k, m.d * k, m.e * k, m.f * k);
  // Solids drawn before the first light have nothing to hide.
  for (let i = first; i < queue.length; i++) paintItem(b, queue[i], true);
  b.resetTransform();
  ctx.save();
  ctx.resetTransform();
  ctx.globalCompositeOperation = "lighter";
  if (canFilter()) {
    const soft = surface("bloom", w, h), s = soft.getContext("2d");
    s.clearRect(0, 0, w, h);
    s.filter = "blur(" + Math.max(2, w * 0.01).toFixed(1) + "px)";
    s.drawImage(buffer, 0, 0);
    s.filter = "none";
    ctx.drawImage(soft, 0, 0, W, H);
  } else {
    // Each halving averages 2 × 2 pixels; scaled back up, the small copies are a wide, soft glow.
    let source = buffer;
    for (const [step, alpha] of [[2, 0.45], [4, 0.4], [8, 0.35]]) {
      const c = surface("down" + step, Math.max(1, Math.ceil(w / step)), Math.max(1, Math.ceil(h / step)));
      const x = c.getContext("2d");
      x.imageSmoothingEnabled = true;
      x.clearRect(0, 0, c.width, c.height);
      x.drawImage(source, 0, 0, c.width, c.height);
      ctx.globalAlpha = alpha;
      ctx.drawImage(c, 0, 0, W, H);
      source = c;
    }
  }
  ctx.restore();
}

export function draw3D(ctx, rig, pose, values, selected, showScenery, haze, show = false) {
  // Show mode: a dark room, so beams and the light they throw are what you see. Scenery
  // colours drop towards black; lit lenses and light are not affected.
  const DIM = 0.4;
  const tones = new Map();
  const tone = (c) => {
    if (!show || typeof c !== "string") return c;
    let out = tones.get(c);
    if (out) return out;
    if (c[0] === "#") {
      const n = parseInt(c.slice(1), 16);
      out = "rgb(" + [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v * DIM)).join(",") + ")";
    } else {
      const m = /^rgba\((.+),\s*([\d.]+)\)$/.exec(c);
      out = m ? "rgba(" + m[1] + "," + (+m[2] * DIM).toFixed(3) + ")" : c;
    }
    tones.set(c, out);
    return out;
  };
  const forward = [
    Math.sin(pose.yaw) * Math.cos(pose.pitch),
    Math.cos(pose.yaw) * Math.cos(pose.pitch),
    Math.sin(pose.pitch),
  ];
  const right = [-Math.cos(pose.yaw), Math.sin(pose.yaw), 0],
    up = cross(forward, right);
  const camera = (p) => {
    const v = minus(p, pose.eye);
    return [dot(v, right), dot(v, up), dot(v, forward)];
  };
  const screen = (p) => [500 + (415 * p[0]) / p[2], 280 - (415 * p[1]) / p[2]];
  const queue = [],
    pick = [];
  // Beam layers: width (share of the cone), light in the air, light on the floor, weight in the
  // sharp picture and in the bloom. The widest layer is only seen through the bloom, as a soft
  // halo; the last is a narrow, whiter core that is added on top.
  const layers =
    haze.strength > 0
      ? [
          { width: 1.12, air: 0.022, ground: 0.035, sharp: 0, bloom: 2 },
          { width: 0.86, air: 0.055, ground: 0.095, sharp: 0.55, bloom: 1.3 },
          { width: 0.55, air: 0.038, ground: 0.115, sharp: 0.9, bloom: 0.9 },
          { width: 0.2, air: 0.05, ground: 0, sharp: 1, bloom: 0.6, core: true },
        ]
      : [{ width: 1, air: 0, ground: 0.226, sharp: 1, bloom: 1 }];
  function poly(points, fill, stroke, layer = 1, lit = false) {
    const verts = clip(points.map(camera), (v) => v[2] - near);
    if (verts.length < 3) return;
    queue.push({
      verts: verts.map(screen),
      fill: lit ? fill : tone(fill),
      stroke: tone(stroke),
      layer,
      width: 1,
      depth: verts.reduce((s, p) => s + p[2], 0) / verts.length,
    });
  }
  // A pool of light on the floor: hot where the beam axis lands, fading to its edge. The
  // footprint is an ellipse on screen, so the falloff follows its long and short axes.
  function pool(patch, d, alpha, tint) {
    const verts = clip(patch.map(camera), (v) => v[2] - near).map(screen);
    if (verts.length < 3) return;
    let centre = null;
    if (d[2] < -1e-6) {
      const lens = pool.lens, t = -lens[2] / d[2];
      const c = camera(plus(lens, d, t));
      if (c[2] > near) centre = screen(c);
    }
    const mean = verts.reduce((m, v) => [m[0] + v[0] / verts.length, m[1] + v[1] / verts.length], [0, 0]);
    centre ||= mean;
    let sxx = 0, syy = 0, sxy = 0;
    for (const [x, y] of verts) {
      sxx += (x - mean[0]) ** 2;
      syy += (y - mean[1]) ** 2;
      sxy += (x - mean[0]) * (y - mean[1]);
    }
    const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const ax = [Math.cos(angle), Math.sin(angle)], ay = [-ax[1], ax[0]];
    // The ellipse that just holds the footprint, so the light is gone at its edge, with the hot
    // spot (the gradient's focus) where the axis lands, off centre for a raking beam.
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of verts) {
      const u = (x - mean[0]) * ax[0] + (y - mean[1]) * ax[1], v = (x - mean[0]) * ay[0] + (y - mean[1]) * ay[1];
      x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
    }
    const rx = Math.max(1, (x1 - x0) / 2), ry = Math.max(1, (y1 - y0) / 2);
    const mid = [mean[0] + ax[0] * (x0 + x1) / 2 + ay[0] * (y0 + y1) / 2, mean[1] + ax[1] * (x0 + x1) / 2 + ay[1] * (y0 + y1) / 2];
    const dx = centre[0] - mid[0], dy = centre[1] - mid[1];
    let focus = [dx * ax[0] + dy * ax[1], (dx * ay[0] + dy * ay[1]) * (rx / ry)];
    const off = Math.hypot(...focus);
    if (off > rx * 0.8) focus = focus.map((n) => (n * rx * 0.8) / off);
    queue.push({
      verts,
      radial: { centre: mid, focus, angle, rx, ry, stops: [[0, tint(alpha * 1.35)], [0.3, tint(alpha * 0.95)], [0.7, tint(alpha * 0.4)], [1, tint(0)]] },
      layer: 0,
      sharp: 1,
      bloom: 0.8,
      depth: 0,
    });
  }
  // The glow of a lit lens, scaled with distance.
  function glowAt(point, rgb, level, size) {
    const c = camera(point);
    if (c[2] <= near) return;
    const [x, y] = screen(c);
    queue.push({ glow: { x, y, r: Math.min(60, Math.max(4, (415 * size) / c[2])), rgb, level }, layer: 1, depth: c[2] - 0.05 });
  }
  function line(a, b, color, width = 1, layer = 1) {
    let p = camera(a),
      q = camera(b);
    if (p[2] < near && q[2] < near) return;
    if (p[2] < near) p = plus(p, minus(q, p), (near - p[2]) / (q[2] - p[2]));
    if (q[2] < near) q = plus(q, minus(p, q), (near - q[2]) / (p[2] - q[2]));
    queue.push({
      verts: [screen(p), screen(q)],
      stroke: tone(color),
      width,
      layer,
      depth: (p[2] + q[2]) / 2,
    });
  }
  function box(x, y, z, w, d, h, colors) {
    const base = [
      [-w, -d],
      [w, -d],
      [w, d],
      [-w, d],
    ].map(([a, b]) => [x + a / 2, y + b / 2, z]);
    const top = base.map((p) => plus(p, [0, 0, h]));
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      poly([base[i], base[j], top[j], top[i]], colors[i % 2], "#3b4b50");
    }
    poly(top, colors[2], "#657677");
  }
  // ---- Fixture housings per model: shaded boxes and cylinders plus lens discs ----
  const UP = [0, 0, 1];
  const SUN = unit([0.35, -0.55, 0.75]);
  const BODY = [52, 64, 70], METAL = [96, 110, 115];
  const shade = (n, base = BODY) => {
    const k = (0.45 + 0.75 * Math.max(0, dot(n, SUN))) * (show ? DIM : 1);
    return "rgb(" + base.map((c) => Math.round(Math.min(255, c * k))).join(",") + ")";
  };
  function obox(c, ax, half, base = BODY, stroke = "rgba(140,160,165,.35)") {
    const corner = (a, b, e) => plus(plus(plus(c, ax[0], a * half[0]), ax[1], b * half[1]), ax[2], e * half[2]);
    [
      [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1], ax[0], 1],
      [[-1, -1, -1], [-1, 1, -1], [-1, 1, 1], [-1, -1, 1], ax[0], -1],
      [[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1], ax[1], 1],
      [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1], ax[1], -1],
      [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1], ax[2], 1],
      [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], ax[2], -1],
    ].forEach(([q0, q1, q2, q3, n, sign]) =>
      poly([q0, q1, q2, q3].map((q) => corner(...q)), shade(n.map((v) => v * sign), base), stroke),
    );
  }
  // A cylinder along ax[0], used for round heads and cans. Returns the centre of its front cap.
  function cyl(c, ax, halfLength, radius, base = BODY, segments = 16) {
    const pts = (end) =>
      Array.from({ length: segments }, (_, k) => {
        const a = (k * 2 * Math.PI) / segments;
        return plus(plus(plus(c, ax[0], end * halfLength), ax[1], Math.cos(a) * radius), ax[2], Math.sin(a) * radius);
      });
    const front = pts(1), back = pts(-1);
    for (let k = 0; k < segments; k++) {
      const j = (k + 1) % segments, mid = (k + 0.5) * (2 * Math.PI) / segments;
      const n = plus(ax[1].map((v) => v * Math.cos(mid)), ax[2], Math.sin(mid));
      poly([front[k], front[j], back[j], back[k]], shade(n, base), null);
    }
    poly(back, shade(ax[0].map((v) => -v), base), "rgba(140,160,165,.35)");
    poly(front, shade(ax[0], base), "rgba(160,175,180,.5)");
    return plus(c, ax[0], halfLength);
  }
  const frame = (d) => {
    const a1 = unit(cross(d, Math.abs(d[2]) > 0.95 ? [1, 0, 0] : UP));
    return [d, a1, cross(d, a1)];
  };
  function disc(center, ax, r, fill, stroke = "rgba(160,175,180,.6)", lit = false) {
    poly(ring.map(([a, b]) => plus(plus(center, ax[1], a * r), ax[2], b * r)), fill, stroke, 1, lit);
  }
  function lenses(front, ax, spots, r, tint) {
    for (const [a, b] of spots)
      disc(plus(plus(front, ax[1], a), ax[2], b), ax, r, tint ? tint(1) : "#3f4a4e", tint ? null : "rgba(120,135,140,.6)", !!tint);
  }
  function housing(f, p, d, tint, spin = 0) {
    const model = modelOf(f);
    if (f.kind === "moving") {
      const size = moverSize(f);
      // The base sits on the head's own up axis: below it when upright, behind it (against the
      // truss) when mounted on its side.
      const [, ownForward, own] = mountAxes(f.position.yaw ?? 0, optics(f).orientation);
      const across = minus(d, own.map((v) => v * dot(d, own)));
      const panDir = Math.hypot(...across) > 0.05 ? unit(across) : ownForward;
      const tiltAxis = unit(cross(own, panDir));
      const base = plus(p, own, -size * 2.35);
      obox(base, [panDir, tiltAxis, own], [size * 1.15, size * 1.35, size * 0.38]);
      for (const side of [-1, 1])
        obox(plus(plus(base, tiltAxis, side * size * 1.22), own, size * 1.2), [panDir, tiltAxis, own], [size * 0.32, size * 0.11, size * 0.85], METAL);
      const ax = [d, tiltAxis, unit(cross(d, tiltAxis))];
      const depth = model === "shark" ? size * 0.85 : size * 1.15;
      const radius = model === "shark" ? size * 1.02 : size * 0.86;
      const front = plus(cyl(p, ax, depth, radius), d, 0.004);
      if (model === "shark") {
        disc(front, ax, size * 0.82, "#10171a");
        const f2 = plus(front, d, 0.003);
        lenses(f2, ax, [0, 1, 2].map((k) => {
          const a = -Math.PI / 2 + (k * 2 * Math.PI) / 3 + spin;
          return [Math.cos(a) * size * 0.4, Math.sin(a) * size * 0.4];
        }), size * 0.25, tint);
      } else if (model === "mhl74") {
        lenses(front, ax, [[0, 0], ...[0, 1, 2, 3, 4, 5].map((k) => [Math.cos((k * Math.PI) / 3) * size * 0.5, Math.sin((k * Math.PI) / 3) * size * 0.5])], size * 0.2, tint);
      } else lenses(front, ax, [[0, 0]], size * 0.6, tint);
      return;
    }
    const ax = frame(d);
    if (model === "compar") {
      obox(plus(p, d, -0.05), ax, [0.05, 0.13, 0.13]);
      for (const side of [-1, 1]) line(plus(p, ax[1], side * 0.155), plus(plus(p, ax[1], side * 0.155), UP, -0.16), "#7a898d", 2);
      const o = 0.066;
      lenses(plus(p, d, 0.004), ax, [[-o, -o], [o, -o], [0, 0], [-o, o], [o, o]], 0.034, tint);
    } else if (model === "bbp94") {
      obox(plus(p, d, -0.06), ax, [0.06, 0.15, 0.12]);
      if (p[2] < 1) for (const side of [-1, 1]) line(plus(p, ax[1], side * 0.12), [p[0] + ax[1][0] * side * 0.16, p[1] + ax[1][1] * side * 0.16, 0], "#7a898d", 2);
      lenses(plus(p, d, 0.004), ax, [[-0.07, -0.055], [0.07, -0.055], [-0.07, 0.055], [0.07, 0.055]], 0.042, tint);
    } else if (model === "nano") {
      cyl(plus(p, d, -0.07), ax, 0.07, 0.1);
      disc(plus(p, d, 0.003), ax, 0.088, "#10171a");
      lenses(plus(p, d, 0.006), ax, [0, 1, 2, 3, 4, 5].map((k) => [Math.cos((k * Math.PI) / 3 + 0.5) * 0.058, Math.sin((k * Math.PI) / 3 + 0.5) * 0.058]), 0.026, tint);
    } else if (model === "laser" || f.kind === "laser") {
      const flatAx = frame(Math.abs(d[2]) > 0.9 ? [0, 1, 0] : unit([d[0], d[1], 0]));
      obox(p, flatAx, [0.16, 0.1, 0.06]);
      lenses(plus(p, flatAx[0], 0.164), flatAx, [[0, 0]], 0.022, tint);
    } else if (model === "fog") {
      const flatAx = frame([0, 1, 0]);
      obox(p, flatAx, [0.2, 0.11, 0.1]);
      obox(plus(p, flatAx[0], 0.23), flatAx, [0.03, 0.03, 0.03], METAL);
    } else if (model === "decoder") {
      obox(p, frame([0, 1, 0]), [0.03, 0.14, 0.03]);
    } else if (f.kind === "flood") {
      obox(plus(p, d, -0.05), ax, [0.05, 0.21, 0.09]);
      lenses(plus(p, d, 0.004), ax, [-0.15, -0.05, 0.05, 0.15].flatMap((a) => [[a, -0.04], [a, 0.04]]), 0.028, tint);
    } else if (f.kind === "par") {
      obox(plus(p, d, -0.05), ax, [0.05, 0.12, 0.12]);
      lenses(plus(p, d, 0.004), ax, [[0, 0], ...[0, 1, 2, 3, 4, 5].map((k) => [Math.cos((k * Math.PI) / 3) * 0.07, Math.sin((k * Math.PI) / 3) * 0.07])], 0.028, tint);
    } else obox(p, ax, [0.06, 0.12, 0.06]);
  }
  const all = rig.fixtures
    .filter((f) => f.position.placed !== false)
    .map((f) => world(rig, f));
  const extent = Math.ceil(
    Math.max(
      12,
      ...all.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))),
      ...rig.structures.map((s) =>
        Math.max(Math.abs(s.x) + s.width / 2, Math.abs(s.y) + s.depth / 2),
      ),
    ) + 5,
  );
  poly(
    [
      [-extent, -extent, 0],
      [extent, -extent, 0],
      [extent, extent, 0],
      [-extent, extent, 0],
    ],
    "#12181b",
    null,
    -3,
  );
  const step = Math.max(1, Math.ceil(extent / 32));
  for (let k = -extent; k <= extent; k += step) {
    line([k, -extent, 0], [k, extent, 0], "#1f292d", 0.7, -1);
    line([-extent, k, 0], [extent, k, 0], "#1f292d", 0.7, -1);
  }
  // König & Meyer-style tripod stand: black tubes drawn with a lighter rim (see standGeometry).
  function tripod(s) {
    const { x, y, z } = s;
    const g = standGeometry(s);
    const tube = (a, b, width) => {
      line(a, b, "#6f7f84", width + 1.5);
      line(a, b, "#191f22", width);
    };
    for (const [lx, ly] of g.legs) {
      tube([x, y, g.collar], [x + lx, y + ly, 0], 2.2);
      tube([x + lx * 0.55, y + ly * 0.55, g.collar * 0.45], [x, y, g.brace], 1.1);
      tube([x + lx, y + ly, 0], [x + lx * 1.04, y + ly * 1.04, 0.02], 3.4);
    }
    tube([x, y, g.base], [x, y, g.joint], 3.6);
    tube([x, y, g.joint], [x, y, z], 2.3);
    tube([x, y, g.collar - 0.04], [x, y, g.collar + 0.04], 5);
    tube([x, y, g.joint - 0.05], [x, y, g.joint + 0.04], 4.6);
    tube([x, y, g.joint], [x + 0.07, y, g.joint], 2.4);
    return tube;
  }
  for (const s of rig.structures) {
    const { x, y, z, width: w, depth: d } = s;
    if (s.type === "floor") {
      poly(
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([a, b]) => [x + (a * w) / 2, y + (b * d) / 2, 0]),
        "#161e21",
        "#4d625c",
        -2,
      );
    } else if (s.type === "booth") {
      box(x, y, 0, w, d, z, ["#1f272b", "#161d21", "#2c363a"]);
      // Players, mixer and monitors on desk stands (see boothGear): black boxes with screens,
      // jog wheels, knobs and faders, and speaker cones facing the DJ.
      const GEAR = [30, 35, 38];
      const X = [1, 0, 0], Y = [0, 1, 0];
      for (const g of boothGear(s)) {
        const c = [x + g.x, y + g.y, z];
        if (g.type === "monitor") {
          const a = (g.heading * Math.PI) / 180;
          const fwd = [Math.sin(a), Math.cos(a), 0], side = unit(cross(fwd, UP));
          obox(plus(c, UP, g.stand / 2), [side, fwd, UP], [g.w * 0.4, g.d * 0.4, g.stand / 2], [24, 28, 30]);
          const mid = plus(c, UP, g.stand + g.h / 2);
          obox(mid, [side, fwd, UP], [g.w / 2, g.d / 2, g.h / 2], GEAR);
          const face = plus(mid, fwd, g.d / 2 + 0.002);
          disc(plus(face, UP, -g.h * 0.14), [fwd, side, UP], g.w * 0.36, "#0c1012");
          disc(plus(face, UP, -g.h * 0.14), [fwd, side, UP], g.w * 0.12, "#3a4448");
          disc(plus(face, UP, g.h * 0.3), [fwd, side, UP], g.w * 0.12, "#262e31");
          continue;
        }
        obox(plus(c, UP, g.h / 2), [X, Y, UP], [g.w / 2, g.d / 2, g.h / 2], GEAR);
        const topZ = z + g.h + 0.002;
        if (g.type === "player") {
          disc([c[0], c[1] - g.d * 0.12, topZ], [UP, X, Y], g.w * 0.31, "#11171a");
          disc([c[0], c[1] - g.d * 0.12, topZ + 0.001], [UP, X, Y], g.w * 0.1, "#55666b");
          // The screen leans back from the top of the player and faces the DJ; from the dance
          // floor you see the back of its housing.
          const sw = g.w * 0.39, back = c[1] + g.d * 0.42, rise = g.h * 2, run = g.d * 0.12;
          const panel = [[c[0] - sw, back - run, topZ], [c[0] + sw, back - run, topZ], [c[0] + sw, back, topZ + rise], [c[0] - sw, back, topZ + rise]];
          const towardsDj = dot([0, -rise, run], minus(pose.eye, panel[0])) > 0;
          poly(panel, towardsDj ? "#24414d" : "#1b2023", towardsDj ? "#5b7c86" : "#46545a");
        } else {
          for (let col = 0; col < 4; col++) {
            const kx = c[0] + (col - 1.5) * g.w * 0.2;
            for (let r = 0; r < 5; r++) disc([kx, c[1] + g.d * (0.32 - r * 0.1), topZ], [UP, X, Y], 0.009, "#8d9b9d", null);
            line([kx, c[1] - g.d * 0.22, topZ], [kx, c[1] - g.d * 0.38, topZ], "#0a0d0e", 2);
            disc([kx, c[1] - g.d * 0.3, topZ + 0.001], [UP, X, Y], 0.011, "#d7dcdc", null);
          }
        }
      }
    } else if (showScenery && s.type === "bar") {
      const tube = tripod(s);
      tube([x - w / 2, y, z], [x + w / 2, y, z], 3.2);
      tube([x, y, z - 0.12], [x, y, z], 4.2);
    } else if (showScenery && s.type === "totem") {
      // Truss tower: black 45 × 45 cm floor plate, Ø 50 mm chords and Ø 20 mm lacing on every
      // face, drawn as real tubes, and a top plate the size of the truss.
      const black = ["#0f1416", "#161d20", "#232c30"];
      const edge = (cz, pw, pd) => {
        const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + (a * pw) / 2, y + (b * pd) / 2, cz]);
        c.forEach((q, k) => line(q, c[(k + 1) % 4], "#7d8e92", 1.2));
      };
      const pipe = (a, b, radius, segments) => {
        const span = minus(b, a), length = Math.hypot(...span);
        cyl(plus(a, span, 0.5), frame(unit(span)), length / 2, radius, [34, 40, 43], segments);
      };
      const pw = Math.max(TOTEM_PLATE, w), pd = Math.max(TOTEM_PLATE, d);
      box(x, y, 0, pw, pd, 0.03, black);
      edge(0.03, pw, pd);
      const inset = 0.025;
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + a * (w / 2 - inset), y + b * (d / 2 - inset)]);
      for (const [cx, cy] of corners) pipe([cx, cy, 0.03], [cx, cy, z - 0.03], 0.025, 10);
      const sections = Math.max(1, Math.min(14, Math.round(z / Math.max(0.25, w))));
      for (let f = 0; f < 4; f++) {
        const [a, b] = [corners[f], corners[(f + 1) % 4]];
        for (let k = 0; k < sections; k++) {
          const [p, q] = k % 2 ? [b, a] : [a, b];
          pipe([...p, 0.03 + ((z - 0.06) * k) / sections], [...q, 0.03 + ((z - 0.06) * (k + 1)) / sections], 0.01, 6);
        }
      }
      box(x, y, z - 0.03, w, d, 0.03, black);
      edge(z, w, d);
    }
  }
  let result = "";
  rig.fixtures.forEach((f, i) => {
    if (f.position.placed === false) return;
    const w = world(rig, f),
      state = photometry(f, values(f, i)),
      ray = beamRay(rig, f, state);
    const { p, d, hit, spread } = ray,
      beam = ["par", "moving", "flood"].includes(f.kind);
    const active = state.level > 0 && state.rgb.some((n) => n > 0);
    const light = lightOf(state);
    light.power *= outputOf(f);
    const tint = (a) => "rgba(" + light.hue.join(",") + "," + Math.min(1, a * light.power) + ")";
    // The hot core of a beam reads whiter than its colour.
    const hot = light.hue.map((c) => Math.round(c + (255 - c) * 0.55)).join(",");
    const coreTint = (a) => "rgba(" + hot + "," + Math.min(1, a * light.power) + ")";
    if (i === selected && beam)
      result = !active
        ? "No visible light output"
        : hit
          ? "Beam centre on floor · X " +
            hit[0].toFixed(2) +
            " m · Y " +
            hit[1].toFixed(2) +
            " m"
          : "Beam centre above or parallel to the floor";
    const fx = lensEffect(f, state);
    if (active && beam) {
      pool.lens = p;
      const cone = (d, spread, strength) => {
      const u = unit(cross(d, Math.abs(d[2]) > 0.95 ? [1, 0, 0] : [0, 0, 1]));
      const v = cross(d, u);
      const slope = Math.tan((spread * rad) / 2);
      const length = Math.min(25, extent * 1.25);
      // Light in haze: a narrow beam packs its output into a thin, bright shaft.
      const scatter = Math.min(4, (15 / spread) ** 0.85) * 1.8;
      const depth = camera(plus(p, d, Math.min(length, 3)))[2];
      // The visible throw: to the floor, or the full length for a beam that never lands.
      const throw_ = d[2] < -1e-6 ? Math.min(length, (-p[2] / d[2]) * 1.15) : length;

      // The floor cuts each cone at a different angle. Overlapping silhouettes, softened by
      // the bloom, give both the scattered light and the footprint a soft falloff.
      for (const { width: baseWidth, air, ground, sharp, bloom, core } of layers) {
        const width = core ? baseWidth : 1 + (baseWidth - 1) * haze.feather;
        const colour = core ? coreTint : tint;
        const ends = ring.map(([a, b]) =>
          plus(
            p,
            plus(plus(d, u, a * slope * width), v, b * slope * width),
            length,
          ),
        );
        const floor = [];
        const throughAir = [];
        const project = (face) =>
          clip(clip(face, (q) => q[2]).map(camera), (q) => q[2] - near);
        for (let j = 0; j < ends.length; j++) {
          const a = ends[j], b = ends[(j + 1) % ends.length];
          if (a[2] <= 0 && p[2] > a[2])
            floor.push(plus(p, minus(a, p), p[2] / (p[2] - a[2])));
          if ((a[2] < 0) !== (b[2] < 0))
            floor.push(plus(a, minus(b, a), -a[2] / (b[2] - a[2])));
          if (air) throughAir.push(...project([p, a, b]));
        }
        if (air) throughAir.push(...project(ends));
        if (throughAir.length >= 3) {
          const verts = convexHull(throughAir.map(screen));
          const first = camera(p), last = camera(plus(p, d, throw_));
          const glow = air * scatter * haze.strength * strength;
          let fill = colour(glow * 0.6);
          if (first[2] >= near && last[2] >= near) {
            const [x, y] = screen(first), [tx, ty] = screen(last);
            if (Math.hypot(x - tx, y - ty) > 1) {
              // Brightest at the lens and falling off quickly, with a tail that still reaches
              // the floor: a shaft of light rather than an even fog. The core fades sooner.
              fill = ctx.createLinearGradient(x, y, tx, ty);
              const stops = core
                ? [[0, 2.4], [0.04, 1.4], [0.18, 0.55], [0.5, 0.15], [1, 0]]
                : [[0, 2.6], [0.05, 1.7], [0.22, 0.85], [0.6, 0.35], [1, 0.08]];
              for (const [at, k] of stops) fill.addColorStop(at, colour(glow * k));
            }
          }
          if (verts.length >= 3) queue.push({ verts, fill, depth: core ? depth - 0.01 : depth, layer: 1, light: core ? "lighter" : "screen", sharp, bloom });
        }
        if (!(ground > 0)) continue;
        let patch = floor;
        for (const axis of [0, 1])
          for (const sign of [-1, 1])
            patch = clip(patch, (q) => extent - sign * q[axis]);
        // The same light in a narrower beam makes a smaller, brighter pool.
        const focus = Math.max(0.6, Math.min(2.4, (22 / spread) ** 0.6));
        if (patch.length >= 3) pool(patch, d, ground * strength * focus, tint);
      }
          };
      if (fx.split) {
        // The three lenses each throw a beam at the zoom angle, fanned out and turning around the axis.
        const u0 = unit(cross(d, Math.abs(d[2]) > 0.95 ? [1, 0, 0] : [0, 0, 1]));
        const v0 = cross(d, u0);
        for (let k = 0; k < 3; k++) {
          const angle = fx.spin + (k * 2 * Math.PI) / 3;
          cone(unit(plus(plus(d, u0, Math.cos(angle) * fx.split), v0, Math.sin(angle) * fx.split)), spread, 0.5);
        }
      } else cone(d, spread, 1);
    }
    // Instrument housings stay visible when channels are dark.
    // A free-standing laser sits on its own tripod stand.
    if (showScenery && f.kind === "laser" && !f.position.mount && p[2] >= 0.6)
      tripod({ x: p[0], y: p[1], z: p[2] - 0.07, width: 0.3, depth: 0.3 });
    housing(f, p, d, active ? (x) => "rgba(" + light.hue.join(",") + "," + Math.min(1, x * (0.35 + 0.65 * light.power)) + ")" : null, fx.spin);
    if (active && beam) glowAt(plus(p, d, 0.06), light.hue, light.power, f.kind === "flood" ? 0.22 : 0.16);
    const c = camera(p);
    if (c[2] > near) {
      const [x, y] = screen(c);
      pick.push({ x, y, i, depth: c[2] });
    }
  });
  queue.sort((a, b) => a.layer - b.layer || b.depth - a.depth);
  for (const q of queue) paintItem(ctx, q, false);
  bloomPass(ctx, queue);
  return { hits: pick.sort((a, b) => b.depth - a.depth), result };
}
