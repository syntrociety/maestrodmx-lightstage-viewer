import { test } from "node:test";
import assert from "node:assert/strict";
import { applyFileRevisions, commitLayout, laserPitch, prepareLayout, releaseMounted, reopenLayout, settleOnStand, trussDropZ, world } from "./web/layout.js";
import { ensureFrontTruss, ensureRearTruss, frontTruss, rearTruss, trussBox } from "./web/truss.js";
import { addDefaultStage, drumRiser, ensureRiser, ensureStage, platformBase, platformTops, stageDeck } from "./web/platform.js";
import { laserOffset, laserRoll } from "./web/fixture.js";
import { aimAngles, aimTargets, applyAims, mirrorAim, mirrorPartner, rebindAimSession, restoreAim, setAim, laserAim, beamRay, blendPose, CINEMATIC_HOLD, cinematicMove, cinematicPose, cinematicShots, goboShafts, headPoint, laserFan, lensEffect, prismFacets, rayExit, roomOf, section } from "./web/scene3d.js";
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
  assert.deepEqual(r.walls.map((w) => w.name), ["back", "left", "right", "front"]);
  assert.equal(r.front, 4 + 4, "the front wall stands beyond the stage");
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
  const live = photometry(laser, [150, 10, 64, 255, 65]);
  assert.equal(live.level, 1);
  assert.deepEqual(live.rgb, [255, 0, 0], "CS-1000 colour 50–74 is red");
  assert.equal(live.laser.roll, 0, "Rotation Z 0–127 turns the pattern, not the fan");
  assert.equal(live.laser.width, 60);
  const catalogue = { ...laser, name: "Back light", profileName: laser.name, labels: ["Operation mode", "Pattern", "Rotation Z", "Size X", "Color change"] };
  for (const [value, mode] of [[0, "Off"], [49, "Off"], [50, "Sound-to-light"], [99, "Sound-to-light"], [100, "Stand-alone"], [149, "Stand-alone"], [150, "DMX"], [255, "DMX"]]) {
    const state = photometry(catalogue, [value, 255, 64, 255, 65]);
    assert.equal(state.laserMode, mode);
    assert.equal(state.level, mode === "DMX" ? 1 : 0);
    assert.equal(Boolean(state.laser), mode === "DMX");
  }
  assert.equal(photometry({ ...laser, name: "Generic laser" }, [40, 10, 64, 255, 20]).level, 1);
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

test("a laser on a tripod just behind the booth shines over the booth and the dancers onto the front wall", () => {
  const rig = {
    structures: [{ type: "booth", x: 0, y: 0, z: 1, width: 2.2, depth: 0.9 }, { type: "floor", x: 0, y: 4.5, z: 0, width: 11, depth: 7 }],
    fixtures: [{ kind: "laser", name: "Laser", channels: [], position: { x: 0, y: -0.8, z: 2.2 } }],
  };
  const laser = rig.fixtures[0];
  const pitch = laserPitch(rig, laser);
  assert.ok(pitch < 0, "aimed slightly upwards by default");
  const up = -Math.tan((pitch * Math.PI) / 180);
  // 2.6 m over the middle of the dance floor, 5.3 m ahead.
  assert.ok(near(2.2 + up * 5.3, 2.6, 0.02));
  const r = roomOf(rig);
  const lens = [0, -0.8 + 0.17, 2.2];
  for (const tilt of [0.5, 0.6, 0.4]) {
    for (const ray of laserFan(laserAim(rig, laser, { pan: 0.5, tilt }), 9, 40)) {
      const exit = rayExit(lens, ray, r);
      if (tilt >= 0.5) {
        assert.equal(exit?.plane.name, "front", "every beam ends on the front wall");
        assert.ok(exit.point[2] > 2 && exit.point[2] < r.height, "above the heads of the audience");
      } else assert.ok(!exit || exit.plane.name === "front", "tilted up, a beam may leave over the walls");
      // Over the booth (its front at y 0.45, top 1 m plus gear) and over the whole dance floor.
      for (const y of [0.45, 1, 4.5, 8]) {
        const t = (y - lens[1]) / ray[1];
        if (tilt >= 0.5) assert.ok(lens[2] + ray[2] * t > (y < 1 ? 1.6 : 2.1), "clears the booth and the dancers at y " + y);
      }
      const ground = rayExit(lens, ray, r, false);
      assert.ok(!ground || ground.point[1] > r.front, "never reaches the floor in the room");
    }
  }
  // A tilt set in the layout wins over the default.
  assert.equal(laserPitch(rig, { ...laser, position: { ...laser.position, pitch: 10 } }), 10);
});

