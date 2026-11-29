// Live view of Maestro's show playback: zones now playing, the current cue and cue transport.
import { shared, api, emit, paletteMap, previewLabel } from "./state.js";

const el = (id) => document.getElementById(id);
const percent = (v) => Math.round((v ?? 0) * 100) + "%";
let rig = null;
let busy = false;
let failures = 0;
let lastZones = "";
let loadingShow = null;
let generation = 0; // bumped by every transport click; older poll replies are ignored

shared.events.addEventListener("rig", (event) => {
  rig = event.detail;
  lastZones = "";
  if (shared.playback) renderZones(shared.playback);
});
shared.events.addEventListener("selection", () => {
  for (const button of el("zoneList").querySelectorAll("button"))
    button.setAttribute("aria-pressed", String(button.dataset.zone === String(selectedZone())));
});

function selectedZone() {
  const group = rig?.groups.find((g) => g.id === shared.selectedGroup);
  return group?.zone ?? null;
}

function fixtureCount(zone, name) {
  if (!rig) return "";
  const groups = rig.groups.filter((g) => g.zone === zone || (g.zone == null && g.name === name));
  const n = rig.fixtures.filter((f) => groups.some((g) => g.id === f.group)).length;
  return n === 1 ? "1 fixture" : n + " fixtures";
}

