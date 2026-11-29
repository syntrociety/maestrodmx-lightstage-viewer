import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareLayout } from "./web/layout.js";
import { beamRay, blendPose, CINEMATIC_HOLD, cinematicMove, cinematicPose, cinematicShots, goboShafts, headPoint, laserFan, lensEffect, prismFacets, rayExit, roomOf, section } from "./web/scene3d.js";
import { goboPattern, GOBOS, prismFacetCount, wheelSpin } from "./web/models.js";
import { applyMode, currentMode, photometry } from "./web/fixture.js";

test("a mounted lens keeps its world position when scenery moves", () => {
  const bar = { id: "bar", name: "Bar", type: "bar", x: -6, y: 1, z: 2.5, width: 2, depth: 1 };
  const lamp = { position: { mount: "bar", x: 0.4, y: 0, z: -0.1 } };
  prepareLayout({ structures: [bar], fixtures: [lamp] });
  bar.x += 2;
  assert.deepEqual(lamp.position, { x: -5.6, y: 1, z: 2.4 });
});

test("beam centre accounts for lens height, aim and signed moving-head travel", () => {
  const lamp = { kind: "moving", position: { x: 1, y: 3, z: 2, pitch: 45, panTravel: -180 } };
  const sample = (pan, tilt) => beamRay({ structures: [] }, lamp, { pan, tilt }).hit;
  const close = (actual, expected) => expected.forEach((v, i) => assert.ok(Math.abs(actual[i] - v) < 1e-9));
  // The position is the underside of the base; the beam leaves the head above it.
  const lens = headPoint({ structures: [] }, lamp).z;
  close(sample(0.5, 0.5), [1, 3 + lens, 0]);
  close(sample(1, 0.5), [1 - lens, 3, 0]);
  assert.equal(sample(0.5, 0), null);
});

test("equal channel counts can decode differently and invalid changes preserve the patch", () => {
  const modes = [{ name: "RGB", channels: ["R", "G", "B"] }, { name: "Motion", channels: ["Pan", "PanFine", "Tilt"] }];
  const fixture = { modes, address: 510 };
  applyMode(fixture, modes[0]);
  assert.deepEqual(photometry(fixture, [255, 0, 127]).rgb, [255, 0, 127]);
  applyMode(fixture, modes[1]);
  assert.equal(currentMode(fixture).name, "Motion");
  assert.equal(photometry(fixture, [0, 255, 0]).pan, 255 / 65535);
  assert.throws(() => applyMode(fixture, { name: "Long", channels: ["R", "G", "B", "W"] }));
  assert.equal(fixture.mode, "Motion");
});

const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const room = () =>
  roomOf({ structures: [{ type: "booth", x: 0, y: 0, z: 1, width: 2, depth: 1 }], fixtures: [{ kind: "par", position: { x: 3, y: 4, z: 2 } }] });

test("the room is sized from the stage: a back wall behind the booth and two side walls", () => {
  const r = room();
  assert.deepEqual(r.walls.map((w) => w.name), ["back", "left", "right"]);
  assert.equal(r.back, -0.5 - 1.5);
  assert.equal(r.left, -1 - 2);
  assert.equal(r.right, 3 + 2);
  assert.equal(r.height, 4);
  // A layout can name its own walls, or none.
  assert.deepEqual(roomOf({ structures: [], fixtures: [], room: { walls: ["back"], back: -4 } }).walls.map((w) => w.o[1]), [-4]);
  assert.deepEqual(roomOf({ structures: [], fixtures: [], room: { walls: [] } }).walls, []);
});

test("a ray stops at the first floor or wall it meets, and leaves an open room", () => {
  const r = room();
  const down = rayExit([0, 0, 2], [0, Math.SQRT1_2, -Math.SQRT1_2], r);
  assert.equal(down.plane.name, "floor");
  assert.ok(near(down.point[1], 2) && near(down.point[2], 0));
  const left = rayExit([0, 0, 2], [-1, 0, 0], r);
  assert.equal(left.plane.name, "left");
  assert.ok(near(left.t, 3) && near(left.point[0], -3));
  assert.equal(rayExit([0, 0, 2], [-1, 0, 0], r, false), null, "without walls a level ray never lands");
  assert.equal(rayExit([0, 0, 2], [0, 0, 1], r), null, "straight up leaves the room");
  assert.equal(rayExit([0, 0, 2], [-0.6, 0, 0.8], r), null, "above the wall leaves the room");
});

