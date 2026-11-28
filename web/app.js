import { viewpoint, draw3D, moveCamera, beamRay } from "./scene3d.js";
import { validateModes, currentMode, photometry } from "./fixture.js";
import { modeControls } from "./modes.js";
import "./showlink.js";
import {
  prepareLayout,
  world,
  camera,
  drawGrid,
  drawStructure,
} from "./layout.js";
import { createEditor } from "./editor.js";
const el = (id) => document.getElementById(id);
const canvas = el("stage"),
  ctx = canvas.getContext("2d");
const stageScene = el("stageScene");
const fullScreenButton = el("stageFullscreen");
const fullScreenControls = el("fullscreenControls");

function toggleFullscreenControls(shown) {
  stageScene.classList.toggle("showControls", shown);
  fullScreenControls.textContent = shown ? "Hide controls" : "Show controls";
  fullScreenControls.setAttribute("aria-expanded", String(shown));
}
fullScreenControls.onclick = () =>
  toggleFullscreenControls(!stageScene.classList.contains("showControls"));

function updateFullscreen() {
  const expanded = stageScene.classList.contains("expanded");
  const active = document.fullscreenElement === stageScene || expanded;
  document.body.classList.toggle("stageExpanded", active);
  stageScene.classList.toggle("fullscreenActive", active);
  fullScreenControls.hidden = !active;
  if (!active) toggleFullscreenControls(false);
  fullScreenButton.textContent = active ? "Exit fullscreen" : "Fullscreen";
  fullScreenButton.setAttribute("aria-pressed", String(active));
}
async function exitFullscreen() {
  if (document.fullscreenElement === stageScene) {
    await document.exitFullscreen();
  }
  stageScene.classList.remove("expanded");
  updateFullscreen();
  fullScreenButton.focus({ preventScroll: true });
}
fullScreenButton.onclick = async () => {
  if (stageScene.classList.contains("fullscreenActive")) {
    await exitFullscreen();
  } else {
    try {
      if (!stageScene.requestFullscreen) throw Error();
      await stageScene.requestFullscreen();
    } catch {
      stageScene.classList.add("expanded");
    }
    updateFullscreen();
  }
};
document.addEventListener("fullscreenchange", updateFullscreen);
document.addEventListener("webkitfullscreenchange", updateFullscreen);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && stageScene.classList.contains("fullscreenActive")) {
    event.preventDefault();
    exitFullscreen().catch(updateFullscreen);
  } else if (event.key === "Tab" && stageScene.classList.contains("expanded")) {
    event.preventDefault();
    const controls = Array.from(stageScene.querySelectorAll("canvas, button, select, input"))
      .filter((control) => control.getClientRects().length && !control.disabled);
    const current = controls.indexOf(document.activeElement);
    const step = event.shiftKey ? -1 : 1;
    controls[(current + step + controls.length) % controls.length]?.focus();
  }
});

const hazeControl = el("haze");
const defaultHaze = Number(hazeControl.defaultValue);
const hazeKey = "lightstage/haze";
const haze = { strength: 1, feather: 1 };

function updateHaze() {
  const percentage = hazeControl.valueAsNumber;
  const strength = percentage / defaultHaze;
  haze.strength = strength;
  haze.feather = (2 * strength) / (1 + strength);
  el("hazeValue").value = percentage + "%";
  hazeControl.setAttribute("aria-valuetext", percentage + "%");
}
try {
  const saved = localStorage.getItem(hazeKey);
  if (saved !== null) hazeControl.value = saved;
} catch {
  // The slider still works when browser storage is unavailable.
}
updateHaze();
hazeControl.oninput = updateHaze;
hazeControl.onchange = () => {
  try {
    localStorage.setItem(hazeKey, hazeControl.value);
  } catch {
    // The current setting remains active in this tab.
  }
};
const supported = ["moving", "par", "flood", "monitor", "laser"];
let rig,
  mode = "demo",
  selected = 0,
  paused = false,
  demoTime = 0;