test("a rig file position with a higher revision wins over the saved layout, once and only for that fixture", () => {
  const saved = { fixtures: [
    { name: "CS-1000RGB MK3", kind: "laser", address: 495, position: { x: 0, y: -1.5, z: 0.9, yaw: 12 } },
    { name: "Compar 50 · 1", kind: "par", address: 33, position: { x: -3, y: 0, z: 2.4, yaw: 30 } },
  ] };
  const file = { fixtures: [
    { name: "CS-1000RGB MK3", kind: "laser", address: 495, position: { x: 0, y: -0.8, z: 2.2, revision: 1 } },
    { name: "Compar 50 · 1", kind: "par", address: 33, position: { x: 9, y: 9, z: 9 } },
  ] };
  assert.equal(applyFileRevisions(saved, file).length, 1);
  assert.deepEqual(saved.fixtures[0].position, { x: 0, y: -0.8, z: 2.2, revision: 1 });
  assert.deepEqual(saved.fixtures[1].position, { x: -3, y: 0, z: 2.4, yaw: 30 }, "other fixtures keep the browser layout");
  saved.fixtures[0].position.z = 2.3; // moved again in the browser afterwards
  assert.equal(applyFileRevisions(saved, file).length, 0, "the same revision is applied only once");
  assert.equal(saved.fixtures[0].position.z, 2.3);
  // Matched by address when the name differs.
  const renamed = { fixtures: [{ name: "Laser", kind: "laser", address: 495, position: { x: 1, y: 1, z: 1 } }] };
  assert.equal(applyFileRevisions(renamed, file).length, 1);
});

test("file position revisions follow their Stage identity", () => {
  const stage = (id) => ({ type: "maestro", id, name: "Demo club" });
  const fixture = { kind: "par", name: "Wash", address: 1, position: { x: 2 } };
  const target = { source: stage("A"), fixtures: [structuredClone(fixture)] };
  const file = { source: stage("B"), fixtures: [{ ...fixture, position: { x: 8, revision: 2 } }] };
  assert.equal(applyFileRevisions(target, file).length, 0);
  delete file.source;
  assert.equal(applyFileRevisions(target, file).length, 0);
  file.source = stage("A");
  assert.equal(applyFileRevisions(target, file).length, 1);
});

test("an active aim and a group undo resolve the new fixture objects after a patch refresh", () => {
  const rig = aimRig();
  rig.fixtures.forEach((f, i) => { f.maestroId = "id" + i; });
  const original = rig.fixtures[0];
  const undo = setAim(rig, original, "danceFloor", { wholeGroup: true });
  const next = structuredClone(rig);
  const pick = { f: original, hover: [0, 4, 0] };
  const rebound = rebindAimSession(next.fixtures, pick, undo);
  assert.equal(rebound.pick.f, next.fixtures[0]);
  restoreAim(rebound.undo);
  assert.equal(next.fixtures[0].position.aim, undefined);
  assert.equal(original.position.aim.target, "danceFloor");
  assert.equal(rebindAimSession([next.fixtures[0]], pick, undo).undo, null);
  assert.deepEqual(rebindAimSession([], pick, undo), { pick: null, undo: null });
});

// A small symmetric rig: two totems with a PAR each (group Wash), a booth and a dance floor.
const aimRig = () => prepareLayout({
  groups: [{ id: "wash", name: "Wash" }],
  structures: [
    { id: "tl", name: "Totem L", type: "totem", x: -3, y: 0, z: 2, width: 0.4, depth: 0.4 },
    { id: "tr", name: "Totem R", type: "totem", x: 3, y: 0, z: 2, width: 0.4, depth: 0.4 },
    { id: "booth", name: "Booth", type: "booth", x: 0, y: 0, z: 1, width: 2, depth: 1 },
    { id: "floor", name: "Floor", type: "floor", x: 0, y: 4, z: 0, width: 8, depth: 4 },
  ],
  fixtures: [
    { name: "PAR Links", kind: "par", group: "wash", channels: ["R"], position: { x: -3, y: 0, z: 2.2 } },
    { name: "PAR Rechts", kind: "par", group: "wash", channels: ["R"], position: { x: 3, y: 0, z: 2.2 } },
  ],
});
const lensOfPar = (rig, f) => [f.position.x, f.position.y, f.position.z];

