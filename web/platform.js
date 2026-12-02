// Raised decks. Width and depth are the footprint, z is the top.
// A drum riser that sits on a stage draws only the step above that stage.
// Positive Y points towards the audience.

import { ensureFrontTruss, ensureRearTruss } from "./truss.js";

export const STAGE_TOP = 0.6;
export const RISER_STEP = 0.4;

const round = (n) => Math.round(n * 100) / 100;
const inRange = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi;

function fits(s) {
  return inRange(s.x, -100, 100) && inRange(s.y, -100, 100) && inRange(s.z, 0, 30)
    && inRange(s.width, 0.1, 100) && inRange(s.depth, 0.1, 100);
}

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
  const piece = {
    id,
    type: "stage",
    name: "Stage",
    x: round(x),
    y: round(y + extras * (depth + 0.4)),
    z: STAGE_TOP,
    width: round(Math.min(100, Math.max(0.1, width))),
    depth: round(depth),
  };
  return fits(piece) ? piece : null;
}

export function drumRiser(rig, id = globalThis.crypto.randomUUID()) {
  const stage = (rig.structures || []).find((s) => s.type === "stage");
  const extras = (rig.structures || []).filter((s) => s.type === "riser").length;
  const width = 2.4, depth = 1.8;
  const x = (stage?.x ?? 0) + extras * (width + 0.3);
  const y = stage ? stage.y - stage.depth / 2 + depth / 2 + 0.15 : 0;
  const piece = {
    id,
    type: "riser",
    name: extras ? "Riser" : "Drum riser",
    x: round(x),
    y: round(y),
    z: round((stage?.z ?? 0) + RISER_STEP),
    width,
    depth,
  };
  return fits(piece) ? piece : null;
}

function ensureOne(rig, type, flag, build) {
  if (rig.structures.some((s) => s.type === type)) {
    rig[flag] = true;
    return false;
  }
  if (rig[flag] || rig.structures.length >= 100) return false;
  const piece = build(rig);
  if (!piece) return false;
  rig.structures.push(piece);
  rig[flag] = true;
  return true;
}

// The tops a beam can land on. A riser on a stage is only the step above that stage.
export function platformTops(rig) {
  const tops = [];
  for (const s of rig?.structures || []) {
    if (s.type !== "stage" && s.type !== "riser") continue;
    const z0 = s.type === "riser" ? platformBase(rig, s) : 0;
    if (!(s.z > z0 + 0.01)) continue;
    tops.push({
      type: s.type,
      x0: s.x - s.width / 2,
      x1: s.x + s.width / 2,
      y0: s.y - s.depth / 2,
      y1: s.y + s.depth / 2,
      z: s.z,
    });
  }
  return tops;
}

// Explicit action for a layout that already has measured positions.
// Adds only the missing default pieces and does not move fixtures.
export function addDefaultStage(rig) {
  if (!rig.structures) rig.structures = [];
  const spans = rig.structures.filter((s) => s.type === "truss");
  const back = spans.reduce((a, b) => (!a || b.y < a.y ? b : a), null);
  if (!spans.length) delete rig.backTruss;
  if (!rig.structures.some((s) => s.type === "stage")) delete rig.stageDeck;
  if (!rig.structures.some((s) => s.type === "riser")) delete rig.drumRiser;
  if (!(back && spans.some((s) => s !== back && s.y > back.y + 0.8))) delete rig.frontTruss;
  let added = ensureRearTruss(rig);
  added = ensureStage(rig) || added;
  added = ensureRiser(rig) || added;
  added = ensureFrontTruss(rig) || added;
  return added;
}

export function ensureStage(rig) {
  return ensureOne(rig, "stage", "stageDeck", stageDeck);
}

export function ensureRiser(rig) {
  return ensureOne(rig, "riser", "drumRiser", drumRiser);
}
