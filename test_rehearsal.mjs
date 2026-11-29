import assert from "node:assert/strict";
import test from "node:test";
import { analyseAudio, audioKey, cueKey, emptyPlan, markerAt, readPlan, rehearsalCues, studioCues, withMarker, withoutMarker } from "./web/rehearsal.js";
import { cueLook } from "./web/simulate.js";
import { rehearsalMoment } from "./web/rehearsal.js";
import { addSuggestions, designSections, exportDesign, importDesign, sectionLook, suggestSections } from "./web/track-design.js";
import { sampleCoverage } from "./web/coverage.js";
import { beatPosition, gridTicks, snapTime, transitionLoop, waveWindow } from "./web/beatgrid.js";
import { decodeCapture, patchDigest, replayFrame } from "./web/capture.js";

test("markers follow the audio playhead in either direction and retain referenced cues offline", () => {
  const [a, b] = studioCues;
  let plan = withMarker(emptyPlan(), "drop", 66000, "Drop", b);
  plan = withMarker(plan, "build", 1000, "Build-up", a);
  plan = withMarker(plan, "break", 32000, "Break", a);
  assert.equal(markerAt(plan.markers, 0), null);
  assert.equal(markerAt(plan.markers, 66).id, "drop");
  assert.equal(markerAt(plan.markers, 65.999).id, "break");
  assert.equal(markerAt(plan.markers, 1).id, "build");
  assert.throws(() => withMarker(plan, "new", 1000, "Intro", b), /already a marker/);
  plan = withMarker(plan, "break", 68000, "Outro", b);
  assert.equal(markerAt(plan.markers, 67).id, "drop");
  plan = readPlan(JSON.stringify(withoutMarker(plan, "build")));
  assert.equal(Object.keys(plan.cues).length, 1);
  assert.deepEqual(plan.cues[markerAt(plan.markers, 100).cue], b);
});

test("cue references include the show, and include only the palettes used by that cue", () => {
  const params = [{ zone: 2, patternId: "Party", paletteId: "used" }];
  const data = { show: { id: "s1", name: "Set A", cues: [{ id: "c1", name: "Drop", params }] },
    palettes: [{ id: "used", colors: ["#ffcc00"] }, { id: "spare", colors: [] }], zones: { 2: "Wash" } };
  const [cue] = rehearsalCues(data);
  assert.deepEqual(Object.keys(cue.palettes), ["used"]);
  let plan = withMarker(emptyPlan(), "a", 0, "Intro", cue);
  plan = withMarker(plan, "b", 1000, "Break", { ...cue, showId: "s2", showName: "Set B" });
  assert.equal(plan.cues[cueKey("s2", "c1")].showName, "Set B");
  assert.equal(plan.cues[cueKey("s1", "c1")].showName, "Set A");
  assert.throws(() => readPlan('{"version":9}'));
});

test("identical audio bytes reopen the same plan and different recordings stay separate", async () => {
  const buf = new Uint8Array([1, 9, 14]);
  assert.equal(await audioKey(buf), await audioKey(buf.slice()));
  assert.notEqual(await audioKey(buf), await audioKey(new Uint8Array([1, 9, 12])));
});

test("waveform includes the right channel, detects a dance tempo, and handles silence", () => {
  const rate = 12000, frames = 12 * rate;
  const left = new Float32Array(frames), right = new Float32Array(frames);
  const buffer = { sampleRate: rate, length: frames, numberOfChannels: 2, getChannelData: (i) => i ? right : left };
  assert.equal(analyseAudio(buffer).grid, null);
  for (let t = 0.12; t < 12; t += 60 / 128)
    for (let k = 0; k < 440 && Math.round(t * rate) + k < frames; k++)
      right[Math.round(t * rate) + k] = Math.sin(k / 10) * Math.exp(-k / 100);
  const { peaks, grid, onsets } = analyseAudio(buffer);
  assert.ok(Math.max(...peaks) > 0.99 && peaks.some((v) => v === 0));
  assert.ok(Math.abs(grid.bpm - 128) < 0.35);
  assert.ok(Math.abs(grid.offset - 0.12) < 0.03);
  assert.ok(onsets.some((v) => v > 0.9));
});

test("a rehearsed reactive cue uses the track beat or measured pulse and is deterministic when paused", () => {
  const p = { patternId: "Dance", intensity: 1, background: 0 };
  const look = (rhythm) => cueLook(p, {}, 7.25, 0, rhythm);
  assert.ok(look({ beat: 0 }).level > look({ beat: 0.75 }).level);
  assert.deepEqual(look({ beat: -0.25 }), look({ beat: 0.75 }));
  assert.equal(look({ beat: null, pulse: 0.4 }).level, 0.4);
});

