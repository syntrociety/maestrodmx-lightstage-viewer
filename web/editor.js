import { optics } from "./fixture.js";
import { fromMaestro } from "./stagelink.js";
import { releaseMounted, types, world, headingToFloor, inwardSign, laserPitch, wrapHeading } from "./layout.js";
import { addTruss } from "./truss.js";
import { addDefaultStage, drumRiser, stageDeck } from "./platform.js";

const el = (id) => document.getElementById(id);
const round = (n) => Math.round(n * 100) / 100;
const defaults = {
  bar: [2, 1, 2.5],
  totem: [0.29, 0.29, 1.25],
  truss: [6, 0.29, 3.2],
  stage: [6, 3, 0.6],
  riser: [2.4, 1.8, 1],
  booth: [2, 0.9, 1],
  floor: [8, 6, 0],
};

export function createEditor({ getRig, getSelected, selectFixture, save, refreshStage, dragToPlan }) {
  let target = "";
  let showAll = false;
  function structure() {
    return getRig().structures.find((s) => "s:" + s.id === target);
  }
  function fixture() {
    return getRig().fixtures[Number(target.slice(2))];
  }
  function position() {
    return structure() || fixture()?.position;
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
    el("layoutItemFields").hidden = !p;
    if (!p) {
      el("modePanel").hidden = true;
      el("clone").hidden = el("remove").hidden = true;
      return;
    }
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
      "drawingField",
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
    el("opticsPanel").hidden =
      !f || !["moving", "par", "flood", "laser"].includes(f.kind);
    // A laser has a tilt (default: over the audience, see laserPitch) but no beam angle of its own.
    el("spreadField").hidden = f?.kind === "laser";
    el("panField").hidden = el("tiltField").hidden = el("mountingField").hidden = f?.kind !== "moving";
    if (f?.kind === "moving") el("mounting").value = f.position.orientation === "side" ? "side" : "upright";
    if (f) {
      el("drawingKind").value = f.kind;
      el("group").replaceChildren(
        new Option("No group", ""),
        ...getRig().groups.map((g) => new Option(g.name, g.id)),
      );
      el("group").value = f.group || "";
      el("groupMove").disabled = el("groupRename").disabled = !f.group;
      for (const [key, n] of Object.entries(optics(f))) el(key).value = n;
      if (f.kind === "laser") el("pitch").value = laserPitch(getRig(), f);
    }
    el("aimField").hidden = !f || f.kind === "monitor";
    // Aim: what it means for this type of fixture, and the target it keeps.
    const aimable = !!f && ["par", "flood", "moving", "laser"].includes(f.kind);
    el("aimPanel").hidden = !aimable;
    if (aimable) {
      el("aimMeaning").textContent = {
        moving: "Sets the head's home direction. DMX pan and tilt move it from there.",
        laser: "Sets where the laser points. The fan and its movement from the zone or Art-Net follow from there.",
      }[f.kind] || "Sets this light's fixed direction.";
      el("aimTarget").value = f.position.aim?.target || "";
      el("aimGroup").disabled = !f.group;
      if (!f.group) {
        el("aimGroup").setAttribute("aria-pressed", "false");
        el("aimOne").setAttribute("aria-pressed", "true");
      }
      el("aimGroupMode").hidden = el("aimGroup").getAttribute("aria-pressed") !== "true";
    }
    el("pz").disabled = s?.type === "floor";
    el("pz").min = f?.position.mount ? -30 : 0; // mounted: height relative to the truss or stand top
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
  let lastTodo = 0;
  // Every fixture from the Maestro Stage, with whether it already has a place on stage.
  function renderPlacement() {
    const rig = getRig();
    const maestro = fromMaestro(rig);
    el("placement").hidden = !maestro;
    if (!maestro) return;
    const zoneOf = (f) => rig.groups.find((g) => g.id === f.group);
    const todo = rig.fixtures.filter((f) => f.position.placed === false).length;
    el("placementCount").textContent = todo ? todo + " to place" : rig.fixtures.length ? "All placed" : "";
    // New fixtures to place open the section again, even if it was folded.
    if (todo > lastTodo) el("placement").open = true;
    lastTodo = todo;
    el("placementSummary").textContent = todo
      ? todo + " of " + rig.fixtures.length + " fixtures still need a place. Drag one onto the floor plan, or click it to put it in front of the booth."
      : rig.fixtures.length
        ? "All " + rig.fixtures.length + " fixtures from " + rig.source.name + " are placed."
        : "Patch a fixture in Maestro to start placing it here.";
    el("placementTodo").setAttribute("aria-pressed", String(!showAll));
    el("placementAll").setAttribute("aria-pressed", String(showAll));
    const items = rig.fixtures
      .map((f, i) => ({ f, i }))
      .filter(({ f }) => showAll || f.position.placed === false);
    if (!items.length) {
      const done = document.createElement("li");
      done.className = "placementDone";
      done.textContent = rig.fixtures.length ? "Nothing left to place." : "No fixtures on the active Stage.";
      el("placementItems").replaceChildren(done);
      return;
    }
    el("placementItems").replaceChildren(
      ...items.map(({ f, i }) => {
        const placed = f.position.placed !== false;
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "placementItem";
        button.setAttribute("aria-current", String(target === "f:" + i));
        const name = document.createElement("span");
        name.className = "placementName";
        name.textContent = f.name;
        const meta = document.createElement("span");
        meta.className = "placementMeta";
        const group = zoneOf(f);
        const route = Number.isInteger(f.universe) ? "U" + f.universe + " · " : "";
        meta.textContent = [group ? (group.zone ? "Zone " + group.zone + " " : "") + group.name : "",
          f.mode, route + "DMX " + f.address + "–" + (f.address + f.channels.length - 1)]
          .filter(Boolean)
          .join(" · ");
        const state = document.createElement("span");
        state.className = "placementState";
        state.dataset.state = placed ? "placed" : "todo";
        state.textContent = placed ? "Placed" : "Place";
        button.append(name, state, meta);
        if (f.enabled === false) {
          const off = document.createElement("span");
          off.className = "placementOff";
          off.textContent = "Disabled on Maestro";
          button.append(off);
        }
        button.title = placed
          ? "Select " + f.name + ", or drag it to another spot on the floor plan"
          : "Drag " + f.name + " onto the floor plan, or click to put it in front of the booth";
        // Drag onto the floor plan; a plain click still places it in front of the booth.
        button.onpointerdown = (e) => e.button === 0 && dragToPlan?.(i, e, button);
        button.onclick = () => {
          if (button.dataset.dragged) delete button.dataset.dragged;
          else place(i);
        };
        item.append(button);
        return item;
      }),
    );
  }
  // A new fixture lands in a free spot on the dance floor in front of the booth; drag it from there.
  function place(i) {
    const rig = getRig(), f = rig.fixtures[i];
    if (f.position.placed === false && f.position.restore) {
      delete f.position.restore;
      f.position.placed = true;
      save();
    } else if (f.position.placed === false) {
      const booth = rig.structures.find((s) => s.type === "booth");
      const front = booth ? booth.y + booth.depth / 2 : 0;
      const placed = rig.fixtures.filter((g) => g !== f && g.position.placed !== false);
      let k = 0, x = 0, y = front + 1.2;
      do {
        x = ((k % 7) - 3) * 0.9;
        y = front + 1.2 + Math.floor(k / 7) * 0.9;
        k++;
      } while (k < 70 && placed.some((g) => Math.hypot(g.position.x - x, g.position.y - y) < 0.5));
      Object.assign(f.position, {
        x: round(x),
        y: round(y),
        z: f.kind === "moving" ? 2 : f.kind === "flood" ? 0.3 : 2.5,
        placed: true,
      });
      save();
    }
    selectFixture(i);
    select("f:" + i);
  }
  el("placementTodo").onclick = () => {
    showAll = false;
    renderPlacement();
  };
  el("placementAll").onclick = () => {
    showAll = true;
    renderPlacement();
  };
  el("refreshStage").onclick = () => refreshStage?.();

  function select(id) {
    target = id;
    const { fixtures, structures } = getRig();
    if (target.startsWith("s:") ? !structure() : !target.startsWith("f:") || !fixture())
      target = fixtures.length ? "f:0" : structures.length ? "s:" + structures[0].id : "";
    rebuild();
    sync();
    renderPlacement();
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
      // A heading or tilt typed in by hand replaces an aim target.
      if (k === "yaw" || k === "pitch") delete p.aim;
      update();
    };
  }
  // Upright stands the head on its base; vertical bolts the base to the front of a truss.
  el("mounting").onchange = (e) => {
    const p = fixture().position;
    if (e.target.value === "side") p.orientation = "side";
    else delete p.orientation;
    update();
  };
  el("drawingKind").onchange = (event) => {
    const f = fixture();
    f.kind = f.kindOverride = event.target.value;
    selectFixture(getRig().fixtures.indexOf(f));
    save();
  };
  el("placed").onchange = (e) => {
    fixture().position.placed = e.target.checked;
    delete fixture().position.restore;
    rebuild();
    update();
    renderPlacement();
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
    const inputs = ["groupX", "groupY", "groupZ", "groupYaw"].map(el);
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
    // Mounted members keep heights relative to their stand or truss; check where they end up.
    const rig = getRig();
    const base = (f) => rig.structures.find((s) => s.id === f.position.mount)?.z ?? 0;
    if (
      next.some(
        ([x, y, z], i) =>
          Math.abs(x) > 100 || Math.abs(y) > 100 || Math.abs(z) > 30 || z + base(members[i]) < 0 || z + base(members[i]) > 30,
      )
    ) {
      el("saved").textContent =
        "This move would place a group member out of bounds.";
      return;
    }
    const turn = inputs[3].valueAsNumber;
    members.forEach((f, i) => {
      axes.forEach((k, j) => (f.position[k] = next[i][j]));
      if (turn) {
        f.position.yaw = wrapHeading((f.position.yaw || 0) + inwardSign(getRig(), f) * turn);
        delete f.position.aim;
      }
    });
    inputs.forEach((e) => (e.value = "0"));
    update();
  };
  el("groupAim").onclick = () => {
    const group = fixture().group;
    if (!group) return;
    const rig = getRig();
    for (const f of rig.fixtures)
      if (f.group === group && f.position.placed !== false) {
        f.position.yaw = headingToFloor(rig, f);
        delete f.position.aim;
      }
    update();
  };
  el("groupAdd").onclick = () => changeGroup(true);
  el("groupRename").onclick = () => changeGroup(false);
  el("add").onclick = () => {
    const rig = getRig();
    const type = el("newType").value;
    if (["par", "moving", "flood", "monitor"].includes(type)) {
      if (fromMaestro(rig)) return;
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
    if (type === "truss" || type === "stage" || type === "riser") {
      const s = type === "stage" ? stageDeck(rig) : type === "riser" ? drumRiser(rig) : addTruss(rig);
      if (!s) {
        el("saved").textContent = "That piece does not fit in the layout.";
        return;
      }
      rig.structures.push(s);
      if (type === "truss") {
        rig.showScenery = true;
        const scenery = el("showScenery");
        scenery.checked = true;
        scenery.dispatchEvent(new Event("change"));
      }
      select("s:" + s.id);
      save();
      return;
    }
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
    if (fromMaestro(getRig()) || !fixture()) return;
    const f = structuredClone(fixture());
    f.name += " (copy)";
    f.position.placed = true;
    f.position.x = Math.min(100, f.position.x + 0.4);
    appendFixture(f);
  };
  el("addDefaultStage").onclick = () => {
    const rig = getRig();
    if (!addDefaultStage(rig)) {
      el("saved").textContent = "The default stage is already here, or it does not fit.";
      return;
    }
    const scenery = el("showScenery");
    scenery.checked = true;
    scenery.dispatchEvent(new Event("change"));
    save({ grab: false });
  };
  el("remove").onclick = () => {
    const s = structure(),
      rig = getRig();
    if (!s) return;
    releaseMounted(rig, s);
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
    renderPlacement,
    position,
    target: () => target,
    reset: () => {
      target = "";
    },
  };
}
