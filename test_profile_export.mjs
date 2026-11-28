import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { buildMaestroProfile } from "./web/profile-export.js";
import { readProfile } from "./web/fixture.js";

const catalog = JSON.parse(await readFile(new URL("./web/fixture-catalog.json", import.meta.url)));
const draftFor = (name) => structuredClone(catalog.find((profile) => profile.name === name));
function selectAll(draft) {
  for (const mode of draft.modes) mode.include = true;
}

test("a comparison between same-size Ayra modes preserves their different DMX order", () => {
  const draft = draftFor("Compar 50");
  selectAll(draft);
  assert.throws(() => buildMaestroProfile(draft), /Review every/);
  for (const mode of draft.modes) mode.reviewed = true;
  const result = buildMaestroProfile(draft);
  const slots = readProfile(result);
  assert.equal(result.type, "FIXTURE_PROFILE");
  assert.deepEqual(slots.map((mode) => mode.channels.length), [2, 3, 3, 4, 5, 6, 9]);
  assert.deepEqual(slots[1].channels, ["R", "G", "B"]);
  assert.equal(slots[2].channels[0], "Dimmer");
  assert.equal(new Set(result.fixtureProfile.mode.map((mode) => mode.id)).size, 7);
});

test("Shark's 8-channel colour-wheel uses only verified static colour steps", () => {
  const draft = draftFor("Shark Beam FX One");
  draft.modes[0].include = draft.modes[0].reviewed = true;
  const mode = buildMaestroProfile(draft).fixtureProfile.mode[0];
  assert.equal(mode.attribute[3].staticValue.value, 255);
  assert.equal(mode.attribute[4].type, "COLOR_WHEEL");
  assert.ok(mode.attribute[4].colorWheelSetting.colors.every((step) => step.highValue <= 150));
  assert.equal(mode.attribute[7].staticValue.value, 0);
});

test("all sourced fixture drafts are valid after reviewing, and decoder is blocked", () => {
  for (const profile of catalog) {
    const draft = structuredClone(profile);
    if (!draft.modes.length) {
      assert.throws(() => buildMaestroProfile(draft));
      continue;
    }
    selectAll(draft);
    for (const mode of draft.modes) mode.reviewed = true;
    draft.lockStatic = draft.category === "Lasers";
    assert.equal(readProfile(buildMaestroProfile(draft)).length, draft.modes.length);
    if (draft.lockStatic) {
      draft.modes[0].channels[0].default = 1;
      assert.throws(() => buildMaestroProfile(draft), /Review every/);
    }
  }
});