test("a cone meets a plane in an outline around where its axis lands", () => {
  const r = room();
  // A 20° cone pointing straight at the back wall from 3 m in front of it.
  const p = [0, 1, 2], slope = Math.tan((10 * Math.PI) / 180);
  const ends = Array.from({ length: 12 }, (_, k) => {
    const a = (k * Math.PI) / 6;
    return [p[0] + Math.cos(a) * slope * 10, p[1] - 10, p[2] + Math.sin(a) * slope * 10];
  });
  const back = r.walls.find((w) => w.name === "back");
  const outline = section(p, ends, back);
  assert.equal(outline.length, 12);
  for (const q of outline) {
    assert.ok(near(q[1], r.back), "on the wall");
    assert.ok(near(Math.hypot(q[0] - p[0], q[2] - p[2]), slope * 3, 1e-6), "a circle of the cone's radius at 3 m");
  }
  assert.deepEqual(section(p, ends, r.floor), [], "the floor is never reached");
  assert.deepEqual(section([0, -5, 2], ends, back), [], "a lens behind the wall lights nothing on it");
});

test("a laser fan spreads its beams evenly and symmetrically around the aim", () => {
  const d = [0, 1, 0];
  const fan = laserFan(d, 9, 40);
  assert.equal(fan.length, 9);
  for (const v of fan) assert.ok(near(Math.hypot(...v), 1), "unit beams");
  const angle = (v) => (Math.atan2(v[0], v[1]) * 180) / Math.PI;
  assert.ok(near(angle(fan[4]), 0), "middle beam on the aim");
  assert.ok(near(Math.abs(angle(fan[0])), 20) && near(angle(fan[0]), -angle(fan[8])), "outer beams at ±half the width");
  assert.ok(fan.every((v) => near(v[2], 0)), "roll 0 is a flat fan");
  const turned = laserFan(d, 9, 40, Math.PI / 2);
  assert.ok(turned.every((v) => near(v[0], 0)), "a quarter roll stands the fan upright");
  assert.deepEqual(laserFan(d, 1, 40), [d]);
});

test("a laser takes its look from the simulation or from its own channels", () => {
  const laser = { kind: "laser", name: "CS-1000RGB MK3", channels: ["Mode", "Pattern", "Rotation Z", "Size X", "Colour"], position: { x: 0, y: 0, z: 1 } };
  const slots = [0, 0, 0, 0, 0];
  slots.look = { level: 0.4, rgb: [0, 255, 0], pan: 0.7, tilt: 0.5 };
  const sim = photometry(laser, slots);
  assert.equal(sim.level, 0.4);
  assert.deepEqual(sim.rgb, [0, 255, 0]);
  assert.equal(sim.pan, 0.7);
  assert.equal(sim.laser.count, 9);
  assert.equal(photometry(laser, [0, 10, 0, 0, 0]).level, 0, "Mode 0 is off");
  const live = photometry(laser, [100, 10, 64, 255, 20]);
  assert.equal(live.level, 1);
  assert.deepEqual(live.rgb, [255, 0, 0], "Colour 16–49 is red");
  assert.ok(near(live.laser.roll, (64 / 255) * 2 * Math.PI));
  assert.equal(live.laser.width, 60);
  assert.deepEqual(photometry(laser, [100, 0, 0, 0, 0]).rgb, [255, 255, 255], "Colour 0 is all colours");
});

