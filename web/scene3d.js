import { boothGear, laserPitch, standGeometry, TOTEM_PLATE, world } from "./layout.js";
import { trussBox, trussFrame } from "./truss.js";
import { platformBase, platformTops } from "./platform.js";
import { basePitch, lightOf, mountAxes, optics, photometry } from "./fixture.js";
import { modelOf, outputOf, sharkBeam, sharkZoom } from "./models.js";

const rad = Math.PI / 180,
  near = 0.1;
// Vectors are [x, y, z]; plain arithmetic keeps these hot paths cheap.
const plus = (p, v, t = 1) => [p[0] + v[0] * t, p[1] + v[1] * t, p[2] + v[2] * t];
const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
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
  const sorted = points.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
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
  const inside = (x) => {
    if (!["totem", "bar", "truss"].includes(x.type)) return false;
    if (Math.abs(w.x - x.x) > x.width / 2 || Math.abs(w.y - x.y) > x.depth / 2 || w.z > x.z + 0.05) return false;
    if (x.type === "truss" && w.z < trussBox(x).bottom - 0.05) return false;
    return true;
  };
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
// Any other fixture with a prism splits its beam into `facets` thinner copies (see prismFacets),
// a few degrees off the axis, turned by the prism rotation channel.
export function lensEffect(f, state, now = performance.now()) {
  if (modelOf(f) !== "shark") {
    if (!state.prism) return { spin: 0, split: 0, mode: null, opening: 0, facets: 0 };
    // Facets sit apart by about their own width, so each copy reads as its own beam.
    const opening = Math.max(12, Math.min(36, (state.spread ?? optics(f).spread) * 1.7));
    return { mode: "prism", opening, spin: state.prism.spin, facets: state.prism.facets, split: Math.tan(((opening / 2) * Math.PI) / 180), width: 0.6, strength: 2 / state.prism.facets };
  }
  const beam = sharkBeam(Math.round((state.lensFx || 0) * 255), now);
  const split = beam.opening < 0.5 ? 0 : Math.tan(((beam.opening / 2) * Math.PI) / 180);
  return { ...beam, split, facets: 3, width: 1, strength: 0.5 };
}
// The angles around the beam axis at which a prism's facets throw their copies: evenly spaced,
// starting at the prism's rotation. Radians.
export function prismFacets(count, spin = 0) {
  return Array.from({ length: count }, (_, k) => spin + (k * 2 * Math.PI) / count);
}
// ---- The room: floor and walls that catch light ----
// Each plane is { name, o: a point on it, n: its normal pointing into the room }. Walls come
// from rig.room ({ walls: ["back", "left", "right", "front"], back, left, right, front, height },
// all optional) or are sized from the stage: a back wall behind the booth, two side walls and a
// front wall at the far end of the room, beyond the dance floor.
export function roomOf(rig) {
  const r = rig.room || {};
  const xs = [0], ys = [0], zs = [0];
  for (const f of rig.fixtures) {
    if (f.position.placed === false) continue;
    const w = world(rig, f);
    xs.push(w.x);
    ys.push(w.y);
    zs.push(w.z);
  }
  for (const s of rig.structures) {
    xs.push(s.x - s.width / 2, s.x + s.width / 2);
    ys.push(s.y - s.depth / 2, s.y + s.depth / 2);
    zs.push(s.z || 0);
  }
  const left = r.left ?? Math.min(...xs) - 2, right = r.right ?? Math.max(...xs) + 2;
  const back = r.back ?? Math.min(...ys) - 1.5, front = r.front ?? Math.max(...ys, back + 6) + 4;
  const height = r.height ?? Math.max(4, Math.max(...zs) + 1.5);
  const names = Array.isArray(r.walls) ? r.walls : ["back", "left", "right", "front"];
  const all = {
    back: { name: "back", o: [0, back, 0], n: [0, 1, 0] },
    left: { name: "left", o: [left, 0, 0], n: [1, 0, 0] },
    right: { name: "right", o: [right, 0, 0], n: [-1, 0, 0] },
    front: { name: "front", o: [0, front, 0], n: [0, -1, 0] },
  };
  return {
    left, right, back, front, height,
    floor: { name: "floor", o: [0, 0, 0], n: [0, 0, 1] },
    walls: names.filter((n) => all[n]).map((n) => all[n]),
  };
}
const side = (q, plane) => dot(minus(q, plane.o), plane.n);
// Whether a point on a wall lies on the wall itself: within the room's height and length.
function onWall(q, room) {
  return q[2] >= -1e-6 && q[2] <= room.height + 1e-6 && q[1] <= room.front + 1e-6 &&
    q[0] >= room.left - 1e-6 && q[0] <= room.right + 1e-6 && q[1] >= room.back - 1e-6;
}
// Where a cone (lens p, rim points `ends` at the far end) meets a plane: the outline of the
// light on that plane, in rim order. Empty when the lens is not in front of the plane.
export function section(p, ends, plane) {
  const sp = side(p, plane);
  if (sp <= 0) return [];
  const out = [];
  for (let j = 0; j < ends.length; j++) {
    const a = ends[j], b = ends[(j + 1) % ends.length];
    const sa = side(a, plane), sb = side(b, plane);
    if (sa <= 0) out.push(plus(p, minus(a, p), sp / (sp - sa)));
    if ((sa < 0) !== (sb < 0)) out.push(plus(a, minus(b, a), sa / (sa - sb)));
  }
  return out;
}
// The first floor or wall a ray from p along d meets: { t, point, plane }, or null when it
// leaves the room (above the walls, out of the open front, or never comes down).
export function rayExit(p, d, room, walls = true, tops = []) {
  let best = null;
  for (const plane of [room.floor, ...(walls ? room.walls : [])]) {
    const along = dot(d, plane.n);
    if (along > -1e-9) continue;
    const t = side(p, plane) / -along;
    if (t > 1e-9 && (!best || t < best.t)) best = { t, plane };
  }
  if (best) {
    const point = plus(p, d, best.t);
    if (best.plane.name !== "floor" && !onWall(point, room)) return null;
    best = { ...best, point };
  }
  for (const top of tops) {
    const plane = {
      name: top.type,
      o: [(top.x0 + top.x1) / 2, (top.y0 + top.y1) / 2, top.z],
      n: [0, 0, 1],
    };
    const along = dot(d, plane.n);
    if (along > -1e-9) continue;
    const t = side(p, plane) / -along;
    if (!(t > 1e-4) || (best && t >= best.t)) continue;
    const point = plus(p, d, t);
    if (point[0] < top.x0 || point[0] > top.x1 || point[1] < top.y0 || point[1] > top.y1) continue;
    best = { t, plane, point };
  }
  return best;
}
// A laser's fan: `count` beams spread evenly over `width` degrees around d, in the plane across
// the beam turned by `roll` (0 is a flat, horizontal fan).
export function laserFan(d, count, width, roll = 0) {
  const u = unit(cross(d, Math.abs(d[2]) > 0.95 ? [1, 0, 0] : [0, 0, 1]));
  const v = cross(d, u);
  const across = plus(u.map((n) => n * Math.cos(roll)), v, Math.sin(roll));
  return Array.from({ length: count }, (_, k) => {
    const a = count > 1 ? (k / (count - 1) - 0.5) * width * rad : 0;
    return unit(plus(d.map((n) => n * Math.cos(a)), across, Math.sin(a)));
  });
}
// Where a laser points: its heading and pitch, moved by the look's pan and tilt.
export function laserAim(rig, f, state) {
  const yaw = ((f.position.yaw ?? 0) + (state.pan - 0.5) * 90) * rad;
  const down = (laserPitch(rig, f) + (state.tilt - 0.5) * 40) * rad;
  return [Math.sin(yaw) * Math.cos(down), Math.cos(yaw) * Math.cos(down), -Math.sin(down)];
}