test("an aim target gives the heading and tilt from the lens to the target", () => {
  assert.deepEqual(aimAngles([0, 4, -3]), { yaw: 0, pitch: 36.9 });
  assert.deepEqual(aimAngles([-1, 0, 0]), { yaw: -90, pitch: 0 });
  assert.equal(aimAngles([0, 0, 0]), null);
  const rig = aimRig();
  const [left] = rig.fixtures;
  setAim(rig, left, "danceFloor");
  const lens = lensOfPar(rig, left), target = aimTargets(rig).danceFloor;
  assert.deepEqual(target, [0, 4, 0]);
  const expect = aimAngles(target.map((n, k) => n - lens[k]));
  assert.equal(left.position.yaw, expect.yaw);
  assert.equal(left.position.pitch, expect.pitch);
  assert.deepEqual(left.position.aim, { target: "danceFloor", scope: "own", group: "wash" });
});

test("moving the totem keeps the light on its target", () => {
  const rig = aimRig();
  const [left] = rig.fixtures;
  setAim(rig, left, "danceFloor");
  const before = left.position.yaw;
  // The totem moves further out, and the PAR on it with it (as the layout editor does).
  rig.structures[0].x = -5;
  left.position.x = -5;
  assert.ok(applyAims(rig), "the aim is recomputed");
  const lens = lensOfPar(rig, left);
  assert.ok(left.position.yaw > before, "turned further in");
  assert.equal(left.position.yaw, aimAngles([0 - lens[0], 4 - lens[1], 0 - lens[2]]).yaw);
  // A target moved in the layout JSON moves the light too.
  rig.targets = { danceFloor: [0, 6, 0] };
  applyAims(rig);
  assert.equal(left.position.yaw, aimAngles([0 - lens[0], 6 - lens[1], 0 - lens[2]]).yaw);
});

test("a group aims in parallel from its middle, or every fixture at one point", () => {
  const rig = aimRig();
  const [left, right] = rig.fixtures;
  setAim(rig, left, "audienceLeft", { wholeGroup: true, mode: "parallel" });
  assert.equal(left.position.yaw, right.position.yaw, "parallel: one direction");
  assert.equal(left.position.pitch, right.position.pitch);
  // From the middle of the two lenses (0, 0, 2.2) to audience left (-2, 4, 0).
  assert.deepEqual({ yaw: left.position.yaw, pitch: left.position.pitch }, aimAngles([-2, 4, -2.2]));
  setAim(rig, left, "danceFloor", { wholeGroup: true, mode: "point" });
  assert.ok(left.position.yaw > 0 && right.position.yaw < 0, "to one point: both turn inwards");
  assert.equal(left.position.yaw, -right.position.yaw);
  assert.equal(right.position.aim.scope, "own");
});

test("mirroring copies an aim across the centre line, and undo puts it back", () => {
  const rig = aimRig();
  const [left, right] = rig.fixtures;
  assert.equal(mirrorPartner(rig, left), right, "matched by position");
  right.position.x = 1; // no longer mirrored in place: matched by its name instead
  assert.equal(mirrorPartner(rig, left), right, "matched by Links/Rechts");
  right.position.x = 3;
  setAim(rig, left, "audienceLeft");
  const { undo, count } = mirrorAim(rig, left);
  assert.equal(count, 1);
  assert.equal(right.position.aim.target, "audienceRight");
  assert.equal(right.position.yaw, -left.position.yaw);
  assert.equal(right.position.pitch, left.position.pitch);
  restoreAim(undo);
  assert.equal(right.position.aim, undefined, "undo restores the partner");
  // Without a target the heading is mirrored as it is.
  delete left.position.aim;
  left.position.yaw = 25;
  left.position.pitch = 40;
  mirrorAim(rig, left);
  assert.equal(right.position.yaw, -25);
  assert.equal(right.position.pitch, 40);
  // Undo of a group aim restores every member.
  const before = rig.fixtures.map((f) => [f.position.yaw, f.position.pitch]);
  restoreAim(setAim(rig, left, "booth", { wholeGroup: true, mode: "point" }));
  assert.deepEqual(rig.fixtures.map((f) => [f.position.yaw, f.position.pitch]), before);
});

