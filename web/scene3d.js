import { world } from "./layout.js";
import { optics, photometry } from "./fixture.js";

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

export function beamRay(rig, f, state) {
  const w = world(rig, f),
    o = optics(f),
    moving = f.kind === "moving";
  const pan =
    ((f.position.yaw ?? 0) + (moving ? (state.pan - 0.5) * o.panTravel : 0)) *
    rad;
  const down =
    (o.pitch + (moving ? (state.tilt - 0.5) * o.tiltTravel : 0)) * rad;
  const d = [
    Math.sin(pan) * Math.cos(down),
    Math.cos(pan) * Math.cos(down),
    -Math.sin(down),
  ];
  const p = [w.x, w.y, w.z],
    t = d[2] < -1e-8 ? -w.z / d[2] : Infinity;
  return {
    p,
    d,
    hit: Number.isFinite(t) ? plus(p, d, t) : null,
    spread: o.spread,
  };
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
export function draw3D(ctx, rig, pose, values, selected, showScenery, haze) {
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
  const layers =
    haze.strength > 0
      ? [
          [1.12, 0.022, 0.035, 6],
          [0.86, 0.055, 0.095, 4],
          [0.55, 0.038, 0.115, 4],
        ]
      : [[1, 0, 0.226, 4]];
  function poly(points, fill, stroke, layer = 1, blur = 0) {
    const verts = clip(points.map(camera), (v) => v[2] - near);
    if (verts.length < 3) return;
    queue.push({
      verts: verts.map(screen),
      fill,
      stroke,
      layer,
      width: 1,
      blur,
      depth: verts.reduce((s, p) => s + p[2], 0) / verts.length,
    });
  }
  function line(a, b, color, width = 1, layer = 1) {
    let p = camera(a),
      q = camera(b);
    if (p[2] < near && q[2] < near) return;
    if (p[2] < near) p = plus(p, minus(q, p), (near - p[2]) / (q[2] - p[2]));
    if (q[2] < near) q = plus(q, minus(p, q), (near - q[2]) / (p[2] - q[2]));
    queue.push({
      verts: [screen(p), screen(q)],
      stroke: color,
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
    "#202b30",
    null,
    -3,
  );
  const step = Math.max(1, Math.ceil(extent / 32));
  for (let k = -extent; k <= extent; k += step) {
    line([k, -extent, 0], [k, extent, 0], "#334348", 0.7, -1);
    line([-extent, k, 0], [extent, k, 0], "#334348", 0.7, -1);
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
        "#293739",
        "#7f9b91",
        -2,
      );
    } else if (s.type === "booth") {
      box(x, y, 0, w, d, z, ["#39454b", "#26343b", "#536266"]);
      for (const side of [-1, 1])
        box(x + side * w * 0.25, y, z, w * 0.27, d * 0.65, 0.045, [
          "#131c22",
          "#263339",
          "#182025",
        ]);
    } else if (showScenery && s.type === "bar") {
      line([x, y, 0], [x, y, z], "#a2adae", 3);
      line([x - w / 2, y, z], [x + w / 2, y, z], "#b6c1c2", 4);
      for (const [a, b] of [
        [-0.4, 0.4],
        [0.4, 0.4],
        [0, -0.4],
      ])
        line([x, y, 0.42], [x + a, y + b, 0], "#768a91", 2);
    } else if (showScenery && s.type === "totem") {
      for (const a of [-1, 1])
        for (const b of [-1, 1])
          line(
            [x + (a * w) / 2, y + (b * d) / 2, 0],
            [x + (a * w) / 2, y + (b * d) / 2, z],
            "#849398",
            2,
          );
      for (let k = 0; k < 4; k++)
        line(
          [x + ((k % 2 ? 1 : -1) * w) / 2, y + d / 2, (z * k) / 4],
          [x + ((k % 2 ? -1 : 1) * w) / 2, y + d / 2, (z * (k + 1)) / 4],
          "#a0aeb0",
          2,
        );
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
    const tint = (a) =>
      "rgba(" + state.rgb.join(",") + "," + Math.min(1, a * state.level) + ")";
    if (i === selected && beam)
      result = !active
        ? "Geen berekende lichtoutput"
        : hit
          ? "Bundelcentrum op vloer · X " +
            hit[0].toFixed(2) +
            " m · Y " +
            hit[1].toFixed(2) +
            " m"
          : "Bundelcentrum wijst boven of langs de vloer";
    if (active && beam) {
      const u = unit(cross(d, Math.abs(d[2]) > 0.95 ? [1, 0, 0] : [0, 0, 1]));
      const v = cross(d, u);
      const slope = Math.tan((spread * rad) / 2);
      const length = Math.min(25, extent * 1.25);
      const scatter = Math.min(1, 15 / spread);
      const depth = camera(plus(p, d, Math.min(length, 3)))[2];

      // The floor cuts each cone at a different angle. Overlapping, feathered
      // silhouettes give both the scattered light and the footprint a soft falloff.
      for (const [baseWidth, air, ground, baseBlur] of layers) {
        const width = 1 + (baseWidth - 1) * haze.feather;
        const blur = baseBlur * (0.15 + 0.85 * haze.feather);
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
          const first = camera(p), last = camera(plus(p, d, length));
          const glow = air * scatter * haze.strength;
          let fill = tint(glow);
          if (first[2] >= near && last[2] >= near) {
            const [x, y] = screen(first), [tx, ty] = screen(last);
            if (Math.hypot(x - tx, y - ty) > 1) {
              fill = ctx.createLinearGradient(x, y, tx, ty);
              fill.addColorStop(0, tint(glow * 1.4));
              fill.addColorStop(0.55, tint(glow));
              fill.addColorStop(1, tint(0));
            }
          }
          if (verts.length >= 3) queue.push({ verts, fill, depth, layer: 1, blur });
        }
        let patch = floor;
        for (const axis of [0, 1])
          for (const sign of [-1, 1])
            patch = clip(patch, (q) => extent - sign * q[axis]);
        if (patch.length >= 3) poly(patch, tint(ground), null, 0, blur);
      }
    }
    // Instrument housings stay visible when channels are dark.
    const width = f.kind === "flood" ? 0.43 : 0.25;
    box(w.x, w.y, w.z - 0.04, width, 0.19, 0.17, [
      "#28353b",
      "#38474b",
      "#47575c",
    ]);
    if (beam) {
      const center = plus(p, d, 0.13),
        axis1 = unit(cross(d, Math.abs(d[2]) > 0.95 ? [1, 0, 0] : [0, 0, 1])),
        axis2 = cross(d, axis1);
      poly(
        ring.map(([a, b]) =>
          plus(plus(center, axis1, a * width * 0.45), axis2, b * 0.09),
        ),
        active ? tint(1) : "#667373",
        "#7e8989",
      );
    }
    const c = camera(p);
    if (c[2] > near) {
      const [x, y] = screen(c);
      pick.push({ x, y, i, depth: c[2] });
    }
  });
  queue.sort((a, b) => a.layer - b.layer || b.depth - a.depth);
  for (const q of queue) {
    ctx.beginPath();
    ctx.moveTo(...q.verts[0]);
    for (const p of q.verts.slice(1)) ctx.lineTo(...p);
    if (q.verts.length > 2) ctx.closePath();
    if (q.fill) {
      ctx.fillStyle = q.fill;
      if (q.blur) {
        ctx.filter = "blur(" + (q.blur * ctx.canvas.width) / 1000 + "px)";
        ctx.globalCompositeOperation = "screen";
      }
      ctx.fill();
      if (q.blur) {
        ctx.filter = "none";
        ctx.globalCompositeOperation = "source-over";
      }
    }
    if (q.stroke) {
      ctx.strokeStyle = q.stroke;
      ctx.lineWidth = q.width;
      ctx.stroke();
    }
  }
  return { hits: pick.sort((a, b) => b.depth - a.depth), result };
}
