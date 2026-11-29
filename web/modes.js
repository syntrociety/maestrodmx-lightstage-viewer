import {
  availableModes,
  currentMode,
  applyMode,
  readProfile,
  overlap,
  sameChannels,
} from "./fixture.js";
const el = (id) => document.getElementById(id);
export function modeControls(getRig, getFixture, commit) {
  function sync() {
    const f = getFixture(),
      modes = availableModes(f),
      current = currentMode(f);
    el("fixtureMode").replaceChildren(
      ...modes.map(
        (m, i) =>
          new Option(m.name + " · " + m.channels.length + " CH", String(i)),
      ),
    );
    el("fixtureMode").value = String(modes.findIndex((m) => m.name === current?.name));
    const conflicts = overlap(getRig(), f);
    let info = "DMX " + f.address + "–" + (f.address + f.channels.length - 1);
    if (conflicts.length)
      info += " · overlaps " + conflicts.map((f) => f.name).join(", ");
    if (
      ["moving", "par", "flood"].includes(f.kind) &&
      !f.channels.some((s) => ["R", "G", "B", "W", "Amber"].includes(s)) &&
      !current?.wheel
    )
      info +=
        "\nThis mode displays raw channels. Colour macros are not simulated.";
    const managed = !!f.maestroId;
    el("fixtureModeField").hidden = el("profileTools").hidden = managed;
    if (managed)
      info = "Patched on the Maestro Stage · " +
        (f.mode === "Maestro Stage" ? "" : f.mode + " · ") + f.channels.length + " channels\n" + info;
    el("patchInfo").textContent = info;
    el("modeSummary").textContent = (conflicts.length ? "Overlaps · " : "") + "DMX " + f.address + "–" + (f.address + f.channels.length - 1);
  }
  function select(modes, m) {
    const f = getFixture();
    try {
      applyMode(f, m);
      f.modes = modes;
      commit();
      sync();
    } catch (err) {
      sync();
      el("patchInfo").textContent = err.message;
    }
  }
  el("fixtureMode").onchange = (e) => {
    const modes = availableModes(getFixture());
    select(modes, modes[Number(e.target.value)]);
  };
  el("customMode").onclick = () => {
    const f = getFixture(),
      name = el("customName").value.trim(),
      n = el("customCount").valueAsNumber;
    const raw = el("customChannels").value.trim(),
      channels = raw
        ? raw.split(",").map((s) => s.trim())
        : Array.from(
            { length: Number.isInteger(n) && n > 0 && n <= 512 ? n : 0 },
            (_, i) => "Slot " + (i + 1),
          );
    if (
      !name ||
      !channels.length ||
      channels.length > 512 ||
      channels.some((s) => !s) ||
      (Number.isFinite(n) && n !== channels.length)
    ) {
      el("patchInfo").textContent =
        "Enter a name and 1–512 channels. The count must match the channel list.";
      return;
    }
    const modes = availableModes(f);
    if (modes.length >= 128 || modes.some((m) => m.name === name)) {
      el("patchInfo").textContent =
        "Choose a unique mode name (up to 128 modes).";
      return;
    }
    const m = { name, channels };
    select([...modes, m], m);
  };
  el("profileFile").onchange = async (e) => {
    const f = getFixture();
    try {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 2000000) throw Error("The profile file is too large.");
      const modes = readProfile(JSON.parse(await file.text()));
      if (f !== getFixture()) return;
      let current = modes.find((m) => sameChannels(m.channels, f.channels));
      if (!current) {
        let name = "Previous patch";
        while (modes.some((m) => m.name === name)) name += " *";
        current = { name, channels: [...f.channels] };
        modes.unshift(current);
      }
      select(modes, current);
    } catch (err) {
      el("patchInfo").textContent = err.message;
    }
    e.target.value = "";
  };
  return { sync };
}