test("detects sustained bass changes, a brightening build and a release from the recording", () => {
  const energy = new Float64Array(256).fill(0.8), bass = new Float64Array(256).fill(0.8);
  const treble = new Float64Array(256).fill(0.3);
  for (let i = 64; i < 160; i++) { bass[i] = 0.08; energy[i] = 0.5; treble[i] = 0.2 + 0.7 * (i - 64) / 96; }
  const data = { dynamics: { energy, bass, treble, interval: 0.25 } };
  const rows = suggestSections(data, 64, 120, 0);
  assert.deepEqual(rows.map((s) => s.section), ["Intro", "Break", "Build-up", "Drop"]);
  assert.equal(rows.at(-1).at, 40000);
  bass.fill(0.8); energy.fill(0.8); treble.fill(0.3);
  assert.deepEqual(suggestSections(data, 64, 120, 0).map((s) => s.section), ["Intro"]);
  energy.fill(0);
  assert.deepEqual(suggestSections(data, 64, 120, 0), []);
});

test("suggestions preserve manual markers, support real show cues, ramps and one-beat accents", () => {
  const rows = [{ at: 0, section: "Break", strength: 0.2 }, { at: 2000, section: "Build-up", strength: 0.4 },
    { at: 4000, section: "Drop", strength: 0.9 }];
  let original = { ...emptyPlan(), bpm: 120, downbeat: 0 };
  original = withMarker(original, "manual", 0, "Intro", studioCues[0]);
  const plan = addSuggestions(original, designSections(rows, "progressive"));
  assert.equal(plan.markers[0].id, "manual");
  assert.equal(addSuggestions(plan, designSections(rows, "progressive")).markers.length, 3);
  const a = rehearsalMoment(plan, null, 2, 8), b = rehearsalMoment(plan, null, 3.5, 8);
  const p = a.cue.params.find((p) => p.kind === "par");
  assert.ok(cueLook(p, a.cue.palettes, 0, 0, a).level < cueLook(p, a.cue.palettes, 0, 0, b).level);
  const drop = rehearsalMoment(plan, null, 4, 8), later = rehearsalMoment(plan, null, 4.5, 8);
  const flood = drop.cue.params.find((p) => p.kind === "flood");
  assert.ok(cueLook(flood, drop.cue.palettes, 0, 0, drop).level > cueLook(flood, drop.cue.palettes, 0, 0, later).level);
  assert.equal(designSections(rows, "show", [studioCues[2], studioCues[0]])[0].cue.id, studioCues[0].id);
  assert.throws(() => designSections(rows, "show"), /show with cues/);
  assert.notDeepEqual(sectionLook("melodic", "Groove"), sectionLook("melodic", "Drop"));
});

test("portable track shows bind to the exact file and validate timing and palette snapshots", () => {
  const key = "lightstage/rehearsal/1/" + "a".repeat(64);
  const plan = withMarker(emptyPlan(), "first", 1200, "Groove", studioCues[1]);
  const data = exportDesign(key, "recording.wav", 45, plan);
  assert.deepEqual(importDesign(JSON.stringify(data), key, 45), plan);
  assert.throws(() => importDesign(JSON.stringify(data), key + "b", 45), /different recording/);
  data.plan.markers[0].at = 46000;
  assert.throws(() => importDesign(JSON.stringify(data), key, 45), /marker times/);
  data.plan.markers[0].at = 1200;
  const broken = structuredClone(data);
  Object.values(broken.plan.cues)[0].palettes.blue.colors = {};
  assert.throws(() => importDesign(JSON.stringify(broken), key, 45), /palette/);
  data.plan.cues = {};
  assert.throws(() => importDesign(JSON.stringify(data), key, 45));
});

test("coverage separates floor, rear, dark and unplaced fixtures across a half-open section", () => {
  const fixture = (name, y, pitch, placed = true) => ({ name, kind: "par", channels: ["Dimmer", "R"],
    position: { x: 0, y, z: 2, yaw: y < 0 ? 180 : 0, placed }, optics: { pitch } });
  const rig = { groups: [], structures: [{ type: "floor", x: 0, y: 3, z: 0, width: 6, depth: 6 },
    { type: "booth", x: 0, y: 0, z: 1, width: 2, depth: 1 }], fixtures: [
    fixture("Wash", 1, 60), fixture("Rear", -1, 60), fixture("Dark", 1, 60), fixture("Spare", 1, 60, false)] };
  const visited = [];
  const report = sampleCoverage(rig, 2, 4, (s) => { visited.push(s); return {}; }, (_, i) => i === 2 ? [] : [255, 255]);
  assert.deepEqual(report.rows.map((r) => [r.lit > 0, r.onFloor > 0, r.rear > 0]),
    [[true, true, false], [true, false, true], [false, false, false]]);
  assert.equal(report.rows[1].firstMiss, 2);
  assert.ok(visited.every((s) => s >= 2 && s < 4));
});

