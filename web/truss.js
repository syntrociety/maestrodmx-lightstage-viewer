// A horizontal box truss. Width is the span along X, depth is the square section,
// and z is the top. Positive Y points towards the audience, so the back of the
// stage is the small-Y side. A hung fixture sits just under the bottom chord.

export const TRUSS_SECTION = 0.29;
export const TRUSS_TOP = 3.2;
// A front span hangs a little higher than the one at the back.
export const FRONT_LIFT = 0.4;

const round = (n) => Math.round(n * 100) / 100;
const inRange = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi;

// prepareLayout rejects anything outside these bounds, so a generated piece that
// does not fit is omitted rather than saved and then refused on the next open.
function fits(s) {
  return inRange(s.x, -100, 100) && inRange(s.y, -100, 100) && inRange(s.z, 0, 30)
    && inRange(s.width, 0.1, 100) && inRange(s.depth, 0.1, 100);
}

export function trussBox(s) {
  const section = Math.max(0.2, s.depth);
  return { length: s.width, section, top: s.z, bottom: s.z - section };
}

// How far below the top a PAR or flood hangs, relative to the truss. Never through the floor.
export function hangOffset(s) {
  return Math.max(-s.z, -(trussBox(s).section + 0.02));
}

export function trussBays(s) {
  const { length, section } = trussBox(s);
  return Math.max(1, Math.min(24, Math.round(length / Math.max(0.5, section))));
}

// Chord corners at each end, inset from the section: back-top, back-bottom, front-bottom, front-top.
// Front is +Y, towards the audience.
export function trussFrame(s) {
  const { length, section, top } = trussBox(s);
  const inset = Math.min(0.025, section * 0.2);
  const hy = Math.max(0.01, section / 2 - inset);
  const zTop = top - inset;
  const zBot = top - section + inset;
  const end = (x) => [
    [x, s.y - hy, zTop],
    [x, s.y - hy, zBot],
    [x, s.y + hy, zBot],
    [x, s.y + hy, zTop],
  ];
  return { x0: end(s.x - length / 2), x1: end(s.x + length / 2), bays: trussBays(s) };
}

// A span across the back of whatever is already on the stage, clear of placed fixtures
// so loading it does not pull them off their spots.
export function rearTruss(rig, id = globalThis.crypto.randomUUID()) {
  const booth = rig.structures?.find((s) => s.type === "booth");
  const floor = rig.structures?.find((s) => s.type === "floor");
  const placed = (rig.fixtures || []).filter((f) => f.position && f.position.placed !== false);
  let minX = Infinity, maxX = -Infinity, minY = Infinity;
  const consider = (x, y) => {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
  };
  for (const f of placed) consider(f.position.x, f.position.y);
  for (const s of rig.structures || []) {
    if (s.type === "floor" || s.type === "truss") continue;
    consider(s.x - s.width / 2, s.y - s.depth / 2);
    consider(s.x + s.width / 2, s.y - s.depth / 2);
  }
  let x = 0, span = 6, y = -1.5;
  if (Number.isFinite(minX)) {
    x = (minX + maxX) / 2;
    span = Math.max(4, maxX - minX + 0.8);
    y = minY - 0.8;
  }
  if (floor) span = Math.max(span, floor.width);
  if (booth) {
    x = booth.x;
    span = Math.max(span, booth.width + 2);
    y = Math.min(y, booth.y - booth.depth / 2 - 0.3);
  } else if (floor && !placed.length && !Number.isFinite(minX)) {
    x = floor.x;
    y = floor.y - floor.depth / 2 - 1;
  }
  const extras = (rig.structures || []).filter((s) => s.type === "truss").length;
  const piece = {
    id,
    type: "truss",
    name: extras ? "Truss" : "Back truss",
    x: round(x),
    y: round(y + extras),
    z: TRUSS_TOP,
    width: round(Math.min(100, Math.max(0.1, span))),
    depth: TRUSS_SECTION,
  };
  return fits(piece) ? piece : null;
}

// The downstage span: same width as the back truss or the stage, 0.4 m higher.
export function frontTruss(rig, id = globalThis.crypto.randomUUID()) {
  const spans = (rig.structures || []).filter((s) => s.type === "truss");
  const back = spans.reduce((a, b) => (!a || b.y < a.y ? b : a), null);
  const stage = (rig.structures || []).find((s) => s.type === "stage");
  const span = Math.max(back?.width || 0, stage?.width || 0, 4);
  const x = stage?.x ?? back?.x ?? 0;
  const y = stage ? stage.y + stage.depth / 2 - 0.35 : back ? back.y + 2.6 : 1.5;
  const piece = {
    id,
    type: "truss",
    name: "Front truss",
    x: round(x),
    y: round(y),
    z: round((back?.z ?? TRUSS_TOP) + FRONT_LIFT),
    width: round(Math.min(100, Math.max(0.1, span))),
    depth: TRUSS_SECTION,
  };
  return fits(piece) ? piece : null;
}

// Another span people can drag. The first is the back truss, the next is the higher front one.
export function addTruss(rig) {
  const spans = (rig.structures || []).filter((s) => s.type === "truss");
  if (!spans.length) return rearTruss(rig);
  const back = spans.reduce((a, b) => (a.y <= b.y ? a : b));
  if (!spans.some((s) => s.y > back.y + 0.8)) return frontTruss(rig);
  return rearTruss(rig);
}

function placeTruss(rig, build, flag) {
  const piece = build(rig);
  if (!piece || rig.structures.length >= 100) return false;
  rig.structures.push(piece);
  rig[flag] = true;
  rig.showScenery = true;
  return true;
}

// One back truss per layout. Removing it sticks: it is not put back on the next load.
export function ensureRearTruss(rig) {
  if (rig.structures.some((s) => s.type === "truss")) {
    rig.backTruss = true;
    return false;
  }
  if (rig.backTruss) return false;
  return placeTruss(rig, rearTruss, "backTruss");
}

// One front truss per layout, higher than the back span. Removing it sticks.
export function ensureFrontTruss(rig) {
  const spans = rig.structures.filter((s) => s.type === "truss");
  const back = spans.reduce((a, b) => (!a || b.y < a.y ? b : a), null);
  if (back && spans.some((s) => s !== back && s.y > back.y + 0.8)) {
    rig.frontTruss = true;
    return false;
  }
  if (rig.frontTruss) return false;
  return placeTruss(rig, frontTruss, "frontTruss");
}