test("a prism splits the beam into evenly spaced facets that turn with its rotation", () => {
  const angles = prismFacets(5, 0.3);
  assert.equal(angles.length, 5);
  angles.forEach((a, k) => assert.ok(near(a, 0.3 + (k * 2 * Math.PI) / 5)));
  assert.equal(prismFacetCount(0), 0, "0–7 is out of the beam");
  assert.equal(prismFacetCount(7), 0);
  assert.equal(prismFacetCount(8), 3);
  assert.equal(prismFacetCount(60), 4);
  assert.equal(prismFacetCount(255), 8);
  assert.ok(near(wheelSpin(127, 0), 2 * Math.PI) && near(wheelSpin(0, 5000), 0), "0–127 indexes an angle");
  assert.ok(wheelSpin(150, 1000) > 0 && wheelSpin(220, 1000) < 0, "128–191 clockwise, 192–255 counterclockwise");
  assert.ok(wheelSpin(191, 1000) > wheelSpin(128, 1000), "faster towards the top of the range");
  // Through photometry and lensEffect: a profile with a prism channel gets facets; without, nothing changes.
  const spot = { kind: "moving", name: "Spot 1", channels: ["Dimmer", "R", "G", "B", "Prism", "Prism rotation"], position: { x: 0, y: 0, z: 3 } };
  const lit = photometry(spot, [255, 255, 255, 255, 120, 64], 0);
  assert.deepEqual(lit.prism.facets, 5);
  const fx = lensEffect(spot, lit, 0);
  assert.equal(fx.facets, 5);
  assert.ok(fx.split > 0 && near(fx.spin, (64 / 127) * 2 * Math.PI));
  assert.equal(photometry(spot, [255, 255, 255, 255, 0, 64], 0).prism, null);
  const plain = { ...spot, channels: ["Dimmer", "R", "G", "B"] };
  assert.equal(lensEffect(plain, photometry(plain, [255, 255, 255, 255], 0)).split, 0);
});

test("a gobo channel picks a pattern, and the pattern gives shafts inside the beam", () => {
  assert.equal(goboPattern(0), null, "0–7 is open");
  assert.equal(goboPattern(8), "dots");
  assert.equal(goboPattern(24), "star");
  assert.equal(goboPattern(40), "ring");
  assert.equal(goboPattern(56), "breakup");
  assert.equal(goboPattern(72), "dots", "the wheel repeats");
  for (const name of GOBOS) {
    const shafts = goboShafts(name);
    assert.ok(shafts.length >= 5, name);
    assert.ok(shafts.every(([x, y]) => Math.hypot(x, y) <= 1), name + " inside the beam");
  }
  const spot = { kind: "moving", name: "Spot 1", channels: ["Dimmer", "R", "G", "B", "Gobo", "Gobo rotation"], position: { x: 0, y: 0, z: 3 } };
  const state = photometry(spot, [255, 255, 255, 255, 30, 160], 1000);
  assert.equal(state.gobo.pattern, "star");
  assert.ok(state.gobo.angle > 0);
  assert.equal(photometry(spot, [255, 255, 255, 255, 3, 0], 0).gobo, null);
});

test("the cinematic camera holds, eases to the next shot and turns the short way", () => {
  const a = { eye: [0, 0, 1], yaw: 3, pitch: 0 }, b = { eye: [10, 0, 3], yaw: -3, pitch: -0.4 };
  assert.deepEqual(blendPose(a, b, 0), { eye: [0, 0, 1], yaw: 3, pitch: 0 });
  const end = blendPose(a, b, 1);
  assert.ok(near(end.eye[0], 10) && near(end.pitch, -0.4));
  assert.ok(near(end.yaw, 3 + (2 * Math.PI - 6)), "through ±π, not the long way round");
  assert.ok(blendPose(a, b, 0.1).eye[0] < 1, "eased: slow out of the start");
  assert.ok(near(blendPose(a, b, 0.5).eye[0], 5), "halfway at half time");
  const shots = cinematicShots({ structures: [{ type: "booth", x: 0, y: 0, z: 1, width: 2, depth: 1 }, { type: "floor", x: 0, y: 4, width: 6, depth: 4 }], fixtures: [] });
  assert.ok(shots.length >= 6);
  for (const s of shots) assert.ok(s.eye.every(Number.isFinite) && Number.isFinite(s.yaw) && Number.isFinite(s.pitch));
  for (let k = 0; k < 7; k++) assert.ok(cinematicMove(k) >= 6 && cinematicMove(k) <= 12);
  const hold = cinematicPose(shots, 0, CINEMATIC_HOLD - 0.1);
  assert.deepEqual(hold.pose.eye, shots[0].eye, "holding on the first shot");
  const done = cinematicPose(shots, 0, CINEMATIC_HOLD + cinematicMove(0));
  assert.ok(done.pose.eye.every((n, i) => near(n, shots[1].eye[i])), "arrives at the next shot");
  assert.ok(near(done.over, 0));
});
