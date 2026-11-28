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
        "Podiumobjecten",
        rig.structures.map((s) => new Option(s.name, "s:" + s.id)),
      ),
      group(
        "Armaturen",
        rig.fixtures.map(
          (f, i) =>
            new Option(
              f.name + (f.position.placed === false ? " · ongeplaatst" : ""),
              "f:" + i,
            ),
        ),
      ),
    );
    el("target").value = target;
    el("mount").replaceChildren(
      new Option("Vrij op de vloer", ""),
      ...rig.structures
        .filter((s) => s.type !== "floor")
        .map((s) => new Option(s.name, s.id)),
    );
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
    for (const id of ["mountField", "placedField", "clone", "addressField"])
      el(id).hidden = !!s;
    for (const id of ["widthField", "depthField", "remove"]) el(id).hidden = !s;
    el("aimField").hidden = !f || ["monitor", "laser"].includes(f.kind);
    el("pz").disabled = s?.type === "floor";
    el("pz").min = p.mount
      ? -getRig().structures.find((s) => s.id === p.mount).z
      : 0;
    el("xLabel").textContent = p.mount ? "X op drager (m)" : "X (m)";
    el("yLabel").textContent = p.mount ? "Y op drager (m)" : "Y (m)";
    el("zLabel").textContent = p.mount ? "Z t.o.v. drager (m)" : "Hoogte (m)";
    if (s) {
      el("sw").value = s.width;
      el("sd").value = s.depth;
    } else {
      el("mount").value = p.mount || "";
      el("placed").checked = p.placed !== false;
      el("aim").value = p.yaw || 0;
      el("address").max = 513 - f.channels.length;
      el("address").value = f.address;
    }
    const w = s || world(getRig(), f);
    el("location").textContent =
      "Positie in de ruimte · X " +
      round(w.x) +
      " m · Y " +
      round(w.y) +
      " m · hoogte " +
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
      if (
        s &&
        k === "z" &&
        getRig().fixtures.some(
          (f) => f.position.mount === s.id && f.position.z + v < 0,
        )
      ) {
        el("saved").textContent =
          "Een bevestigd armatuur zou onder de vloer komen.";
        sync();
        return;
      }
      if (s?.type === "bar" && k === "width") {
        const ratio = v / s.width;
        const attached = getRig().fixtures.filter(
          (f) => f.position.mount === s.id,
        );
        if (attached.some((f) => Math.abs(f.position.x * ratio) > 100)) {
          el("saved").textContent =
            "De armaturen zouden buiten het instelbereik vallen.";
          sync();
          return;
        }
        for (const f of attached) f.position.x = round(f.position.x * ratio);
      }
      p[k] = v;
      update();
    };
  }
  el("placed").onchange = (e) => {
    fixture().position.placed = e.target.checked;
    rebuild();
    update();
  };
  el("mount").onchange = (e) => {
    const f = fixture(),
      p = f.position,
      w = world(getRig(), f);
    if (e.target.value) {
      Object.assign(p, {
        mount: e.target.value,
        x: 0,
        y: 0,
        z: 0,
        placed: true,
      });
    } else {
      delete p.mount;
      Object.assign(p, { x: w.x, y: w.y, z: w.z });
    }
    rebuild();
    update();
  };
  el("add").onclick = () => {
    const rig = getRig();
    if (rig.structures.length >= 100) return;
    const type = el("newType").value,
      [width, depth, z] = defaults[type];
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
  el("clone").onclick = () => {
    const rig = getRig(),
      source = fixture(),
      length = source.channels.length;
    if (rig.fixtures.length >= 128) {
      el("saved").textContent = "De rig bevat al 128 armaturen.";
      return;
    }
    let address = 1;
    for (const f of [...rig.fixtures].sort((a, b) => a.address - b.address)) {
      if (address + length <= f.address) break;
      address = Math.max(address, f.address + f.channels.length);
    }
    if (address + length > 513) {
      el("saved").textContent = "Geen vrij adresblok van deze lengte.";
      return;
    }
    const f = structuredClone(source);
    f.name += " (kopie)";
    f.address = address;
    f.position.placed = true;
    f.position.x = Math.min(100, f.position.x + 0.4);
    const i = rig.fixtures.push(f) - 1;
    el("fixture").add(new Option(f.name, String(i)));
    selectFixture(i);
    save();
  };
  el("remove").onclick = () => {
    const s = structure(),
      rig = getRig();
    if (!s) return;
    for (const f of rig.fixtures.filter((f) => f.position.mount === s.id)) {
      const w = world(rig, f);
      delete f.position.mount;
      Object.assign(f.position, w);
    }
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
    a.download = (getRig().name || "podium") + "-opstelling.json";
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