test("beatgrid labels the release on bar 121 and keeps the cursor and loops inside the recording", () => {
  const first = 0.176, at = first + 120 * 240 / 124;
  assert.deepEqual(beatPosition(at, 124, first), { bar: 121, beat: 1 });
  assert.equal(beatPosition(0, null, 0), null);
  assert.equal(snapTime(0, 124, first, 390), 0);
  assert.ok(Math.abs(snapTime(at + 0.06, 124, first, 390) - at) < 1e-8);
  const win = waveWindow(at, 390, 124, first, 2, null);
  assert.ok(win.start <= at && win.end > at);
  assert.equal(waveWindow(at + 0.1, 390, 124, first, 2, win), win);
  assert.ok(gridTicks(win.start, win.end, 124, first, 1000).some((t) => t.bar && t.label === "121"));
  assert.ok(gridTicks(0, 390, 124, first, 800).length < 150);
  assert.equal(transitionLoop(0, 5, 124).start, 0);
  assert.equal(transitionLoop(4.9, 5, 124).end, 5);
});

test("capture playback validates the patch, honours signal gaps and seeks backwards", async () => {
  const f = { name: "PAR", address: 3, universe: 0, channels: ["R", "G"] };
  const rig = { name: "Hall", fixtures: [f] }, hash = await patchDigest(rig);
  const data = { format: "lightstage-artnet", version: 1, universe: 0, patch: hash, durationMs: 7100,
    frames: [[-100, 254, btoa("aa")], [30, 255, btoa("bb")], [7000, 1, btoa("cc")]] };
  const frames = decodeCapture(data, hash);
  assert.deepEqual([...replayFrame(frames, 0)], [97, 97]);
  assert.deepEqual([...replayFrame(frames, 7100)], [99, 99]);
  assert.equal(replayFrame(frames, 3100), null);
  assert.deepEqual([...replayFrame(frames, 30)], [98, 98]);
  const other = await patchDigest({ ...rig, fixtures: [{ ...f, address: 4 }] });
  assert.throws(() => decodeCapture(data, other), /patch/);
  assert.throws(() => decodeCapture({ ...data, frames: [[2, 0, "YQ=="]] }, hash), /channel/);
});

test("rehearsal uses measured kicks and energy even on a fixed beatgrid", () => {
  const rate = 12000, seconds = 7;
  const samples = Float32Array.from({ length: seconds * rate }, (_, i) => {
    const t = i / rate;
    const hit = [2.15, 2.65, 3.15, 3.65, 4.15, 4.65].find((at) => t >= at && t < at + 0.18);
    const tone = Math.sin(t * 2 * Math.PI * 900);
    if (hit != null)
      return tone * 0.14 + Math.sin((t - hit) * 2 * Math.PI * 62) * 0.7 * Math.exp(-(t - hit) / 0.055);
    return t < 2 ? 0.015 * tone : 0.14 * tone;
  });
  const analysis = analyseAudio({sampleRate:rate,length:samples.length,numberOfChannels:1,getChannelData:()=>samples});
  const cue = { ...studioCues[0], params:[{patternId:"Dance", brightness:0.9, background:0.35}] };
  const plan = withMarker({...emptyPlan(), bpm:120, downbeat:0}, "drop", 0, "Drop", cue);
  const at = t => rehearsalMoment(plan,analysis,t,seconds);
  const quiet = at(1.17), kick = at(3.17), gap = at(3.4), tail = at(5.6);
  assert.equal(kick.marker, quiet.marker);
  assert.ok(kick.audio.kick > 0.6 && quiet.audio.kick < 0.05);
  assert.ok(kick.audio.kick > gap.audio.kick * 2);
  assert.ok(tail.audio.energy > quiet.audio.energy * 2);
  assert.deepEqual(at(3.17), kick);
  for (const patternId of ["Beam", "Dance", "Party"]) {
    const p = {patternId, brightness:0.9, background:0.35};
    const level = m => cueLook(p,{},m.elapsed,0,m).level;
    assert.ok(level(kick) - level(gap) > 0.12, patternId);
    assert.ok(level(tail) > level(quiet), patternId);
    p.audioReactivity = false;
    assert.equal(level(kick), level(quiet), patternId);
  }
});
