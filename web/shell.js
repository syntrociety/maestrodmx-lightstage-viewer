// The app shell: three modes over one stage.
//   Live    – the stage fills the screen; a compact strip shows the show, the cue and the zones.
//   Program – cue editor and track rehearsal side by side, the stage in the middle.
//   Setup   – a checklist: decks, Maestro, signal, placing fixtures, music and files.
// The shell only moves existing controls and clicks existing buttons; app.js, cues.js and
// maestro.js keep doing the work. A signal chain (decks → Maestro → Art-Net) replaces the
// status chip, and ⌘K finds every command.
import { shared } from "./state.js";

const el = (id) => document.getElementById(id);
const body = document.body;
const KEYS_STORE = "lightstage.singleKeys";
const MODE_STORE = "lightstage.mode";
const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
// Write only what changed: the render loop runs twice a second and screen readers notice every write.
const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const setAttr = (node, name, value) => { if (node.getAttribute(name) !== value) node.setAttribute(name, value); };

// ---- Move existing controls to their place in the modes ----
el("camSwitch").append(el("front"), el("top"), el("three"));
const signalPanel = el("signalMenu").querySelector(".popPanel");
el("setupDecks").append(el("playersOnNetwork"));
el("playersOnNetwork").open = true;
el("setupSignal").append(...signalPanel.children);
el("setupMaestro").append(el("transport"), document.querySelector(".showPicker"));
el("setupMusic").append(document.querySelector(".dockMusic"));
el("setupFiles").append(...el("moreMenu").querySelector(".popPanel").children);
el("nowZones").append(el("zoneList"));
for (const pop of el("setupPanel").querySelectorAll(".popover")) pop.classList.add("inline");

// Program keeps the waveform in view and folds the rehearsal tools into a drawer above it: it opens
// while the pointer or focus is in the panel, while a marker is being edited, or when pinned.
const PIN_STORE = "lightstage.rehearsalTools";
const panel = el("rehearsalPanel");
const drawer = document.createElement("div");
drawer.id = "rehearsalMore";
drawer.className = "rehearsalMore";
panel.querySelector(".rehearsalTimeline").after(drawer);
drawer.append(...["timelineNav", "djPreparation", "rehearsalTools", "rehearsalMarkers"].map((c) => panel.querySelector("." + c)));
const pin = document.createElement("button");
pin.type = "button";
pin.id = "rehearsalPin";
pin.className = "rehearsalPin";
pin.setAttribute("aria-controls", "rehearsalMore");
panel.querySelector(".rehearsalHead").append(pin);
function setPinned(on) {
  body.classList.toggle("rehearsalPinned", on);
  pin.setAttribute("aria-pressed", String(on));
  pin.textContent = on ? "Fold tools" : "Keep tools open";
  pin.title = on ? "Fold the markers, sections and Lexicon tools into the drawer" : "Keep the markers, sections and Lexicon tools open below the waveform";
  safe(() => localStorage.setItem(PIN_STORE, on ? "on" : "off"));
}
pin.onclick = () => setPinned(!body.classList.contains("rehearsalPinned"));
setPinned(safe(() => localStorage.getItem(PIN_STORE) === "on", false));
new MutationObserver(() => panel.classList.toggle("showMore", !el("editMarkerActions").hidden))
  .observe(el("editMarkerActions"), { attributes: true, attributeFilter: ["hidden"] });
// The stage and the cue workspace end where the panel starts. The panel measures itself only while
// rehearsal is active, which misses the first layout after a deep link; measure whenever it shows.
new ResizeObserver(() => {
  const height = panel.offsetHeight;
  if (height && body.style.getPropertyValue("--rehearsal-height") !== height + "px") body.style.setProperty("--rehearsal-height", height + "px");
}).observe(panel);

// ---- Modes ----
let mode = "live";
const pressed = (id) => el(id).getAttribute("aria-pressed") === "true";
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function leave(current, next) {
  if (current === "program" && next !== "program") {
    if (pressed("showView")) {
      el("showView").click();
      await tick();
      // The cue editor asks about unsaved changes; staying means staying in Program.
      await new Promise((resolve) => setTimeout(resolve, 60));
      if (pressed("showView")) return false;
    }
    if (pressed("rehearse")) el("rehearse").click();
  }
  if (current === "setup" && next !== "setup" && pressed("edit")) el("edit").click();
  return true;
}

