import assert from "node:assert/strict";
import { liveOutput, simulationEnabled, stageLayoutKey, mergeStage } from "./web/stagelink.js";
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
{
  const unit = { ...stage.fixtures[1], name: "Back FX", profileName: "CS-1000RGB MK3", profileCategory: "Lasers" };
  const incoming = { ...stage, fixtures: [unit] };
  const first = mergeStage({ fixtures: [] }, incoming);
  assert.equal(first.fixtures[0].kind, "laser");
  first.fixtures[0].kind = "monitor";
  assert.equal(mergeStage(first, incoming).fixtures[0].kind, "laser", "upgrade previously misidentified profiles");
  first.fixtures[0].kindOverride = "monitor";
  assert.equal(mergeStage(first, incoming).fixtures[0].kind, "monitor", "explicit local choice survives sync");
}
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
assert.deepEqual(merged.groups, [{ id: "g1", name: "Wash", zone: 2, enabled: true }]);

const palettes = { p: { colors: ["#ff0000"] } };
const dark = cueLook({ patternId: "All Black", brightness: 1 }, palettes, 1, 0);
assert.equal(dark.level, 0);
const still = cueLook({ patternId: "Still", paletteId: "p", brightness: 0.5 }, palettes, 3, 0);
assert.equal(still.level, 0.5);
assert.deepEqual(lookToSlots(kept, still).slice(0, 4), [128, 255, 0, 0]);
console.log("stagelink ok");

// Simulated moving heads land on the floor in front of the booth.
import { stageArea, moverTarget, aimAt } from "./web/simulate.js";
import { beamRay, headPoint } from "./web/scene3d.js";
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
    const ray = beamRay(venue, head, aimAt(headPoint(venue, head), target, optics(head)));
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

// Shark Beam FX One, after the DMX table in its manual.
import { lensEffect } from "./web/scene3d.js";
import { sharkBeam, sharkMacro, sharkShutter, sharkMeaning, sharkZoom } from "./web/models.js";
import { photometry } from "./web/fixture.js";
{
  const shark = { name: "Shark Beam FX One - Left", kind: "moving" };
  const at = (v, t = 1000) => lensEffect(shark, { lensFx: v / 255 }, t);
  assert.equal(at(0).split, 0, "Beam 0 is closed: one beam");
  assert.ok(Math.abs(at(100).split - 1) < 1e-9, "Beam 100 opens the three beams to 90°");
  assert.equal(at(100).spin, 0, "0–100 does not turn");
  assert.equal(at(50).opening, 45);
  assert.equal(sharkBeam(101, 0).opening, 0, "bouncing starts closed");
  assert.equal(sharkBeam(120, 0).mode, "bounce");
  assert.ok(sharkBeam(134, 1000).spin < 0 && sharkBeam(194, 1000).spin < 0, "134–194 counterclockwise");
  assert.ok(Math.abs(sharkBeam(134, 1000).spin) > Math.abs(sharkBeam(194, 1000).spin), "counterclockwise from fast to slow");
  assert.ok(sharkBeam(195, 1000).spin > 0 && sharkBeam(255, 1000).spin > sharkBeam(195, 1000).spin, "195–255 clockwise, slow to fast");
  assert.equal(lensEffect({ name: "Compar 50", kind: "par" }, { lensFx: 0.5 }).split, 0, "only the Shark has it");
  assert.equal(sharkZoom(0), 4);
  assert.equal(sharkZoom(255), 60);
  assert.equal(sharkShutter(0, 0), 1, "0–9 open");
  assert.equal(sharkShutter(255, 0), 1, "251–255 open");
  const flashes = new Set([0, 10, 20, 30, 40].map((t) => sharkShutter(250, t)));
  assert.deepEqual([...flashes].sort(), [0, 1], "250 strobes at 20 Hz");
  assert.equal(sharkMacro(15, 255, 0)[0], 255, "macro 11–20 is red");
  assert.equal(sharkMacro(15, 255, 0)[1], 0);
  assert.equal(sharkMacro(15, 100, 0), null, "macros need the shutter at 251–255");
  assert.equal(sharkMacro(5, 255, 0), null, "0–10 not functional");
  assert.equal(sharkMeaning("Beam", 0), "closed");
  assert.equal(sharkMeaning("Beam", 200), "↻ 8%");
  assert.equal(sharkMeaning("Zoom", 255), "60°");
  assert.equal(sharkMeaning("Shutter/Strobe", 255), "open");
  assert.equal(sharkMeaning("Built-in programs", 15), "program 1");
  // Through photometry with Maestro's channel names: strobe darkens, a macro sets the colour, zoom sets the cone.
  const head = { ...shark, position: { x: 0, y: 0, z: 2 }, channels: ["Dimmer", "Shutter/Strobe", "R", "G", "B", "Color Macros", "Zoom", "Beam"] };
  const dark = [0, 10, 20, 30, 40].map((t) => photometry(head, [255, 250, 0, 0, 255, 0, 0, 0], t).level);
  assert.ok(dark.includes(0) && dark.includes(1), "strobe blinks the output");
  assert.deepEqual(photometry(head, [255, 255, 0, 0, 255, 25, 0, 0], 0).rgb, [0, 255, 0], "macro 21–30 is green");
  const wide = photometry(head, [255, 255, 0, 0, 255, 0, 255, 0], 0);
  assert.equal(beamRay({ fixtures: [head], structures: [] }, head, wide).spread, 60);
}
console.log("lens ok");