// ---- Moving haze: a tiling smoke texture, built once ----
let smoke;
function smokeTexture() {
  if (smoke !== undefined) return smoke;
  smoke = null;
  try {
    const size = 128, c = surface("smoke", size, size), x = c.getContext("2d");
    const img = x.createImageData(size, size);
    // Value noise on a wrapping grid, two octaves, smoothed: soft blobs that tile seamlessly.
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const octave = (cells) => {
      const grid = Array.from({ length: cells * cells }, random);
      const at = (i, j) => grid[((j + cells) % cells) * cells + ((i + cells) % cells)];
      const ease = (t) => t * t * (3 - 2 * t);
      return (px, py) => {
        const gx = (px / size) * cells, gy = (py / size) * cells;
        const i = Math.floor(gx), j = Math.floor(gy), fx = ease(gx - i), fy = ease(gy - j);
        const top = at(i, j) + (at(i + 1, j) - at(i, j)) * fx;
        const bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fx;
        return top + (bottom - top) * fy;
      };
    };
    const coarse = octave(4), fine = octave(9);
    for (let y = 0; y < size; y++)
      for (let xx = 0; xx < size; xx++) {
        const n = Math.min(1, Math.max(0, (coarse(xx, y) * 0.7 + fine(xx, y) * 0.3 - 0.2) / 0.6));
        const k = (y * size + xx) * 4;
        img.data[k] = img.data[k + 1] = img.data[k + 2] = 255;
        img.data[k + 3] = Math.round((1 - n) * 255); // removed where the smoke is thin
      }
    x.putImageData(img, 0, 0);
    smoke = c;
  } catch {
    smoke = null;
  }
  return smoke;
}
// Thins the light buffer where the smoke is thin, with two layers drifting apart, so beams shimmer.
function applySmoke(b, w, h, amount, now) {
  const texture = amount > 0 && smokeTexture();
  if (!texture) return;
  const pattern = b.createPattern(texture, "repeat");
  b.save();
  b.globalCompositeOperation = "destination-out";
  const t = now / 1000;
  for (const [scale, dx, dy, share] of [[w / 300, 9, -3, 0.6], [w / 520, -5, -2, 0.4]]) {
    b.setTransform(scale, 0, 0, scale, 0, 0);
    b.globalAlpha = amount * share;
    b.fillStyle = pattern;
    const ox = (t * dx) % 128, oy = (t * dy) % 128;
    b.translate(ox, oy);
    b.fillRect(-ox - 128, -oy - 128, w / scale + 256, h / scale + 256);
  }
  b.restore();
}

// ---- Gobos: simple procedural patterns, drawn once into small canvases ----
// Each pattern is a set of discs in the unit circle (a star is drawn as a polygon). The same
// points give the shafts a gobo throws through the haze.
let breakupSeed = 11;
const seeded = () => ((breakupSeed = (breakupSeed * 16807) % 2147483647) / 2147483647);
const BREAKUP = Array.from({ length: 13 }, () => {
  const a = seeded() * 2 * Math.PI, r = Math.sqrt(seeded()) * 0.72;
  return [Math.cos(a) * r, Math.sin(a) * r, 0.09 + seeded() * 0.13];
});
const around = (n, r, size, start = 0) =>
  Array.from({ length: n }, (_, k) => [Math.cos(start + (k * 2 * Math.PI) / n) * r, Math.sin(start + (k * 2 * Math.PI) / n) * r, size]);