// One switch at a time: leaving Program waits for the cue editor, and a second click meanwhile
// would otherwise run on a half-left mode.
let switching = Promise.resolve();
let pending = 0;
function setMode(next, options) {
  pending++;
  switching = switching.then(() => switchMode(next, options))
    .catch((error) => console.error("Mode switch failed", error))
    .finally(() => pending--);
  return switching;
}
async function switchMode(next, { step } = {}) {
  if (!["live", "program", "setup"].includes(next)) next = "live";
  if (next !== mode && !(await leave(mode, next))) return;
  mode = next;
  for (const m of ["live", "program", "setup"]) body.classList.toggle("mode-" + m, m === next);
  for (const b of el("modeSwitch").querySelectorAll("[data-mode]")) setAttr(b, "aria-pressed", String(b.dataset.mode === next));
  body.classList.remove("inspecting", "idle");
  el("setupPanel").hidden = next !== "setup";
  if (next === "program") {
    if (!pressed("rehearse")) el("rehearse").click();
    if (!el("showView").hidden && !pressed("showView")) el("showView").click();
  }
  if (next === "setup") openStep(step);
  safe(() => localStorage.setItem(MODE_STORE, next));
  render();
}
for (const b of el("modeSwitch").querySelectorAll("[data-mode]")) b.onclick = () => setMode(b.dataset.mode);

// ---- Setup checklist ----
const steps = {};
for (const d of el("setupPanel").querySelectorAll(".step")) steps[d.dataset.step] = d;
function openStep(name) {
  const target = steps[name] || Object.values(steps).find((d) => d.dataset.state === "todo");
  if (!target) return;
  target.open = true;
  requestAnimationFrame(() => target.scrollIntoView({ block: "nearest" }));
}
el("setupEdit").onclick = () => el("edit").click();

// ---- Live state, read from the controls app.js and maestro.js keep up to date ----
function state() {
  const decks = Number(el("playerCount").textContent) || 0;
  const lampEl = el("maestroLamp");
  const lamp = lampEl.hidden ? "absent" : lampEl.dataset.state || "checking";
  const status = el("status");
  const signal = status.dataset.state || "demo";
  const showOn = !el("activeShow").hidden;
  const unplaced = Number(el("unplacedBadge").textContent) || 0;
  return { decks, lamp, signal, signalText: status.textContent.trim(), age: el("frameAge").hidden ? "" : el("frameAge").textContent, showOn, unplaced };
}

function node(id, tone, value, title) {
  const n = el(id);
  if (n.dataset.tone !== tone) n.dataset.tone = tone;
  setText(n.querySelector(".val"), value);
  if (n.title !== title) n.title = title;
}

function renderChain(s) {
  node("chainDecks", s.decks ? "on" : "off", s.decks ? String(s.decks) : "none",
    s.decks ? s.decks + " player" + (s.decks > 1 ? "s" : "") + " on the network · open Setup for their consoles" : "No players heard on the network");
  const show = s.showOn ? el("activeShowName").textContent : "";
  const maestroTone = { on: "on", off: "warn", checking: "off", absent: "off" }[s.lamp] || "off";
  node("chainMaestro", maestroTone, s.lamp === "on" ? show || "connected" : s.lamp === "off" ? "not answering" : s.lamp === "checking" ? "checking" : "not set up",
    s.lamp === "off" ? "Maestro is not answering. Showing the last known state." : s.lamp === "absent" ? "No Maestro configured: the stage is simulated" : "Maestro");
  const signalTone = s.signal === "live" ? "on" : s.signal === "waiting" ? "warn" : "off";
  node("chainSignal", signalTone, s.signal === "live" ? s.age || "live" : s.signal === "waiting" ? "waiting" : s.signalText.split(" · ")[0].toLowerCase(),
    s.signalText + (s.age ? " · " + s.age : ""));
  setText(el("chainSignal").querySelector("b"), s.signal === "demo" ? "Source" : "Art-Net");
  const [toMaestro, toSignal] = el("chain").querySelectorAll(".link");
  setAttr(toMaestro, "data-tone", s.decks && s.lamp === "on" ? "on" : "off");
  setAttr(toSignal, "data-tone", s.signal === "live" ? "on" : s.signal === "waiting" ? "warn" : "off");
}