let frame = [],
  fresh = false,
  streamKey = "",
  hitAreas = [],
  lastTick = 0,
  lastPanel = 0;

function validate(data) {
  if (
    !data ||
    typeof data.name !== "string" ||
    !Array.isArray(data.fixtures) ||
    !data.fixtures.length ||
    data.fixtures.length > 128
  )
    throw Error("Invalid rig or empty fixture list.");
  for (const f of data.fixtures) {
    if (
      !f ||
      typeof f.name !== "string" ||
      !supported.includes(f.kind) ||
      !Number.isInteger(f.address) ||
      f.address < 1 ||
      !Array.isArray(f.channels) ||
      !f.channels.length ||
      f.channels.some((c) => typeof c !== "string") ||
      f.address + f.channels.length - 1 > 512
    )
      throw Error(
        "Check the fixture type, position and DMX address in the rig file.",
      );
  }
  for (const f of data.fixtures) {
    if (f.modes) {
      validateModes(f.modes);
      if (!currentMode(f))
        throw Error("The channel order is missing from the fixture modes.");
    }
  }
  return prepareLayout(data);
}
let overhead = false,
  editing = false,
  cam,
  drag = null,
  structureHits = [],
  storageKey = "";
const editor = createEditor({
  getRig: () => rig,
  getSelected: () => selected,
  selectFixture: select,
  save: saveLayout,
});
let perspective = false,
  pose = null,
  lookDrag = null,
  scenery = false;