// Any fixture with a shutter or strobe channel strobes, not only the Shark.
{
  const par = { name: "Compar 50 · 1", kind: "par", position: { x: 0, y: 0, z: 2 }, channels: ["Dimmer", "Strobe", "R", "G", "B"] };
  const levels = (f, v) => [...new Set([0, 25, 50, 75, 100, 125, 150, 175].map((t) => photometry(f, [255, v, 255, 0, 0], t).level))].sort();
  assert.deepEqual(levels(par, 0), [1], "0 is open");
  assert.deepEqual(levels(par, 9), [1], "0–9 is open");
  assert.deepEqual(levels(par, 200), [0, 1], "a strobe value blinks the output");
  assert.deepEqual(levels(par, 255), [0, 1], "a plain strobe channel strobes at 255");
  assert.deepEqual(levels({ ...par, statics: [null, 200] }, 200), [1], "Maestro's held value is the open position");
  // A combined shutter channel, found by its Maestro label, is open at 251–255.
  const wash = { ...par, channels: ["Dimmer", "Slot", "R", "G", "B"], labels: ["Dimmer", "Shutter", "Red", "Green", "Blue"] };
  assert.deepEqual(levels(wash, 255), [1]);
  assert.deepEqual(levels(wash, 128), [0, 1]);
}
console.log("strobe ok");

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

// Heading: fixtures on a side stand turn inwards towards the dance floor.
import { headingToFloor, wrapHeading } from "./web/layout.js";
{
  const venue = { structures: [{ id: "floor", type: "floor", x: 0, y: 4, z: 0, width: 8, depth: 6 }, { id: "left", type: "bar", x: -4, y: 0, z: 2.5, width: 2, depth: 1 }], fixtures: [] };
  const left = { position: { x: 0, y: 0, z: 0, mount: "left" } };
  const right = { position: { x: 4, y: 0, z: 2.5 } };
  assert.equal(headingToFloor(venue, left), 45, "left stand turns towards +X");
  assert.equal(headingToFloor(venue, right), -45, "right turns towards -X");
  assert.equal(wrapHeading(190), -170);
  assert.equal(wrapHeading(-185), 175);
}
console.log("heading ok");

// A moving head on its side (bracket bolted to the front of a truss) pans around the heading axis,
// and the simulation still lands its beam on the dance-floor target.
import { mountAxes } from "./web/fixture.js";
{
  const [right, forward, up] = mountAxes(0, "side");
  assert.deepEqual(up, [0, 1, 0], "the pan axis points to the audience");
  assert.deepEqual(forward, [0, 0, -1]);
  const venue = { structures: [], fixtures: [] };
  for (const orientation of ["upright", "side"]) {
    const head = { name: "Head", kind: "moving", position: { x: 0, y: 0, z: 1.4, orientation, panTravel: 540, tiltTravel: 270 }, channels: ["Pan", "Tilt"] };
    const centre = beamRay(venue, head, { pan: 0.5, tilt: 0.5 });
    assert.ok(centre.d[1] > 0.8 && centre.d[2] < -0.4, orientation + ": midpoint aims forward and 32° down");
    for (const target of [{ x: 2, y: 3 }, { x: -1.5, y: 1.2 }, { x: 0, y: 5 }]) {
      const ray = beamRay(venue, head, aimAt(headPoint(venue, head), target, optics(head)));
      assert.ok(Math.hypot(ray.hit[0] - target.x, ray.hit[1] - target.y) < 0.02, orientation + " lands on target");
    }
  }
  const side = { kind: "moving", position: { x: 0, y: 0, z: 2, orientation: "side", panTravel: 540, tiltTravel: 270 }, channels: ["Pan", "Tilt"] };
  const a = beamRay(venue, side, { pan: 0.5 + 90 / 540, tilt: 0.5 }).d, b = beamRay(venue, side, { pan: 0.5, tilt: 0.5 }).d;
  assert.ok(Math.abs(a[1] - b[1]) < 1e-9, "on its side, panning keeps the forward component: it turns around the heading");
}
console.log("side mount ok");

