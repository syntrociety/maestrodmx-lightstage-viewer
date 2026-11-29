// Raised decks. Width and depth are the footprint, z is the top.
// A drum riser that sits on a stage draws only the step above that stage.
// Positive Y points towards the audience.

export const STAGE_TOP = 0.6;
export const RISER_STEP = 0.4;

const round = (n) => Math.round(n * 100) / 100;

function overlaps(a, b) {
  return Math.abs(a.x - b.x) < (a.width + b.width) / 2 - 0.05
    && Math.abs(a.y - b.y) < (a.depth + b.depth) / 2 - 0.05;
}

// The floor of a riser: the stage it stands on, or the room floor.
export function platformBase(rig, riser) {
  if (riser?.type !== "riser") return 0;
  const stage = (rig?.structures || []).find((s) => s.type === "stage" && s.z < riser.z - 0.02 && overlaps(s, riser));
  return stage ? stage.z : 0;
}

export function stageDeck(rig, id = globalThis.crypto.randomUUID()) {
  const back = (rig.structures || []).filter((s) => s.type === "truss").reduce((a, b) => (!a || b.y < a.y ? b : a), null);
  const booth = (rig.structures || []).find((s) => s.type === "booth");
  const floor = (rig.structures || []).find((s) => s.type === "floor");
  const extras = (rig.structures || []).filter((s) => s.type === "stage").length;
  let x = 0, y = 0.5, width = 6, depth = 3;
  if (back) {
    x = back.x;
    width = Math.max(4, back.width - 0.4);
    y = back.y + 0.5 + depth / 2;
  } else if (booth) {
    x = booth.x;
    y = booth.y + booth.depth / 2 + 0.4 + depth / 2;
  } else if (floor) {
    x = floor.x;
    width = Math.min(8, Math.max(4, floor.width * 0.75));
    depth = Math.min(4, Math.max(2, floor.depth * 0.45));
    y = floor.y - floor.depth / 2 + depth / 2 + 0.3;
  }
  return {
    id,
    type: "stage",
    name: extras ? "Stage" : "Stage",
    x: round(x),
    y: round(y + extras * (depth + 0.4)),
    z: STAGE_TOP,
    width: round(Math.min(100, width)),
    depth: round(depth),
  };
}

export function drumRiser(rig, id = globalThis.crypto.randomUUID()) {
  const stage = (rig.structures || []).find((s) => s.type === "stage");
  const extras = (rig.structures || []).filter((s) => s.type === "riser").length;
  const width = 2.4, depth = 1.8;
  const x = (stage?.x ?? 0) + extras * (width + 0.3);
  const y = stage ? stage.y - stage.depth / 2 + depth / 2 + 0.15 : 0;
  return {
    id,
    type: "riser",
    name: extras ? "Riser" : "Drum riser",
    x: round(x),
    y: round(y),
    z: round((stage?.z ?? 0) + RISER_STEP),
    width,
    depth,
  };
}

function ensureOne(rig, type, flag, build) {
  if (rig.structures.some((s) => s.type === type)) {
    rig[flag] = true;
    return false;
  }
  if (rig[flag] || rig.structures.length >= 100) return false;
  rig.structures.push(build(rig));
  rig[flag] = true;
  return true;
}

export function ensureStage(rig) {
  return ensureOne(rig, "stage", "stageDeck", stageDeck);
}

export function ensureRiser(rig) {
  return ensureOne(rig, "riser", "drumRiser", drumRiser);
}