const modes = modeControls(
  () => rig,
  () => rig.fixtures[selected],
  () => {
    select(selected);
    saveLayout();
  },
);
function saveLayout() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(rig));
    el("saved").textContent = "Saved in this browser.";
  } catch {
    el("saved").textContent =
      "Browser storage is unavailable. Download the rig to save it.";
  }
}
function draftKey(data) {
  let hash = 2166136261;
  const identity = JSON.stringify(data);
  for (let i = 0; i < identity.length; i++)
    hash = Math.imul(hash ^ identity.charCodeAt(i), 16777619);
  return "lightstage/layout/" + (hash >>> 0).toString(16);
}
function install(data, restore = false) {
  const legacy = structuredClone(data);
  if (!legacy.structures) legacy.structures = [];
  for (const f of legacy.fixtures || [])
    if (!f.position)
      f.position = {
        x: Math.round((f.x - 0.5) * 1600) / 100,
        y: Math.round(f.y * 800) / 100,
        z: 1,
      };
  const previousKey = draftKey(legacy);

  const next = validate(data);
  // A changed server patch gets its own draft; importing a file uses its explicit contents.
  if (restore || !storageKey) storageKey = draftKey(next);
  rig = next;
  if (restore) {
    try {
      let cached =
        localStorage.getItem(storageKey) || localStorage.getItem(previousKey);
      if (!cached && /^[0-9a-f]{1,8}$/.test(data.previousLayoutKey || ""))
        cached = localStorage.getItem(
          "lightstage/layout/" + data.previousLayoutKey,
        );
      if (cached) {
        const draft = JSON.parse(cached);
        if (!draft.groups && draft.name === data.name) {
          draft.groups = structuredClone(data.groups || []);
          draft.fixtures.forEach((f, i) => {
            const base = data.fixtures[i];
            if (
              !base ||
              f.kind !== base.kind ||
              (!f.name.startsWith(base.name) && f.address !== base.address)
            )
              return;
            f.group = base.group;
            if (
              !f.modes &&
              base.modes &&
              f.channels.length === base.channels.length
            ) {
              f.modes = base.modes;
              f.mode = base.mode;
              f.channels = base.channels;
            }
          });
        }
        rig = validate(draft);
      }
    } catch {
      el("notice").textContent =
        "The saved layout could not be loaded.";
    }
  }
  editor.reset();
  scenery = rig.showScenery === true;
  el("showScenery").checked = scenery;
  pose = viewpoint(rig, el("viewpoint").value);
  el("saved").textContent = "";
  selected = 0;
  el("rigName").textContent = rig.name;
  el("fixture").replaceChildren(
    ...rig.fixtures.map((f, i) => new Option(f.name, String(i))),
  );
  select(0);
  if (!restore) saveLayout();
}
function select(i) {
  selected = i;
  el("fixture").value = String(i);
  const f = rig.fixtures[i];
  el("channels").scrollTop = 0;
  el("detail").textContent =
    [rig.groups.find((g) => g.id === f.group)?.name, f.note].filter(Boolean).join(" · ");
  lastPanel = -1000;
  if (editing) editor.select("f:" + i);
  modes.sync();
}
el("fixture").onchange = () => select(Number(el("fixture").value));
el("file").onchange = async (e) => {
  try {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 500000) throw Error("The rig file is too large.");
    install(JSON.parse(await file.text()));
    el("notice").textContent = "";
  } catch (err) {
    el("notice").textContent = err.message;
  }
  e.target.value = "";
};
function setMode(next) {
  mode = next;
  frame = [];
  fresh = false;
  el("demo").setAttribute("aria-pressed", String(mode === "demo"));
  el("live").setAttribute("aria-pressed", String(mode === "live"));
  el("lookLabel").hidden = el("pause").hidden = mode === "live";
  el("streamLabel").hidden = mode === "demo";
  if (mode === "demo") updateSignal("Demo · simulation", "demo");
  else updateSignal("Waiting for Art-Net", "waiting");
  lastPanel = -1000;
}
function updateSignal(message, state) {
  const signal = el("status");
  if (signal.textContent !== message) signal.textContent = message;
  signal.dataset.state = state;
}
el("live").onclick = () => setMode("live");
el("demo").onclick = () => setMode("demo");
const musicPlayer = el("musicPlayer");
const musicError = el("musicError");
let musicUrl = "";
el("musicFile").onchange = (event) => {
  const file = event.target.files[0];
  if (!file) return;
  musicError.hidden = true;
  if (musicUrl) URL.revokeObjectURL(musicUrl);
  musicUrl = URL.createObjectURL(file);
  musicPlayer.src = musicUrl;
  musicPlayer.hidden = false;
  el("musicFileName").textContent = file.name;
  if (!el("trackQuery").value)
    el("trackQuery").value = file.name.replace(/\.[^\.]+$/, "");
};
musicPlayer.onerror = () => {
  musicError.textContent = "This audio file could not be played.";
  musicError.hidden = false;
};
el("pause").onclick = () => {
  paused = !paused;
  el("pause").textContent = paused ? "Resume demo" : "Pause demo";
};
el("stream").onchange = () => {
  streamKey = el("stream").value;
  fresh = false;
  frame = [];
};
async function poll() {
  if (mode === "live") {
    const requested = streamKey;
    try {
      const res = await fetch(
        "/frame?stream=" + encodeURIComponent(requested),
        { signal: AbortSignal.timeout(2500) },
      );
      const d = await res.json();
      if (mode === "live" && requested === streamKey) {
        const options = [
          ...new Set([...(requested ? [requested] : []), ...d.streams]),
        ];
        const menu = el("stream");
        if (JSON.stringify(options) !== menu.dataset.list) {
          menu.replaceChildren(
            new Option("Automatic with one source", ""),
            ...options.map((x) => new Option(x, x)),
          );
          menu.value = requested;
          menu.dataset.list = JSON.stringify(options);
        }
        frame = d.slots;
        fresh = d.fresh;
        updateSignal(
          d.error ||
          (fresh
            ? "Live · " + d.selected + " · " + frame.length + " channels"
            : d.streams.length > 1 && !requested
              ? "Select a source and universe"
              : "No current Art-Net signal"),
          fresh ? "live" : "waiting",
        );
      }
    } catch {
      fresh = false;
      frame = [];
      if (mode === "live") updateSignal("Receiver unavailable", "waiting");
    }
  }
  setTimeout(poll, 85);
}