test("a laser fans out to both sides of its aim, and moves left and right of centre", () => {
  // Channels as a Maestro Stage gives them: Offset X/Y as pan and tilt, Size X driven as the
  // laser's dimmer, Rotation Z held at a pattern angle.
  const laser = { kind: "laser", name: "CS-1000RGB MK3", channels: ["Modes", "Rotation Z-Axis", "Pan", "Tilt", "Dimmer", "Color"],
    labels: ["Modes", "Rotation Z-Axis", "Offset X-Axis", "Offset Y-Axis", "Size X", "Color"], position: { x: 0, y: -0.8, z: 2.2, yaw: 0, pitch: -4.3 } };
  const rig = { structures: [], fixtures: [laser] };
  const slots = [200, 48, 128, 128, 0, 30];
  const side = (look) => {
    const v = Object.assign([...slots], { look });
    const state = photometry(laser, v, 0);
    assert.equal(state.laser.roll, 0, "a flat fan");
    assert.equal(state.laser.width, 40, "Size X as a dimmer does not narrow the fan");
    const aim = laserAim(rig, laser, state);
    const xs = laserFan(aim, state.laser.count, state.laser.width, state.laser.roll).map((d) => Math.atan2(d[0], d[1]) * 180 / Math.PI);
    return { aim: Math.atan2(aim[0], aim[1]) * 180 / Math.PI, left: Math.min(...xs), right: Math.max(...xs) };
  };
  const centre = side({ level: 0.6, rgb: [255, 0, 255], pan: 0.5, tilt: 0.5 });
  assert.ok(near(centre.aim, 0, 1e-6) && near(centre.left, -20, 0.2) && near(centre.right, 20, 0.2) && near(centre.left, -centre.right, 1e-6), "centred: 20° to either side");
  const left = side({ level: 0.6, rgb: [255, 0, 255], pan: 0.3, tilt: 0.5 });
  const right = side({ level: 0.6, rgb: [255, 0, 255], pan: 0.7, tilt: 0.5 });
  assert.ok(left.aim < 0 && right.aim > 0 && near(left.aim, -right.aim, 1e-6), "the zone's motion swings it both ways");
  assert.ok(left.left < 0 && left.right > 0, "still spreading to both sides of its own aim");
  // On Art-Net: Offset 0–127 is a position (64 centred), 128–255 a sweep around the centre.
  assert.ok(near(laserOffset(64, 0), 64 / 127) && laserOffset(0, 0) === 0 && laserOffset(127, 0) === 1);
  const sweep = [0, 0.4, 0.8, 1.2, 1.6, 2, 2.4, 2.8].map((t) => laserOffset(200, t));
  assert.ok(Math.min(...sweep) < 0.4 && Math.max(...sweep) > 0.6, "automatic movement goes both ways");
  // Rotation Z: 0–127 keeps the fan flat; 128–191 turns it counterclockwise, 192–255 clockwise.
  assert.equal(laserRoll(48, 5), 0);
  assert.ok(laserRoll(150, 1) < 0 && laserRoll(220, 1) > 0);
});

test("a back truss spans the stage behind the booth", () => {
  const rig = {
    structures: [
      { id: "b", name: "DJ booth", type: "booth", x: 1, y: -2, z: 1, width: 2, depth: 1 },
      { id: "f", name: "Dance floor", type: "floor", x: 1, y: 3, z: 0, width: 8, depth: 6 },
    ],
    fixtures: [{ kind: "par", name: "PAR", position: { x: 2, y: 1, z: 2.5, placed: true } }],
  };
  const spec = rearTruss(rig, "back");
  assert.equal(spec.type, "truss");
  assert.ok(spec.y < -2, "behind the booth");
  assert.ok(spec.width >= 8, "at least as wide as the dance floor");
  assert.equal(spec.z, 3.2);
  assert.equal(ensureRearTruss(rig), true);
  assert.equal(rig.showScenery, true);
  assert.equal(rig.structures.at(-1).type, "truss");
  assert.ok(rig.structures.at(-1).y < -2);
  rig.structures.pop();
  assert.equal(ensureRearTruss(rig), false, "removing it sticks");
});

test("a PAR hangs under the truss and comes off when dragged clear", () => {
  const truss = { id: "t", name: "Back truss", type: "truss", x: 0, y: -1, z: 3.2, width: 6, depth: 0.29 };
  const par = { kind: "par", name: "PAR", position: { x: 1.2, y: -0.9, z: 3 } };
  const rig = prepareLayout({ name: "rig", structures: [truss], fixtures: [par] });
  assert.equal(settleOnStand(rig, par), true);
  assert.equal(par.position.mount, "t");
  assert.equal(par.position.y, 0);
  const hung = trussBox(truss).bottom - 0.02;
  assert.ok(Math.abs(world(rig, par).z - hung) < 1e-9);
  truss.x = 2;
  assert.equal(world(rig, par).x, 2 + par.position.x);
  par.position.y = 2;
  assert.equal(settleOnStand(rig, par), true);
  assert.equal(par.position.mount, undefined);
  assert.equal(settleOnStand(rig, par), false, "a light in front of the span stays where it is");
});