// The position of a moving head is where its base is mounted: upright the head sits above it,
// on its side it sits in front of the truss face, out of the truss.
{
  const venue = { structures: [{ id: "t", type: "totem", x: 0, y: 0, z: 1.25, width: 0.3, depth: 0.3 }], fixtures: [] };
  const up = { name: "Shark", kind: "moving", position: { x: 0, y: 0, z: 0, mount: "t" } };
  const h = headPoint(venue, up);
  assert.ok(h.z > 1.25 + 0.2 && h.x === 0 && h.y === 0, "upright: the head stands on the top plate");
  const side = { name: "Shark", kind: "moving", position: { x: 0, y: 0, z: -0.5, mount: "t", orientation: "side" } };
  const v = headPoint(venue, side);
  assert.ok(Math.abs(v.y - (0.15 + 0.273)) < 1e-9 && Math.abs(v.z - 0.75) < 1e-9, "side: in front of the truss face");
  const par = { kind: "par", position: { x: 1, y: 2, z: 2 } };
  assert.deepEqual(headPoint(venue, par), { x: 1, y: 2, z: 2 }, "fixed fixtures keep their position");
}
console.log("mounting point ok");

// Fixtures on a stand stay on its T-bar; a PAR released near one is hung on it; uplights stay put.
import { settleOnStand } from "./web/layout.js";
{
  const venue = { structures: [{ id: "left", type: "bar", x: -6, y: 0, z: 2.5, width: 2.2, depth: 1 }], fixtures: [] };
  const drifted = { kind: "par", position: { x: -0.86, y: -0.4, z: 0, mount: "left" } };
  assert.ok(settleOnStand(venue, drifted), "a drifted PAR is corrected");
  assert.equal(drifted.position.y, 0, "back on the bar's line");
  const far = { kind: "par", position: { x: 1.3, y: 0, z: 0, mount: "left" } };
  settleOnStand(venue, far);
  assert.equal(far.position.x, 1.1, "within the bar's length");
  const loose = { kind: "par", position: { x: -5.5, y: 0.2, z: 2.45 } };
  settleOnStand(venue, loose);
  assert.deepEqual(loose.position, { x: 0.5, y: 0, z: -0.05, mount: "left" }, "hung on the nearby bar");
  const uplight = { kind: "flood", position: { x: -6, y: 0.3, z: 0.3 } };
  assert.equal(settleOnStand(venue, uplight), false, "an uplight at the foot of the stand stays on the floor");
  assert.equal(settleOnStand(venue, { kind: "par", position: { x: -0.29, y: 0, z: 0, mount: "left" } }), false, "nothing to correct");
}
console.log("stand ok");
{
  // Not mounted (Maestro Stages store absolute positions), but standing inside a truss: still out of its face.
  const venue = { structures: [{ id: "t", type: "totem", x: -3, y: 0, z: 1.25, width: 0.3, depth: 0.3 }], fixtures: [] };
  const v = headPoint(venue, { name: "Shark", kind: "moving", position: { x: -3, y: 0, z: 0.9, orientation: "side" } });
  assert.ok(Math.abs(v.y - (0.15 + 0.273)) < 1e-9 && v.z === 0.9);
}
console.log("side in truss ok");
{
  // Review fixes: a side head on a stand sits on the T-bar tube, not out at the stand's footprint edge;
  // a PAR dragged well away from its stand comes off it at its stage position.
  const venue = { structures: [{ id: "bar", type: "bar", x: 0, y: 0, z: 2.5, width: 2, depth: 1 }], fixtures: [] };
  const side = { name: "Shark", kind: "moving", position: { x: 0, y: 0, z: -0.3, mount: "bar", orientation: "side", yaw: 90 } };
  const h = headPoint(venue, side);
  assert.ok(Math.abs(h.x - (0.025 + 0.273)) < 1e-9 && Math.abs(h.y) < 1e-9, "side head on a T-bar hugs the tube");
  const par = { kind: "par", position: { x: 0.3, y: 1.5, z: 0, mount: "bar" } };
  assert.ok(settleOnStand(venue, par));
  assert.deepEqual(par.position, { x: 0.3, y: 1.5, z: 2.5 }, "dragged off the stand: unmounted, same place");
}
console.log("review fixes ok");