function part(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderZones(pb) {
  const key = JSON.stringify([pb.zones, rig?.fixtures.length]);
  if (key === lastZones) return;
  lastZones = key;
  el("zoneList").replaceChildren(
    ...pb.zones.map((z) => {
      const item = document.createElement("li");
      const button = part("button", "zoneButton");
      button.type = "button";
      button.dataset.zone = String(z.zone);
      button.setAttribute("aria-pressed", String(selectedZone() === z.zone));
      const colours = z.palette?.colors || [];
      const swatch = part("span", "zoneSwatch");
      const dark = z.pattern === "All Black" || !colours.length;
      swatch.style.background = dark
        ? "#2a3034"
        : colours.length > 1
          ? "linear-gradient(" + colours.join(",") + ")"
          : colours[0];
      if (!dark) swatch.style.boxShadow = "0 0 10px " + colours[0];
      const look =
        z.pattern === "All Black"
          ? "All Black"
          : z.pattern + " · Brightness " + percent(z.brightness);
      button.title = z.palette ? "Colour Palette: " + z.palette.name : look;
      button.append(
        swatch,
        part("span", "zoneName", z.name),
        part("span", "zoneCount", fixtureCount(z.zone, z.name)),
        part("span", "zoneLook", look),
      );
      button.onclick = () => emit("zone-select", z.zone);
      item.append(button);
      return item;
    }),
  );
}

function renderShow(pb) {
  el("activeShow").hidden = false;
  el("transport").hidden = false;
  el("showView").hidden = false;
  el("activeShowName").textContent = pb.show.name || "No show loaded";
  const status = pb.preview ? "Preview active" : pb.mode === "Show" ? "Show · " + pb.status : pb.mode === "Live" ? "Live Control" : pb.status;
  el("showStatus").textContent = status;
  el("showDot").dataset.state = pb.preview ? "paused" : (pb.status || "").toLowerCase();
  const index = pb.cue.index;
  el("cueInfo").textContent =
    pb.preview ? previewLabel(pb) : index >= 0 && pb.show.cueCount
      ? "Cue " + (index + 1) + " / " + pb.show.cueCount + " · " + pb.cue.name
      : pb.mode === "Live" ? "Live look" : "No cue playing";
  const playing = pb.status === "Playing";
  el("playPause").setAttribute("aria-label", playing ? "Pause" : "Play");
  el("playPause").title = playing ? "Pause" : "Play";
  el("pauseIcon").hidden = !playing;
  el("playIcon").hidden = playing;
  const inShow = !pb.preview && pb.mode === "Show" && pb.show.cueCount > 0;
  el("prevCue").disabled = busy || !inShow || index <= 0;
  el("nextCue").disabled = busy || !inShow || index >= pb.show.cueCount - 1;
  el("playPause").disabled = busy || !inShow;
}

function renderLooks() {
  const look = el("look");
  const previous = look.value;
  const group = (label, options) => {
    const node = document.createElement("optgroup");
    node.label = label;
    node.append(...options);
    return node;
  };
  const groups = [group("Maestro", [new Option("Now playing on Maestro", "now")])];
  const show = shared.playingShow?.show;
  if (show?.cues?.length)
    groups.push(group("Cues in " + show.name, show.cues.map((c, i) => new Option(c.name, "cue:" + i))));
  groups.push(
    group("Offline looks", [
      new Option("Amber", "warm"),
      new Option("Deep blue", "deep"),
      new Option("Colour cycle", "pulse"),
    ]),
  );
  look.replaceChildren(...groups);
  look.value = [...look.options].some((o) => o.value === previous) && look.dataset.chosen ? previous : "now";
}
el("look").addEventListener("change", () => (el("look").dataset.chosen = "1"));

function setPlayingShow(data) {
  shared.playingShow = { ...data, paletteMap: paletteMap(data.palettes) };
  renderLooks();
  emit("playing-show", shared.playingShow);
}

async function loadPlayingShow(id) {
  if (!id || loadingShow?.id === id || shared.playingShow?.show.id === id) return;
  const request = { id };
  loadingShow = request;
  try {
    const data = await api("show?id=" + encodeURIComponent(id));
    if (loadingShow === request && shared.playback?.show?.id === id) setPlayingShow(data);
  } catch {
    // The zones keep working without the cue list.
  } finally {
    if (loadingShow === request) loadingShow = null;
  }
}

shared.events.addEventListener("show-saved", ({ detail }) => {
  const id = detail.show.id;
  if (shared.playback?.show?.id !== id) return;
  loadingShow = null;
  if (detail.show.cues) setPlayingShow(detail);
  else {
    shared.playingShow = null;
    renderLooks();
    loadPlayingShow(id);
  }
});

// The lamp shows whether the viewer can reach Maestro over MCP right now.
function lamp(state) {
  const node = el("maestroLamp");
  node.hidden = state === "absent";
  node.dataset.state = state;
  const text = {
    on: ["connected", "Connected to Maestro"],
    off: ["not reachable", "Maestro is not answering. Panels show the last known state."],
    checking: ["checking connection", "Checking the Maestro connection"],
  }[state];
  if (!text) return;
  if (el("maestroLampState").textContent !== text[0]) el("maestroLampState").textContent = text[0];
  node.title = text[1];
}

function apply(pb) {
  shared.playback = pb;
  renderZones(pb);
  renderShow(pb);
  emit("playback", pb);
  loadPlayingShow(pb.show.id);
}

async function poll() {
  if (!document.hidden && !busy) {
    const started = generation;
    try {
      const pb = await api("playback");
      if (started !== generation || busy) {
        setTimeout(poll, 2500);
        return;
      }
      if (!pb.configured) {
        el("zonesPanel").hidden = true;
        lamp("absent");
        return;
      }
      failures = 0;
      lamp("on");
      el("zonesPanel").hidden = false;
      el("zonesPanel").querySelector(".hint").textContent =
        "Maestro chooses movement and colour per fixture from the music.";
      if (!el("look").querySelector('option[value="now"]')) renderLooks();
      apply(pb);
    } catch (err) {
      failures++;
      if (failures >= 2) lamp("off");
      if (failures >= 2 && shared.playback)
        el("zonesPanel").querySelector(".hint").textContent =
          "Maestro is not answering. Showing the last known state.";
    }
  }
  setTimeout(poll, 2500);
}

async function transport(action, extra = {}) {
  if (busy) return;
  busy = true;
  generation++;
  renderShow(shared.playback);
  try {
    apply(await api("transport", { action, ...extra }));
    el("showMessage").textContent = "";
  } catch (err) {
    el("showMessage").dataset.state = "error";
    el("showMessage").textContent = err.message;
  } finally {
    busy = false;
    if (shared.playback) renderShow(shared.playback);
  }
}
// A cue step from the fullscreen overlay or its keys (see cueStep): sent to Maestro exactly like
// the dock's buttons. First and last start that cue by its ID in the show that is loaded, so the
// show never changes. Returns the error text, or "" when it went through.
export async function stepCue(step) {
  if (!step || busy) return "";
  if (step.action) await transport(step.action);
  else {
    const pb = shared.playback;
    const cue = shared.playingShow?.show?.id === pb?.show?.id ? shared.playingShow.show.cues?.[step.start] : null;
    if (!cue?.id) return "The cue list is still loading. Try again in a moment.";
    await transport("start", { showId: pb.show.id, cueId: cue.id });
  }
  return (el("showMessage").dataset.state === "error" && el("showMessage").textContent) || "";
}
el("prevCue").onclick = () => transport("previous");
el("nextCue").onclick = () => transport("next");
el("playPause").onclick = () => transport(shared.playback?.status === "Playing" ? "pause" : "play");
shared.events.addEventListener("show-loaded", () => {
  shared.playingShow = null;
  setTimeout(() => api("playback").then((pb) => pb.configured && apply(pb)).catch(() => {}), 300);
});
shared.events.addEventListener("playback-changed", (event) => apply(event.detail));
shared.events.addEventListener("preview-changed", ({ detail }) => {
  if (!shared.playback) return;
  generation++;
  apply({ ...shared.playback, preview: detail.preview, previewName: detail.previewName });
});

poll();