test("stage, drum riser and front truss are separate pieces", () => {
  const rig = { structures: [], fixtures: [] };
  assert.equal(ensureRearTruss(rig), true);
  assert.equal(ensureStage(rig), true);
  assert.equal(ensureRiser(rig), true);
  assert.equal(ensureFrontTruss(rig), true);
  const back = rig.structures.find((s) => s.name === "Back truss");
  const stage = rig.structures.find((s) => s.type === "stage");
  const riser = rig.structures.find((s) => s.type === "riser");
  const front = rig.structures.find((s) => s.name === "Front truss");
  assert.ok(stage.y > back.y, "the deck sits in front of the back truss");
  assert.equal(stage.z, 0.6);
  assert.ok(riser.y < stage.y, "the riser is upstage on the deck");
  assert.equal(riser.z, 1);
  assert.equal(platformBase(rig, riser), stage.z);
  assert.ok(front.y > stage.y, "the front truss hangs over the downstage edge");
  assert.ok(front.z > back.z, "the front truss hangs higher than the back one");
  assert.equal(front.z, back.z + 0.4);
  const again = stageDeck(rig, "extra");
  assert.notEqual(again.id, stage.id);
  assert.ok(again.y > stage.y, "another stage is its own deck, further downstage");
  rig.structures = rig.structures.filter((s) => s.type !== "riser");
  assert.equal(ensureRiser(rig), false, "removing the riser sticks");
  assert.equal(frontTruss(rig, "front").name, "Front truss");
  assert.equal(drumRiser({ structures: [] }, "solo").name, "Drum riser");
});

test("removing a truss detaches hung fixtures and the layout reopens", () => {
  const truss = { id: "t", name: "Back truss", type: "truss", x: 0, y: -1, z: 3.2, width: 6, depth: 0.29 };
  const par = { kind: "par", name: "PAR", position: { x: 1, y: -1, z: 3 } };
  const rig = { name: "rig", structures: [truss], fixtures: [par], groups: [] };
  assert.equal(settleOnStand(rig, par), true);
  const place = world(rig, par);
  releaseMounted(rig, truss);
  rig.structures = rig.structures.filter((s) => s !== truss);
  assert.equal(par.position.mount, undefined);
  assert.equal(par.position.x, place.x);
  assert.equal(par.position.y, place.y);
  assert.equal(par.position.z, place.z);
  const opened = reopenLayout(JSON.parse(JSON.stringify(rig)));
  assert.equal(opened.structures.length, 0);
  assert.equal(opened.fixtures[0].position.mount, undefined);
  assert.equal(opened.fixtures[0].position.z, place.z);
});

test("opening a measured rig saves and reopens without moving fixtures", () => {
  const par = { kind: "par", name: "PAR", position: { x: 0, y: 0.35, z: 3, placed: true } };
  const mark = { kind: "par", name: "Upstage", position: { x: 0, y: -2, z: 2, placed: true } };
  const rig = { name: "Flourish", structures: [], fixtures: [mark, par], groups: [] };
  const hazard = structuredClone(rig);
  assert.equal(ensureRearTruss(hazard), true);
  assert.equal(ensureStage(hazard), true);
  assert.equal(ensureRiser(hazard), true);
  assert.equal(ensureFrontTruss(hazard), true);
  assert.equal(settleOnStand(hazard, hazard.fixtures[1]), true);
  assert.notEqual(hazard.fixtures[1].position.z, 3, "this PAR would be pulled onto a generated front truss");

  const opened = reopenLayout(structuredClone(rig));
  assert.equal(opened.structures.length, 0);
  assert.equal(opened.fixtures[1].position.y, 0.35);
  assert.equal(opened.fixtures[1].position.z, 3);
  const again = reopenLayout(JSON.parse(JSON.stringify(opened)));
  assert.equal(again.fixtures[1].position.z, 3);

  const added = structuredClone(rig);
  assert.equal(addDefaultStage(added), true);
  assert.equal(added.fixtures[1].position.z, 3);
  assert.equal(added.fixtures[1].position.mount, undefined);
  const kept = reopenLayout(JSON.parse(JSON.stringify(added)));
  assert.ok(kept.structures.some((s) => s.type === "truss"));
  assert.equal(kept.fixtures[1].position.z, 3);
  assert.equal(kept.fixtures[1].position.mount, undefined);
});