function renderStrip(s) {
  const pb = shared.playback;
  const showCues = shared.playingShow?.show?.cues || [];
  if (s.showOn && pb) {
    const index = pb.cue?.index ?? -1;
    setText(el("nowEyebrow"), el("activeShowName").textContent + " · " + el("showStatus").textContent +
      (index >= 0 && pb.show?.cueCount ? " · cue " + (index + 1) + " / " + pb.show.cueCount : ""));
    const name = !pb.preview && index >= 0 && pb.cue?.name ? pb.cue.name : el("cueInfo").textContent;
    setName(name || "Cue");
    const next = index >= 0 ? showCues[index + 1] : null;
    const showNext = !!next && !pb.preview;
    if (el("nowNext").hidden === showNext) el("nowNext").hidden = !showNext;
    if (showNext) setText(el("nowNextName"), String(index + 2).padStart(2, "0") + " " + (next.name || "Untitled"));
    setText(el("nowHint"), "");
  } else {
    setText(el("nowEyebrow"), s.lamp === "off" ? "Maestro is not answering" : "No show from Maestro");
    setName(s.signalText || "Simulation");
    if (!el("nowNext").hidden) el("nowNext").hidden = true;
    setText(el("nowHint"), s.lamp === "absent" ? "The stage is simulated. Setup shows how to connect." : "");
  }
  const zonesHidden = !s.showOn || !el("zoneList").children.length;
  if (el("nowZones").hidden !== zonesHidden) el("nowZones").hidden = zonesHidden;
}
function setName(text) {
  const n = el("nowName");
  if (n.textContent === text) return;
  n.textContent = text;
  n.classList.remove("enter");
  void n.offsetWidth;
  n.classList.add("enter");
}

function renderSetup(s) {
  const set = (name, state, sub) => {
    const d = steps[name];
    if (d.dataset.state !== state) d.dataset.state = state;
    setText(d.querySelector(".sub"), sub);
  };
  set("decks", s.decks ? "done" : "todo", s.decks ? s.decks + " player" + (s.decks > 1 ? "s" : "") + " on the network" : "No players heard yet");
  set("maestro", s.lamp === "on" ? "done" : s.lamp === "off" ? "todo" : "wait",
    s.lamp === "on" ? (s.showOn ? el("activeShowName").textContent + " · " + el("showStatus").textContent : "Connected") : s.lamp === "off" ? "Not answering · check its cable" : "Not set up · the stage is simulated");
  set("signal", s.signal === "live" ? "done" : s.signal === "waiting" ? "todo" : "wait",
    s.signal === "live" ? "Art-Net in" + (s.age ? " · " + s.age : "") : s.signal === "waiting" ? "Waiting for Art-Net from Maestro" : s.signalText);
  // Fixtures waiting for a place are known only with Maestro's Stage; without it the file's layout holds.
  set("layout", s.unplaced ? "todo" : s.lamp === "on" ? "done" : "wait",
    s.unplaced ? s.unplaced + " fixture" + (s.unplaced > 1 ? "s" : "") + " to place" : s.lamp === "on" ? "Every fixture is on the stage" : "Layout from the file · edit it to match the room");
  let n = 0;
  for (const d of Object.values(steps)) {
    n++;
    setText(d.querySelector(".num"), d.dataset.state === "done" ? "✓" : String(n));
  }
  const todo = Object.values(steps).filter((d) => d.dataset.state === "todo");
  const ready = Object.values(steps).filter((d) => d.dataset.state === "done").length;
  setText(el("setupSummary"), todo.length
    ? `${ready ? ready + " ready. " : ""}Next: ${todo[0].querySelector("b").textContent.toLowerCase()}.`
    : "Nothing waiting. Switch to Live for the set.");
  if (el("setupDot").hidden !== !todo.length) el("setupDot").hidden = !todo.length;
  setText(el("setupEdit"), pressed("edit") ? "Done editing layout" : "Edit layout");
  body.classList.toggle("layoutEditing", pressed("edit"));
}

