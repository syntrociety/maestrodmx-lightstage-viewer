import { viewpoint, draw3D, moveCamera, beamRay } from "./scene3d.js";
import { validateModes, currentMode, photometry, optics } from "./fixture.js";
import { modeControls } from "./modes.js";
import "./showlink.js";
import "./maestro.js";
import "./cues.js";
import { mergeStage, fromMaestro } from "./stagelink.js";
import { cueLook, lookToSlots } from "./simulate.js";
import { shared, emit } from "./state.js";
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
const panelsButton = el("togglePanels");

function updateFullscreen() {
  const active = !!document.fullscreenElement;
  fullScreenButton.setAttribute("aria-pressed", String(active));
  fullScreenButton.title = active ? "Exit fullscreen" : "Fullscreen";
  fullScreenButton.querySelector(".srOnly").textContent = fullScreenButton.title;
}
fullScreenButton.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    el("notice").textContent = "This browser blocked fullscreen. Use Hide panels instead.";
  }
};
document.addEventListener("fullscreenchange", updateFullscreen);
function setPanels(hidden) {
  document.body.classList.toggle("panelsHidden", hidden);
  panelsButton.setAttribute("aria-pressed", String(hidden));
  panelsButton.title = hidden ? "Show panels" : "Hide panels";
  panelsButton.querySelector(".srOnly").textContent = panelsButton.title;
}
panelsButton.onclick = () => setPanels(!document.body.classList.contains("panelsHidden"));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && document.body.classList.contains("panelsHidden")) setPanels(false);
});

// Panels collapse to their title bar; the choice is remembered per panel in this browser.
for (const panel of document.querySelectorAll(".collapsible")) {
  const title = panel.querySelector(".panelTitle");
  const key = "lightstage/panel/" + panel.dataset.panel;
  const setCollapsed = (collapsed) => {
    panel.classList.toggle("collapsed", collapsed);
    title.setAttribute("aria-expanded", String(!collapsed));
    title.title = collapsed ? "Expand panel" : "Collapse panel";
  };
  try {
    setCollapsed(localStorage.getItem(key) === "1");
  } catch {
    setCollapsed(false);
  }
  title.onclick = () => {
    const collapsed = !panel.classList.contains("collapsed");
    setCollapsed(collapsed);
    try {
      localStorage.setItem(key, collapsed ? "1" : "0");
    } catch {
      // The panel still collapses for this visit.
    }
  };
}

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
  refreshRig();
  if (!restore) saveLayout();
}
function refreshRig() {
  editor.reset();
  scenery = rig.showScenery === true;
  el("showScenery").checked = scenery;
  pose = viewpoint(rig, el("viewpoint").value);
  el("saved").textContent = "";
  selected = 0;
  el("rigName").textContent = rig.name;
  el("stageSource").textContent = fromMaestro(rig) ? "Maestro Stage · " + rig.source.name : "Local layout";
  el("fixture").replaceChildren(
    ...rig.fixtures.map((f, i) => new Option(f.name, String(i))),
  );
  select(0);
  if (editing) editor.select("f:0");
}
// Maestro owns names, patch and fixture groups; this viewer keeps only positions and optics.
async function adoptMaestroStage() {
  try {
    const response = await fetch("/api/stage");
    const stage = await response.json();
    if (!response.ok || stage.error) throw Error(stage.error || "No answer from the viewer.");
    if (!stage.configured) return;
    if (!stage.fixtures.length) throw Error("The active Stage has no fixtures.");
    rig = validate(mergeStage(rig, stage));
    refreshRig();
    saveLayout();
    emit("rig", rig);
  } catch (err) {
    el("notice").textContent =
      "The Maestro Stage could not be loaded (" + err.message + "). Showing the local layout.";
  }
}
const zoneOf = (f) => {
  const g = rig.groups.find((g) => g.id === f.group);
  if (!g) return null;
  return g.zone ?? shared.playback?.zones?.find((z) => z.name === g.name)?.zone ?? null;
};
function select(i) {
  selected = i;
  el("fixture").value = String(i);
  const f = rig.fixtures[i];
  el("channels").scrollTop = 0;
  const group = rig.groups.find((g) => g.id === f.group);
  const zone = zoneOf(f);
  el("fixtureMeta").textContent =
    "Fixture " + (i + 1) + " / " + rig.fixtures.length +
    (group ? " · " + (zone ? "Zone " + zone + " " : "") + group.name : "");
  if (!editing) el("rightTitle").textContent = el("fixtureMeta").textContent;
  el("detail").textContent = [f.enabled === false ? "Disabled on Maestro" : "", f.note]
    .filter(Boolean)
    .join(" · ");
  shared.selectedGroup = f.group || "";
  emit("selection", f);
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
    await adoptMaestroStage();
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
  if (mode === "demo") updateSignal(simulationLabel(), "demo");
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
  el("pause").textContent = paused ? "Resume simulation" : "Pause simulation";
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
            ? "Art-Net in · " + d.selected + " · " + frame.length + " ch"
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
  } else updateSignal(simulationLabel(), "demo");
  setTimeout(poll, 85);
}