const GOBO_DISCS = {
  dots: [[0, 0, 0.17], ...around(6, 0.56, 0.17)],
  star: [],
  ring: [[0, 0, 0.16]],
  breakup: BREAKUP,
};
// Points in the unit circle where a gobo lets light through, for its shafts in the haze.
export function goboShafts(pattern) {
  if (pattern === "star") return around(6, 0.6, 0, -Math.PI / 2).map(([x, y]) => [x, y]);
  if (pattern === "ring") return around(8, 0.73, 0).map(([x, y]) => [x, y]);
  return (GOBO_DISCS[pattern] || []).slice(0, 7).map(([x, y]) => [x, y]);
}
const goboMasks = new Map();
function goboMask(pattern) {
  let c = goboMasks.get(pattern);
  if (c) return c;
  c = surface("gobo-" + pattern, 128, 128);
  const x = c.getContext("2d"), R = 62;
  x.clearRect(0, 0, 128, 128);
  x.translate(64, 64);
  x.fillStyle = "#fff";
  x.shadowColor = "#fff";
  x.shadowBlur = 3; // a slightly soft focus
  if (pattern === "star") {
    x.beginPath();
    for (let k = 0; k < 12; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 6, r = (k % 2 ? 0.36 : 0.95) * R;
      x.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    x.fill();
  }
  if (pattern === "ring") {
    x.beginPath();
    x.arc(0, 0, 0.86 * R, 0, 2 * Math.PI);
    x.arc(0, 0, 0.6 * R, 0, 2 * Math.PI, true);
    x.fill();
  }
  for (const [px, py, r] of GOBO_DISCS[pattern] || []) {
    x.beginPath();
    x.arc(px * R, py * R, r * R, 0, 2 * Math.PI);
    x.fill();
  }
  x.resetTransform();
  goboMasks.set(pattern, c);
  return c;
}
// A gobo projected in a colour: the mask times a soft falloff to the edge, cached by colour.
const goboTints = new Map();
function goboTexture(pattern, rgb) {
  const q = rgb.map((v) => Math.round(v / 16) * 16);
  const key = pattern + q.join(",");
  let c = goboTints.get(key);
  if (c) return c;
  if (goboTints.size > 48) goboTints.clear();
  c = typeof document !== "undefined" ? document.createElement("canvas") : new OffscreenCanvas(1, 1);
  c.width = c.height = 128;
  const x = c.getContext("2d");
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgb(" + q.join(",") + ")");
  g.addColorStop(0.75, "rgba(" + q.join(",") + ",0.8)");
  g.addColorStop(1, "rgba(" + q.join(",") + ",0)");
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  x.globalCompositeOperation = "destination-in";
  x.drawImage(goboMask(pattern), 0, 0);
  goboTints.set(key, c);
  return c;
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
// ---- Aiming: named targets, groups and mirroring ----
// A fixture can keep an aim target in its layout position: position.aim = { target, point?,
// scope, group? }. The heading (yaw) and downward tilt (pitch) are recomputed from it, so a light
// keeps pointing at the same spot when its stand or totem moves. For a fixed light this is its
// direction; for a moving head its home orientation (DMX pan and tilt move it from there); for a
// laser the aim of its fan.
export const AIM_TARGETS = {
  danceFloor: "Middle of the dance floor",
  booth: "DJ booth",
  backWall: "Back wall",
  audienceLeft: "Audience left",
  audienceRight: "Audience right",
  overAudience: "Over the audience",
  custom: "Own point",
};
// Where the named targets are, from the room and stage bounds. A layout can move any of them
// with "targets": { "danceFloor": [x, y, z], ... } in metres. Left is −X, as on the floor plan.
export function aimTargets(rig) {
  const room = roomOf(rig);
  const midX = (room.left + room.right) / 2;
  const booth = rig.structures.find((s) => s.type === "booth") || { x: midX, y: room.back + 1.5, z: 1, width: 2, depth: 1 };
  const floor = rig.structures.find((s) => s.type === "floor") || { x: booth.x, y: booth.y + 4, width: 6, depth: 4 };
  const points = {
    danceFloor: [floor.x, floor.y, 0],
    booth: [booth.x, booth.y, booth.z || 1],
    backWall: [booth.x, room.back, 2],
    audienceLeft: [floor.x - floor.width / 4, floor.y, 0],
    audienceRight: [floor.x + floor.width / 4, floor.y, 0],
    overAudience: [floor.x, room.front, 3],
  };
  for (const [name, p] of Object.entries(rig.targets || {}))
    if (Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)) points[name] = [...p];
  return points;
}
// Where a fixture's light leaves it: the lens of a moving head, else its position.
export function lensOf(rig, f) {
  const w = f.kind === "moving" ? headPoint(rig, f) : world(rig, f);
  return [w.x, w.y, w.z];
}
const round1 = (n) => Math.round(n * 10) / 10 || 0;
// Heading and downward tilt in degrees for a beam along d (null for no direction).
export function aimAngles(d) {
  const flat = Math.hypot(d[0], d[1]);
  if (flat + Math.abs(d[2]) < 1e-9) return null;
  return { yaw: round1((Math.atan2(d[0], d[1]) * 180) / Math.PI), pitch: round1((Math.atan2(-d[2], flat) * 180) / Math.PI) };
}
export function aimPoint(rig, aim) {
  if (aim.target === "custom") return Array.isArray(aim.point) && aim.point.length === 3 ? aim.point : null;
  return aimTargets(rig)[aim.target] || null;
}
const placedIn = (rig, group) => rig.fixtures.filter((g) => g.group === group && g.position.placed !== false);
// Where a fixture with this aim measures from: its own lens, or for a parallel group the middle
// of the group's lenses, so every member gets the same direction.
function aimFrom(rig, f, aim) {
  const members = aim.scope === "parallel" && aim.group ? placedIn(rig, aim.group) : [];
  if (!members.length) return lensOf(rig, f);
  const lenses = members.map((g) => lensOf(rig, g));
  return [0, 1, 2].map((k) => lenses.reduce((sum, l) => sum + l[k], 0) / lenses.length);
}
// Sets yaw and pitch from the fixture's aim. A moving head's lens moves as it turns on a side
// mounting, so it settles in two passes. Returns whether anything changed.
export function applyAim(rig, f) {
  const aim = f.position.aim;
  if (!aim || f.position.placed === false) return false;
  const target = aimPoint(rig, aim);
  if (!target) return false;
  const before = [f.position.yaw, f.position.pitch];
  for (let pass = 0; pass < (f.kind === "moving" ? 2 : 1); pass++) {
    const a = aimAngles(minus(target, aimFrom(rig, f, aim)));
    if (!a) return false;
    f.position.yaw = a.yaw;
    f.position.pitch = a.pitch;
  }
  return before[0] !== f.position.yaw || before[1] !== f.position.pitch;
}
export function applyAims(rig) {
  let changed = false;
  for (const f of rig.fixtures) if (applyAim(rig, f)) changed = true;
  return changed;
}
// The fixtures an aim applies to: this one, or its whole Maestro fixture group.
export function aimMembers(rig, f, wholeGroup) {
  return wholeGroup && f.group ? placedIn(rig, f.group) : [f];
}
const snapshot = (f) => ({ f, yaw: f.position.yaw, pitch: f.position.pitch, aim: f.position.aim && structuredClone(f.position.aim) });
// A Stage refresh constructs new fixture objects. A group undo is valid only
// when every fixture in the operation still exists on this Stage.
export function rebindAimSession(fixtures, pick, undo) {
  const byId = new Map(fixtures.filter((f) => f.maestroId).map((f) => [f.maestroId, f]));
  const current = byId.get(pick?.f.maestroId);
  return {
    pick: current ? { ...pick, f: current } : null,
    undo: undo?.every(({ f }) => byId.has(f.maestroId))
      ? undo.map((entry) => ({ ...entry, f: byId.get(entry.f.maestroId) })) : null,
  };
}
// Undo for the last aim change: puts heading, tilt and target back as they were.
export function restoreAim(undo) {
  for (const { f, yaw, pitch, aim } of undo || []) {
    for (const [k, v] of [["yaw", yaw], ["pitch", pitch], ["aim", aim]]) {
      if (v === undefined) delete f.position[k];
      else f.position[k] = v;
    }
  }
}
// Aims a fixture, or its group, at a named target or a point. `mode` is "parallel" (one shared
// direction) or "point" (each fixture at the target). A null target clears the aim and keeps
// the current heading and tilt. Returns the undo record.
export function setAim(rig, f, target, { wholeGroup = false, mode = "parallel", point = null } = {}) {
  const members = aimMembers(rig, f, wholeGroup);
  const undo = members.map(snapshot);
  for (const g of members) {
    if (!target) {
      delete g.position.aim;
      continue;
    }
    g.position.aim = { target, ...(target === "custom" ? { point: point.map(round1) } : {}), scope: wholeGroup && f.group && mode === "parallel" ? "parallel" : "own", ...(g.group ? { group: g.group } : {}) };
  }
  for (const g of members) applyAim(rig, g);
  return undo;
}
// The mirror partner of a fixture across the room's centre line: the same kind of fixture at the
// mirrored position (within 0.75 m), or else the one whose name swaps Left/Right (Links/Rechts).
export function mirrorPartner(rig, f) {
  const room = roomOf(rig), cx = (room.left + room.right) / 2;
  const w = world(rig, f), want = [2 * cx - w.x, w.y, w.z];
  let best = null, bestDist = 0.75;
  for (const g of rig.fixtures) {
    if (g === f || g.kind !== f.kind || g.position.placed === false) continue;
    const p = world(rig, g), dist = Math.hypot(p.x - want[0], p.y - want[1], p.z - want[2]);
    if (dist < bestDist) [best, bestDist] = [g, dist];
  }
  if (best) return best;
  const swap = { left: "right", right: "left", links: "rechts", rechts: "links" };
  const name = (f.name || "").replace(/\b(left|right|links|rechts)\b/gi, (m) => {
    const t = swap[m.toLowerCase()];
    return m[0] === m[0].toUpperCase() ? t[0].toUpperCase() + t.slice(1) : t;
  });
  return name !== f.name ? rig.fixtures.find((g) => g !== f && g.name === name) || null : null;
}
const wrap180 = (a) => round1(((((a + 180) % 360) + 360) % 360) - 180);
// Copies the aim of a fixture (or of its group's members on the same side) to their mirror
// partners: targets swap left and right, own points and headings are mirrored. Returns
// { undo, count }.
export function mirrorAim(rig, f, { wholeGroup = false } = {}) {
  const room = roomOf(rig), cx = (room.left + room.right) / 2;
  const sideOf = (g) => Math.sign(world(rig, g).x - cx);
  const sources = aimMembers(rig, f, wholeGroup).filter((g) => g === f || sideOf(g) === sideOf(f));
  const pairs = sources.map((g) => [g, mirrorPartner(rig, g)]).filter(([, p]) => p && !sources.includes(p));
  const undo = pairs.map(([, p]) => snapshot(p));
  const swap = { audienceLeft: "audienceRight", audienceRight: "audienceLeft" };
  for (const [g, p] of pairs) {
    const aim = g.position.aim;
    if (aim) {
      p.position.aim = {
        ...aim,
        target: swap[aim.target] || aim.target,
        ...(aim.point ? { point: [round1(2 * cx - aim.point[0]), aim.point[1], aim.point[2]] } : {}),
        ...(p.group ? { group: p.group } : {}),
      };
      // A parallel group aim measures from the group's middle; a partner outside the group aims on its own.
      if (p.position.aim.scope === "parallel" && p.group !== aim.group) p.position.aim.scope = "own";
      applyAim(rig, p);
    } else {
      delete p.position.aim;
      p.position.yaw = wrap180(-(g.position.yaw ?? 0));
      p.position.pitch = g.position.pitch;
    }
  }
  return { undo, count: pairs.length };
}
// For picking: the world ray through a point of the 3D view (virtual screen coordinates).
export function pickRay(pose, x, y) {
  const forward = [Math.sin(pose.yaw) * Math.cos(pose.pitch), Math.cos(pose.yaw) * Math.cos(pose.pitch), Math.sin(pose.pitch)];
  const right = [-Math.cos(pose.yaw), Math.sin(pose.yaw), 0], up = cross(forward, right);
  const d = unit(plus(plus(forward, right, (x - 500) / 415), up, (280 - y) / 415));
  return { p: [...pose.eye], d };
}
// And the other way: where a world point appears in the 3D view, or null behind the viewer.
export function projectPoint(pose, q) {
  const forward = [Math.sin(pose.yaw) * Math.cos(pose.pitch), Math.cos(pose.yaw) * Math.cos(pose.pitch), Math.sin(pose.pitch)];
  const right = [-Math.cos(pose.yaw), Math.sin(pose.yaw), 0], up = cross(forward, right);
  const v = minus(q, pose.eye), z = dot(v, forward);
  return z > near ? [500 + (415 * dot(v, right)) / z, 280 - (415 * dot(v, up)) / z] : null;
}

// ---- Cinematic camera ----
// The shots it moves between: the dance floor and booth views plus wide, high, low and side shots
// of the same room, each aimed at the booth or the dance floor.
export function cinematicShots(rig) {
  const room = roomOf(rig);
  const midX = (room.left + room.right) / 2;
  const booth = rig.structures.find((s) => s.type === "booth") || { x: midX, y: room.back + 1.5 };
  const floor = rig.structures.find((s) => s.type === "floor") || { x: booth.x, y: booth.y + 4, depth: 2 };
  const look = (eye, at) => ({
    eye,
    yaw: Math.atan2(at[0] - eye[0], at[1] - eye[1]),
    pitch: Math.atan2(at[2] - eye[2], Math.hypot(at[0] - eye[0], at[1] - eye[1])),
  });
  const stage = [booth.x, booth.y, 1.3], dance = [floor.x, floor.y, 0.4];
  const sideY = (booth.y + floor.y) / 2;
  return [
    viewpoint(rig, "floor"),
    look([midX, room.front - 1, 2.7], stage), // wide, from the back of the room
    look([floor.x, floor.y + 1, Math.min(room.height - 0.4, 3.8)], [booth.x, booth.y + 1, 0.4]), // high over the floor
    look([floor.x + 1.2, floor.y - (floor.depth || 2) * 0.3, 0.45], [booth.x, booth.y, 2.3]), // low, up at the rig
    look([room.left + 0.8, sideY, 1.9], [room.right - 1, sideY, 1.1]), // side, from the left wall
    look([room.right - 0.8, floor.y, 2.2], [booth.x - 1, booth.y, 1]), // side, from the right
    viewpoint(rig, "booth"),
    look([room.left + 1, room.front - 1.5, 3.2], dance), // wide corner on the dance floor
  ];
}
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
// A pose between a and b at t (0–1), eased in and out; yaw turns the short way round.
export function blendPose(a, b, t) {
  const e = ease(Math.max(0, Math.min(1, t)));
  const turn = ((((b.yaw - a.yaw + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
  return {
    eye: a.eye.map((n, i) => n + (b.eye[i] - n) * e),
    yaw: a.yaw + turn * e,
    pitch: a.pitch + (b.pitch - a.pitch) * e,
  };
}
export const CINEMATIC_HOLD = 3;
// The move from shot k to shot k + 1 takes 6–12 s, varying from move to move.
export const cinematicMove = (k) => 6 + ((k * 5) % 7);
// Where the camera is `elapsed` seconds into step k: holding on shot k, then moving to the next.
// `over` is the time past the end of this step (positive when the next step has begun).
export function cinematicPose(shots, k, elapsed) {
  const n = shots.length, from = shots[k % n], to = shots[(k + 1) % n];
  const move = cinematicMove(k), span = CINEMATIC_HOLD + move;
  const pose = elapsed <= CINEMATIC_HOLD ? blendPose(from, from, 0) : blendPose(from, to, (elapsed - CINEMATIC_HOLD) / move);
  return { pose, span, over: elapsed - span };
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
const isLight = (q) => q.glow || q.radial || q.light || q.ray || q.dot;
function tracePath(c, verts) {
  c.beginPath();
  c.moveTo(verts[0][0], verts[0][1]);
  for (let k = 1; k < verts.length; k++) c.lineTo(verts[k][0], verts[k][1]);
  if (verts.length > 2) c.closePath();
}
// One queued item, into the picture (bloom false) or into the light buffer (bloom true).
function paintItem(c, q, bloom) {
  if (q.glow) {
    const { x, y, r, rgb, level, alpha = 1 } = q.glow;
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    const tone = "rgba(" + rgb.map(Math.round).join(",") + ",";
    g.addColorStop(0, "rgba(255,255,255," + Math.min(0.9, 0.35 + level * 0.55) * alpha + ")");
    g.addColorStop(0.18, tone + Math.min(0.85, 0.25 + level * 0.6) * alpha + ")");
    g.addColorStop(1, tone + "0)");
    c.globalCompositeOperation = "lighter";
    c.fillStyle = g;
    c.fillRect(x - r, y - r, r * 2, r * 2);
    c.globalCompositeOperation = "source-over";
    return;
  }
  if (q.ray) {
    // A laser beam: a thin additive line, wider in the bloom so it glows.
    c.globalCompositeOperation = "lighter";
    c.strokeStyle = q.ray.colour;
    c.lineWidth = bloom ? q.ray.width * 3 : q.ray.width;
    c.beginPath();
    c.moveTo(q.ray.a[0], q.ray.a[1]);
    c.lineTo(q.ray.b[0], q.ray.b[1]);
    c.stroke();
    c.globalCompositeOperation = "source-over";
    return;
  }
  if (q.dot) {
    // Where a laser beam lands: a sharp, bright dot.
    const { x, y, r, colour, hot } = q.dot;
    c.globalCompositeOperation = "lighter";
    c.fillStyle = bloom ? colour : hot;
    c.beginPath();
    c.arc(x, y, bloom ? r * 2.5 : r, 0, 2 * Math.PI);
    c.fill();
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
    const { centre, focus = [0, 0], angle, rx, ry, stops, gobo } = q.radial;
    c.save();
    c.globalCompositeOperation = "lighter";
    c.globalAlpha = weight;
    c.translate(centre[0], centre[1]);
    c.rotate(angle);
    c.scale(1, ry / rx);
    if (gobo) {
      // A gobo: its pattern, in the light's colour, laid into the footprint and turned with the wheel.
      c.clip();
      c.globalAlpha = weight * Math.min(1, gobo.alpha);
      c.rotate(gobo.angle);
      c.drawImage(goboTexture(gobo.pattern, gobo.rgb), -rx, -rx, rx * 2, rx * 2);
      c.restore();
      return;
    }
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
// The 2D views draw the haze beams of all fixtures into one half-resolution layer and blur it once,
// instead of a ctx.filter per beam (each a full blur on the GPU). Safari, which accepts but ignores
// ctx.filter, gets downscaled copies instead.
export function softLayer(ctx, blur, paint, mode = "screen") {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const w = Math.max(1, Math.ceil(W / 2)), h = Math.max(1, Math.ceil(H / 2));
  const buffer = surface("soft2d", w, h), b = buffer.getContext("2d");
  b.resetTransform();
  b.globalCompositeOperation = "source-over";
  b.globalAlpha = 1;
  b.clearRect(0, 0, w, h);
  const m = ctx.getTransform(), k = w / W;
  b.setTransform(m.a * k, m.b * k, m.c * k, m.d * k, m.e * k, m.f * k);
  paint(b);
  b.resetTransform();
  ctx.save();
  ctx.resetTransform();
  ctx.globalCompositeOperation = mode;
  if (canFilter()) {
    const soft = surface("soft2dBlur", w, h), x = soft.getContext("2d");
    x.clearRect(0, 0, w, h);
    x.filter = "blur(" + Math.max(1, blur * k).toFixed(1) + "px)";
    x.drawImage(buffer, 0, 0);
    x.filter = "none";
    ctx.drawImage(soft, 0, 0, W, H);
  } else {
    let source = buffer;
    for (const [step, alpha] of [[2, 0.4], [4, 0.35], [8, 0.25]]) {
      const c = surface("soft2dDown" + step, Math.max(1, Math.ceil(w / step)), Math.max(1, Math.ceil(h / step)));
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
function bloomPass(ctx, queue, smokeAmount, now) {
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
  applySmoke(b, w, h, smokeAmount, now);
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

export function draw3D(ctx, rig, pose, values, selected, showScenery, haze, show = false, walls = false, now = performance.now()) {
  // The room the light lands in: always the floor, and walls when they are switched on.
  const room = roomOf(rig);
  const planes = walls ? room.walls : [];
  const tops = platformTops(rig);
  const reachInRoom = (p) => {
    let far = 0;
    for (const x of [room.left, room.right]) for (const y of [room.back, room.front]) for (const z of [0, room.height])
      far = Math.max(far, Math.hypot(x - p[0], y - p[1], z - p[2]));
    return far + 1;
  };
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
  const [ex, ey, ez] = pose.eye;
  const camera = (p) => {
    const x = p[0] - ex, y = p[1] - ey, z = p[2] - ez;
    return [
      x * right[0] + y * right[1] + z * right[2],
      x * up[0] + y * up[1] + z * up[2],
      x * forward[0] + y * forward[1] + z * forward[2],
    ];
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
          { width: 1.12, air: 0.022, ground: 0.035, sharp: 0, bloom: 2.4 },
          { width: 0.86, air: 0.055, ground: 0.095, sharp: 0.35, bloom: 1.7, image: true },
          { width: 0.55, air: 0.038, ground: 0.115, sharp: 0.9, bloom: 0.9 },
          { width: 0.2, air: 0.05, ground: 0, sharp: 1, bloom: 0.6, core: true },
        ]
      : [{ width: 1, air: 0, ground: 0.226, sharp: 1, bloom: 1, image: true }];
  // A gobo projects one image: the layer marked `image` carries all the light that lands.
  const groundAll = layers.reduce((sum, l) => sum + l.ground, 0);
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
  function pool(patch, d, alpha, tint, plane = room.floor, layer = 0, gobo = null) {
    const verts = clip(patch.map(camera), (v) => v[2] - near).map(screen);
    if (verts.length < 3) return;
    let centre = null;
    const along = dot(d, plane.n);
    if (along < -1e-6) {
      const lens = pool.lens, t = side(lens, plane) / -along;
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
      radial: { centre: mid, focus, angle, rx, ry, stops: [[0, tint(alpha * 1.35)], [0.3, tint(alpha * 0.95)], [0.7, tint(alpha * 0.4)], [1, tint(0)]], gobo: gobo && { ...gobo, alpha: alpha * 2.2 * gobo.power } },
      layer,
      sharp: 1,
      bloom: 0.8,
      depth: plane === room.floor ? 0 : camera(plane.o)[2],
    });
  }
  // The glow of a lit lens, scaled with distance.
  function glowAt(point, rgb, level, size, alpha = 1) {
    const c = camera(point);
    if (c[2] <= near) return;
    const [x, y] = screen(c);
    queue.push({ glow: { x, y, r: Math.min(60, Math.max(4, (415 * size) / c[2])), rgb, level, alpha }, layer: 1, depth: c[2] - 0.05 });
  }
  // A clipped screen segment between two world points, or null when it is behind the viewer.
  function segment(a, b) {
    let p = camera(a), q = camera(b);
    if (p[2] < near && q[2] < near) return null;
    if (p[2] < near) p = plus(p, minus(q, p), (near - p[2]) / (q[2] - p[2]));
    if (q[2] < near) q = plus(q, minus(p, q), (near - q[2]) / (p[2] - q[2]));
    return { a: screen(p), b: screen(q), depth: (p[2] + q[2]) / 2 };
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
  // Walls: matt and near black in a dark room, so they show only the light that lands on them.
  // Seen from outside the room (walking out), a wall is left out rather than drawn from behind.
  for (const plane of planes) {
    if (side(pose.eye, plane) <= 0) continue;
    const { left: x0, right: x1, back: y0, front: y1, height: h } = room;
    const corners = {
      back: [[x0, y0, 0], [x1, y0, 0], [x1, y0, h], [x0, y0, h]],
      left: [[x0, y0, 0], [x0, y1, 0], [x0, y1, h], [x0, y0, h]],
      right: [[x1, y0, 0], [x1, y1, 0], [x1, y1, h], [x1, y0, h]],
      front: [[x0, y1, 0], [x1, y1, 0], [x1, y1, h], [x0, y1, h]],
    }[plane.name];
    poly(corners, "#151c20", "#26323a", -0.5);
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
    if (s.type === "stage" || s.type === "riser") {
      const baseZ = s.type === "riser" ? platformBase(rig, s) : 0;
      const colors = s.type === "riser" ? ["#2a241c", "#1c1814", "#4a4036"] : ["#1c2422", "#141a1c", "#2e3834"];
      box(x, y, baseZ, w, d, Math.max(0.05, z - baseZ), colors);
    } else if (s.type === "floor") {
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
    } else if (showScenery && s.type === "truss") {
      // Horizontal box truss: Ø 50 mm chords and Ø 20 mm lacing, same tubes as a tower.
      const frameEnds = trussFrame(s);
      const pipe = (a, b, radius) => {
        const span = minus(b, a), length = Math.hypot(...span);
        if (length < 1e-4) return;
        cyl(plus(a, span, 0.5), frame(unit(span)), length / 2, radius, [34, 40, 43], radius > 0.02 ? 8 : 6);
      };
      for (let i = 0; i < 4; i++) pipe(frameEnds.x0[i], frameEnds.x1[i], 0.025);
      for (const end of [frameEnds.x0, frameEnds.x1])
        for (let i = 0; i < 4; i++) pipe(end[i], end[(i + 1) % 4], 0.02);
      const atT = (corner, t) => [
        frameEnds.x0[corner][0] + (frameEnds.x1[corner][0] - frameEnds.x0[corner][0]) * t,
        frameEnds.x0[corner][1] + (frameEnds.x1[corner][1] - frameEnds.x0[corner][1]) * t,
        frameEnds.x0[corner][2],
      ];
      for (let face = 0; face < 4; face++) {
        const i = face, j = (face + 1) % 4;
        for (let k = 0; k < frameEnds.bays; k++) {
          const t0 = k / frameEnds.bays, t1 = (k + 1) / frameEnds.bays;
          pipe(atT(k % 2 ? j : i, t0), atT(k % 2 ? i : j, t1), 0.01);
        }
      }
    }
  }
  let result = "";
  rig.fixtures.forEach((f, i) => {
    if (f.position.placed === false) return;
    const w = world(rig, f),
      state = photometry(f, values(f, i), now),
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
          ? "Beam centre · X " +
            hit[0].toFixed(2) +
            " m · Y " +
            hit[1].toFixed(2) +
            " m · Z " +
            hit[2].toFixed(2) +
            " m"
          : "Beam centre above or parallel to the floor";
    const fx = lensEffect(f, { ...state, spread }, now);
    // A gobo masks the light that lands and breaks the beam up into shafts in the haze.
    const gobo = state.gobo && { ...state.gobo, rgb: light.hue, power: light.power };
    if (active && beam) {
      pool.lens = p;
      const cone = (d, spread, strength) => {
      const u = unit(cross(d, Math.abs(d[2]) > 0.95 ? [1, 0, 0] : [0, 0, 1]));
      const v = cross(d, u);
      const slope = Math.tan((spread * rad) / 2);
      // With walls, the light need not reach past the room's far corner.
      const length = Math.min(25, extent * 1.25, planes.length ? reachInRoom(p) : Infinity);
      // Light in haze: a narrow beam packs its output into a thin, bright shaft.
      const scatter = Math.min(4, (15 / spread) ** 0.85) * 1.8;
      const depth = camera(plus(p, d, Math.min(length, 3)))[2];
      // The visible throw: to the floor, or the full length for a beam that never lands.
      const exit = rayExit(p, d, room, planes.length > 0, tops);
      const throw_ = exit ? Math.min(length, exit.t * 1.15) : length;

      // The floor cuts each cone at a different angle. Overlapping silhouettes, softened by
      // the bloom, give both the scattered light and the footprint a soft falloff.
      for (const { width: baseWidth, air, ground: layerGround, sharp, bloom, core, image } of layers) {
        const ground = gobo ? (image ? groundAll : 0) : layerGround;
        const width = core ? baseWidth : 1 + (baseWidth - 1) * haze.feather;
        const colour = core ? coreTint : tint;
        const ends = ring.map(([a, b]) =>
          plus(
            p,
            plus(plus(d, u, a * slope * width), v, b * slope * width),
            length,
          ),
        );
        const throughAir = [];
        // Light in the air stops at the floor and at the walls it reaches.
        const cut = planes.filter((plane) => ends.some((e) => side(e, plane) < 0));
        const inRoom = (face) => cut.reduce((f, plane) => clip(f, (q) => side(q, plane)), clip(face, (q) => q[2]));
        const project = (face) => clip(inRoom(face).map(camera), (q) => q[2] - near);
        if (air) {
          // The silhouette in the air is softened by the bloom, so every other rim point is enough
          // (half the clipping and hull work); floor and wall pools keep the full rim.
          const rim = ends.filter((_, j) => j % 2 === 0);
          for (let j = 0; j < rim.length; j++) throughAir.push(...project([p, rim[j], rim[(j + 1) % rim.length]]));
          throughAir.push(...project(rim));
        }
        if (throughAir.length >= 3) {
          const verts = convexHull(throughAir.map(screen));
          const first = camera(p), last = camera(plus(p, d, throw_));
          const glow = air * scatter * haze.strength * strength * (gobo ? 0.6 : 1);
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
        // The same light in a narrower beam makes a smaller, brighter pool.
        const focus = Math.max(0.6, Math.min(2.4, (22 / spread) ** 0.6));
        let patch = section(p, ends, room.floor);
        for (const axis of [0, 1])
          for (const sign of [-1, 1])
            patch = clip(patch, (q) => extent - sign * q[axis]);
        for (const plane of cut) patch = clip(patch, (q) => side(q, plane));
        if (patch.length >= 3) pool(patch, d, ground * strength * focus, tint, room.floor, 0, gobo);
        // The same footprint on a stage or riser top, drawn after the deck so the spot is visible.
        for (const top of tops) {
          const plane = { name: top.type, o: [(top.x0 + top.x1) / 2, (top.y0 + top.y1) / 2, top.z], n: [0, 0, 1] };
          let on = section(p, ends, plane);
          on = clip(on, (q) => q[0] - top.x0);
          on = clip(on, (q) => top.x1 - q[0]);
          on = clip(on, (q) => q[1] - top.y0);
          on = clip(on, (q) => top.y1 - q[1]);
          if (on.length >= 3) pool(on, d, ground * strength * focus, tint, plane, 2, gobo);
        }
        // On a wall the same light lands where the beam reaches it, inside the wall's own edges.
        for (const plane of cut) {
          let onIt = clip(clip(section(p, ends, plane), (q) => q[2]), (q) => room.height - q[2]);
          onIt = clip(onIt, (q) => room.front - q[1]);
          for (const other of cut) if (other !== plane) onIt = clip(onIt, (q) => side(q, other));
          if (onIt.length >= 3) pool(onIt, d, ground * strength * focus, tint, plane, -0.4, gobo);
        }
      }
      // Through a gobo the haze shows shafts: thin lines from the lens to where the pattern lets
      // light through, turning with the wheel.
      if (gobo && haze.strength > 0) {
        const far = Math.min(throw_ / 1.15, length);
        const r = slope * far * 0.85;
        const c0 = camera(p);
        for (const [gx, gy] of goboShafts(gobo.pattern)) {
          const a = Math.cos(gobo.angle) * gx - Math.sin(gobo.angle) * gy, b = Math.sin(gobo.angle) * gx + Math.cos(gobo.angle) * gy;
          const end = plus(plus(plus(p, d, far), u, a * r), v, b * r);
          const seg = segment(p, end);
          if (!seg) continue;
          let colour = tint(0.12 * scatter * haze.strength * strength);
          if (c0[2] >= near) {
            colour = ctx.createLinearGradient(seg.a[0], seg.a[1], seg.b[0], seg.b[1]);
            colour.addColorStop(0, tint(0.2 * scatter * haze.strength * strength));
            colour.addColorStop(1, tint(0.02 * haze.strength * strength));
          }
          queue.push({ ray: { a: seg.a, b: seg.b, colour, width: 1.1 }, layer: 1, depth: seg.depth });
        }
      }
      // Floor sheen in a dark room: the first metre of the beam, mirrored in a glossy floor.
      if (show && haze.strength > 0 && p[2] > 0.05) {
        const mirror = (q) => [q[0], q[1], -q[2]];
        const reach = Math.min(1, p[2] / Math.max(0.2, -d[2]));
        const rim = ring.map(([a, b]) => mirror(plus(p, plus(plus(d, u, a * slope * 0.86), v, b * slope * 0.86), reach)));
        const lens = mirror(p);
        const below = (face) => clip(clip(face, (q) => -q[2]).map(camera), (q) => q[2] - near);
        const pts = [];
        for (let j = 0; j < rim.length; j++) pts.push(...below([lens, rim[j], rim[(j + 1) % rim.length]]));
        const first = camera(lens), last = camera(mirror(plus(p, d, reach)));
        if (pts.length >= 3 && first[2] >= near && last[2] >= near) {
          const [x, y] = screen(first), [tx, ty] = screen(last);
          const glow = 0.055 * scatter * haze.strength * strength * 0.13;
          const fill = ctx.createLinearGradient(x, y, tx, ty);
          fill.addColorStop(0, tint(glow * 2.6));
          fill.addColorStop(1, tint(0));
          queue.push({ verts: convexHull(pts.map(screen)), fill, depth: first[2], layer: 0, light: "lighter", sharp: 1, bloom: 0.5 });
        }
      }
          };
      if (fx.split) {
        // The three lenses each throw a beam at the zoom angle, fanned out and turning around the axis.
        const u0 = unit(cross(d, Math.abs(d[2]) > 0.95 ? [1, 0, 0] : [0, 0, 1]));
        const v0 = cross(d, u0);
        for (const angle of prismFacets(fx.facets, fx.spin))
          cone(unit(plus(plus(d, u0, Math.cos(angle) * fx.split), v0, Math.sin(angle) * fx.split)), spread * fx.width, fx.strength);
      } else cone(d, spread, 1);
    }
    // Instrument housings stay visible when channels are dark.
    // A free-standing laser sits on its own tripod stand.
    if (showScenery && f.kind === "laser" && !f.position.mount && p[2] >= 0.6)
      tripod({ x: p[0], y: p[1], z: p[2] - 0.07, width: 0.3, depth: 0.3 });
    housing(f, p, d, active ? (x) => "rgba(" + light.hue.join(",") + "," + Math.min(1, x * (0.35 + 0.65 * light.power)) + ")" : null, fx.spin);
    if (active && beam) {
      const lensGlow = plus(p, d, 0.06), size = f.kind === "flood" ? 0.22 : 0.16;
      glowAt(lensGlow, light.hue, light.power, size);
      // Its reflection in the floor (Show mode).
      if (show && lensGlow[2] > 0) glowAt([lensGlow[0], lensGlow[1], -lensGlow[2]], light.hue, light.power, size, 0.13);
    }
    // A laser: a fan of thin beams through the haze, each ending in a sharp dot where it lands.
    if (active && f.kind === "laser" && state.laser) {
      const aim = laserAim(rig, f, state);
      const flat = Math.hypot(aim[0], aim[1]) > 1e-6 ? unit([aim[0], aim[1], 0]) : [0, 1, 0];
      const lens = plus(p, flat, 0.17);
      const reach = Math.min(25, extent * 1.25);
      const air = Math.min(1, light.power * (0.15 + 0.55 * Math.min(1.6, haze.strength)));
      const fade = (a) => "rgba(" + light.hue.join(",") + "," + a.toFixed(3) + ")";
      const beamColour = fade(air);
      const spot = "rgba(" + light.hue.join(",") + "," + Math.min(1, light.power * 0.8).toFixed(3) + ")";
      const white = "rgba(" + hot + "," + Math.min(1, 0.4 + light.power).toFixed(3) + ")";
      const { count, width, roll } = state.laser;
      for (const ray of laserFan(aim, count, width, roll)) {
        const exit = rayExit(lens, ray, room, planes.length > 0, tops);
        const seg = segment(lens, exit ? exit.point : plus(lens, ray, reach));
        if (seg && air > 0.01) {
          // Bright at the lens; a beam that lands nowhere fades out in the haze.
          let colour = beamColour;
          if (camera(lens)[2] >= near) {
            colour = ctx.createLinearGradient(seg.a[0], seg.a[1], seg.b[0], seg.b[1]);
            colour.addColorStop(0, beamColour);
            colour.addColorStop(1, exit ? fade(air * 0.45) : fade(0));
          }
          queue.push({ ray: { a: seg.a, b: seg.b, colour, width: 0.55 }, layer: 1, depth: seg.depth });
        }
        if (!exit) continue;
        const c = camera(exit.point);
        if (c[2] <= near) continue;
        const [x, y] = screen(c);
        queue.push({ dot: { x, y, r: Math.max(0.6, Math.min(2.4, 7 / c[2])), colour: spot, hot: white }, layer: exit.plane.name === "floor" ? 0 : exit.plane.name === "stage" || exit.plane.name === "riser" ? 2 : -0.4, depth: c[2] });
      }
    }
    const c = camera(p);
    if (c[2] > near) {
      const [x, y] = screen(c);
      pick.push({ x, y, i, depth: c[2] });
    }
  });
  queue.sort((a, b) => a.layer - b.layer || b.depth - a.depth);
  for (const q of queue) paintItem(ctx, q, false);
  // Moving haze: how much the smoke texture thins the light, with the Preview haze setting.
  bloomPass(ctx, queue, haze.strength > 0 ? Math.min(0.9, 0.35 + 0.35 * haze.strength) : 0, now);
  return { hits: pick.sort((a, b) => b.depth - a.depth), result };
}