// A failing render must not stop the next one, nor flood the console twice a second.
let renderError = "";
function render() {
  try {
    // Deep links and app shortcuts can open the rehearsal or the cue workspace by themselves;
    // the shell follows them into Program instead of stacking them over Live.
    if (!pending && mode !== "program" && (pressed("rehearse") || body.classList.contains("cueMode"))) setMode("program");
    const s = state();
    renderChain(s);
    renderStrip(s);
    renderSetup(s);
    renderError = "";
  } catch (error) {
    if (String(error) !== renderError) console.error("Shell render failed", error);
    renderError = String(error);
  }
}
setInterval(render, 500);
for (const type of ["playback", "playing-show", "rig"]) shared.events.addEventListener(type, () => requestAnimationFrame(render));

for (const n of el("chain").querySelectorAll(".node")) n.onclick = () => setMode("setup", { step: n.dataset.step });

// ---- Fixture details: open on a click on the stage, close with × or Esc ----
let stagePointer = -Infinity;
el("stage").addEventListener("pointerdown", () => { stagePointer = performance.now(); });
shared.events.addEventListener("selection", (event) => {
  if (performance.now() - stagePointer >= 900) return;
  body.classList.toggle("inspecting", !!event.detail && mode === "live");
});
el("closeInspector").onclick = () => body.classList.remove("inspecting");

// ---- Show view: fullscreen without controls ----
function showView() {
  if (mode !== "live") setMode("live");
  const on = !body.classList.contains("panelsHidden");
  if (on !== body.classList.contains("panelsHidden")) el("togglePanels").click();
  if (on !== (!!document.fullscreenElement || body.classList.contains("stageFullscreenFallback"))) el("stageFullscreen").click();
}
el("showViewButton").onclick = showView;
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && body.classList.contains("panelsHidden")) el("togglePanels").click();
});

// ---- Idle in Live: the controls step back after 4 s without input ----
let lastInput = performance.now();
for (const type of ["pointermove", "pointerdown", "keydown", "wheel"])
  addEventListener(type, () => { lastInput = performance.now(); body.classList.remove("idle"); }, { passive: true, capture: true });
setInterval(() => {
  const quiet = performance.now() - lastInput > 4000;
  const busy = !el("palette").hidden || body.classList.contains("inspecting") || document.querySelector("details.popover[open]");
  body.classList.toggle("idle", mode === "live" && quiet && !busy);
}, 500);

