import { viewpoint, draw3D, softLayer, moveCamera, beamRay, lensEffect, headPoint, prismFacets, cinematicShots, cinematicPose, AIM_TARGETS, aimMembers, applyAims, lensOf, mirrorAim, pickRay, projectPoint, rayExit, rebindAimSession, restoreAim, roomOf, setAim } from "./scene3d.js";
import { validateModes, currentMode, photometry, optics, lightOf, wheelColourAt } from "./fixture.js";
import { modeControls } from "./modes.js";
import "./ui.js";
import "./showlink.js";
import { stepCue } from "./maestro.js";
import "./cues.js";
import { mergeStage, fromMaestro, liveOutput, simulationEnabled, stageLayoutKey } from "./stagelink.js";
import { cueLook, lookToSlots, stageArea, moverTarget, aimAt, withinLimits } from "./simulate.js";
import { isCs1000Mk3, modelOf, draw2D, artSVG, MODELS, sharkMeaning, outputOf } from "./models.js";
import { shared, emit, paintRange, cueStep, CUE_KEYS, previewLabel, api } from "./state.js";
import {
  reopenLayout,
  commitLayout,
  trussDropZ,
  world,
  camera,
  drawGrid,
  drawStructure,
  snapFixture,
  settleOnStand,
  drawGuides,
  headingToFloor,
  inwardSign,
  wrapHeading,
  applyFileRevisions,
  LASER_HEIGHT,
} from "./layout.js";
import { ensureFrontTruss, ensureRearTruss } from "./truss.js";
import { ensureRiser, ensureStage } from "./platform.js";
import { createEditor } from "./editor.js";
import { createRehearsal } from "./rehearsal-panel.js";
import { openCoverage, sampleCoverage } from "./coverage.js";
import { createCapture } from "./capture.js";
const el = (id) => document.getElementById(id);
const canvas = el("stage"),
  ctx = canvas.getContext("2d");
const stageScene = el("stageScene");
const fullScreenButton = el("stageFullscreen");
const panelsButton = el("togglePanels");

function updateFullscreen() {
  const active = !!document.fullscreenElement || document.body.classList.contains("stageFullscreenFallback");
  fullScreenButton.setAttribute("aria-pressed", String(active));
  fullScreenButton.title = active ? "Exit fullscreen" : "Fullscreen";
  fullScreenButton.querySelector(".srOnly").textContent = fullScreenButton.title;
  renderCueOverlay();
}
fullScreenButton.onclick = async () => {
  if (document.body.classList.contains("stageFullscreenFallback")) {
    document.body.classList.remove("stageFullscreenFallback");
  } else {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      if (!document.fullscreenElement) document.body.classList.add("stageFullscreenFallback");
    }
  }
  updateFullscreen();
};
document.addEventListener("fullscreenchange", updateFullscreen);
function setPanels(hidden) {
  document.body.classList.toggle("panelsHidden", hidden);
  panelsButton.setAttribute("aria-pressed", String(hidden));
  panelsButton.title = hidden ? "Show panels" : "Hide panels";
  panelsButton.querySelector(".srOnly").textContent = panelsButton.title;
  // With every panel hidden the cue overlay takes over browsing through the show.
  renderCueOverlay();
}
panelsButton.onclick = () => setPanels(!document.body.classList.contains("panelsHidden"));

// ---- Browsing cues in fullscreen or with hidden panels ----
// A small overlay with the show, the cue and big ‹ › buttons; ← → (and Page Up/Down, which
// presentation clickers send), Home and End step through the cues, as the dock's buttons do:
// the step goes to Maestro. The overlay shows on mouse movement or touch and fades after 3 s.
const cueOverlay = el("cueOverlay");
const browsingCues = () =>
  !!document.fullscreenElement || document.body.classList.contains("panelsHidden") || document.body.classList.contains("stageFullscreenFallback");
function renderCueOverlay() {
  const pb = shared.playback;
  const show = mode !== "rehearsal" && mode !== "replay" && browsingCues() && (pb?.preview || pb?.mode === "Show" && pb.show?.cueCount > 0);
  cueOverlay.hidden = !show;
  if (!show) return;
  const index = pb.cue?.index ?? -1;
  el("cueOverlayShow").textContent = pb.show?.name || "Maestro";
  el("cueOverlayCue").textContent = pb.preview ? previewLabel(pb) : index >= 0 ? "Cue " + (index + 1) + " / " + pb.show.cueCount + " · " + (pb.cue.name || "") : "No cue playing";
  el("cueOverlayKeys").textContent = pb.preview ? "Stop Preview to browse the show." : "← → or Page Up/Down: cue · Home / End: first / last";
  el("cueOverlayPrev").disabled = !cueStep("ArrowLeft", pb);
  el("cueOverlayNext").disabled = !cueStep("ArrowRight", pb);
  // Above the dock when the panels show (fullscreen with panels), else near the bottom edge.
  const dock = document.querySelector(".hudDock");
  const top = dock?.getClientRects().length ? dock.getBoundingClientRect().top : innerHeight;
  cueOverlay.style.bottom = Math.max(24, innerHeight - top + 16) + "px";
}
let cueOverlayTimer = 0;
function wakeCueOverlay() {
  renderCueOverlay();
  if (cueOverlay.hidden) return;
  cueOverlay.classList.add("awake");
  clearTimeout(cueOverlayTimer);
  cueOverlayTimer = setTimeout(() => cueOverlay.classList.remove("awake"), 3000);
}
async function browseCue(step) {
  wakeCueOverlay();
  el("cueOverlayMessage").textContent = step ? await stepCue(step) : "";
  wakeCueOverlay();
}
for (const type of ["pointermove", "pointerdown", "touchstart"])
  document.addEventListener(type, () => browsingCues() && wakeCueOverlay(), { passive: true });
el("cueOverlayPrev").onclick = () => browseCue(cueStep("ArrowLeft", shared.playback));
el("cueOverlayNext").onclick = () => browseCue(cueStep("ArrowRight", shared.playback));
shared.events.addEventListener("playback", renderCueOverlay);
// Captured before the stage sees it: in fullscreen ← → step cues instead of walking (↑ ↓ still walk).
document.addEventListener("keydown", (event) => {
  if (mode === "rehearsal" || mode === "replay" || !browsingCues() || !(event.key in CUE_KEYS) || event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target;
  if (target?.closest?.("input, select, textarea, [contenteditable], dialog[open], .hudListbox")) return;
  const pb = shared.playback;
  if (!(pb?.mode === "Show" && pb.show?.cueCount > 0)) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) browseCue(cueStep(event.key, pb));
}, true);
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (document.body.classList.contains("stageFullscreenFallback")) {
    document.body.classList.remove("stageFullscreenFallback");
    updateFullscreen();
    fullScreenButton.focus({ preventScroll: true });
  } else if (document.body.classList.contains("panelsHidden")) setPanels(false);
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

// Folded sections in the right panel (DMX mode, channels, editor groups) remember their state.
for (const section of document.querySelectorAll("details.section[id]")) {
  const key = "lightstage/section/" + section.id;
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null) section.open = saved === "1";
  } catch {
    // Sections keep their default state.
  }
  section.addEventListener("toggle", () => {
    try {
      localStorage.setItem(key, section.open ? "1" : "0");
    } catch {
      // The section still folds for this visit.
    }
  });
}

// Show messages appear briefly at the top; errors stay until clicked.
{
  const toast = el("showMessage");
  let timer = 0;
  toast.title = "Dismiss";
  toast.onclick = () => (toast.textContent = "");
  new MutationObserver(() => {
    clearTimeout(timer);
    if (toast.textContent && toast.dataset.state !== "error" && toast.dataset.state !== "pending")
      timer = setTimeout(() => (toast.textContent = ""), 4000);
  }).observe(toast, { childList: true, characterData: true, subtree: true, attributes: true });
}