function demoValues(f, i, t) {
  const look = el("look").value;
  const palette =
    look === "deep"
      ? [48, 98, 246]
      : look === "warm"
        ? [255, 138, 45]
        : [0, 2, 4].map(
            (shift) => 125 + 115 * Math.sin(t * 0.8 + i * 0.42 + shift),
          );
  const values = {
    R: palette[0],
    G: palette[1],
    B: palette[2],
    W: 0,
    Dimmer: 160 + 75 * Math.sin(t * 0.8 + i * 0.45),
    Pan: 127 + 90 * Math.sin(t * 0.31 + i),
    Tilt: 130 + 70 * Math.cos(t * 0.41 + i),
    PanFine: 0,
    TiltFine: 0,
  };
  return f.channels.map((c) => Math.round(values[c] || 0));
}
function values(f, i) {
  if (f.enabled === false) return [];
  if (mode === "demo") return demoValues(f, i, demoTime);
  return fresh
    ? frame.slice(f.address - 1, f.address - 1 + f.channels.length)
    : [];
}
function project(f) {
  const { x, y, z } = world(rig, f);
  return cam.point(x, y, z);
}
function drawFixture(f, i) {
  const [x, y] = project(f),
    v = values(f, i);
  const state = photometry(f, v),
    { level, rgb } = state;
  const brightness = (level * Math.max(...rgb)) / 255;
  const dye = (a) => "rgba(" + rgb.join(",") + "," + a + ")";
  const moving = f.kind === "moving",
    flood = f.kind === "flood",
    monitor = f.kind === "monitor" || f.kind === "laser";
  const ray = beamRay(rig, f, state);
  const target =
    ray.hit && Math.hypot(...ray.hit) < 150
      ? ray.hit
      : ray.p.map((n, i) => n + ray.d[i] * 4);
  const [endX, endY] = cam.point(...target);
  const dx = endX - x,
    dy = endY - y;
  const radius = Math.max(
    3,
    Math.min(72, cam.scale * (flood ? 1.2 : moving ? 0.38 : 0.48)),
  );
  if (!monitor && brightness > 0) {
    const { strength, feather } = haze;
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    if (strength > 0) {
      ctx.filter = "blur(" + (4 * feather * canvas.width) / 1000 + "px)";
      for (const [width, opacity] of [[1, 0.07], [0.7, 0.13], [0.42, 0.1]]) {
        const grad = ctx.createLinearGradient(x, y, endX, endY);
        grad.addColorStop(0, dye(level * opacity * strength));
        grad.addColorStop(1, dye(0));
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(x - 2, y);
        ctx.lineTo(endX - radius * width, endY);
        ctx.quadraticCurveTo(endX, endY + 8 * width, endX + radius * width, endY);
        ctx.lineTo(x + 2, y);
        ctx.fill();
      }
      ctx.filter = "none";
    }
    ctx.translate(endX, endY);
    ctx.scale(1, 0.35);
    const spot = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
    spot.addColorStop(0, dye(level * 0.48));
    spot.addColorStop(0.9 - 0.4 * feather, dye(level * (0.44 - 0.27 * feather)));
    spot.addColorStop(1, dye(0));
    ctx.fillStyle = spot;
    if (ray.hit) ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
    ctx.restore();
  }
  ctx.save();
  ctx.translate(x, y);
  const shell = ctx.createLinearGradient(-12, -8, 11, 10);
  shell.addColorStop(0, "#526166");
  shell.addColorStop(0.38, "#2a3338");
  shell.addColorStop(1, "#0e1417");
  ctx.fillStyle = shell;
  ctx.strokeStyle = "#849497";
  ctx.lineWidth = 1.2;
  function housing(x0, y0, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x0, y0, w, h, r);
    ctx.fill();
    ctx.stroke();
  }
  function lens(x0, y0, r) {
    ctx.beginPath();
    ctx.arc(x0, y0, r, 0, 2 * Math.PI);
    ctx.fillStyle = brightness ? dye(0.3 + level * 0.7) : "#485257";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x0 - r * 0.24, y0 - r * 0.32, r * 0.27, 0, 2 * Math.PI);
    ctx.fillStyle = brightness ? "rgba(255,255,255,.68)" : "#68767b";
    ctx.fill();
  }
  if (moving) {
    housing(-14, -14, 28, 7, 2);
    ctx.beginPath();
    ctx.moveTo(-11, -7);
    ctx.lineTo(-11, 1);
    ctx.quadraticCurveTo(-9, 10, -5, 9);
    ctx.lineTo(6, 9);
    ctx.quadraticCurveTo(11, 7, 11, 0);
    ctx.lineTo(11, -7);
    ctx.strokeStyle = "#55656b";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.rotate(-Math.atan2(dx, dy));
    ctx.fillStyle = shell;
    ctx.strokeStyle = "#8a9698";
    ctx.lineWidth = 1;
    housing(-7, -8, 14, 17, 4);
    lens(0, 5, 5);
  } else if (flood) {
    housing(-16, -7, 32, 14, 3);
    for (let col = 0; col < 4; col++)
      for (let row = 0; row < 2; row++) lens(-10 + 7 * col, -3 + 6 * row, 2.35);
    ctx.strokeStyle = "#708184";
    ctx.beginPath();
    ctx.moveTo(-12, 8);
    ctx.lineTo(-8, 11);
    ctx.lineTo(8, 11);
    ctx.lineTo(12, 8);
    ctx.stroke();
  } else if (f.kind === "laser") {
    housing(-13, -7, 26, 14, 3);
    lens(7, 0, 2.2);
    ctx.fillStyle = "#a5c9c3";
    ctx.fillRect(-9, -2, 6, 1);
    ctx.fillRect(-9, 1, 6, 1);
  } else if (monitor) {
    housing(-12, -5, 24, 10, 2);
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    lens(0, 0, 2.7);
    for (let n = 0; n < 6; n++)
      lens(
        5.6 * Math.cos((n * Math.PI) / 3),
        5.6 * Math.sin((n * Math.PI) / 3),
        2.15,
      );
  }
  ctx.restore();
  if (i === selected && (!editing || editor.target() === "f:" + i)) {
    ctx.strokeStyle = "#d8ebb3";
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(x - 18, y - 17, 36, 33);
    ctx.setLineDash([]);
  }
  if (f.kind === "laser") {
    ctx.font = "12px system-ui";
    ctx.textAlign = "center";
    ctx.strokeStyle = "#12191c";
    ctx.lineWidth = 3;
    ctx.strokeText(f.name, x, y - 13);
    ctx.fillStyle = "#b9d5ce";
    ctx.fillText(f.name, x, y - 13);
    ctx.textAlign = "start";
  }
  hitAreas.push({ x, y, i });
}
function paint(ms) {
  if (!paused && mode === "demo")
    demoTime += Math.min(0.08, (ms - lastTick) / 1000);
  lastTick = ms;
  const rect = canvas.getBoundingClientRect(),
    dpr = Math.min(2, devicePixelRatio || 1);
  const width = Math.round(rect.width * dpr),
    height = Math.round(rect.height * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const { scale, x, y } = stageViewport(width, height);
  ctx.resetTransform();
  ctx.clearRect(0, 0, width, height);
  ctx.setTransform(scale, 0, 0, scale, x, y);
  const bg = ctx.createLinearGradient(0, 0, 0, 560);
  bg.addColorStop(0, "#091018");
  bg.addColorStop(1, "#1a292f");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1000, 560);
  hitAreas = [];
  structureHits = [];
  if (rig && perspective) {
    const view = draw3D(ctx, rig, pose, values, selected, scenery, haze);
    hitAreas = view.hits;
    if (ms - lastPanel > 125) {
      updatePanel();
      el("landing").textContent = view.result;
      lastPanel = ms;
    }
  } else if (rig) {
    cam = drag?.cam || camera(rig, overhead);
    drawGrid(ctx, cam);
    const items = rig.structures
      .filter((s) => scenery || ["booth", "floor"].includes(s.type))
      .map((s) => ({
        s,
        depth: s.type === "floor" ? -Infinity : s.y,
      }));
    rig.fixtures.forEach((f, i) => {
      if (f.position.placed !== false)
        items.push({ f, i, depth: world(rig, f).y + 0.001 });
    });
    items.sort((a, b) => a.depth - b.depth);
    for (const { s, f, i } of items) {
      if (s)
        structureHits.push({
          ...drawStructure(
            ctx,
            cam,
            s,
            editing && editor.target() === "s:" + s.id,
            overhead,
          ),
          s,
        });
      else drawFixture(f, i);
    }
    if (ms - lastPanel > 125) {
      updatePanel();
      lastPanel = ms;
    }
  }
  requestAnimationFrame(paint);
}
function updatePanel() {
  const f = rig.fixtures[selected],
    v = values(f, selected),
    panel = el("channels");
  const rows = f.channels.map((name, i) => {
    const row = document.createElement("div");
    row.className = "channel";
    row.setAttribute("role", "listitem");
    row.style.setProperty("--dmx-progress", ((v[i] || 0) * 100) / 255 + "%");
    for (const value of [f.address + i, name, v[i] ?? "—"]) {
      const s = document.createElement("span");
      s.textContent = value;
      row.append(s);
    }
    return row;
  });
  panel.replaceChildren(...rows);
}
function changeView(top, three = false) {
  perspective = three;
  lookDrag = null;
  el("three").setAttribute("aria-pressed", String(three));
  el("cameraTools").hidden = el("landing").hidden = !three;
  canvas.classList.toggle("perspective", three);

  overhead = top;
  el("front").setAttribute("aria-pressed", String(!top && !three));
  el("top").setAttribute("aria-pressed", String(top));
  el("orientation").textContent = three
    ? "3D · perspective"
    : top
      ? "Floor plan · audience at the bottom"
      : "Stage view from the audience";
  canvas.classList.toggle("editing", editing && top);
}
function resetCamera() {
  pose = viewpoint(rig, el("viewpoint").value);
  pose.eye[2] = el("eyeHeight").valueAsNumber || 1.65;
}
el("three").onclick = () => {
  if (rig) {
    if (!pose) resetCamera();
    changeView(false, true);
  }
};
el("viewpoint").onchange = el("recenter").onclick = resetCamera;
el("eyeHeight").onchange = (e) => {
  if (e.target.reportValidity() && Number.isFinite(e.target.valueAsNumber))
    pose.eye[2] = e.target.valueAsNumber;
  else e.target.value = pose.eye[2];
};
el("showScenery").onchange = (e) => {
  scenery = rig.showScenery = e.target.checked;
  saveLayout();
};
canvas.onkeydown = (e) => {
  if (!perspective) return;
  const offsets = {
    ArrowLeft: [-0.4, 0],
    ArrowRight: [0.4, 0],
    ArrowUp: [0, 0.4],
    ArrowDown: [0, -0.4],
  };
  if (offsets[e.key]) {
    e.preventDefault();
    moveCamera(pose, ...offsets[e.key]);
  }
};
el("front").onclick = () => changeView(false);
el("top").onclick = () => changeView(true);
el("edit").onclick = () => {
  if (!rig) return;
  editing = !editing;
  el("editor").hidden = !editing;
  el("inspector").hidden = editing;
  el("edit").setAttribute("aria-pressed", String(editing));
  el("edit").textContent = editing
    ? "Done editing"
    : "Edit rig";
  el(editing ? "addressField" : "detail").after(el("modePanel"));
  el("modePanel").hidden = false;
  if (!editing) select(selected);
  if (editing) {
    editor.select(editor.target() || "f:" + selected);
    changeView(true);
  } else changeView(false);
};
function stageViewport(width, height) {
  const scale = perspective
    ? Math.max(width / 1000, height / 560)
    : Math.min(width / 1000, height / 560);
  return { scale, x: (width - 1000 * scale) / 2, y: (height - 560 * scale) / 2 };
}
function pointer(e) {
  const r = canvas.getBoundingClientRect();
  const { scale, x, y } = stageViewport(r.width, r.height);
  return {
    x: (e.clientX - r.left - x) / scale,
    y: (e.clientY - r.top - y) / scale,
  };
}
canvas.onpointerdown = (e) => {
  if (!rig || e.button !== 0 || drag) return;
  const pt = pointer(e);
  if (perspective) {
    canvas.focus();
    lookDrag = { id: e.pointerId, pt, yaw: pose.yaw, pitch: pose.pitch };
    canvas.setPointerCapture(e.pointerId);
    return;
  }
  const hit = [...hitAreas]
    .reverse()
    .find((h) => Math.abs(h.x - pt.x) < 13 && Math.abs(h.y - pt.y) < 12);
  const object = [...structureHits]
    .reverse()
    .find(
      (h) =>
        (Math.abs(h.labelX - pt.x) < 45 && Math.abs(h.labelY - pt.y) < 9) ||
        (Math.abs(h.x - pt.x) < h.rx && Math.abs(h.y - pt.y) < h.ry),
    );
  if (hit) select(hit.i);
  else if (editing && object) editor.select("s:" + object.s.id);
  else return;
  if (editing && overhead) {
    const pos = editor.position();
    drag = { id: e.pointerId, cam, x: pos.x, y: pos.y, pt, moved: false };
    canvas.setPointerCapture(e.pointerId);
  }
};
canvas.onpointermove = (e) => {
  if (perspective && lookDrag?.id === e.pointerId) {
    const pt = pointer(e);
    pose.yaw = lookDrag.yaw - (pt.x - lookDrag.pt.x) * 0.004;
    pose.pitch = Math.max(
      -1.45,
      Math.min(1.45, lookDrag.pitch - (pt.y - lookDrag.pt.y) * 0.004),
    );
    return;
  }
  if (drag?.id !== e.pointerId) return;
  const pt = pointer(e);
  if (Math.hypot(pt.x - drag.pt.x, pt.y - drag.pt.y) < 3 && !drag.moved) return;
  const clamp = (v) => Math.max(-100, Math.min(100, Math.round(v * 100) / 100));
  const pos = editor.position();
  pos.x = clamp(drag.x + (pt.x - drag.pt.x) / drag.cam.scale);
  pos.y = clamp(drag.y + (pt.y - drag.pt.y) / drag.cam.scale);
  drag.moved = true;
  editor.sync();
};
canvas.onpointerup = (e) => {
  if (!perspective || lookDrag?.id !== e.pointerId) return;
  const pt = pointer(e);
  if (Math.hypot(pt.x - lookDrag.pt.x, pt.y - lookDrag.pt.y) < 4) {
    const hit = [...hitAreas]
      .reverse()
      .find((h) => Math.hypot(pt.x - h.x, pt.y - h.y) < 15);
    if (hit) select(hit.i);
  }
};
canvas.onlostpointercapture = (e) => {
  if (lookDrag?.id === e.pointerId) lookDrag = null;

  if (drag?.id === e.pointerId) {
    if (drag.moved) saveLayout();
    drag = null;
  }
};
try {
  install(await (await fetch("/rig.json")).json(), true);
  changeView(false, true);
} catch (err) {
  el("notice").textContent = "Could not load the rig. " + err.message;
}
setMode("demo");
poll();
requestAnimationFrame(paint);