// ---- ⌘K: every command in one place ----
let keysOn = safe(() => localStorage.getItem(KEYS_STORE) !== "off", true);
const click = (id) => () => el(id).click();
function commands() {
  const list = [
    ["Mode", "Go to Live", () => setMode("live"), "L"],
    ["Mode", "Go to Program", () => setMode("program"), "P"],
    ["Mode", "Go to Setup", () => setMode("setup"), "S"],
    ["View", "Show view (fullscreen, no controls)", showView, "F"],
    ["Camera", "Front view", click("front"), "1"],
    ["Camera", "Floor plan", click("top"), "2"],
    ["Camera", "3D", click("three"), "3"],
    ["Camera", "View settings: haze, room and camera", () => { el("viewMenu").open = true; }],
    ["Source", "Simulation", click("demo")],
    ["Source", "Art-Net in", click("live")],
    ["Setup", "Players on the network and their consoles", () => setMode("setup", { step: "decks" })],
    ["Setup", "Edit layout", () => setMode("setup", { step: "layout" }).then(() => { if (!pressed("edit")) el("edit").click(); })],
    ["Maestro", "Choose and load a show", () => setMode("setup", { step: "maestro" })],
    ["Maestro", "Refresh shows", click("reloadShows")],
    ["Program", "Open track…", () => setMode("program").then(click("rehearsalFile"))],
    ["Program", "Design track…", () => setMode("program").then(click("openDesign"))],
    ["Program", "Floor coverage", () => setMode("program").then(click("showCoverage"))],
    ["Art-Net", "Record this stream", () => setMode("setup", { step: "signal" }).then(click("recordDmx"))],
    ["Art-Net", "Open capture…", click("menuOpenCapture")],
    ["Art-Net", "Review last capture", click("menuReviewCapture")],
    ["Files", "Open layout file…", click("file")],
    ["Files", "Download layout", click("download")],
    ["Files", "Fixture profiles", () => open("/profiles", "_blank", "noopener")],
    ["Settings", keysOn ? "Turn off single-key shortcuts" : "Turn on single-key shortcuts", () => {
      keysOn = !keysOn;
      safe(() => localStorage.setItem(KEYS_STORE, keysOn ? "on" : "off"));
    }],
    ["Support", "Buy me a coffee", () => document.querySelector(".donateLink")?.click()],
  ].map(([group, label, run, key]) => ({ group, label, run, key }));
  for (const option of el("fixture").options)
    list.push({ group: "Fixture", label: option.textContent, run: async () => {
      if (mode !== "live") await setMode("live");
      el("fixture").value = option.value;
      el("fixture").dispatchEvent(new Event("change"));
      body.classList.add("inspecting");
    } });
  return list;
}
let items = [], active = 0, returnFocus = null;
function openPalette() {
  returnFocus = document.activeElement;
  el("palette").hidden = false;
  el("paletteInput").value = "";
  filter();
  el("paletteInput").focus();
}
function closePalette() {
  el("palette").hidden = true;
  returnFocus?.focus?.();
}
function filter() {
  const words = el("paletteInput").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  items = commands().filter((c) => words.every((w) => (c.group + " " + c.label).toLowerCase().includes(w))).slice(0, 50);
  active = 0;
  draw();
}
function draw() {
  const list = el("paletteList");
  list.replaceChildren(...items.map((c, i) => {
    const li = document.createElement("li");
    li.id = "palette-" + i;
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(i === active));
    const g = document.createElement("span");
    g.className = "group";
    g.textContent = c.group;
    const t = document.createElement("span");
    t.textContent = c.label;
    li.append(g, t);
    if (c.key) {
      const k = document.createElement("kbd");
      k.textContent = c.key;
      li.append(k);
    }
    li.onclick = () => run(i);
    return li;
  }));
  if (!items.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "Nothing found";
    list.append(li);
  }
  el("paletteInput").setAttribute("aria-activedescendant", items.length ? "palette-" + active : "");
  list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
}
function run(i) {
  const c = items[i];
  if (!c) return;
  el("palette").hidden = true;
  Promise.resolve().then(c.run).catch((error) => console.error("Command failed: " + c.label, error));
}
el("paletteButton").onclick = openPalette;
el("paletteInput").addEventListener("input", filter);
el("palette").addEventListener("click", (e) => { if (e.target === el("palette")) closePalette(); });
el("paletteInput").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    active = Math.max(0, Math.min(items.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)));
    draw();
  } else if (e.key === "Enter") {
    e.preventDefault();
    run(active);
  } else if (e.key === "Escape") {
    e.preventDefault();
    closePalette();
  } else if (e.key === "Tab") {
    e.preventDefault();
  }
});

// ---- Keyboard ----
addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    el("palette").hidden ? openPalette() : closePalette();
    return;
  }
  if (!el("palette").hidden || e.defaultPrevented) return;
  if (e.key === "Escape" && body.classList.contains("inspecting") && !document.querySelector("dialog[open]")) {
    body.classList.remove("inspecting");
    return;
  }
  const target = e.target;
  if (!keysOn || e.repeat || e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return;
  if (target.closest?.("input, select, textarea, [contenteditable], dialog")) return;
  const action = {
    l: () => setMode("live"), p: () => setMode("program"), s: () => setMode("setup"),
    f: showView, 1: click("front"), 2: click("top"), 3: click("three"),
  }[e.key.toLowerCase()];
  if (!action) return;
  e.preventDefault();
  action();
});

// ---- Start ----
const remembered = safe(() => localStorage.getItem(MODE_STORE), "live");
const hash = new URLSearchParams(location.hash.slice(1));
const start = hash.get("panel") === "rehearsal" || hash.get("panel") === "show" ? "program" : hash.get("panel") === "layout" ? "setup" : null;
body.classList.add("shell");
// The first switch runs straight away, so app.js finds the mode classes when it measures the layout.
switching = switchMode(start === "setup" || (!start && remembered === "setup") ? "setup" : "live").catch((error) => console.error("Mode switch failed", error));
// #panel=rehearsal and #panel=show: app.js opens them once the layout is in, and render() follows.
export { setMode };
