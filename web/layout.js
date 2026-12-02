// World coordinates in metres. Mounted fixture offsets are relative to the support top.
import { hangOffset, trussBox, trussFrame } from "./truss.js";
import { platformBase } from "./platform.js";

export const types = {
  booth: "DJ booth",
  bar: "Stand with lighting bar",
  totem: "Truss tower",
  truss: "Truss",
  stage: "Stage",
  riser: "Drum riser",
  floor: "Dance floor",
};
const bounded = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;

export function prepareLayout(rig) {
  if (rig.structures === undefined) rig.structures = [];
  if (!Array.isArray(rig.structures) || rig.structures.length > 100)
    throw Error("Invalid list of stage items.");
  const ids = new Set();
  for (const s of rig.structures) {
    if (
      !s ||
      !Object.hasOwn(types, s.type) ||
      typeof s.id !== "string" ||
      !s.id ||
      ids.has(s.id) ||
      typeof s.name !== "string" ||
      !bounded(s.x, -100, 100) ||
      !bounded(s.y, -100, 100) ||
      !bounded(s.z, 0, 30) ||
      !bounded(s.width, 0.1, 100) ||
      !bounded(s.depth, 0.1, 100)
    )
      throw Error(
        "Invalid position, size or ID for a stage item.",
      );
    ids.add(s.id);
  }
  for (const f of rig.fixtures) {
    if (f.position === undefined) {
      if (![f.x, f.y].every((n) => bounded(n, 0, 1)))
        throw Error("Position missing for " + f.name);
      f.position = {
        x: Math.round((f.x - 0.5) * 1600) / 100,
        y: Math.round(f.y * 800) / 100,
        z: 1,
      };
    }
    const p = f.position;
    if (
      !p ||
      !bounded(p.x, -100, 100) ||
      !bounded(p.y, -100, 100) ||
      !bounded(p.z, p.mount ? -30 : 0, 30) ||
      (p.mount &&
        !rig.structures.some((s) => s.id === p.mount && s.type !== "floor")) ||
      (p.yaw !== undefined && !bounded(p.yaw, -180, 180)) ||
      (p.orientation !== undefined && !["upright", "side"].includes(p.orientation)) ||
      (p.placed !== undefined && typeof p.placed !== "boolean") ||
      world(rig, f).z < 0
    )
      throw Error("Check the position of " + f.name);
  }
  if (rig.groups === undefined) rig.groups = [];
  const groupIds = new Set();
  if (!Array.isArray(rig.groups))
    throw Error("Invalid list of fixture groups.");
  for (const g of rig.groups) {
    if (
      !g ||
      typeof g.id !== "string" ||
      !g.id ||
      typeof g.name !== "string" ||
      !g.name.trim() ||
      groupIds.has(g.id)
    )
      throw Error("Invalid fixture group.");
    groupIds.add(g.id);
  }
  for (const f of rig.fixtures) {
    const p = f.position;
    if (f.group && !groupIds.has(f.group))
      throw Error("Unknown group for " + f.name);
    for (const [key, lo, hi] of [
      ["pitch", -180, 180],
      ["spread", 1, 120],
      ["panTravel", -720, 720],
      ["tiltTravel", -540, 540],
    ]) {
      if (p[key] !== undefined && !bounded(p[key], lo, hi))
        throw Error("Invalid beam settings for " + f.name);
    }
    if (p.mount) {
      const absolute = world(rig, f);
      delete p.mount;
      Object.assign(p, absolute);
    }
  }
  return rig;
}

// Load a saved layout without grabbing fixtures that were never hung.
// prepareLayout stores a mounted fixture as world coordinates. Only fixtures that
// were actually mounted are put back on their support; a measured position stays.
export function reopenLayout(data) {
  const mounts = (data.fixtures || []).map((f) => f?.position?.mount || null);
  const rig = prepareLayout(data);
  rig.fixtures.forEach((f, i) => {
    if (mounts[i]) settleOnStand(rig, f);
  });
  return rig;
}