// Popovers (signal menu, Lexicon link) close on a click outside them or with Escape.
document.addEventListener("pointerdown", (event) => {
  for (const pop of document.querySelectorAll("details.popover[open]")) {
    const own = pop.dataset.uid && event.target.closest?.('[data-owner="' + pop.dataset.uid + '"]');
    if (!pop.contains(event.target) && !own && !event.target.closest("dialog, .hudListbox")) pop.open = false;
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const open = document.querySelector("details.popover[open]");
  if (open) {
    open.open = false;
    open.querySelector("summary")?.focus();
  }
});
// The More menu: low-frequency actions. Capture items reuse the signal menu's own controls and
// open it afterwards, because replay (play, seek, save) is steered from there.
{
  const more = el("moreMenu");
  const showReplay = () => {
    el("captureTools").open = true;
    el("signalMenu").open = true;
  };
  for (const link of more.querySelectorAll("a.menuItem")) link.addEventListener("click", () => (more.open = false));
  el("file").addEventListener("change", () => (more.open = false));
  el("menuOpenCapture").onclick = () => el("captureFile").click();
  el("captureFile").addEventListener("change", () => {
    more.open = false;
    showReplay();
  });
  el("menuReviewCapture").onclick = () => {
    more.open = false;
    showReplay();
    el("reviewDmx").click();
  };
}
// Only one popover at a time.
for (const pop of document.querySelectorAll("details.popover"))
  pop.addEventListener("toggle", () => {
    if (pop.open)
      for (const other of document.querySelectorAll("details.popover[open]")) if (other !== pop) other.open = false;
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
  paintRange(hazeControl);
  hazeControl.setAttribute("aria-valuetext", percentage + "%");
  updateViewSummary();
}
// The View chip on the stage names the view and its live settings; the popover holds the rest.
function updateViewSummary() {
  const parts = ["Haze " + hazeControl.valueAsNumber + "%"];
  if (el("cinematic").getAttribute("aria-pressed") === "true" && !el("cameraTools").hidden) parts.push("Cinematic");
  el("viewSummary").textContent = parts.join(" · ");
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
// Show mode for the 3D view: a dark room, so only beams and the light they throw are seen.
const darkRoomKey = "lightstage/dark-room";
let darkRoom = true;
try {
  darkRoom = localStorage.getItem(darkRoomKey) !== "off";
} catch {
  // Defaults to on when browser storage is unavailable.
}
el("darkRoom").setAttribute("aria-pressed", String(darkRoom));
el("darkRoom").onclick = () => {
  darkRoom = !darkRoom;
  el("darkRoom").setAttribute("aria-pressed", String(darkRoom));
  try {
    localStorage.setItem(darkRoomKey, darkRoom ? "on" : "off");
  } catch {
    // The setting remains active in this tab.
  }
};
// Walls around the 3D room that catch the light (see roomOf).
const wallsKey = "lightstage/walls";
let walls = true;
try {
  walls = localStorage.getItem(wallsKey) !== "off";
} catch {
  // Defaults to on when browser storage is unavailable.
}
el("walls").setAttribute("aria-pressed", String(walls));
el("walls").onclick = () => {
  walls = !walls;
  el("walls").setAttribute("aria-pressed", String(walls));
  try {
    localStorage.setItem(wallsKey, walls ? "on" : "off");
  } catch {
    // The setting remains active in this tab.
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
  frameUniverse = null,
  frameOutput = null,
  hitAreas = [],
  lastTick = 0,
  lastPanel = 0;
let receivedAt = null, receivedStream = "";

function validate(data) {
  if (
    !data ||
    typeof data.name !== "string" ||
    !Array.isArray(data.fixtures) ||
    (!data.fixtures.length && !fromMaestro(data)) ||
    data.fixtures.length > 512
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
  return reopenLayout(data);
}
let overhead = false,
  editing = false,
  cam,
  drag = null,
  structureHits = [],
  storageKey = "",
  localDraftKey = "",
  stageRequest = 0,
  stageSignature = "",
  followsMaestro = true,
  stageErrorNotice = "";
const editor = createEditor({
  getRig: () => rig,
  getSelected: () => selected,
  selectFixture: select,
  save: saveLayout,
  refreshStage: () => adoptMaestroStage(true),
  dragToPlan: (i, e, source) => dragFromList(i, e, source),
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
// The Edit layout button shows how many Maestro fixtures still need a place.
function updateUnplaced() {
  const n = rig?.source ? rig.fixtures.filter((f) => f.position.placed === false).length : 0;
  const badge = el("unplacedBadge");
  badge.hidden = !n;
  badge.textContent = String(n);
  el("edit").title = (editing ? "Done editing layout" : "Edit layout") + (n ? " · " + n + " fixtures to place" : "");
}
function saveLayout({ grab = false } = {}) {
  // A drag may hang a fixture that was dropped on a span. Other saves only keep
  // fixtures that are already mounted, so a measured position is not pulled onto
  // scenery that was added later.
  const moved = rig.fixtures.some((f) => (grab || f.position?.mount) && settleOnStand(rig, f));
  if (moved) editor.sync();
  updateUnplaced();
  if (commitLayout(null, rig) !== rig) {
    el("saved").textContent = "This layout is outside the supported range and was not saved.";
    return;
  }
  try {
    localStorage.setItem(storageKey, JSON.stringify(rig));
    if (fromMaestro(rig)) localStorage.setItem(localDraftKey + "/last-stage", storageKey);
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
// The layout the server was started with (--rig), for rig-file position revisions.
let serverRig = null;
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
  if (restore) serverRig = structuredClone(next);
  // A changed server patch gets its own draft; importing a file uses its explicit contents.
  if (restore || !localDraftKey) localDraftKey = draftKey(next);
  storageKey = fromMaestro(next) ? stageLayoutKey(next.source) : localDraftKey;
  rig = next;
  ++stageRequest;
  stageSignature = "";
  if (restore) {
    try {
      const lastStage = localStorage.getItem(localDraftKey + "/last-stage");
      let cached =
        (!fromMaestro(next) && lastStage?.startsWith("lightstage/stage/") && localStorage.getItem(lastStage)) ||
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
        // A fixture the rig file moved on purpose (a higher position revision) takes the file's
        // place. It is saved with the next layout change, revision and all, so it applies once.
        applyFileRevisions(rig, data);
        if (fromMaestro(rig)) storageKey = stageLayoutKey(rig.source);
      }
    } catch {
      el("notice").textContent =
        "The saved layout could not be loaded.";
    }
  }
  // An opened file or a saved draft keeps its measured positions. Default scenery
  // is an explicit Edit layout action, not part of opening.
  refreshRig();
  if (!restore || fromMaestro(rig)) saveLayout();
}
function refreshRig(previous = null) {
  editor.reset();
  refreshAimSession(!!previous);
  hitAreas = [];
  structureHits = [];
  stagePatchControls();
  scenery = rig.showScenery === true;
  el("showScenery").checked = scenery;
  if (!previous) pose = viewpoint(rig, el("viewpoint").value);
  el("saved").textContent = "";
  selected = Math.max(0, rig.fixtures.findIndex((f) => f.maestroId === previous?.fixture));
  el("rigName").textContent = rig.name;
  el("stageSource").textContent = fromMaestro(rig) ? "Maestro Stage · " + rig.source.name : "Local layout";
  el("fixture").replaceChildren(
    ...rig.fixtures.map((f, i) => new Option(f.name, String(i))),
  );
  frameOutput = liveOutput(rig, frameUniverse);
  capture.checkRig();
  select(selected);
  if (editing && previous?.structure && rig.structures.some((s) => "s:" + s.id === previous.structure))
    editor.select(previous.structure);
}
function stagePatchControls() {
  const managed = fromMaestro(rig);
  el("fixtureTypes").hidden = el("fixtureTypes").disabled = managed;
  if (managed && el("newType").selectedOptions[0]?.parentElement?.id === "fixtureTypes")
    el("newType").value = "bar";
  el("addItemLabel").textContent = managed ? "Add scenery" : "Add item";
}
// Maestro owns names, patch and fixture groups; this viewer keeps only positions and optics.
const stagePollMs = 8000;
function editingStage() {
  return drag || lookDrag || contextFixture >= 0 ||
    (editing && document.activeElement?.matches("#editor input, #editor select, #editor textarea"));
}
async function adoptMaestroStage(manual = false, useCurrentLayout = false) {
  const request = ++stageRequest;
  try {
    const response = await fetch("/api/stage", { signal: AbortSignal.timeout(12000) });
    const stage = await response.json();
    if (!response.ok || stage.error) throw Error(stage.error || "No answer from the viewer.");
    if (request !== stageRequest) return;
    followsMaestro = stage.configured;
    if (!followsMaestro) return;
    if (stageErrorNotice && el("notice").textContent === stageErrorNotice) el("notice").textContent = "";
    stageErrorNotice = "";
    const signature = JSON.stringify(stage);
    if (signature === stageSignature) {
      if (fromMaestro(rig)) el("stageSource").textContent = "Maestro Stage · " + rig.source.name;
      if (manual) announceStage(0);
      return;
    }
    if (!manual && !useCurrentLayout && editingStage()) return;
    const stageKey = stageLayoutKey(stage);
    const sameStage = fromMaestro(rig) && stageKey === storageKey;
    const previous = sameStage ? {
      fixture: rig.fixtures[selected]?.maestroId,
      structure: editor.target().startsWith("s:") ? editor.target() : null,
    } : null;
    let base = rig;
    let freshStage = false;
    if (stageKey !== storageKey && !(useCurrentLayout && !fromMaestro(rig))) {
      let savedLayout = null;
      try {
        const saved = localStorage.getItem(stageKey);
        if (saved) savedLayout = validate(JSON.parse(saved));
      } catch {
        // An unavailable or invalid saved layout cannot prevent importing a Stage.
      }
      if (savedLayout && serverRig) applyFileRevisions(savedLayout, serverRig);
      base = savedLayout || (fromMaestro(rig)
        ? { name: stage.name, structures: [], fixtures: [], groups: [] }
        : rig);
      freshStage = !savedLayout && fromMaestro(rig);
    }
    const known = new Set(base?.fixtures.map((f) => f.maestroId).filter(Boolean));
    rig = validate(mergeStage(base || { name: stage.name, structures: [], fixtures: [] }, stage));
    if (freshStage) {
      ensureRearTruss(rig);
      ensureStage(rig);
      ensureRiser(rig);
      ensureFrontTruss(rig);
    }
    stageSignature = signature;
    storageKey = stageKey;
    if (rig.source.dropped)
      el("notice").textContent =
        rig.source.dropped + " fixtures from Maestro run past DMX channel 512 and are not shown.";
    closeContextMenu();
    refreshRig(previous);
    saveLayout();
    emit("rig", rig);
    const added = sameStage ? rig.fixtures.filter((f) => !known.has(f.maestroId)).length : 0;
    if (manual || added) announceStage(added);
  } catch (err) {
    if (request !== stageRequest) return;
    const last = fromMaestro(rig);
    if (last) el("stageSource").textContent = "Last Maestro Stage · " + rig.source.name + " (offline)";
    stageErrorNotice = "The Maestro Stage could not be loaded (" + err.message + "). " +
      (last ? "Showing the last Stage this browser read from Maestro." : "Showing the local layout.");
    el("notice").textContent = stageErrorNotice;
  }
}
function announceStage(added) {
  const todo = rig.fixtures.filter((f) => f.position.placed === false).length;
  const message = el("showMessage");
  message.dataset.state = "success";
  const status = todo ? todo + " to place in Edit layout." :
    rig.fixtures.length ? "All fixtures are placed." : "Add a fixture in Maestro's Patcher.";
  message.textContent = (added ? added + " new fixtures from Maestro. " : "Stage read from Maestro. ") + status;
}
async function followStage() {
  if (!followsMaestro) return;
  if (!document.hidden && !editingStage()) await adoptMaestroStage();
  if (followsMaestro) setTimeout(followStage, stagePollMs);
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
  if (aimPicking && aimPicking.f !== f) cancelAimPick("Aim cancelled after changing the selection.");
  el("inspector").hidden = editing || !f;
  el("noFixtures").hidden = editing || !!f;
  if (!f) {
    if (!editing) el("rightTitle").textContent = "Fixtures";
    shared.selectedGroup = "";
    emit("selection", null);
    if (editing) editor.select("");
    return;
  }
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
  const model = modelOf(f);
  el("fixtureArt").innerHTML = artSVG(model, f.kind);
  el("fixtureModel").textContent = f.profileName || (model === "laser" && !isCs1000Mk3(f) ? "Laser" : MODELS[model]?.label || "");
  el("fixtureModel").title = MODELS[model]?.note || "";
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
    await adoptMaestroStage(false, true);
  } catch (err) {
    el("notice").textContent = err.message;
  }
  e.target.value = "";
};
let previousSignal = "demo", rehearsalFrame = null;
let follow = null; // Listening through Lexicon (see startFollowing)
function setMode(next) {
  const rehearsing = next === "rehearsal";
  // Leaving Rehearse stops Lexicon's player too, as it stops the viewer's own.
  if (!rehearsing && mode === "rehearsal" && follow) {
    lexiconCommand("pause").catch(() => {});
    stopFollowing();
  }
  if (rehearsing && mode !== next) previousSignal = mode;
  if (!rehearsing && mode === "rehearsal") musicPlayer.pause();
  if (mode === "replay" && next !== mode) capture.pause();
  mode = next;
  rehearsalFrame = null;
  document.body.classList.toggle("rehearsing", rehearsing);
  document.body.classList.toggle("replaying", next === "replay");
  el("rehearse").setAttribute("aria-pressed", String(rehearsing));
  rehearsal.setActive(rehearsing);
  renderCueOverlay();
  frame = [];
  fresh = false;
  receivedAt = null;
  receivedStream = "";
  el("demo").setAttribute("aria-pressed", String(mode === "demo"));
  el("live").setAttribute("aria-pressed", String(mode === "live"));
  el("lookLabel").hidden = el("pause").hidden = mode !== "demo";
  el("upmixWhiteLabel").hidden = mode === "live" || mode === "replay";
  el("streamLabel").hidden = mode !== "live";
  capture.controls();
  if (rehearsing) updateSignal("Rehearsal", "demo");
  else if (mode === "replay") updateSignal("Recorded Art-Net", "demo");
  else if (mode === "demo") updateSignal(simulationLabel(), "demo");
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
// Music player: one play/pause button, a position slider and the time, in the HUD style.
const musicPlayer = el("musicPlayer");
const rehearsal = createRehearsal(musicPlayer);
const capture = createCapture({ getRig: () => rig, getMode: () => mode, getStream: () => fresh && receivedStream, setMode });
el("showCoverage").onclick = () => {
  const moment = rehearsal.at(musicPlayer.currentTime);
  if (!rig || !moment.cue) return;
  const report = sampleCoverage(rig, moment.start, moment.end, rehearsal.at,
    (f, i, m) => demoValues(f, i, m.elapsed, m.cue, m));
  openCoverage(report, moment.marker.section + " · " + moment.cue.name, (seconds, i) => {
    musicPlayer.pause(); musicPlayer.currentTime = seconds; select(i);
  });
};
el("rehearse").onclick = () => {
  if (mode === "rehearsal") return setMode(previousSignal);
  if (editing) el("edit").click();
  if (rig) changeView(false, true);
  setMode("rehearsal");
  refreshLexiconPlaylist();
};
const musicError = el("musicError");
const musicSeek = el("musicSeek");
let musicUrl = "";
const clock = (t) => (Number.isFinite(t) ? Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0") : "0:00");
function musicState() {
  const loaded = !!musicUrl;
  const playing = loaded && !musicPlayer.paused;
  el("musicPlayIcon").hidden = playing;
  el("musicPauseIcon").hidden = !playing;
  const label = !loaded ? "Choose audio file" : playing ? "Pause" : "Play";
  el("musicToggle").setAttribute("aria-label", label);
  el("musicToggle").title = label;
  el("musicToggle").classList.toggle("active", playing);
  musicSeek.hidden = el("musicTime").hidden = !loaded;
  el("musicPick").textContent = loaded ? "Choose another audio file…" : "Choose audio file…";
}
function musicProgress() {
  const d = musicPlayer.duration;
  if (Number.isFinite(d) && d > 0 && !musicSeek.matches(":active")) {
    musicSeek.value = String(Math.round((musicPlayer.currentTime / d) * 1000));
    paintRange(musicSeek);
  }
  el("musicTime").textContent = clock(musicPlayer.currentTime) + " / " + clock(d);
}
el("musicPick").onclick = () => el("musicFile").click();
el("musicToggle").onclick = () => {
  if (!musicUrl) el("musicFile").click();
  else if (musicPlayer.paused) musicPlayer.play().catch(() => {});
  else musicPlayer.pause();
};
function playFile(file, design = null, focus = null) {
  stopFollowing();
  musicError.hidden = true;
  if (musicUrl) URL.revokeObjectURL(musicUrl);
  musicUrl = URL.createObjectURL(file);
  musicPlayer.src = musicUrl;
  rehearsal.setFile(file, design, focus);
  el("musicFileName").textContent = el("musicSummary").textContent = file.name;
  el("musicFileName").title = el("musicSummary").title = file.name;
  musicSeek.value = "0";
  paintRange(musicSeek);
  musicState();
  if (!el("trackQuery").value)
    el("trackQuery").value = file.name.replace(/\.[^\.]+$/, "");
}
let fileRequest = 0;
el("musicFile").onchange = (event) => {
  const file = event.target.files[0]; event.target.value = ""; fileRequest++;
  if (file) playFile(file);
};
async function openTrackFiles(files) {
  const request = ++fileRequest;
  const audio = files.filter((f) => f.type.startsWith("audio/") || /\.(mp3|wav|wave|flac|aiff?|m4a|aac|ogg|opus)$/i.test(f.name));
  const designs = files.filter((f) => /\.json$/i.test(f.name));
  if (audio.length !== 1 || designs.length > 1) return rehearsal.message("Choose one audio file and optionally its Lightstage design.");
  try {
    if (designs[0]?.size > 4 * 1024 * 1024) throw Error("Choose a track design under 4 MB.");
    const design = designs.length ? await designs[0].text() : null;
    if (request === fileRequest) playFile(audio[0], design);
  } catch (error) { rehearsal.message(error.message); }
}
el("rehearsalFiles").onchange = (event) => {
  const files = [...event.target.files]; event.target.value = ""; openTrackFiles(files);
};
for (const node of [el("rehearsalPanel"), el("stageScene")]) {
  node.addEventListener("dragover", (e) => { if (mode === "rehearsal" && e.dataTransfer.types.includes("Files")) e.preventDefault(); });
  node.addEventListener("drop", (e) => {
    if (mode === "rehearsal" && e.dataTransfer.files.length) { e.preventDefault(); openTrackFiles([...e.dataTransfer.files]); }
  });
}
async function openPrepared(track, focus = null) {
  const request = ++fileRequest;
  rehearsal.message("Opening " + track.name + "…");
  try {
    const [audio, plan] = await Promise.all(["audio", "design"].map((part) => fetch("/prepared/" + track.id + "/" + part)));
    if (!audio.ok || !plan.ok) throw Error("The prepared track could not be opened.");
    const [blob, design] = await Promise.all([audio.blob(), plan.text()]);
    if (request === fileRequest) playFile(new File([blob], track.name, { type: blob.type }), design, focus);
  } catch (error) { if (request === fileRequest) rehearsal.message(error.message); }
}
fetch("/api/rehearsal-files").then((r) => r.json()).then((tracks) => {
  if (!Array.isArray(tracks) || !tracks.length) return;
  const menu = el("preparedTracks");
  menu.replaceChildren(new Option("Open prepared show…", ""), ...tracks.map((t) => new Option(t.name, String(t.id))));
  menu.hidden = false;
  menu.onchange = () => { const track = tracks.find((t) => String(t.id) === menu.value); menu.value = ""; if (track) openPrepared(track); };
  const deepLink = new URLSearchParams(location.hash.slice(1));
  if (deepLink.get("panel") === "rehearsal" && deepLink.has("track") && !fileRequest) {
    const track = tracks.find((t) => String(t.id) === deepLink.get("track"));
    if (track) openPrepared(track, { at: Number(deepLink.get("at")), bars: Number(deepLink.get("bars")) });
  }
}).catch(() => {});
// ---- Tracks from a Lexicon playlist ----
// The playlist named by --lexicon-playlist (default "Lightstage"), or one chosen at the bottom of
// the menu, remembered in this browser. A track opens with Lexicon's beatgrid and hot cues.
const lexiconChoiceKey = "lightstage/lexicon-playlist";
let lexiconList = null, lexiconLoading = null;
function savedLexiconPlaylist() {
  try {
    return Number(localStorage.getItem(lexiconChoiceKey)) || null;
  } catch {
    return null;
  }
}
async function loadLexiconPlaylist() {
  const menu = el("lexiconTracks");
  try {
    const { playlists, default: preferred, preferred: preferredName } = await api("lexicon-playlists");
    const saved = savedLexiconPlaylist();
    const id = playlists.some((p) => p.id === saved) ? saved : preferred;
    lexiconList = id ? await api("lexicon-playlist?id=" + id) : null;
    const head = new Option(lexiconList ? "Lexicon · " + lexiconList.name + "…" : "Lexicon: no playlist “" + preferredName + "”…", "");
    const groups = [];
    if (lexiconList) {
      const tracks = document.createElement("optgroup");
      const drives = lexiconList.missingDrives;
      tracks.label = drives.length ? lexiconList.name + " · drive " + drives.join(", ") + " not connected" : lexiconList.name;
      for (const t of lexiconList.tracks) {
        const name = [t.artist, t.title].filter(Boolean).join(" – ") || t.filename || "Track " + t.id;
        const option = new Option(name + (t.bpm ? " · " + Math.round(t.bpm) + " BPM" : "") + (t.available ? "" : " · file missing"), "t:" + t.id);
        option.disabled = !t.available;
        tracks.append(option);
      }
      if (!lexiconList.tracks.length) tracks.append(Object.assign(new Option("This playlist is empty", ""), { disabled: true }));
      groups.push(tracks);
    }
    const other = document.createElement("optgroup");
    other.label = "Switch playlist";
    for (const p of playlists) other.append(new Option(p.path + (p.id === lexiconList?.id ? " ✓" : ""), "p:" + p.id));
    groups.push(other);
    menu.replaceChildren(head, ...groups);
    menu.value = "";
    menu.hidden = false;
  } catch {
    // Lexicon is not running or not connected: Rehearse works with local files.
    menu.hidden = true;
  }
}
function refreshLexiconPlaylist() {
  lexiconLoading ??= loadLexiconPlaylist().finally(() => (lexiconLoading = null));
  return lexiconLoading;
}
async function openLexiconTrack(track) {
  const request = ++fileRequest;
  const name = [track.artist, track.title].filter(Boolean).join(" – ") || track.filename;
  rehearsal.message("Opening " + name + " from Lexicon…");
  try {
    const response = await fetch("/lexicon-audio/" + lexiconList.id + "/" + track.id);
    if (!response.ok) throw Error((await response.json().catch(() => null))?.error || "Lexicon's audio file could not be opened.");
    const blob = await response.blob();
    if (request !== fileRequest) return;
    playFile(new File([blob], track.filename || name, { type: blob.type }));
    rehearsal.useLexicon(track.id);
    startFollowing(track.id);
  } catch (error) {
    if (request === fileRequest) rehearsal.message(error.message);
  }
}
// ---- Listening through Lexicon ----
// A track from the Lexicon playlist plays in Lexicon's own player, so you hear it where you always
// do (and Maestro can too). The viewer keeps the same file loaded but muted, as the clock for the
// timeline and the lights, and keeps it on Lexicon's position. Play, pause and seeking here (the
// Rehearse controls, the dock, hot cue pads, loops) are sent to Lexicon.
const lexiconCommand = (command, extra = {}) => api("lexicon-player", { command, ...extra });
function stopFollowing(text = "") {
  if (!follow) return;
  clearTimeout(follow.timer);
  follow = null;
  musicPlayer.muted = false;
  el("lexiconListening").hidden = true;
  if (text) rehearsal.message(text);
}
async function startFollowing(trackId) {
  stopFollowing();
  const mine = { trackId, started: performance.now(), quiet: {}, last: null, playing: false, still: 0, hold: 0, misses: 0, timer: 0 };
  follow = mine;
  try {
    await lexiconCommand("load", { trackId });
  } catch (error) {
    if (follow === mine) stopFollowing("This track plays here: " + error.message);
    return;
  }
  if (follow !== mine) return;
  musicPlayer.muted = true;
  el("lexiconListening").hidden = false;
  rehearsal.message("Plays in Lexicon. Play, pause and seeking here control Lexicon's player.");
  pollLexicon(mine);
}
// Change the muted player for Lexicon's sake without sending that change back to Lexicon. Events
// are matched by what they did (the position or play state we set, within a second), not counted:
// two quick seeks can end in a single seeked event.
function quietly(kind, change) {
  follow.quiet[kind] = { at: performance.now(), time: kind === "seeked" ? null : undefined };
  change();
  if (kind === "seeked") follow.quiet.seeked.time = musicPlayer.currentTime;
}
function isQuiet(mine, kind) {
  const q = mine.quiet[kind];
  if (!q || performance.now() - q.at > 1000) return false;
  if (kind === "seeked") return Math.abs(musicPlayer.currentTime - q.time) < 0.05;
  return true;
}
async function pollLexicon(mine) {
  if (follow !== mine) return;
  const sent = performance.now();
  try {
    const now = await api("lexicon-playing");
    if (follow !== mine) return;
    const at = performance.now(), latency = (at - sent) / 2000;
    mine.misses = 0;
    if (now.trackId !== mine.trackId || now.currentTime == null) {
      // Lexicon holds another track (or none): stop rather than light the wrong music. Loading takes
      // a moment, so not in the first seconds.
      if (at - mine.started > 4000) {
        if (!musicPlayer.paused) quietly("pause", () => musicPlayer.pause());
        return stopFollowing("Lexicon now holds another track, so Rehearse no longer follows it. Choose the track again to follow Lexicon.");
      }
    } else if (at > mine.hold) {
      // Lexicon reports a time but not whether it plays: it plays while its time moves.
      const t = now.currentTime;
      if (mine.last) {
        const wall = (at - mine.last.at) / 1000, step = t - mine.last.t;
        if (step > 0.01 && step < wall + 0.4) {
          mine.playing = true;
          mine.still = 0;
        } else if (Math.abs(step) < 0.01 && ++mine.still >= 2) mine.playing = false;
      }
      const target = Math.max(0, t + (mine.playing ? latency : 0));
      if (Math.abs(musicPlayer.currentTime - target) > (mine.playing ? 0.15 : 0.05))
        quietly("seeked", () => (musicPlayer.currentTime = target));
      if (mine.playing && musicPlayer.paused) quietly("play", () => musicPlayer.play().catch(() => {}));
      if (!mine.playing && !musicPlayer.paused) quietly("pause", () => musicPlayer.pause());
    }
    if (now.trackId === mine.trackId && now.currentTime != null) mine.last = { t: now.currentTime, at };
  } catch {
    if (++mine.misses >= 6) return stopFollowing("Lost contact with Lexicon. The track plays here again.");
  }
  mine.timer = setTimeout(() => pollLexicon(mine), 150);
}
// What you do with the viewer's player goes to Lexicon; changes made for Lexicon's sake do not.
function forward(kind, send) {
  musicPlayer.addEventListener(kind, () => {
    const mine = follow;
    if (!mine) return;
    if (isQuiet(mine, kind)) {
      delete mine.quiet[kind];
      return;
    }
    // Lexicon needs a moment to apply it; until then its old position must not pull the viewer back.
    mine.hold = performance.now() + 700;
    mine.last = null;
    send(mine).catch((error) => rehearsal.message("Lexicon: " + error.message));
  });
}
forward("play", async (mine) => {
  mine.playing = true;
  await lexiconCommand("seek", { seconds: musicPlayer.currentTime });
  await lexiconCommand("play");
});
forward("pause", async (mine) => {
  mine.playing = false;
  await lexiconCommand("pause");
});
forward("seeked", () => lexiconCommand("seek", { seconds: musicPlayer.currentTime }));
el("lexiconTracks").onchange = () => {
  const menu = el("lexiconTracks"), value = menu.value;
  menu.value = "";
  if (value.startsWith("p:")) {
    try {
      localStorage.setItem(lexiconChoiceKey, value.slice(2));
    } catch {
      // Without storage the playlist still switches for this visit.
    }
    lexiconList = null;
    refreshLexiconPlaylist();
  } else if (value.startsWith("t:")) {
    const track = lexiconList?.tracks.find((t) => "t:" + t.id === value);
    if (track?.available) openLexiconTrack(track);
  }
};
musicSeek.oninput = () => {
  paintRange(musicSeek);
  if (Number.isFinite(musicPlayer.duration))
    musicPlayer.currentTime = (musicSeek.valueAsNumber / 1000) * musicPlayer.duration;
};
for (const type of ["play", "pause", "ended"]) musicPlayer.addEventListener(type, musicState);
for (const type of ["timeupdate", "loadedmetadata", "durationchange"]) musicPlayer.addEventListener(type, musicProgress);
musicPlayer.onerror = () => {
  musicError.textContent = "This audio file could not be played.";
  musicError.hidden = false;
  el("musicMenu").open = true;
};
el("pause").onclick = () => {
  paused = !paused;
  el("pause").textContent = paused ? "Resume simulation" : "Pause simulation";
};
el("stream").onchange = () => {
  streamKey = el("stream").value;
  fresh = false;
  frame = [];
  receivedAt = null;
  receivedStream = "";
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
        receivedAt = Number.isFinite(d.ageMs) ? performance.now() - d.ageMs : null;
        receivedStream = d.selected || "";
        frameUniverse = d.universe;
        frameOutput = liveOutput(rig, frameUniverse);
        fresh = d.fresh && frameOutput !== null;
        updateSignal(
          d.error ||
          (fresh
            ? "Art-Net in · " + d.selected + " · " + frame.length + " ch"
            : d.fresh && frameOutput === null
              ? "No unique Maestro patch for Art-Net universe " + frameUniverse
              : d.streams.length > 1 && !requested
              ? "Select a source and universe"
              : "No current Art-Net signal"),
          fresh ? "live" : "waiting",
        );
      }
    } catch {
      if (mode !== "live" || requested !== streamKey) return setTimeout(poll, 85);
      fresh = false;
      frame = [];
      if (mode === "live") updateSignal("Receiver unavailable", "waiting");
    }
  } else if (mode === "demo") updateSignal(simulationLabel(), "demo");
  setTimeout(poll, 85);
}

function renderSignalDiagnostics(ms) {
  const put = (id, value) => { if (el(id).textContent !== value) el(id).textContent = value; };
  const stage = rig?.source?.name || rig?.name || "Loading stage";
  const source = { live: "Art-Net in", demo: "Simulation", replay: "Recorded Art-Net", rehearsal: "Rehearsal" }[mode];
  const lag = receivedAt == null ? null : Math.max(0, ms - receivedAt);
  const age = lag == null ? "" : lag < 1000 ? Math.round(lag) + " ms" : (lag / 1000).toFixed(1) + " s";
  const pb = shared.playback, connected = el("maestroLamp").dataset.state;
  const preview = connected === "on" && pb?.preview ? previewLabel(pb) : "";
  el("chromePreview").hidden = !preview;
  el("frameAge").hidden = mode !== "live" || !age;
  if (age) put("frameAge", age);
  put("stageSignalSummary", [stage, source, mode === "live" && (age ? "Frame " + age : "Waiting for frames"), preview].filter(Boolean).join(" · "));
  if (!el("signalDiagnostics").open) return;
  put("diagnosticStage", el("stageSource").textContent || stage);
  put("diagnosticController", [connected === "absent" ? "No controller configured" : el("maestroLampState").textContent, preview || (connected === "on" && pb?.cue?.name)].filter(Boolean).join(" · "));
  put("diagnosticInput", mode === "live" ? [el("status").textContent, receivedStream, age && "Last frame " + age + " ago"].filter(Boolean).join(" · ") : source);
  const f = rig?.fixtures[selected];
  put("diagnosticFixture", f ? [f.name, f.mode, "DMX " + f.address + "–" + (f.address + f.channels.length - 1)].filter(Boolean).join(" · ") : "No fixture selected");
  let view = "Placed";
  if (!f) view = "Select a fixture";
  else if (f.enabled === false) view = "Fixture disabled";
  else if (f.position?.placed === false) view = "Awaiting placement";
  else if (mode === "live" && !fresh) view = "Waiting for a matched Art-Net frame";
  else if (mode === "live" && fromMaestro(rig) && (f.output !== frameOutput || f.universe !== frameUniverse)) view = "Fixture is on a different output or universe";
  else if (mode === "live" && frame.length < f.address + f.channels.length - 1) view = "Frame does not contain every fixture channel";
  put("diagnosticView", view);
}

// Simulation follows a real cue: the one being edited, the one Maestro plays, or a chosen cue.
function simulationSource() {
  if (shared.editing) return shared.editing;
  const look = el("look").value;
  const zones = shared.playback?.zones;
  if (look === "now" && zones?.length)
    return {
      label: shared.playback.preview ? previewLabel(shared.playback) : shared.playback.cue?.name || "now playing",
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
// Simulated moving heads always aim at the dance floor in front of the booth.
function aimMover(f, i, t, range, speed) {
  const lens = headPoint(rig, f);
  const target = moverTarget(stageArea(rig), lens, range, speed, t, i);
  const aim = aimAt(lens, target, optics(f), f.position.yaw ?? 0);
  return { pan: withinLimits(aim.pan, f.limits?.pan), tilt: withinLimits(aim.tilt, f.limits?.tilt) };
}
function demoValues(f, i, t, source = simulationSource(), rhythm = null) {
  if (source) {
    let zone = zoneOf(f);
    if (zone == null && source.zones) {
      const group = rig.groups.find((g) => g.id === f.group);
      const match = Object.entries(source.zones).find(([, name]) => name === group?.name);
      if (match) zone = Number(match[0]);
    }
    const trackLook = source.showId === "design-melodic" || source.showId === "design-progressive";
    const params = trackLook ? source.params.find((p) => p.kind === f.kind)
      : source.showId === "studio" ? source.params[0] : (source.params || []).find((p) => p?.zone === zone);
    if (rhythm && (!params || params.patternId === "All Black" || (trackLook && params.brightness === 0))) return [];
    const look = cueLook(params, source.palettes, t, i, rhythm);
    if (f.kind === "moving") Object.assign(look, aimMover(f, i, t, params?.motion ?? 0, params?.motionSpeed ?? 0));
    const slots = lookToSlots(f, look, el("upmixWhite").checked);
    // A laser's channels are pattern controls, not colour and dimmer; the renderer reads its look.
    if (f.kind === "laser") slots.look = look;
    return slots;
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
  const lookValues = { level: 1, rgb: palette, pan: 0.5, tilt: 0.5 };
  if (f.kind === "moving") Object.assign(lookValues, aimMover(f, i, t, 0.7, 0.2));
  const slots = lookToSlots(f, lookValues, el("upmixWhite").checked);
  if (f.kind === "laser") slots.look = lookValues;
  return slots;
}

function values(f, i) {
  if (f.enabled === false) return [];
  if (mode === "rehearsal") {
    if (!rehearsalFrame?.cue || !simulationEnabled(rig, f)) return [];
    return demoValues(f, i, rehearsalFrame.elapsed, rehearsalFrame.cue, rehearsalFrame);
  }
  if (mode === "demo") return simulationEnabled(rig, f) ? demoValues(f, i, demoTime) : [];
  if (fromMaestro(rig) && (f.universe !== frameUniverse || f.output !== frameOutput)) return [];
  return fresh
    ? frame.slice(f.address - 1, f.address - 1 + f.channels.length)
    : [];
}
function project(f) {
  const { x, y, z } = headPoint(rig, f);
  return cam.point(x, y, z);
}
// With haze2D, only the fixture's haze beams are drawn, into that context (see softLayer).
function drawFixture(f, i, haze2D = null) {
  const [x, y] = project(f),
    v = values(f, i);
  const state = photometry(f, v, lightTime);
  // Hue at full strength and perceived output, so dim colours read as faint light (see lightOf).
  const light = lightOf(state);
  const rgb = light.hue, level = Math.min(1, light.power * outputOf(f));
  const brightness = level;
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
  // The pool's size follows the beam angle and throw: a 4° beam makes a small spot, a wash a wide pool.
  const throwLength = ray.hit ? Math.hypot(...ray.hit.map((n, k) => n - ray.p[k])) : 4;
  const radius = Math.max(
    3,
    Math.min(90, cam.scale * Math.max(0.12, throwLength * Math.tan(((ray.spread || 20) * Math.PI) / 360))),
  );
  const focus = Math.max(0.6, Math.min(2.6, (18 / (ray.spread || 20)) ** 0.7));
  // A Shark Beam with its three lenses opened fans out into three beams; they bounce or turn around the axis.
  const fx = lensEffect(f, state, lightTime);
  const fan = radius * (0.25 + 1.5 * Math.min(1, fx.split));
  const emitters = fx.split
    ? prismFacets(fx.facets, fx.spin).map((a) => ({ ex: endX + fan * Math.cos(a), ey: endY + fan * 0.4 * Math.sin(a), r: radius * 0.55 * fx.width, k: fx.strength }))
    : [{ ex: endX, ey: endY, r: radius, k: 1 }];
  if (!monitor && brightness > 0) {
    const { strength, feather } = haze;
    for (const { ex, ey, r, k } of emitters) {
      if (haze2D) {
        if (strength > 0)
          for (const [width, opacity] of [[1, 0.09], [0.7, 0.16], [0.35, 0.16]]) {
            const grad = haze2D.createLinearGradient(x, y, ex, ey);
            grad.addColorStop(0, dye(Math.min(1, level * opacity * strength * k * focus * 1.6)));
            grad.addColorStop(0.6, dye(Math.min(1, level * opacity * strength * k * focus * 0.7)));
            grad.addColorStop(1, dye(0));
            haze2D.fillStyle = grad;
            haze2D.beginPath();
            haze2D.moveTo(x - 2, y);
            haze2D.lineTo(ex - r * width, ey);
            haze2D.quadraticCurveTo(ex, ey + 8 * width, ex + r * width, ey);
            haze2D.lineTo(x + 2, y);
            haze2D.fill();
          }
        continue;
      }
      ctx.save();
      // The pool on the floor: hot in the middle, soft at the edge; overlapping pools add up.
      ctx.globalCompositeOperation = "lighter";
      ctx.translate(ex, ey);
      ctx.scale(1, overhead ? 1 : 0.35);
      const spot = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      const hot = Math.min(0.9, level * 0.42 * k * focus);
      spot.addColorStop(0, dye(hot));
      spot.addColorStop(0.45, dye(hot * (0.75 - 0.2 * feather)));
      spot.addColorStop(0.9 - 0.3 * feather, dye(hot * 0.25));
      spot.addColorStop(1, dye(0));
      ctx.fillStyle = spot;
      if (ray.hit) ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.restore();
    }
  }
  if (haze2D) return;
  // A lit lens glows.
  if (!monitor && brightness > 0) {
    const g = Math.max(8, Math.min(26, cam.scale * 0.22));
    const halo = ctx.createRadialGradient(x, y, 0, x, y, g);
    halo.addColorStop(0, dye(Math.min(0.7, 0.2 + level * 0.5)));
    halo.addColorStop(1, dye(0));
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = halo;
    ctx.fillRect(x - g, y - g, g * 2, g * 2);
    ctx.restore();
  }
  ctx.save();
  ctx.translate(x, y);
  draw2D(ctx, modelOf(f), {
    lit: brightness > 0,
    level,
    colour: dye,
    angle: -Math.atan2(dx, dy),
    spin: fx.spin,
  }, f.kind);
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
let insetsAt = -1000, lightTime = 0, lastStageDraw = -1000;
function paint(ms) {
  // Schedule the next frame first, so one bad frame never stops the stage.
  requestAnimationFrame(paint);
  rehearsalFrame = mode === "rehearsal" ? rehearsal.frame() : null;
  lightTime = rehearsalFrame ? rehearsalFrame.seconds * 1000 : ms;
  if (mode === "replay") {
    const recorded = capture.frame(ms);
    lightTime = recorded?.time ?? 0;
    frame = recorded?.slots || []; frameUniverse = recorded?.universe ?? null;
    frameOutput = liveOutput(rig, frameUniverse); fresh = !!recorded?.slots && frameOutput !== null;
  }
  if (!paused && mode === "demo")
    demoTime += Math.min(0.08, (ms - lastTick) / 1000);
  lastTick = ms;
  // Behind the Show workspace the stage is dimmed and mostly covered: about 12 frames a second is
  // enough there, and leaves the editor responsive. The clocks above keep running at full rate.
  if (document.body.classList.contains("cueMode") && ms - lastStageDraw < 80) return;
  lastStageDraw = ms;
  const rect = canvas.getBoundingClientRect(),
    dpr = Math.min(2, devicePixelRatio || 1);
  const width = Math.round(rect.width * dpr),
    height = Math.round(rect.height * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  if (ms - insetsAt > 250) {
    renderSignalDiagnostics(ms);
    if (el("captureTools").open) capture.controls();
    insets = measureInsets();
    insetsAt = ms;
  }
  const { scale, x, y } = stageViewport(width, height, dpr);
  ctx.resetTransform();
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  const dark = perspective && darkRoom;
  bg.addColorStop(0, dark ? "#010203" : "#05080c");
  bg.addColorStop(1, dark ? "#030506" : "#111b21");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  ctx.setTransform(scale, 0, 0, scale, x, y);
  hitAreas = [];
  structureHits = [];
  // Fixtures with an aim target keep pointing at it as stands, totems or targets move.
  if (rig) applyAims(rig);
  if (rig && perspective) {
    cinematicFrame(ms);
    const view = draw3D(ctx, rig, pose, values, selected, scenery, haze, darkRoom, walls, lightTime);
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
      .filter((s) => scenery || ["booth", "floor", "stage", "riser"].includes(s.type))
      .map((s) => ({
        s,
        depth: s.type === "floor" ? -Infinity : s.y,
      }));
    rig.fixtures.forEach((f, i) => {
      if (f.position.placed === false) return;
      const w = world(rig, f);
      // A free-standing laser stands on its own tripod, drawn like a stand without a label.
      if (scenery && f.kind === "laser" && !f.position.mount && w.z >= 0.6)
        items.push({ stand: { type: "bar", x: w.x, y: w.y, z: w.z - 0.07, width: 0.3, depth: 0.3, label: false }, depth: w.y });
      items.push({ f, i, depth: w.y + 0.001 });
    });
    items.sort((a, b) => a.depth - b.depth);
    // Haze beams of every fixture in one blurred layer, under the fixtures and scenery.
    if (haze.strength > 0)
      softLayer(ctx, (4 * haze.feather * canvas.width) / 1000, (b) => {
        b.globalCompositeOperation = "screen";
        for (const { f, i } of items) if (f) drawFixture(f, i, b);
      });
    for (const { s, f, i, stand } of items) {
      if (stand) drawStructure(ctx, cam, stand, false, overhead);
      else if (s)
        structureHits.push({
          ...drawStructure(
            ctx,
            cam,
            s,
            editing && editor.target() === "s:" + s.id,
            overhead,
            rig,
          ),
          s,
        });
      else drawFixture(f, i);
    }
    if (drag?.moved && drag.guides?.length) drawGuides(ctx, cam, drag.guides);
    if (ms - lastPanel > 125) {
      updatePanel();
      lastPanel = ms;
    }
  }
  if (rig) drawAimPreview();
}
// The DMX channel rows are built once per fixture and patch; each update only changes what differs.
let channelRows = [], channelKey = "";
function renderChannels(f, v, meaningOf) {
  const panel = el("channels");
  const key = selected + "|" + f.address + "|" + f.channels.join("\u0001") + "|" + (f.labels || []).join("\u0001");
  if (key !== channelKey) {
    channelKey = key;
    channelRows = f.channels.map((name, i) => {
      const row = document.createElement("div");
      row.className = "channel";
      row.setAttribute("role", "listitem");
      const label = f.labels?.[i] || name;
      const [number, title, value] = [f.address + i, label, ""].map((text) => {
        const s = document.createElement("span");
        s.textContent = text;
        return s;
      });
      const what = document.createElement("small");
      what.className = "channelMeaning";
      row.append(number, title, value);
      return { row, title, value, what, label, progress: "", text: "", meaning: null };
    });
    panel.replaceChildren(...channelRows.map((c) => c.row));
  }
  channelRows.forEach((c, i) => {
    const progress = ((v[i] || 0) * 100) / 255 + "%";
    if (progress !== c.progress) c.row.style.setProperty("--dmx-progress", (c.progress = progress));
    const text = String(v[i] ?? "—");
    if (text !== c.text) c.value.textContent = c.text = text;
    // What the value does (Shark, colour wheel), on a second line under the channel name.
    const meaning = meaningOf(c.label, i) || "";
    if (meaning !== c.meaning) {
      c.meaning = meaning;
      c.what.textContent = meaning;
      if (meaning) c.title.append(c.what);
      else c.what.remove();
      c.title.title = meaning ? c.label + " · " + meaning : c.label;
    }
  });
}
el("channelsPanel").addEventListener("toggle", () => (lastPanel = -1000));
function updatePanel() {
  const f = rig.fixtures[selected];
  if (!f) return;
  const count = f.channels.length + (f.channels.length === 1 ? " channel" : " channels");
  if (el("channelSummary").textContent !== count) el("channelSummary").textContent = count;
  const v = values(f, selected),
    shark = modelOf(f) === "shark";
  // A colour wheel channel shows the wheel colour by name.
  const wheel = currentMode(f)?.wheel;
  const wheelColour = wheel && v.length ? wheelColourAt(f, wheel, v[wheel.index] ?? 0, lightTime) : null;
  const wheelMeaning = wheelColour ? wheelColour.name + (wheelColour.cycle ? " · colour cycle" : "") : "";
  // The channel grid is only kept up to date while someone can see it.
  const visible = el("channelsPanel").open && !el("inspector").hidden &&
    !el("channelsPanel").closest(".collapsed") && !document.body.classList.contains("panelsHidden");
  if (visible) renderChannels(f, v, shark ? (label, i) => sharkMeaning(label, v[i]) || sharkMeaning(f.channels[i], v[i]) : (_, i) => (i === wheel?.index ? wheelMeaning : ""));
  const state = photometry(f, v, lightTime);
  const lit = v.length > 0 && state.level > 0 && Math.max(...state.rgb) > 0;
  const rgb = state.rgb.map((c) => Math.round(c));
  const unknownOutput = state.laserMode && !["Off", "DMX"].includes(state.laserMode);
  el("outputLevel").textContent = unknownOutput ? "Unknown" : v.length ? Math.round(state.level * 100) + "%" : "—";
  el("outputTile").style.background = lit
    ? "linear-gradient(160deg, rgb(" + rgb + "), rgba(" + rgb + ",0.35))"
    : "";
  el("outputTile").style.boxShadow = lit ? "0 0 26px rgba(" + rgb + "," + (0.2 + state.level * 0.4) + ")" : "";
  const art = el("fixtureArt").style;
  art.setProperty("--lens", lit ? "rgba(" + rgb + "," + (0.45 + 0.55 * state.level) + ")" : "#3a4448");
  art.setProperty("--glow", lit ? "drop-shadow(0 0 3px rgba(" + rgb + ",0.9))" : "none");
  art.setProperty("--mist", modelOf(f) === "fog" && v.length ? String(Math.min(0.8, (v[0] || 0) / 255)) : "0");
  const moving = f.kind === "moving" && v.length > 0;
  el("aimPad").parentElement.classList.toggle("single", !moving);
  if (moving) {
    const o = optics(f);
    el("aimDot").style.setProperty("--pan", state.pan.toFixed(4));
    el("aimDot").style.setProperty("--tilt", state.tilt.toFixed(4));
    el("aimText").textContent =
      "Pan " + Math.round((state.pan - 0.5) * o.panTravel) + "° · Tilt " + Math.round((state.tilt - 0.5) * o.tiltTravel) + "°";
  }
  el("outputLabel").textContent =
    f.enabled === false ? "Disabled on Maestro" : !v.length ? "No signal" : state.laserMode ? "Laser · " + state.laserMode : moving ? "Brightness" : "Brightness · fixed fixture";
}
function changeView(top, three = false) {
  perspective = three;
  lookDrag = null;
  el("three").setAttribute("aria-pressed", String(three));
  el("cameraTools").hidden = el("landing").hidden = !three;
  updateViewSummary();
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
// ---- Aim (Edit layout): a named target, or click where the light should land ----
let aimPicking = null, // { f, hover: [x, y, z] | null } while choosing a point
  lastAimUndo = null;
const pressed = (id) => el(id).getAttribute("aria-pressed") === "true";
const aimOptions = () => ({ wholeGroup: pressed("aimGroup"), mode: pressed("aimPoint") ? "point" : "parallel" });
function aimFixture() {
  const f = rig?.fixtures[selected];
  return editing && f && ["par", "flood", "moving", "laser"].includes(f.kind) ? f : null;
}
function aimDone(undo, text) {
  lastAimUndo = undo?.length ? undo : null;
  el("aimUndo").disabled = !lastAimUndo;
  el("aimStatus").textContent = text;
  saveLayout();
  editor.sync();
}
function aimSummary(f, target) {
  const members = aimMembers(rig, f, aimOptions().wholeGroup);
  const group = rig.groups.find((g) => g.id === f.group)?.name;
  const who = members.length > 1 ? members.length + " fixtures in " + (group || "the group") : f.name;
  const how = members.length > 1 ? (aimOptions().mode === "point" ? " (each at the point)" : " (parallel)") : "";
  const where = target === "custom" ? "the point you clicked" : AIM_TARGETS[target]?.toLowerCase();
  return target ? "Aimed " + who + " at " + where + how + "." : "Aim target cleared for " + who + "; heading and tilt stay as they are.";
}
function cancelAimPick(text = "") {
  aimPicking = null;
  el("aimPick").setAttribute("aria-pressed", "false");
  canvas.classList.remove("aiming");
  if (text) el("aimStatus").textContent = text;
}
function refreshAimSession(sameStage) {
  if (!aimPicking && !lastAimUndo) return;
  const next = rebindAimSession(sameStage ? rig.fixtures : [], aimPicking, lastAimUndo);
  if (aimPicking && !next.pick) cancelAimPick("Aim cancelled because the fixture or Stage changed.");
  if (lastAimUndo && !next.undo) {
    el("aimUndo").disabled = true;
    el("aimStatus").textContent = "The fixture or Stage changed. The previous aim can no longer be undone.";
  }
  aimPicking = next.pick;
  lastAimUndo = next.undo;
}
function startAimPick() {
  const f = aimFixture();
  if (!f) return;
  if (!perspective && !overhead) changeView(true);
  aimPicking = { f, hover: null };
  el("aimPick").setAttribute("aria-pressed", "true");
  canvas.classList.add("aiming");
  el("aimStatus").textContent = "Click where the light should land, on the floor or a wall (Floor plan or 3D). Esc cancels.";
}
// The floor or wall point under the pointer: in 3D along the view ray, in Floor plan straight down.
function aimPointAt(pt) {
  if (perspective && pose) return rayExit(pickRay(pose, pt.x, pt.y).p, pickRay(pose, pt.x, pt.y).d, roomOf(rig), walls)?.point ?? null;
  if (overhead && cam?.floor) return [...cam.floor(pt.x, pt.y), 0];
  return null;
}
function aimAtPoint(point) {
  const f = aimPicking.f;
  cancelAimPick();
  const undo = setAim(rig, f, "custom", { ...aimOptions(), point });
  aimDone(undo, aimSummary(f, "custom") + " Undo aim puts it back.");
}
// The preview while choosing: a dashed line from each lens to where it will land.
function drawAimPreview() {
  if (!aimPicking?.hover) return;
  const { wholeGroup, mode } = aimOptions();
  const members = aimMembers(rig, aimPicking.f, wholeGroup);
  const lenses = members.map((m) => lensOf(rig, m));
  const middle = [0, 1, 2].map((k) => lenses.reduce((s, l) => s + l[k], 0) / lenses.length);
  const parallel = members.length > 1 && mode === "parallel";
  const at = (q) => (perspective ? projectPoint(pose, q) : cam.point(q[0], q[1], q[2]));
  const hover = aimPicking.hover;
  ctx.save();
  ctx.strokeStyle = "#d7ff3c";
  ctx.fillStyle = "rgba(215,255,60,.25)";
  ctx.lineWidth = 1.4;
  ctx.setLineDash([6, 5]);
  for (const lens of lenses) {
    const end = parallel ? lens.map((n, k) => n + hover[k] - middle[k]) : hover;
    const a = at(lens), b = at(end);
    if (!a || !b) continue;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
  const c = at(hover);
  if (c) {
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(c[0], c[1], 7, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
el("aimPick").onclick = () => (aimPicking ? cancelAimPick("Aiming cancelled.") : startAimPick());
el("aimTarget").onchange = (e) => {
  const f = aimFixture();
  if (!f) return;
  const target = e.target.value;
  if (target === "custom" && !f.position.aim?.point) return startAimPick();
  const point = target === "custom" ? f.position.aim.point : null;
  aimDone(setAim(rig, f, target || null, { ...aimOptions(), point }), aimSummary(f, target || null));
};
for (const [on, off] of [["aimOne", "aimGroup"], ["aimGroup", "aimOne"], ["aimParallel", "aimPoint"], ["aimPoint", "aimParallel"]])
  el(on).onclick = () => {
    el(on).setAttribute("aria-pressed", "true");
    el(off).setAttribute("aria-pressed", "false");
    el("aimGroupMode").hidden = !pressed("aimGroup");
  };
el("aimMirror").onclick = () => {
  const f = aimFixture();
  if (!f) return;
  const { undo, count } = mirrorAim(rig, f, { wholeGroup: pressed("aimGroup") });
  aimDone(undo, count
    ? "Mirrored to " + count + (count === 1 ? " fixture" : " fixtures") + " on the other side. Undo aim puts it back."
    : "No matching fixture on the other side: none at the mirrored position, and no Left/Right (Links/Rechts) name to pair with.");
};
el("aimUndo").onclick = () => {
  restoreAim(lastAimUndo);
  aimDone(null, "Aim undone.");
};
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && aimPicking) cancelAimPick("Aiming cancelled.");
});

// Cinematic camera: eased moves between shots (cinematicShots), holds between them, and a cut
// to the next shot when Maestro's cue changes. Any touch of the camera hands it back.
let cinematic = null;
function setCinematic(on) {
  // It starts from where the camera is now, so switching it on never jumps.
  const here = pose && { eye: [...pose.eye], yaw: pose.yaw, pitch: pose.pitch };
  cinematic = on && rig ? { shots: here ? [here, ...cinematicShots(rig)] : cinematicShots(rig), k: 0, start: null, cue: undefined } : null;
  el("cinematic").setAttribute("aria-pressed", String(!!cinematic));
  updateViewSummary();
}
function cinematicFrame(ms) {
  if (!cinematic) return;
  const c = cinematic;
  const cue = shared.playback?.cue ? (shared.playback.show?.id ?? "") + "/" + (shared.playback.cue.index ?? shared.playback.cue.name) : null;
  if (c.start === null) c.start = ms;
  else if (c.cue !== undefined && cue !== c.cue) {
    c.k++;
    c.start = ms;
  }
  c.cue = cue;
  let step = cinematicPose(c.shots, c.k, (ms - c.start) / 1000);
  while (step.over > 0) {
    c.start += step.span * 1000;
    c.k++;
    step = cinematicPose(c.shots, c.k, (ms - c.start) / 1000);
  }
  pose = step.pose;
}
el("cinematic").onclick = () => {
  if (!pose) resetCamera();
  setCinematic(!cinematic);
};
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
el("viewpoint").onchange = el("recenter").onclick = () => {
  setCinematic(false);
  resetCamera();
};
el("eyeHeight").onchange = (e) => {
  setCinematic(false);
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
    setCinematic(false);
    moveCamera(pose, ...offsets[e.key]);
  }
};
el("front").onclick = () => changeView(false);
el("top").onclick = () => changeView(true);
el("edit").onclick = () => {
  if (!rig) return;
  if (mode === "rehearsal") setMode(previousSignal);
  cancelAimPick();
  editing = !editing;
  el("editor").hidden = !editing;
  el("inspector").hidden = editing || !rig.fixtures.length;
  el("noFixtures").hidden = editing || !!rig.fixtures.length;
  el("edit").setAttribute("aria-pressed", String(editing));
  el("edit").title = el("editLabel").textContent = editing ? "Done editing layout" : "Edit layout";
  el("rightTitle").textContent = editing ? "Layout" : el("fixtureMeta").textContent;
  updateUnplaced();
  if (editing) el("itemBasics").after(el("modePanel"));
  else el("channelsPanel").before(el("modePanel"));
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
  if (aimPicking) {
    // Choosing a point to aim at: the click sets it, and never moves or selects anything.
    const point = aimPointAt(pt);
    if (point) aimAtPoint(point);
    else el("aimStatus").textContent = "That is not on the floor or a wall. Click on the floor or a wall, or press Esc.";
    return;
  }
  if (perspective) {
    canvas.focus();
    setCinematic(false);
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
  if (editing && overhead && hit && e.shiftKey) {
    // Shift-drag turns the fixture towards the pointer; Shift+Option (Alt) turns its whole group with it.
    const f = rig.fixtures[hit.i];
    const members = e.altKey && f.group
      ? rig.fixtures.filter((g) => g.group === f.group && g.position.placed !== false)
      : [f];
    drag = {
      id: e.pointerId, cam, pt, moved: false, turn: true,
      // Measure from the mounting point: a side-mounted head's drawn position moves as it turns.
      at: (([x, y]) => ({ x, y }))(cam.point(world(rig, f).x, world(rig, f).y, world(rig, f).z)),
      start: f.position.yaw || 0,
      // Members on the other side of the dance floor turn mirrored, so a symmetric rig stays symmetric.
      members: members.map((g) => [g, g.position.yaw || 0, inwardSign(rig, g) * inwardSign(rig, f)]),
    };
    canvas.setPointerCapture(e.pointerId);
  } else if (editing && overhead) {
    const pos = editor.position();
    drag = { id: e.pointerId, cam, x: pos.x, y: pos.y, pt, moved: false };
    canvas.setPointerCapture(e.pointerId);
  }
};
canvas.onpointermove = (e) => {
  if (aimPicking) aimPicking.hover = aimPointAt(pointer(e));
  if (perspective && lookDrag?.id === e.pointerId) {
    const pt = pointer(e);
    pose.yaw = lookDrag.yaw - (pt.x - lookDrag.pt.x) * 0.004;
    pose.pitch = Math.max(
      -1.45,
      Math.min(1.45, lookDrag.pitch - (pt.y - lookDrag.pt.y) * 0.004),
    );
    return;
  }
  if (drag?.id !== e.pointerId || drag.fromList) return;
  const pt = pointer(e);
  if (Math.hypot(pt.x - drag.pt.x, pt.y - drag.pt.y) < 3 && !drag.moved) return;
  if (drag.turn) {
    // On the floor plan the audience is at the bottom: screen down is +Y, so the heading reads straight off.
    if (Math.hypot(pt.x - drag.at.x, pt.y - drag.at.y) < 8) return;
    const heading = Math.round((Math.atan2(pt.x - drag.at.x, pt.y - drag.at.y) * 180) / Math.PI);
    const delta = heading - drag.start;
    for (const [g, yaw, side] of drag.members) {
      g.position.yaw = wrapHeading(yaw + side * delta);
      delete g.position.aim; // turned by hand: no longer kept on an aim target
    }
    drag.moved = true;
    editor.sync();
    return;
  }
  const clamp = (v) => Math.max(-100, Math.min(100, Math.round(v * 100) / 100));
  const pos = editor.position();
  pos.x = clamp(drag.x + (pt.x - drag.pt.x) / drag.cam.scale);
  pos.y = clamp(drag.y + (pt.y - drag.pt.y) / drag.cam.scale);
  drag.guides = [];
  // Fixtures dropped near others line up with them; hold Alt/Option to place freely.
  if (!e.altKey && editor.target().startsWith("f:")) {
    // Snap in stage coordinates; a fixture mounted on a stand or truss keeps offsets relative to it.
    const f = rig.fixtures[Number(editor.target().slice(2))];
    const m = (pos.mount && rig.structures.find((s) => s.id === pos.mount)) || { x: 0, y: 0, z: 0 };
    const snap = snapFixture(rig, f, pos.x + m.x, pos.y + m.y);
    pos.x = clamp(snap.x - m.x);
    pos.y = clamp(snap.y - m.y);
    if (snap.z !== undefined) pos.z = snap.z - m.z;
    if (f.kind === "flood") {
      const hang = trussDropZ(rig, pos.x + m.x, pos.y + m.y);
      if (hang != null) pos.z = hang - m.z;
    }
    drag.guides = snap.guides;
  }
  drag.moved = true;
  editor.sync();
};
// Drag a fixture from "Fixtures from Maestro" onto the floor plan. It lands live under the pointer,
// snaps like a drag on the plan, and goes back where it was when released outside the plan.
function dragFromList(i, e, source) {
  if (!rig || !editing || !overhead || perspective || drag) return;
  const f = rig.fixtures[i];
  const before = { ...f.position };
  const start = { x: e.clientX, y: e.clientY };
  let ghost = null, over = false;
  const kindHeight = f.kind === "moving" ? 2 : f.kind === "flood" ? 0.3 : f.kind === "laser" ? LASER_HEIGHT : 2.5;
  const restore = () => {
    for (const k of Object.keys(f.position)) delete f.position[k];
    Object.assign(f.position, before);
  };
  const move = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    if (!ghost) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return;
      ghost = document.createElement("div");
      ghost.className = "dragGhost";
      ghost.textContent = f.name;
      document.body.append(ghost);
      source.classList.add("dragging");
      document.body.classList.add("placingFixture");
      drag = { id: e.pointerId, cam: cam || camera(rig, true), moved: true, guides: [], fromList: true };
      select(i);
    }
    ghost.style.transform = "translate(" + (ev.clientX + 14) + "px," + (ev.clientY + 10) + "px)";
    over = document.elementFromPoint(ev.clientX, ev.clientY) === canvas;
    ghost.classList.toggle("over", over);
    if (!over) {
      restore();
      if (before.placed === false) f.position.placed = false;
      drag.guides = [];
      return;
    }
    const pt = pointer(ev);
    const [ox, oy] = drag.cam.point(0, 0, 0);
    const mount = f.position.mount && rig.structures.find((s) => s.id === f.position.mount);
    const clamp = (v) => Math.max(-100, Math.min(100, Math.round(v * 100) / 100));
    let x = (pt.x - ox) / drag.cam.scale;
    let y = (pt.y - oy) / drag.cam.scale;
    // A removed fixture returns to its own spot; a new one to the usual height, relative to its mount.
    let z = before.placed === false && !before.restore ? kindHeight - (mount?.z || 0) : before.z;
    drag.guides = [];
    if (!ev.altKey) {
      const snap = snapFixture(rig, f, x, y);
      x = snap.x;
      y = snap.y;
      if (snap.z !== undefined) z = snap.z - (mount?.z || 0);
      drag.guides = snap.guides;
    }
    if (!ev.altKey && f.kind === "flood") {
      const hang = trussDropZ(rig, x, y);
      if (hang != null) z = hang - (mount?.z || 0);
    }
    x -= mount?.x || 0;
    y -= mount?.y || 0;
    delete f.position.restore;
    Object.assign(f.position, { x: clamp(x), y: clamp(y), z, placed: true });
  };
  const end = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    removeEventListener("pointermove", move, true);
    removeEventListener("pointerup", end, true);
    removeEventListener("pointercancel", end, true);
    if (!ghost) return;
    ghost.remove();
    source.classList.remove("dragging");
    document.body.classList.remove("placingFixture");
    source.dataset.dragged = "1";
    setTimeout(() => delete source.dataset.dragged, 0);
    drag = null;
    if (!over || ev.type === "pointercancel") restore();
    else saveLayout({ grab: true });
    editor.select("f:" + i);
    editor.renderPlacement();
  };
  addEventListener("pointermove", move, true);
  addEventListener("pointerup", end, true);
  addEventListener("pointercancel", end, true);
}
// Right-click (or the context-menu key) on a fixture: show details or take it off the stage.
// A removed fixture waits under Edit layout → Fixtures from Maestro until it is placed again.
const contextMenu = el("contextMenu");
let contextFixture = -1;
function fixtureAt(pt) {
  return perspective
    ? [...hitAreas].reverse().find((h) => Math.hypot(pt.x - h.x, pt.y - h.y) < 15)
    : [...hitAreas].reverse().find((h) => Math.abs(h.x - pt.x) < 13 && Math.abs(h.y - pt.y) < 12);
}
function openContextMenu(i, x, y) {
  contextFixture = i;
  el("contextTitle").textContent = rig.fixtures[i].name;
  const group = rig.groups.find((g) => g.id === rig.fixtures[i].group);
  el("contextAimGroup").hidden = !group;
  if (group) el("contextAimGroup").textContent = "Aim " + group.name + " at dance floor";
  contextMenu.hidden = false;
  const box = contextMenu.getBoundingClientRect();
  contextMenu.style.left = Math.min(x, innerWidth - box.width - 8) + "px";
  contextMenu.style.top = Math.min(y, innerHeight - box.height - 8) + "px";
  el("contextSelect").focus();
}
function closeContextMenu() {
  if (contextMenu.hidden) return;
  contextMenu.hidden = true;
  contextFixture = -1;
}
canvas.oncontextmenu = (e) => {
  if (!rig) return;
  const hit = fixtureAt(pointer(e));
  if (!hit) return closeContextMenu();
  e.preventDefault();
  openContextMenu(hit.i, e.clientX, e.clientY);
};
canvas.addEventListener("keydown", (e) => {
  if (!rig?.fixtures.length || !(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
  e.preventDefault();
  const r = canvas.getBoundingClientRect();
  const hit = hitAreas.find((h) => h.i === selected);
  const { scale, x, y } = stageViewport(r.width, r.height);
  openContextMenu(selected, hit ? r.left + x + hit.x * scale : r.left + 40, hit ? r.top + y + hit.y * scale : r.top + 40);
});
el("contextSelect").onclick = () => {
  const i = contextFixture;
  closeContextMenu();
  if (i >= 0) select(i);
};
// Turn a fixture, or its whole fixture group, towards the middle of the dance floor.
function aimAtFloor(group) {
  const i = contextFixture;
  closeContextMenu();
  if (i < 0) return;
  const f = rig.fixtures[i];
  const members = group ? rig.fixtures.filter((g) => g.group === f.group && g.position.placed !== false) : [f];
  for (const g of members) {
    g.position.yaw = headingToFloor(rig, g);
    delete g.position.aim; // a heading set by hand replaces an aim target
  }
  saveLayout();
  select(i);
  if (editing) editor.select("f:" + i);
  const message = el("showMessage");
  message.dataset.state = "success";
  message.textContent =
    (members.length > 1 ? members.length + " fixtures turned" : f.name + " turned") +
    " towards the dance floor. Fine-tune with Heading under Edit layout.";
}
el("contextAim").onclick = () => aimAtFloor(false);
el("contextAimGroup").onclick = () => aimAtFloor(true);
el("contextRemove").onclick = () => {
  const i = contextFixture;
  closeContextMenu();
  if (i < 0) return;
  const f = rig.fixtures[i];
  f.position.placed = false;
  f.position.restore = true; // placing it again puts it back on this spot
  saveLayout();
  select(i);
  editor.renderPlacement();
  const message = el("showMessage");
  message.dataset.state = "success";
  message.textContent =
    f.name + " is off the stage. " +
    (fromMaestro(rig) ? "Place it again under Edit layout → Fixtures from Maestro." : "Tick Show on stage under Edit layout to bring it back.");
};
contextMenu.addEventListener("keydown", (e) => {
  const items = [...contextMenu.querySelectorAll("button")];
  const k = items.indexOf(document.activeElement);
  if (e.key === "Escape") {
    e.preventDefault();
    closeContextMenu();
    canvas.focus();
  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    items[(k + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus();
  }
});
document.addEventListener("pointerdown", (e) => !contextMenu.contains(e.target) && closeContextMenu(), true);
addEventListener("resize", closeContextMenu);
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
    if (drag.moved) saveLayout({ grab: !drag.turn });
    drag = null;
  }
};
shared.events.addEventListener("zone-select", (event) => {
  const i = rig?.fixtures.findIndex((f) => zoneOf(f) === event.detail);
  if (i >= 0) select(i);
});
shared.events.addEventListener("cue-mode", (event) => {
  if (event.detail && mode === "rehearsal") setMode(previousSignal);
  document.body.classList.toggle("cueMode", event.detail);
});
try {
  install(await (await fetch("/rig.json")).json(), true);
  changeView(false, true);
} catch (err) {
  el("notice").textContent = "Could not load the layout. " + err.message;
}
setMode("demo");
if (new URLSearchParams(location.hash.slice(1)).get("panel") === "rehearsal") {
  setMode("rehearsal");
  refreshLexiconPlaylist();
}
poll();
requestAnimationFrame(paint);
await adoptMaestroStage();
if (followsMaestro) setTimeout(followStage, stagePollMs);
// Deep links set a starting state, e.g. #view=3d&panel=show&fixture=3&look=cue:2&camera=booth
{
  const want = new URLSearchParams(location.hash.slice(1));
  const view = { front: "front", top: "top", plan: "top", "3d": "three" }[want.get("view")];
  if (view) el(view).click();
  if (want.get("camera") === "booth" || want.get("camera") === "floor") {
    el("viewpoint").value = want.get("camera");
    el("viewpoint").dispatchEvent(new Event("change"));
  }
  const index = Number(want.get("fixture"));
  if (rig && want.has("fixture") && Number.isInteger(index) && index >= 0 && index < rig.fixtures.length) select(index);
  if (want.get("panel") === "layout") el("edit").click();
  const look = want.get("look");
  // The cue list for the look arrives with the first playback poll; wait for it (up to 10 s).
  if (want.get("panel") === "show") el("showView").click();
  if (look) {
    let tries = 0;
    const apply = () => {
      const ready = !look || [...el("look").options].some((o) => o.value === look);
      if (!ready && ++tries < 40) return setTimeout(apply, 250);
      if (look && ready) {
        el("look").value = look;
        el("look").dataset.chosen = "1";
      }
    };
    setTimeout(apply, 500);
  }
  if (want.get("panels") === "hidden") el("togglePanels").click();
}
