import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareLayout } from "./web/layout.js";
import { beamRay, headPoint } from "./web/scene3d.js";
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