const twoOutputs = {
  source: { type: "maestro" }, groups: [{ id: "wash", enabled: false }],
  fixtures: [
    { output: "net", universe: 0 }, { output: "other", universe: 1 },
    { output: "usb", universe: null },
    { output: "other", universe: 0, enabled: false },
  ],
};
assert.equal(liveOutput(twoOutputs, 0), "net");
assert.equal(liveOutput(twoOutputs, 1), "other");
assert.equal(liveOutput(twoOutputs, 2), null);
assert.equal(liveOutput({ fixtures: [] }, 0), undefined);
assert.equal(simulationEnabled(twoOutputs, { group: "wash" }), false);
assert.equal(simulationEnabled(twoOutputs, { group: "motion" }), true);
assert.notEqual(stageLayoutKey({ id: "A" }), stageLayoutKey({ id: "B" }));
assert.equal(stageLayoutKey({ id: "A", name: "Old" }), stageLayoutKey({ id: "A", name: "Renamed" }));

const extended = { ext: { colorChannels: [{ r: 0.4, g: 0.2, b: 0.1, w: 0.5, am: 0.3, u: 0.25 }] } };
const extendedLook = cueLook({ patternId: "Still", paletteId: "ext", brightness: 0.5 }, extended, 0, 0);
const multiEmitter = { channels: ["Dimmer", "R", "G", "B", "W", "Amber", "UV"] };
assert.deepEqual(lookToSlots(multiEmitter, extendedLook), [128, 102, 51, 26, 128, 77, 64]);
assert.deepEqual(lookToSlots(multiEmitter, extendedLook, true), [128, 102, 51, 26, 128, 77, 64]);
const neutral = { level: 1, rgb: [160, 128, 100] };
assert.deepEqual(lookToSlots(multiEmitter, neutral, true), [255, 60, 28, 0, 100, 0, 0]);
assert.deepEqual(lookToSlots(multiEmitter, neutral), [255, 160, 128, 100, 0, 0, 0]);
assert.deepEqual(lookToSlots({ channels: ["R", "G", "B"] }, neutral, true), [160, 128, 100]);

{
  const stageWithMode = { ...stage, fixtures: stage.fixtures.map((fixture) => ({ ...fixture, modeName: "Tour Mode" })) };
  const linked = mergeStage(rig, stageWithMode);
  assert.equal(linked.fixtures[0].mode, "Tour Mode");
  assert.equal(linked.fixtures[0].modes[0].name, "Tour Mode");
  assert.deepEqual(mergeStage(linked, { ...stage, fixtures: [] }).fixtures, []);
}