// Simulation follows a real cue: the one being edited, the one Maestro plays, or a chosen cue.
function simulationSource() {
  if (shared.editing) return shared.editing;
  const look = el("look").value;
  const zones = shared.playback?.zones;
  if (look === "now" && zones?.length)
    return {
      label: shared.playback.cue?.name || "now playing",
      params: zones.map((z) => z.params),
      palettes: Object.fromEntries(zones.filter((z) => z.palette).map((z) => [z.palette.id, z.palette])),
    };
  if (look.startsWith("cue:") && shared.playingShow) {
    const cue = shared.playingShow.show.cues[Number(look.slice(4))];
    if (cue) return { label: cue.name, params: cue.params, palettes: shared.playingShow.paletteMap };
  }
  return null;
}
function simulationLabel() {
  const source = simulationSource();
  return "Simulation" + (source ? " · " + source.label : "");
}
function demoValues(f, i, t) {
  const source = simulationSource();
  if (source) {
    const zone = zoneOf(f);
    const params = source.params.find((p) => p.zone === zone);
    return lookToSlots(f, cueLook(params, source.palettes, t, i));
  }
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
  insets = measureInsets();
  const { scale, x, y } = stageViewport(width, height, dpr);
  ctx.resetTransform();
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, "#05080c");
  bg.addColorStop(1, "#111b21");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  ctx.setTransform(scale, 0, 0, scale, x, y);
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
    for (const value of [f.address + i, f.labels?.[i] || name, v[i] ?? "—"]) {
      const s = document.createElement("span");
      s.textContent = value;
      row.append(s);
    }
    return row;
  });
  panel.replaceChildren(...rows);
  const state = photometry(f, v);
  const lit = v.length > 0 && state.level > 0 && Math.max(...state.rgb) > 0;
  const rgb = state.rgb.map((c) => Math.round(c));
  el("outputLevel").textContent = v.length ? Math.round(state.level * 100) + "%" : "—";
  el("outputTile").style.background = lit
    ? "linear-gradient(160deg, rgb(" + rgb + "), rgba(" + rgb + ",0.35))"
    : "";
  el("outputTile").style.boxShadow = lit ? "0 0 26px rgba(" + rgb + "," + (0.2 + state.level * 0.4) + ")" : "";
  const moving = f.kind === "moving" && v.length > 0;
  el("aimPad").parentElement.classList.toggle("single", !moving);
  if (moving) {
    const o = optics(f);
    el("aimDot").style.left = state.pan * 100 + "%";
    el("aimDot").style.top = state.tilt * 100 + "%";
    el("aimText").textContent =
      "Pan " + Math.round((state.pan - 0.5) * o.panTravel) + "° · Tilt " + Math.round((state.tilt - 0.5) * o.tiltTravel) + "°";
  }
  el("outputLabel").textContent =
    f.enabled === false ? "Disabled on Maestro" : !v.length ? "No signal" : moving ? "Brightness" : "Brightness · fixed fixture";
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
      : "Front view from the audience";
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
  el("edit").title = el("editLabel").textContent = editing ? "Done editing layout" : "Edit layout";
  el("rightTitle").textContent = editing ? "Layout" : el("fixtureMeta").textContent;
  if (editing) el("addressField").after(el("modePanel"));
  else el("channelHeading").before(el("modePanel"));
  el("modePanel").hidden = false;
  if (!editing) select(selected);
  if (editing) {
    editor.select(editor.target() || "f:" + selected);
    changeView(true);
  } else changeView(false);
};
let insets = { l: 0, r: 0, t: 0, b: 0 };
function measureInsets() {
  const none = { l: 0, r: 0, t: 0, b: 0 };
  if (perspective || getComputedStyle(stageScene).position !== "fixed") return none;
  const c = canvas.getBoundingClientRect();
  const box = (selector) => {
    const node = document.querySelector(selector);
    return node && !node.hidden && !node.classList.contains("collapsed") && node.getClientRects().length
      ? node.getBoundingClientRect()
      : null;
  };
  const left = box(".hudLeft"), right = box(".hudRight"), top = box(".hudTop"), dock = box(".hudDock");
  return {
    l: left ? Math.max(0, left.right - c.left + 12) : 0,
    r: right ? Math.max(0, c.right - right.left + 12) : 0,
    t: top ? Math.max(0, top.bottom - c.top + 8) : 0,
    b: dock ? Math.max(0, c.bottom - dock.top + 8) : 0,
  };
}
function stageViewport(width, height, ratio = 1) {
  if (perspective) {
    const scale = Math.max(width / 1000, height / 560);
    return { scale, x: (width - 1000 * scale) / 2, y: (height - 560 * scale) / 2 };
  }
  let { l, r, t, b } = insets;
  if (width / ratio - l - r < 320 || height / ratio - t - b < 200) l = r = t = b = 0;
  const w = width - (l + r) * ratio, h = height - (t + b) * ratio;
  const scale = Math.min(w / 1000, h / 560);
  return { scale, x: l * ratio + (w - 1000 * scale) / 2, y: t * ratio + (h - 560 * scale) / 2 };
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
shared.events.addEventListener("zone-select", (event) => {
  const i = rig?.fixtures.findIndex((f) => zoneOf(f) === event.detail);
  if (i >= 0) select(i);
});
shared.events.addEventListener("cue-mode", (event) => {
  document.body.classList.toggle("cueMode", event.detail);
});
try {
  install(await (await fetch("/rig.json")).json(), true);
  changeView(false, true);
} catch (err) {
  el("notice").textContent = "Could not load the layout. " + err.message;
}
await adoptMaestroStage();
setMode("demo");
poll();
requestAnimationFrame(paint);
