import { optics } from "./fixture.js";
import { types, world } from "./layout.js";

const el = (id) => document.getElementById(id);
const round = (n) => Math.round(n * 100) / 100;
const defaults = {
  bar: [2, 1, 2.5],
  totem: [0.4, 0.4, 1.25],
  booth: [2, 0.9, 1],
  floor: [8, 6, 0],
};

export function createEditor({ getRig, getSelected, selectFixture, save }) {
  let target = "";
  function structure() {
    return getRig().structures.find((s) => "s:" + s.id === target);
  }
  function fixture() {
    return getRig().fixtures[Number(target.slice(2))];
  }
  function position() {
    return structure() || fixture().position;
  }
  function rebuild() {
    const rig = getRig();
    const group = (title, options) => {
      const g = document.createElement("optgroup");
      g.label = title;
      g.append(...options);
      return g;
    };
    el("target").replaceChildren(
      group(
        "Stage items",
        rig.structures.map((s) => new Option(s.name, "s:" + s.id)),
      ),
      group(
        "Fixtures",
        rig.fixtures.map(
          (f, i) =>
            new Option(
              f.name + (f.position.placed === false ? " · unplaced" : ""),
              "f:" + i,
            ),
        ),
      ),
    );
    el("target").value = target;
  }
  function sync() {
    const s = structure(),
      f = s ? null : fixture(),
      p = position();
    el("objectName").value = (s || f).name;
    for (const [id, k] of [
      ["px", "x"],
      ["py", "y"],
      ["pz", "z"],
    ])
      el(id).value = round(p[k]);
    for (const id of [
      "groupField",
      "groupsPanel",
      "placedField",
      "clone",
      "addressField",
    ])
      el(id).hidden = !!s;
    for (const id of ["widthField", "depthField", "remove"]) el(id).hidden = !s;
    el("modePanel").hidden = !!s;
    // Name, patch and fixture group belong to the Maestro Stage.
    const managed = !!f?.maestroId;
    el("objectName").disabled = el("address").disabled = el("group").disabled = managed;
    if (managed) el("groupsPanel").hidden = el("clone").hidden = true;
    el("managedHint").hidden = !managed;
    el("managedHint").textContent = managed
      ? "Name, DMX address and fixture group come from the Maestro Stage. Change them on Maestro. This layout keeps only position and beam settings."
      : "";
    const maestroRig = !!getRig().source;
    el("fixtureTypes").disabled = maestroRig;
    if (maestroRig && el("newType").selectedOptions[0]?.parentElement?.id === "fixtureTypes")
      el("newType").value = "bar";
    el("opticsPanel").hidden =
      !f || !["moving", "par", "flood"].includes(f.kind);
    el("panField").hidden = el("tiltField").hidden = f?.kind !== "moving";
    if (f) {
      el("group").replaceChildren(
        new Option("No group", ""),
        ...getRig().groups.map((g) => new Option(g.name, g.id)),
      );
      el("group").value = f.group || "";
      el("groupMove").disabled = el("groupRename").disabled = !f.group;
      for (const [key, n] of Object.entries(optics(f))) el(key).value = n;
    }
    el("aimField").hidden = !f || ["monitor", "laser"].includes(f.kind);
    el("pz").disabled = s?.type === "floor";
    el("pz").min = 0;
    if (s) {
      el("sw").value = s.width;
      el("sd").value = s.depth;
    } else {
      el("placed").checked = p.placed !== false;
      el("aim").value = p.yaw || 0;
      el("address").max = 513 - f.channels.length;
      el("address").value = f.address;
    }
    const w = s || world(getRig(), f);
    el("location").textContent =
      "Position on stage · X " +
      round(w.x) +
      " m · Y " +
      round(w.y) +
      " m · height " +
      round(w.z) +
      " m";
  }
  function select(id) {
    target = id;
    rebuild();
    sync();
  }
  function update() {
    sync();
    save();
  }
  el("target").onchange = () => {
    const id = el("target").value;
    if (id.startsWith("f:")) selectFixture(Number(id.slice(2)));
    else select(id);
  };
  el("objectName").onchange = (e) => {
    const value = e.target.value.trim();
    if (!value) {
      sync();
      return;
    }
    (structure() || fixture()).name = value;
    if (!structure()) el("fixture").options[getSelected()].text = value;
    rebuild();
    update();
  };
  for (const [id, k] of [
    ["px", "x"],
    ["py", "y"],
    ["pz", "z"],
    ["sw", "width"],
    ["sd", "depth"],
    ["aim", "yaw"],
    ["pitch", "pitch"],
    ["spread", "spread"],
    ["panTravel", "panTravel"],
    ["tiltTravel", "tiltTravel"],
  ]) {
    el(id).onchange = (e) => {
      const input = e.target;
      if (!input.reportValidity()) {
        sync();
        return;
      }
      const p = position(),
        v = input.valueAsNumber,
        s = structure();
      p[k] = v;
      update();
    };
  }
  el("placed").onchange = (e) => {
    fixture().position.placed = e.target.checked;
    rebuild();
    update();
  };
  el("group").onchange = (e) => {
    fixture().group = e.target.value;
    update();
  };
  function changeGroup(create) {
    const name = el("groupName").value.trim();
    if (!name) {
      el("saved").textContent = "Enter a group name.";
      return;
    }
    const rig = getRig(),
      f = fixture();
    if (create) {
      const g = { id: crypto.randomUUID(), name };
      rig.groups.push(g);
      f.group = g.id;
    } else {
      const g = rig.groups.find((g) => g.id === f.group);
      if (!g) return;
      g.name = name;
    }
    el("groupName").value = "";
    update();
  }
  el("groupMove").onclick = () => {
    const group = fixture().group;
    if (!group) return;
    const inputs = ["groupX", "groupY", "groupZ"].map(el);
    if (
      inputs.some(
        (input) =>
          !input.reportValidity() || !Number.isFinite(input.valueAsNumber),
      )
    )
      return;
    const members = getRig().fixtures.filter(
      (f) => f.group === group && f.position.placed !== false,
    );
    const axes = ["x", "y", "z"];
    const next = members.map((f) =>
      axes.map((k, i) => round(f.position[k] + inputs[i].valueAsNumber)),
    );
    if (
      next.some(
        ([x, y, z]) =>
          Math.abs(x) > 100 || Math.abs(y) > 100 || z < 0 || z > 30,
      )
    ) {
      el("saved").textContent =
        "This move would place a group member out of bounds.";
      return;
    }
    members.forEach((f, i) =>
      axes.forEach((k, j) => (f.position[k] = next[i][j])),
    );
    inputs.forEach((e) => (e.value = "0"));
    update();
  };
  el("groupAdd").onclick = () => changeGroup(true);
  el("groupRename").onclick = () => changeGroup(false);
  el("add").onclick = () => {
    const rig = getRig();
    const type = el("newType").value;
    if (["par", "moving", "flood", "monitor"].includes(type)) {
      const channels =
        type === "monitor"
          ? ["Slot 1"]
          : type === "moving"
            ? ["Pan", "Tilt", "Dimmer", "R", "G", "B"]
            : ["Dimmer", "R", "G", "B"];
      appendFixture({
        name: el("newType").selectedOptions[0].text,
        kind: type,
        position: { x: 0, y: 2, z: 1 },
        channels,
      });
      return;
    }
    if (rig.structures.length >= 100) return;
    const [width, depth, z] = defaults[type];
    const s = {
      id: crypto.randomUUID(),
      type,
      name: types[type],
      x: 0,
      y: 1,
      z,
      width,
      depth,
    };
    rig.structures.push(s);
    select("s:" + s.id);
    save();
  };
  el("address").onchange = (e) => {
    if (!e.target.reportValidity()) {
      sync();
      return;
    }
    fixture().address = e.target.valueAsNumber;
    selectFixture(getSelected());
    save();
  };
  function appendFixture(f) {
    const rig = getRig(),
      length = f.channels.length;
    if (rig.fixtures.length >= 128) {
      el("saved").textContent = "This layout already contains 128 fixtures.";
      return;
    }
    let address = 1;
    for (const f of [...rig.fixtures].sort((a, b) => a.address - b.address)) {
      if (address + length <= f.address) break;
      address = Math.max(address, f.address + f.channels.length);
    }
    if (address + length > 513) {
      el("saved").textContent = "No free DMX address range of this size.";
      return;
    }
    f.address = address;
    const i = rig.fixtures.push(f) - 1;
    el("fixture").add(new Option(f.name, String(i)));
    selectFixture(i);
    save();
  }
  el("clone").onclick = () => {
    const f = structuredClone(fixture());
    f.name += " (copy)";
    f.position.placed = true;
    f.position.x = Math.min(100, f.position.x + 0.4);
    appendFixture(f);
  };
  el("remove").onclick = () => {
    const s = structure(),
      rig = getRig();
    if (!s) return;
    rig.structures = rig.structures.filter((other) => other !== s);
    selectFixture(getSelected());
    save();
  };
  el("download").onclick = () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(getRig(), null, 2) + "\n"], {
        type: "application/json",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = (getRig().name || "podium") + "-layout.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return {
    select,
    sync,
    position,
    target: () => target,
    reset: () => {
      target = "";
    },
  };
}
