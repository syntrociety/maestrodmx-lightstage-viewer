import assert from "node:assert/strict";
import { mergeStage } from "./web/stagelink.js";
import { cueLook, lookToSlots } from "./web/simulate.js";

const rig = {
  name: "Rig",
  structures: [],
  groups: [{ id: "old", name: "Old" }],
  fixtures: [
    { name: "Par · 2", kind: "flood", address: 11, channels: ["Dimmer"], position: { x: 3, y: 1, z: 2, yaw: 40 } },
    { name: "Gone", kind: "par", address: 300, channels: ["Dimmer"], position: { x: 9, y: 9, z: 1 } },
  ],
};
const stage = {
  id: "stage", name: "Club",
  groups: [{ id: "g1", name: "Wash", zone: 2 }],
  fixtures: [
    { id: "par", name: "Par", group: "g1", enabled: true, address: 1, count: 2,
      attributes: [{ name: "Master Dimmer", type: "MASTER_DIMMER" }, ...["RED", "GREEN", "BLUE"].map((t) => ({ name: t[0] + t.slice(1).toLowerCase(), type: t })),
        ...Array.from({ length: 6 }, (_, i) => ({ name: "Slot " + i, type: "STATIC" }))] },
    { id: "head", name: "Head", group: "g1", enabled: false, address: 40, count: 1,
      attributes: [{ name: "Pan", type: "PAN" }, { name: "Tilt", type: "TILT" }] },
  ],
};

const merged = mergeStage(rig, stage);
assert.deepEqual(merged.fixtures.map((f) => [f.name, f.address]), [["Par · 1", 1], ["Par · 2", 11], ["Head", 40]]);
const kept = merged.fixtures[1];
assert.equal(kept.maestroId, "par#2");
assert.deepEqual(kept.position, { x: 3, y: 1, z: 2, yaw: 40 }, "the local position survives");
assert.equal(kept.kind, "flood", "the local drawing style survives");
assert.deepEqual(kept.channels.slice(0, 4), ["Dimmer", "R", "G", "B"]);
assert.equal(kept.labels[0], "Master Dimmer", "Maestro names are shown");
assert.equal(merged.fixtures[0].position.placed, false, "new fixtures wait to be placed");
assert.equal(merged.fixtures[2].kind, "moving");
assert.equal(merged.fixtures[2].enabled, false);
assert.deepEqual(merged.groups, [{ id: "g1", name: "Wash", zone: 2 }]);

const palettes = { p: { colors: ["#ff0000"] } };
const dark = cueLook({ patternId: "All Black", brightness: 1 }, palettes, 1, 0);
assert.equal(dark.level, 0);
const still = cueLook({ patternId: "Still", paletteId: "p", brightness: 0.5 }, palettes, 3, 0);
assert.equal(still.level, 0.5);
assert.deepEqual(lookToSlots(kept, still).slice(0, 4), [128, 255, 0, 0]);
console.log("stagelink ok");

// Simulated moving heads land on the floor in front of the booth.
import { stageArea, moverTarget, aimAt } from "./web/simulate.js";
import { beamRay } from "./web/scene3d.js";
import { optics } from "./web/fixture.js";
const venue = {
  structures: [
    { type: "booth", x: 0, y: 0, z: 1, width: 2.2, depth: 0.9 },
    { type: "floor", x: 0, y: 4.5, z: 0, width: 11, depth: 7 },
  ],
};
const area = stageArea(venue);
assert.ok(area.ymin > 0.45, "the area starts in front of the booth");
for (const lens of [{ x: -3, y: 0, z: 1.25 }, { x: 3, y: 0, z: 1.25 }, { x: 0, y: -1, z: 3 }]) {
  const head = { kind: "moving", position: { ...lens, panTravel: 540, tiltTravel: 270 }, channels: ["Pan", "Tilt"] };
  for (let t = 0; t < 60; t += 0.7) {
    const target = moverTarget(area, lens, 1, 0.8, t, 2);
    const ray = beamRay(venue, head, aimAt(lens, target, optics(head)));
    assert.ok(ray.hit, "the beam reaches the floor");
    assert.ok(Math.hypot(ray.hit[0] - target.x, ray.hit[1] - target.y) < 0.05, "the beam lands on its target");
    assert.ok(ray.hit[1] > 0.45, "the beam stays in front of the booth");
  }
}
console.log("mover aim ok");

// Positions survive when Maestro gives the fixtures new ids (another Stage, re-created fixtures).
{
  const old = mergeStage(rig, stage);
  old.fixtures[1].position = { x: 7, y: 3, z: 2 };
  const recreated = { ...stage, fixtures: stage.fixtures.map((u) => ({ ...u, id: u.id + "-new" })) };
  const again = mergeStage(old, recreated);
  assert.deepEqual(again.fixtures[1].position, { x: 7, y: 3, z: 2 }, "matched by address after an id change");
  assert.equal(again.fixtures[1].maestroId, "par-new#2");
}
console.log("id change ok");

// Fixtures dragged near a row line up with it and take its spacing and height.
import { snapFixture } from "./web/layout.js";
{
  const rowRig = {
    structures: [],
    fixtures: [0, 0.5, 1].map((x, k) => ({ name: "P" + k, kind: "par", position: { x, y: 0, z: 2.6 } })),
  };
  const moving = { name: "P3", kind: "par", position: { x: 1.4, y: 0.12, z: 1 } };
  rowRig.fixtures.push(moving);
  const snap = snapFixture(rowRig, moving, 1.43, 0.12);
  assert.deepEqual([snap.x, snap.y, snap.z], [1.5, 0, 2.6], "same row, same spacing, same height");
  const free = snapFixture(rowRig, moving, 4, 3);
  assert.deepEqual([free.x, free.y, free.guides.length], [4, 3, 0], "far away stays free");
  const other = { name: "U", kind: "flood", position: { x: 0, y: 0, z: 0.2 } };
  rowRig.fixtures.push(other);
  assert.equal(snapFixture(rowRig, other, 1.43, 0.1).z, undefined, "another kind keeps its own height");
}
console.log("snap ok");

// Shark Beam lens effect: a prism split that turns; other models ignore it.
import { lensEffect } from "./web/scene3d.js";
{
  const shark = { name: "Shark Beam FX One - Left", kind: "moving" };
  assert.ok(lensEffect(shark, { lensFx: 0.3 }).split > 0, "lens effect splits the beam");
  assert.equal(lensEffect(shark, { lensFx: 0 }).split, 0, "off below the threshold");
  assert.equal(lensEffect({ name: "Compar 50", kind: "par" }, { lensFx: 0.5 }).split, 0, "only the Shark has it");
}
console.log("lens ok");

// The simulation keeps what Maestro holds fixed and stays inside Maestro's pan/tilt share.
import { withinLimits } from "./web/simulate.js";
{
  const head = { channels: ["Pan", "Tilt", "Dimmer", "R", "G", "B", "Beam"], statics: [null, null, 60, null, null, null, 0] };
  const slots = lookToSlots(head, { level: 0.5, rgb: [255, 0, 0], pan: 0.9, tilt: 0.5 });
  assert.equal(slots[2], 60, "fixed dimmer stays at Maestro's value");
  assert.equal(slots[3], 128, "level moves into the colour when the dimmer is fixed");
  assert.equal(slots[6], 0, "fixed lens channel stays off");
  assert.equal(withinLimits(0.9, [0.48, 0.59]), 0.59);
  assert.equal(withinLimits(0.5, undefined), 0.5);
}
console.log("maestro statics ok");