test("generated scenery stays inside the layout and an invalid draft is not kept", () => {
  const rig = {
    name: "edge",
    structures: [],
    groups: [],
    fixtures: [{ kind: "par", name: "PAR", position: { x: 0, y: -100, z: 2, placed: true } }],
  };
  assert.equal(rearTruss(rig, "back"), null);
  assert.equal(ensureRearTruss(rig), false);
  assert.equal(rig.structures.length, 0);
  const opened = reopenLayout(JSON.parse(JSON.stringify(rig)));
  assert.equal(opened.fixtures[0].position.y, -100);
  assert.equal(drumRiser({ structures: [{ id: "s", name: "Stage", type: "stage", x: 0, y: 0, z: 30, width: 6, depth: 3 }] }, "r"), null);
  assert.equal(stageDeck({ structures: [{ id: "t", name: "Truss", type: "truss", x: 0, y: 99, z: 3.2, width: 6, depth: 0.29 }] }, "deck"), null);

  const previous = reopenLayout({
    name: "ok",
    structures: [],
    groups: [],
    fixtures: [{ kind: "par", name: "PAR", position: { x: 0, y: 0, z: 2 } }],
  });
  const bad = structuredClone(previous);
  bad.structures.push({ id: "bad", name: "Back truss", type: "truss", x: 0, y: -100.8, z: 3.2, width: 6, depth: 0.29 });
  assert.equal(commitLayout(previous, bad), previous);
  assert.doesNotThrow(() => reopenLayout(structuredClone(previous)));
});

test("a flood dropped on a truss takes the hang height and a resized truss keeps its PAR", () => {
  const truss = { id: "t", name: "Truss", type: "truss", x: 0, y: 0, z: 3.2, width: 6, depth: 0.29 };
  const flood = { kind: "flood", name: "Flood", position: { x: 0.4, y: 0.1, z: 0.3 } };
  const rig = { name: "rig", structures: [truss], fixtures: [flood], groups: [] };
  const hang = trussDropZ(rig, flood.position.x, flood.position.y);
  assert.ok(hang > 2);
  flood.position.z = hang;
  assert.equal(settleOnStand(rig, flood), true);
  assert.equal(flood.position.mount, "t");
  const away = { kind: "flood", name: "Uplight", position: { x: 0, y: 3, z: 0.3 } };
  assert.equal(trussDropZ(rig, away.position.x, away.position.y), null);
  assert.equal(settleOnStand(rig, away), false);
  assert.equal(away.position.z, 0.3);

  const wide = { id: "w", name: "Truss", type: "truss", x: 0, y: 0, z: 3.2, width: 6, depth: 1 };
  const par = { kind: "par", name: "PAR", position: { x: 0, y: 0, z: 2.2 } };
  const sized = { name: "rig", structures: [wide], fixtures: [par], groups: [] };
  assert.equal(settleOnStand(sized, par), true);
  wide.depth = 0.29;
  assert.equal(settleOnStand(sized, par), true);
  assert.equal(par.position.mount, "w");
  assert.ok(Math.abs(world(sized, par).z - (3.2 - 0.31)) < 1e-9);
});

test("a downward beam lands on a raised stage", () => {
  const rig = {
    structures: [{ id: "s", name: "Stage", type: "stage", x: 0, y: 0, z: 0.6, width: 6, depth: 3 }],
    fixtures: [],
  };
  const room = roomOf(rig);
  const tops = platformTops(rig);
  const hit = rayExit([0, 0, 2], [0, 0, -1], room, false, tops);
  assert.equal(hit.plane.name, "stage");
  assert.ok(Math.abs(hit.point[2] - 0.6) < 1e-9);
  const beside = rayExit([10, 0, 2], [0, 0, -1], room, false, tops);
  assert.equal(beside.plane.name, "floor");
  assert.equal(beside.point[2], 0);
  const patch = section([0, 0, 2], [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]], { o: [0, 0, 0.6], n: [0, 0, 1] });
  assert.ok(patch.length >= 3 && patch.every((p) => Math.abs(p[2] - 0.6) < 1e-9));
});
