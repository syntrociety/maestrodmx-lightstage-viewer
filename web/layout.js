// World coordinates in metres. Mounted fixture offsets are relative to the support top.
export const types = {
  booth: "DJ booth",
  bar: "Stand with lighting bar",
  totem: "Truss tower",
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
    path(ctx, [point(x, back), point(x, front)], null, "#303c40", false);
  for (let y = back; y <= front; y += step)
    path(ctx, [point(left, y), point(right, y)], null, "#303c40", false);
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
export function drawStructure(ctx, cam, s, active, top) {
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
  ctx.lineWidth = 1.6;
  if (s.type === "floor") {
    path(ctx, rect(0), "rgba(106,147,143,.09)", ink);
  } else if (s.type === "booth") {
    path(
      ctx,
      [at(-w, d), at(w, d), at(w, d, s.z), at(-w, d, s.z)],
      "#354348",
      ink,
    );
    path(ctx, rect(s.z), "#415254", ink);
    for (const side of [-1, 1]) {
      const [x, y] = at(side * w * 0.53, 0, s.z);
      ctx.beginPath();
      ctx.ellipse(
        x,
        y,
        cam.scale * w * 0.17,
        cam.scale * d * 0.34,
        0,
        0,
        2 * Math.PI,
      );
      ctx.fillStyle = "#1a2629";
      ctx.fill();
      ctx.strokeStyle = "#8c9d99";
      ctx.stroke();
    }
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
  } else {
    // Truss tower: a black 45 × 45 cm floor plate, a square truss with thick chords and
    // lacing on the front and back faces, and a top plate the size of the truss.
    const half = TOTEM_PLATE / 2;
    plate(0, Math.max(half, w), Math.max(half, d), 0.03, "#0f1416");
    const sections = Math.max(1, Math.min(14, Math.ceil(s.z / 0.45)));
    for (const face of [-d, d]) {
      const core = face < 0 ? "#252e31" : "#1a2124";
      for (let j = 0; j < sections; j++)
        tube(
          at(j % 2 ? w : -w, face, 0.03 + ((s.z - 0.06) * j) / sections),
          at(j % 2 ? -w : w, face, 0.03 + ((s.z - 0.06) * (j + 1)) / sections),
          1.5,
          core,
        );
      for (const side of [-1, 1]) tube(at(side * w, face, 0.03), at(side * w, face, s.z - 0.03), 3.6, core);
    }
    plate(s.z - 0.03, w, d, 0.03, "#1a2124");
    ctx.lineCap = "butt";
  }
  const [x, base] = at(0, d);
  const y =
    s.type === "bar"
      ? at(0, 0, s.z)[1] - 18
      : s.type === "floor"
        ? base - 9
        : base + 19;
  ctx.font = "13px system-ui";
  ctx.textAlign = "center";
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#172023";
  const label = ["bar", "totem"].includes(s.type)
    ? s.name + " · " + s.z.toLocaleString("nl-NL") + " m"
    : s.name;
  ctx.strokeText(label, x, y);
  ctx.fillStyle = active ? "#ddf6ac" : "#c1d0cc";
  ctx.fillText(label, x, y);
  ctx.textAlign = "start";
  const center = at(0, 0, s.type === "floor" ? 0 : s.z);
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