// Colour wheels: a fixed wheel cannot mix, so the viewer shows the wheel colour Maestro can send.
import { nearestWheelStop, wheelColourAt, wheelStops } from "./web/fixture.js";
{
  // A laser's wheel as the Maestro Stage gives it: single values, white as a 190–190 range.
  const c = (name, r, g, b, extra) => ({ name, color: [{ r, g, b }], ...extra });
  const colors = [c("Original Color", 0, 0, 0, { value: 0 }), c("Purple", 0.5, 0, 1, { value: 30 }), c("Red", 1, 0, 0, { value: 60 }),
    c("Yellow", 1, 1, 0, { value: 80 }), c("Green", 0, 1, 0, { value: 110 }), c("Cyan", 0, 1, 1, { value: 130 }),
    c("Blue", 0, 0, 1, { value: 160 }), c("white", 1, 1, 1, { lowValue: 190, highValue: 190 })];
  const stops = wheelStops(colors);
  assert.equal(stops.length, 8, "single values are kept");
  assert.deepEqual(stops.map((s) => [s.min, s.max]), [[0, 15], [16, 45], [46, 70], [71, 95], [96, 120], [121, 145], [146, 175], [176, 255]]);
  assert.equal(stops[7].value, 190);
  const wheel = { index: 0, stops };
  // Palette colours snap to the nearest wheel colour, at full brightness, with white folded in.
  const snap = (rgb, white = 0) => nearestWheelStop(wheel, rgb, white)?.name;
  assert.equal(snap([200, 220, 255], 128), "white", "a cool white");
  assert.equal(snap([105, 60, 165], 20), "Purple", "lavender");
  assert.equal(snap([5, 25, 90]), "Blue", "a dark navy is still blue");
  assert.equal(snap([230, 150, 40]), "Yellow", "warm amber");
  assert.equal(snap([255, 120, 25]), "Red", "orange-gold");
  assert.equal(snap([0, 0, 0]), undefined, "black picks nothing");
  // Art-Net in on the CS-1000: the manual's ranges, by name.
  const laser = { name: "CS-1000RGB MK3", kind: "laser" };
  const at = (v, t = 0) => wheelColourAt(laser, wheel, v, t);
  assert.equal(at(30).name, "Purple");
  assert.equal(at(49).name, "Purple", "25–49 purple, after the manual");
  assert.equal(at(50).name, "Red");
  assert.deepEqual(at(190).rgb, [255, 255, 255]);
  assert.equal(at(190).cycle, false);
  assert.equal(at(10).name, "Original colour");
  assert.ok(at(10).cycle && at(210).cycle && at(210).name === "Automatic effect", "no single colour: a cycle");
  assert.notDeepEqual(at(10, 0).rgb, at(10, 1600).rgb, "the cycle moves on slowly");
  // Any other fixture: the Stage's own stops.
  const spot = { name: "Spot 1", kind: "moving" };
  assert.equal(wheelColourAt(spot, wheel, 44).name, "Purple");
  assert.equal(wheelColourAt(spot, wheel, 46).name, "Red");
  // The simulation writes the wheel value of the nearest colour, and photometry shows that colour.
  const fixture = { ...laser, channels: ["Mode", "Colour"], labels: ["Mode", "Color"], modes: [{ name: "13ch", channels: ["Mode", "Colour"], wheel: { index: 1, stops } }], mode: "13ch", position: { x: 0, y: 0, z: 2 } };
  const look = { level: 1, rgb: [255, 120, 25], pan: 0.5, tilt: 0.5 };
  const slots = lookToSlots(fixture, look);
  assert.equal(slots[1], 60, "red's value");
  slots.look = look;
  const state = photometry(fixture, slots, 0);
  assert.deepEqual(state.rgb, [255, 0, 0], "drawn in red, not orange-gold");
  assert.deepEqual(state.wheel, { name: "Red", cycle: false });
}
console.log("colour wheel ok");

// Browsing cues in fullscreen: the keys map to the dock's Previous / Next and to first / last.
import { cueStep } from "./web/state.js";
{
  const pb = (index, count = 6, mode = "Show") => ({ mode, show: { id: "s", cueCount: count }, cue: { index } });
  assert.deepEqual(cueStep("ArrowRight", pb(2)), { action: "next" });
  assert.deepEqual(cueStep("PageDown", pb(2)), { action: "next" }, "a presentation clicker's Page Down");
  assert.deepEqual(cueStep("ArrowLeft", pb(2)), { action: "previous" });
  assert.deepEqual(cueStep("PageUp", pb(2)), { action: "previous" });
  assert.deepEqual(cueStep("Home", pb(2)), { start: 0 });
  assert.deepEqual(cueStep("End", pb(2)), { start: 5 });
  assert.equal(cueStep("ArrowRight", pb(5)), null, "never past the last cue");
  assert.equal(cueStep("End", pb(5)), null);
  assert.equal(cueStep("ArrowLeft", pb(0)), null, "never before the first cue");
  assert.equal(cueStep("Home", pb(0)), null);
  assert.deepEqual(cueStep("ArrowRight", pb(-1)), { action: "next" }, "no cue playing yet: Next starts");
  assert.equal(cueStep("ArrowRight", pb(2, 6, "Live")), null, "only for a show");
  assert.equal(cueStep("ArrowRight", pb(0, 0)), null, "an empty show");
  assert.equal(cueStep("ArrowUp", pb(2)), null, "↑ ↓ still walk in 3D");
  assert.equal(cueStep("ArrowRight", null), null);
  for (const key of ["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"])
    assert.equal(cueStep(key, { ...pb(1), preview: true }), null);
}
console.log("cue keys ok");