// Keep the previous draft when the edited layout would be rejected on the next open.
export function commitLayout(previous, next) {
  try {
    prepareLayout(structuredClone(next));
    return next;
  } catch {
    return previous;
  }
}

// Drop a mount before its support is deleted, at the fixture's current place on stage.
export function releaseMounted(rig, structure) {
  const round = (n) => Math.round(n * 100) / 100;
  for (const f of rig.fixtures || []) {
    if (f.position?.mount !== structure?.id) continue;
    const w = world(rig, f);
    delete f.position.mount;
    f.position.x = round(w.x);
    f.position.y = round(w.y);
    f.position.z = round(Math.max(0, w.z));
  }
}

// World height under a truss at this plan position, or null when the point is not along a span.
// A flood's own default is floor height, so a drop on the span has to take this height to hang.
export function trussDropZ(rig, x, y) {
  const s = (rig.structures || []).find((item) => {
    if (item.type !== "truss") return false;
    const box = trussBox(item);
    return Math.abs(y - item.y) <= 0.35 && Math.abs(x - item.x) <= box.length / 2 + 0.15;
  });
  return s ? Math.round((s.z + hangOffset(s)) * 100) / 100 : null;
}
// The heading (yaw, degrees; 0 faces the audience, positive turns towards +X) that turns a
// fixture towards the middle of the dance floor, as you would aim PARs on a side stand inwards.
export function headingToFloor(rig, f) {
  const floor = rig.structures.find((s) => s.type === "floor");
  const to = floor ? { x: floor.x, y: floor.y } : { x: 0, y: 4 };
  const p = world(rig, f);
  if (Math.hypot(to.x - p.x, to.y - p.y) < 0.2) return 0;
  return Math.round((Math.atan2(to.x - p.x, to.y - p.y) * 180) / Math.PI);
}
// +1 for fixtures left of the dance floor's middle, -1 right of it: turning "inwards" mirrors per side.
export function inwardSign(rig, f) {
  const floor = rig.structures.find((s) => s.type === "floor");
  return world(rig, f).x <= (floor ? floor.x : 0) ? 1 : -1;
}
export function wrapHeading(deg) {
  const d = ((((deg + 180) % 360) + 360) % 360) - 180;
  return Math.round(d * 10) / 10;
}
// A laser's downward tilt in degrees (negative is up): set per fixture, or by default over the
// audience, so the fan passes LASER_CLEARANCE metres above the middle of the dance floor and
// keeps rising beyond it. Limited to 15° up and 5° down. A laser on its own tripod stands
// LASER_HEIGHT metres high (its lens) unless placed otherwise.
export const LASER_CLEARANCE = 2.6;
export const LASER_HEIGHT = 2.2;
export function laserPitch(rig, f) {
  if (Number.isFinite(f.position.pitch)) return f.position.pitch;
  const w = world(rig, f);
  const floor = rig.structures.find((s) => s.type === "floor");
  const a = ((f.position.yaw ?? 0) * Math.PI) / 180;
  const ahead = floor ? (floor.x - w.x) * Math.sin(a) + (floor.y - w.y) * Math.cos(a) : 6;
  const angle = (Math.atan2(w.z - LASER_CLEARANCE, Math.max(1, ahead)) * 180) / Math.PI;
  return Math.round(Math.max(-15, Math.min(5, angle)) * 10) / 10;
}
// A rig file can move a fixture past the layout saved in the browser: give its position a higher
// "revision" (1, 2, ...). The saved layout then takes the file's position once, for that fixture
// only, and keeps everything else. Matched by Maestro ID, else a unique name, else a unique
// address. Returns the fixtures that changed.
export function applyFileRevisions(target, file) {
  const changed = [];
  // An unbound rig may seed a new Stage. Once a Stage has its own saved layout,
  // only a file exported for that same Stage can revise it.
  const savedStage = target.source;
  const fileStage = file?.source;
  if (savedStage || fileStage) {
    if (!savedStage || !fileStage || savedStage.type !== fileStage.type) return changed;
    const same = savedStage.id || fileStage.id
      ? savedStage.id === fileStage.id
      : savedStage.name && savedStage.name === fileStage.name;
    if (!same) return changed;
  }
  for (const src of file?.fixtures || []) {
    const rev = src.position?.revision;
    if (!Number.isInteger(rev) || rev < 1) continue;
    const pick = (match) => {
      const hits = target.fixtures.filter(match);
      return hits.length === 1 ? hits[0] : null;
    };
    const f = (src.maestroId && pick((g) => g.maestroId === src.maestroId)) || pick((g) => g.name === src.name) ||
      pick((g) => g.kind === src.kind && g.address === src.address);
    if (!f || (f.position.revision ?? 0) >= rev) continue;
    f.position = structuredClone(src.position);
    changed.push(f);
  }
  return changed;
}
export function world(rig, f) {
  const p = f.position;
  const s = p.mount && rig.structures.find((s) => s.id === p.mount);
  return s ? { x: s.x + p.x, y: s.y + p.y, z: s.z + p.z } : p;
}
export function camera(rig, top) {
  let xmin = -4,
    xmax = 4,
    ymin = -2,
    ymax = 5,
    zmax = 1;
  function include(x, y, z) {
    xmin = Math.min(xmin, x);
    xmax = Math.max(xmax, x);
    ymin = Math.min(ymin, y);
    ymax = Math.max(ymax, y);
    zmax = Math.max(zmax, z);
  }
  for (const s of rig.structures) {
    include(s.x - s.width / 2, s.y - s.depth / 2, s.z);
    include(s.x + s.width / 2, s.y + s.depth / 2, s.z);
  }
  for (const f of rig.fixtures)
    if (f.position.placed !== false) {
      const p = world(rig, f);
      include(p.x, p.y, p.z);
    }
  // Floor plan looks straight down. Front looks from the audience: full height, a shallow floor.
  const depth = top ? 1 : 0.2,
    elevation = top ? 0 : 1;
  const scale = Math.min(
    850 / (xmax - xmin + 1),
    412 / ((ymax - ymin + 1) * depth + zmax * elevation),
  );
  const ox = 500 - (scale * (xmax + xmin)) / 2;
  const oy = 276 - (scale * ((ymin + ymax) * depth - zmax * elevation)) / 2;
  return {
    scale,
    depth,
    xmin,
    xmax,
    ymin,
    ymax,
    point: (x, y, z = 0) => [
      ox + x * scale,
      oy + (depth * y - elevation * z) * scale,
    ],
    // The floor point under a screen point; only exact in Floor plan, which looks straight down.
    floor: top ? (sx, sy) => [(sx - ox) / scale, (sy - oy) / (depth * scale)] : null,
  };
}
function path(ctx, points, fill, stroke, close = true) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const pt of points.slice(1)) ctx.lineTo(...pt);
  if (close) ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}
