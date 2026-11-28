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