export function drawGrid(ctx, cam) {
  const { xmin, xmax, ymin, ymax, point } = cam,
    step = cam.scale < 12 ? 5 : 1;
  ctx.lineWidth = 0.65;
  const left = Math.floor(xmin / step) * step - 2 * step,
    right = Math.ceil(xmax / step) * step + 2 * step;
  const back = Math.floor(ymin / step) * step - 2 * step,
    front = Math.ceil(ymax / step) * step + 2 * step;
  for (let x = left; x <= right; x += step)
    path(ctx, [point(x, back), point(x, front)], null, "#1f292c", false);
  for (let y = back; y <= front; y += step)
    path(ctx, [point(left, y), point(right, y)], null, "#1f292c", false);
}
// A lighting stand in the style of a König & Meyer tripod: three black legs pivoting on a collar,
// braces to a lower collar, a thick lower tube with a thinner extension and clamp knob, and a T-bar.
// Offsets are relative to the stand; y points towards the audience, one leg points back.
export const TOTEM_PLATE = 0.45; // floor plate, metres square
export function standGeometry(s) {
  const h = s.z;
  const collar = Math.min(0.72, Math.max(0.3, 0.27 * h));
  const reach = Math.min(0.72, Math.max(0.42, 0.25 * h));
  const legs = [-90, 30, 150].map((a) => [Math.cos((a * Math.PI) / 180) * reach, Math.sin((a * Math.PI) / 180) * reach]);
  return {
    legs,
    collar,
    brace: collar * 0.42,
    base: collar * 0.3,
    joint: collar + (h - collar) * 0.42,
    top: h,
    half: s.width / 2,
  };
}
// What stands on a DJ booth, in metres relative to the booth top: two media players and a
// four-channel mixer with the footprint of a Denon DJ SC6000 (35 × 45 cm) and an Allen & Heath
// Xone:96 (32 × 44 cm), and two monitor speakers on desk stands, turned towards the DJ.
// The DJ stands behind the booth (−Y); everything scales down on a small booth.
export function boothGear(s) {
  const k = Math.min(1, (s.width - 0.1) / 1.08, (s.depth - 0.04) / 0.5);
  if (k < 0.35) return [];
  const y = -s.depth / 2 + 0.04 + 0.225 * k;
  const player = (x) => ({ type: "player", x, y, w: 0.35 * k, d: 0.45 * k, h: 0.075 * k });
  const items = [player(-0.365 * k), { type: "mixer", x: 0, y, w: 0.32 * k, d: 0.44 * k, h: 0.1 * k }, player(0.365 * k)];
  const mx = Math.min(s.width / 2 - 0.1 * k, Math.max(0.66 * k, s.width / 2 - 0.2));
  const dj = [0, -s.depth / 2 - 0.55];
  for (const side of [-1, 1]) {
    const x = side * mx, my = y + 0.06 * k;
    const heading = (Math.atan2(dj[0] - x, dj[1] - my) * 180) / Math.PI;
    items.push({ type: "monitor", x, y: my, w: 0.17 * k, d: 0.22 * k, h: 0.28 * k, stand: 0.1 * k, heading });
  }
  return items;
}
export function drawStructure(ctx, cam, s, active, top, rig) {
  const at = (dx, dy, z = 0) => cam.point(s.x + dx, s.y + dy, z);
  const w = s.width / 2,
    d = s.depth / 2;
  const rect = (z) => [at(-w, -d, z), at(w, -d, z), at(w, d, z), at(-w, d, z)];
  const line = (a, b) =>
    path(ctx, [a, b], null, active ? "#dcf4a9" : "#899b98", false);
  const ink = active ? "#c8ef87" : "#647a78";
  // Stands and truss are black metal: dark tubes with a light rim, so they read on the dark stage.
  const rim = active ? "#dcf4a9" : "#7f908f";
  const tube = (a, b, width, core = "#1a2124") => {
    ctx.lineCap = "round";
    ctx.lineWidth = width + 1.6;
    path(ctx, [a, b], null, rim, false);
    ctx.lineWidth = width;
    path(ctx, [a, b], null, core, false);
  };
  // A flat plate: its top face, and its front edge so it shows in the front view too.
  const plate = (z, a, b, thick, fill) => {
    ctx.lineWidth = 1;
    path(ctx, [at(-a, -b, z + thick), at(a, -b, z + thick), at(a, b, z + thick), at(-a, b, z + thick)], fill, rim);
    path(ctx, [at(-a, b, z), at(a, b, z), at(a, b, z + thick), at(-a, b, z + thick)], fill, rim);
  };
  // DJ gear on the booth: top faces for the floor plan, audience-side faces for the front view.
  const drawBoothGear = (s) => {
    const gearRim = active ? "#dcf4a9" : "#8b9c9b";
    const quad = (x, y, w, d, a) => {
      const c = Math.cos(a), n = Math.sin(a);
      return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [x + (u * w * c + v * d * n) / 2, y + (-u * w * n + v * d * c) / 2]);
    };
    // The audience-side face is the back of the gear; the top face is what the DJ sees.
    const block = (x, y, w, d, z0, h, fill, a = 0, back = fill) => {
      const q = quad(x, y, w, d, a);
      const xs = q.map((p) => p[0]), front = Math.max(...q.map((p) => p[1]));
      ctx.lineWidth = 1;
      path(ctx, [at(Math.min(...xs), front, z0), at(Math.max(...xs), front, z0), at(Math.max(...xs), front, z0 + h), at(Math.min(...xs), front, z0 + h)], back, gearRim);
      path(ctx, q.map(([px, py]) => at(px, py, z0 + h)), fill, gearRim);
    };
    const dot = (x, y, z, r, fill) => {
      const [cx, cy] = at(x, y, z);
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(0.6, r * cam.scale), 0, 2 * Math.PI);
      ctx.fillStyle = fill;
      ctx.fill();
    };
    for (const g of boothGear(s)) {
      const z = s.z;
      if (g.type === "player") {
        block(g.x, g.y, g.w, g.d, z, g.h, "#151b1e");
        // Screen at the back, tilted up towards the DJ.
        block(g.x, g.y + g.d * 0.36, g.w * 0.78, g.d * 0.12, z + g.h, g.h * 2, "#21323a", 0, "#1b2023");
        dot(g.x, g.y - g.d * 0.12, z + g.h, g.w * 0.31, "#2a3337");
        dot(g.x, g.y - g.d * 0.12, z + g.h, g.w * 0.1, "#55666b");
      } else if (g.type === "mixer") {
        block(g.x, g.y, g.w, g.d, z, g.h, "#1b2225");
        for (let c = 0; c < 4; c++)
          for (let r = 0; r < 5; r++) dot(g.x + (c - 1.5) * g.w * 0.2, g.y + g.d * (0.32 - r * 0.1), z + g.h, 0.009, "#9aa8aa");
        for (let c = 0; c < 4; c++) dot(g.x + (c - 1.5) * g.w * 0.2, g.y - g.d * 0.3, z + g.h, 0.012, "#d7dcdc");
      } else {
        const a = ((g.heading - 180) * Math.PI) / 180;
        block(g.x, g.y, g.w * 0.8, g.d * 0.8, z, g.stand, "#1a2124", a);
        block(g.x, g.y, g.w, g.d, z + g.stand, g.h, "#20282b", a);
      }
    }
  };
  ctx.lineWidth = 1.6;
  if (s.type === "floor") {
    path(ctx, rect(0), "rgba(106,147,143,.05)", ink);
  } else if (s.type === "stage" || s.type === "riser") {
    const baseZ = s.type === "riser" ? platformBase(rig, s) : 0;
    const skirt = s.type === "riser" ? "#241e18" : "#161c1e";
    const deck = s.type === "riser" ? "#4a4036" : "#2c3532";
    path(ctx, [at(-w, d, baseZ), at(w, d, baseZ), at(w, d, s.z), at(-w, d, s.z)], skirt, ink);
    path(ctx, rect(s.z), deck, ink);
  } else if (s.type === "booth") {
    path(
      ctx,
      [at(-w, d), at(w, d), at(w, d, s.z), at(-w, d, s.z)],
      "#1f282c",
      ink,
    );
    path(ctx, rect(s.z), "#273136", ink);
    drawBoothGear(s);
  } else if (s.type === "bar") {
    const g = standGeometry(s);
    for (const [lx, ly] of g.legs) {
      tube(at(0, 0, g.collar), at(lx, ly), 2.2);
      tube(at(lx * 0.55, ly * 0.55, g.collar * 0.45), at(0, 0, g.brace), 1.1);
      ctx.fillStyle = rim;
      ctx.beginPath();
      ctx.arc(...at(lx, ly), 2.2, 0, 2 * Math.PI);
      ctx.fill();
    }
    tube(at(0, 0, g.base), at(0, 0, g.joint), 3.6);
    tube(at(0, 0, g.joint), at(0, 0, g.top), 2.3);
    for (const [z, size] of [[g.collar, 3.4], [g.brace, 2.6], [g.joint, 3]]) {
      const [cx, cy] = at(0, 0, z);
      ctx.fillStyle = "#1a2124";
      ctx.strokeStyle = rim;
      ctx.lineWidth = 1;
      ctx.fillRect(cx - size, cy - size * 0.7, size * 2, size * 1.4);
      ctx.strokeRect(cx - size, cy - size * 0.7, size * 2, size * 1.4);
    }
    const [kx, ky] = at(0, 0, g.joint);
    ctx.fillStyle = rim;
    ctx.fillRect(kx + 3, ky - 1.5, 4, 3); // clamp knob
    tube(at(-g.half, 0, g.top), at(g.half, 0, g.top), 3);
    tube(at(0, 0, g.top - 0.12), at(0, 0, g.top), 4.2); // T-bar sleeve
    ctx.lineCap = "butt";
  } else if (s.type === "truss") {
    const frame = trussFrame(s);
    const chord = Math.max(2.4, 0.05 * cam.scale - 1.6);
    const lace = Math.max(1.1, 0.02 * cam.scale - 1.6);
    const span = (a, b, width) => tube(at(a[0] - s.x, a[1] - s.y, a[2]), at(b[0] - s.x, b[1] - s.y, b[2]), width);
    if (top) {
      // Plan: the two long chords and a zig-zag between them.
      span(frame.x0[0], frame.x1[0], chord);
      span(frame.x0[3], frame.x1[3], chord);
      const yBack = frame.x0[0][1], yFront = frame.x0[3][1];
      const xAt = (t) => frame.x0[0][0] + (frame.x1[0][0] - frame.x0[0][0]) * t;
      for (let k = 0; k < frame.bays; k++) {
        const t0 = k / frame.bays, t1 = (k + 1) / frame.bays;
        span([xAt(t0), k % 2 ? yFront : yBack, 0], [xAt(t1), k % 2 ? yBack : yFront, 0], lace);
      }
    } else {
      // Audience face: top and bottom chords with lacing.
      span(frame.x0[3], frame.x1[3], chord);
      span(frame.x0[2], frame.x1[2], chord);
      span(frame.x0[3], frame.x0[2], chord);
      span(frame.x1[3], frame.x1[2], chord);
      for (let k = 0; k < frame.bays; k++) {
        const t0 = k / frame.bays, t1 = (k + 1) / frame.bays;
        const atT = (corner, t) => [
          frame.x0[corner][0] + (frame.x1[corner][0] - frame.x0[corner][0]) * t,
          frame.x0[corner][1],
          frame.x0[corner][2],
        ];
        span(atT(k % 2 ? 2 : 3, t0), atT(k % 2 ? 3 : 2, t1), lace);
      }
    }
    ctx.lineCap = "butt";
  } else {
    // Truss tower: a black 45 × 45 cm floor plate, a square truss with thick chords and
    // lacing on the front and back faces, and a top plate the size of the truss.
    const half = TOTEM_PLATE / 2;
    plate(0, Math.max(half, w), Math.max(half, d), 0.03, "#0f1416");
    // Tubes at real size: Ø 50 mm chords, Ø 20 mm lacing, set in from the truss edge.
    const chord = Math.max(2.4, 0.05 * cam.scale - 1.6), lacing = Math.max(1.1, 0.02 * cam.scale - 1.6);
    const cw = Math.max(0.01, w - 0.025);
    const sections = Math.max(1, Math.min(14, Math.round(s.z / Math.max(0.25, s.width))));
    for (const face of [-d, d]) {
      const core = face < 0 ? "#252e31" : "#1a2124";
      for (let j = 0; j < sections; j++)
        tube(
          at(j % 2 ? cw : -cw, face, 0.03 + ((s.z - 0.06) * j) / sections),
          at(j % 2 ? -cw : cw, face, 0.03 + ((s.z - 0.06) * (j + 1)) / sections),
          lacing,
          core,
        );
      for (const side of [-1, 1]) tube(at(side * cw, face, 0.03), at(side * cw, face, s.z - 0.03), chord, core);
    }
    plate(s.z - 0.03, w, d, 0.03, "#1a2124");
    ctx.lineCap = "butt";
  }
  const [x, base] = at(0, d);
  const y =
    s.type === "bar" || s.type === "truss" || s.type === "stage" || s.type === "riser"
      ? at(0, 0, s.z)[1] - 18
      : s.type === "floor"
        ? base - 9
        : base + 19;
  if (s.label === false) return null;
  ctx.font = "13px system-ui";
  ctx.textAlign = "center";
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#172023";
  const label = ["bar", "totem", "truss", "stage", "riser"].includes(s.type)
    ? s.name + " · " + s.z.toLocaleString("nl-NL") + " m"
    : s.name;
  ctx.strokeText(label, x, y);
  ctx.fillStyle = active ? "#ddf6ac" : "#c1d0cc";
  ctx.fillText(label, x, y);
  ctx.textAlign = "start";
  const center = at(0, 0, s.type === "floor" ? 0 : s.type === "truss" ? s.z - trussBox(s).section / 2 : s.z);
  return {
    x: center[0],
    y: center[1],
    rx: Math.max(14, w * cam.scale),
    ry: Math.max(10, d * cam.scale * cam.depth),
    labelX: x,
    labelY: y - 4,
  };
}

// Snap a dragged fixture to its neighbours: same row (Y), same column (X), the row's height for
// fixtures of the same kind, and the spacing the row already uses. Returns guides to draw.
// Fixtures on a stand hang on its T-bar: on the bar's line and within its length. One that drifted
// off is put back; a fixed fixture released close to a T-bar, at about its height, is hung on it.
// The same for a horizontal truss: a PAR or flood along the span hangs under the bottom chord.
// Returns whether the position changed.
function trussNear(rig, f) {
  const w = world(rig, f);
  return rig.structures.find((s) => {
    if (s.type !== "truss") return false;
    const box = trussBox(s);
    return Math.abs(w.y - s.y) <= 0.35 && Math.abs(w.x - s.x) <= box.length / 2 + 0.15
      && w.z >= box.bottom - 0.45 && w.z <= box.top + 0.35;
  });
}
function settleOnTruss(rig, f, s) {
  const p = f.position;
  const before = JSON.stringify(p);
  const box = trussBox(s);
  const half = box.length / 2;
  const r = (n) => Math.round(n * 100) / 100;
  if (p.mount !== s.id) {
    const w = world(rig, f);
    Object.assign(p, { mount: s.id, x: r(w.x - s.x), y: r(w.y - s.y), z: r(w.z - s.z) });
  } else if (Math.abs(p.y) > 0.6 || Math.abs(p.x) > half + 0.4) {
    // Plan position left the span. A section resize only changes the local hang
    // offset, so it must not be treated as the fixture being dragged off.
    const w = world(rig, f);
    delete p.mount;
    Object.assign(p, { x: r(w.x), y: r(w.y), z: r(Math.max(0, w.z)) });
    return true;
  }
  p.x = r(Math.max(-half, Math.min(half, p.x)));
  p.y = 0;
  const hang = hangOffset(s);
  p.z = f.kind === "moving" ? r(Math.max(hang, Math.min(0.05, p.z))) : r(hang);
  return JSON.stringify(p) !== before;
}
export function settleOnStand(rig, f) {
  if (f.kind === "laser" || f.kind === "monitor" || f.position.placed === false) return false;
  const p = f.position;
  let s = p.mount ? rig.structures.find((x) => x.id === p.mount) : null;
  if (s?.type === "truss") return settleOnTruss(rig, f, s);
  if (!s && f.kind !== "moving") {
    const truss = trussNear(rig, f);
    if (truss) return settleOnTruss(rig, f, truss);
  }
  const before = JSON.stringify(p);
  if (!s) {
    if (f.kind === "moving") return false;
    const w = world(rig, f);
    s = rig.structures.find(
      (b) => b.type === "bar" && Math.abs(w.y - b.y) < 0.35 && Math.abs(w.x - b.x) <= b.width / 2 + 0.15 && Math.abs(w.z - b.z) < 0.6,
    );
    if (!s) return false;
    Object.assign(p, { mount: s.id, x: w.x - s.x, y: 0, z: w.z - s.z });
  }
  if (s.type !== "bar") return false;
  const half = s.width / 2, r = (n) => Math.round(n * 100) / 100;
  // Dragged well away from the stand: it comes off and keeps its place on stage.
  if (Math.abs(p.y) > 0.6 || Math.abs(p.x) > half + 0.4) {
    const w = world(rig, f);
    delete p.mount;
    Object.assign(p, { x: r(w.x), y: r(w.y), z: r(w.z) });
    return true;
  }
  p.x = r(Math.max(-half, Math.min(half, p.x)));
  p.y = 0;
  p.z = r(Math.max(-0.4, Math.min(0.3, p.z)));
  return JSON.stringify(p) !== before;
}
export function snapFixture(rig, f, x, y, { radius = 2.5, tolerance = 0.2 } = {}) {
  const round = (n) => Math.round(n * 100) / 100;
  const others = rig.fixtures
    .filter((o) => o !== f && o.position.placed !== false)
    .map((o) => ({ o, ...world(rig, o) }));
  const near = others.filter((p) => Math.hypot(p.x - x, p.y - y) < radius);
  const closest = (list, key, value) =>
    list.filter((p) => Math.abs(p[key] - value) < tolerance).sort((a, b) => Math.abs(a[key] - value) - Math.abs(b[key] - value))[0];
  let sx = x, sy = y, z;
  const guides = [];
  const row = closest(near, "y", y);
  if (row) {
    sy = row.y;
    guides.push({ axis: "y", value: sy });
    if (row.o.kind === f.kind) z = row.z;
    // Equal spacing along the row.
    const line = others.filter((p) => Math.abs(p.y - sy) < 0.01).map((p) => p.x).sort((a, b) => a - b);
    const gaps = line.slice(1).map((v, i) => round(v - line[i])).filter((g) => g > 0.05 && g < radius);
    if (gaps.length) {
      const gap = gaps.sort((a, b) => gaps.filter((g) => g === b).length - gaps.filter((g) => g === a).length)[0];
      const spots = line.flatMap((v) => [v - gap, v + gap]).filter((v) => !line.some((w) => Math.abs(w - v) < 0.01));
      const spot = spots.sort((a, b) => Math.abs(a - x) - Math.abs(b - x))[0];
      if (spot !== undefined && Math.abs(spot - x) < Math.max(tolerance, gap * 0.35)) {
        sx = spot;
        guides.push({ axis: "spacing", value: sx, y: sy, gap });
      }
    }
  }
  if (sx === x) {
    const column = closest(near, "x", x);
    if (column) {
      sx = column.x;
      guides.push({ axis: "x", value: sx });
    }
  }
  return { x: round(sx), y: round(sy), z: z === undefined ? undefined : round(z), guides };
}

export function drawGuides(ctx, cam, guides) {
  ctx.save();
  ctx.setLineDash([6, 5]);
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = "rgba(215,255,60,0.85)";
  for (const g of guides) {
    ctx.beginPath();
    if (g.axis === "y") {
      ctx.moveTo(...cam.point(cam.xmin - 1, g.value));
      ctx.lineTo(...cam.point(cam.xmax + 1, g.value));
    } else if (g.axis === "x") {
      ctx.moveTo(...cam.point(g.value, cam.ymin - 1));
      ctx.lineTo(...cam.point(g.value, cam.ymax + 1));
    } else {
      const [x, y] = cam.point(g.value, g.y);
      ctx.setLineDash([]);
      ctx.arc(x, y, 16, 0, Math.PI * 2);
      ctx.font = "11px system-ui";
      ctx.fillStyle = "rgba(215,255,60,0.95)";
      ctx.fillText(g.gap.toFixed(2) + " m", x + 18, y - 12);
      ctx.setLineDash([6, 5]);
    }
    ctx.stroke();
  }
  ctx.restore();
}
