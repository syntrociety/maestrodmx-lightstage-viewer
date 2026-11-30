// Show workspace: edit one Maestro cue at a time with Maestro's own Preview, then Save Cue.
import { shared, api, emit, paletteMap, askConfirm, paintRange } from "./state.js";

const el = (id) => document.getElementById(id);
const clone = (value) => JSON.parse(JSON.stringify(value));
const percent = (v) => Math.round((v ?? 0) * 100) + "%";
const SLIDERS = ["brightness", "intensity", "background", "motion", "motionSpeed", "speed", "energy", "variance", "decay"];
const LABELS = {
  brightness: "Brightness",
  intensity: "Excitement",
  background: "Background",
  motion: "Mover Range",
  motionSpeed: "Mover Speed",
  speed: "Speed",
  energy: "Energy",
  variance: "Depth",
  decay: "Phase",
  audioReactivity: "Audio Reactivity",
  blackout: "Allow Music-Based Blackouts",
  blackoutOnSilence: "Blackout On Silence",
  allowStrobe: "Strobe Trigger",
  allowBlackout: "Blackout Trigger",
  allowBlinder: "Blinder Trigger",
  allowFog: "Fog Trigger",
  allowEffect: "Effect Trigger",
};
const ALLOW = ["allowStrobe", "allowBlackout", "allowBlinder", "allowFog", "allowEffect"];
const FIELDS = new Set([...SLIDERS, "patternId", "paletteId", "shape", "audioReactivity", "blackout", "blackoutOnSilence", ...ALLOW]);

let open = false;
let data = null; // { show, zones, palettes, patterns, paletteMap }
let index = -1;
let original = null;
let draft = null;
let previewing = false;
let previewStopping = false;
let previewUpdates = false;
let previewRequest = null;
let previewAgain = false;
let busy = false;
let previewTimer = 0;

const pattern = (id) => data?.patterns.find((p) => p.id === id);
const zoneName = (zone) => data?.zones?.[String(zone)] || "Zone " + zone;
const playingHere = () => shared.playback?.show?.id === data?.show.id;

function message(text, state = "") {
  el("cueMessage").textContent = text;
  el("cueMessage").dataset.state = state;
}

function dirtyList() {
  if (!draft) return [];
  const out = [];
  if (draft.name !== original.name) out.push("Name");
  if (draft.duration !== original.duration) out.push("Duration");
  for (const key of ["type", "inDuration", "outDuration"])
    if (draft.transition?.[key] !== original.transition?.[key]) out.push(key === "type" ? "Transition" : key === "inDuration" ? "In Duration" : "Out Duration");
  for (const p of draft.params) {
    const before = original.params.find((q) => q.zone === p.zone) || {};
    for (const key of FIELDS) {
      if (p[key] === before[key]) continue;
      const label = key === "patternId" ? "Pattern" : key === "paletteId" ? "Colour Palette" : LABELS[key] || key;
      const detail = SLIDERS.includes(key) ? " " + percent(before[key]) + " → " + percent(p[key]) : "";
      out.push(zoneName(p.zone) + " · " + label + detail);
    }
  }
  return out;
}

// Only what was edited goes to Maestro, so edits made on Maestro meanwhile survive a save.
function change() {
  const out = {};
  if (draft.name !== original.name) out.name = draft.name;
  if (draft.duration !== original.duration) out.duration = draft.duration;
  const transition = {};
  for (const key of ["type", "inDuration", "outDuration"])
    if (draft.transition?.[key] !== original.transition?.[key] && draft.transition?.[key] !== undefined)
      transition[key] = draft.transition[key];
  if (Object.keys(transition).length) out.transition = transition;
  out.params = [];
  for (const p of draft.params) {
    const before = original.params.find((q) => q.zone === p.zone) || {};
    const zone = { zone: p.zone };
    for (const key of FIELDS) {
      if (p[key] === before[key]) continue;
      zone[key] = key in p ? p[key] : null;
    }
    if (Object.keys(zone).length > 1) out.params.push(zone);
  }
  return out;
}

function syncBar() {
  const changes = dirtyList();
  el("cueChanges").textContent = changes.length
    ? changes.length + (changes.length === 1 ? " unsaved change · " : " unsaved changes · ") + changes.slice(0, 2).join(", ") + (changes.length > 2 ? " …" : "")
    : "";
  const canPreview = !!draft && playingHere();
  el("cueShow").disabled = busy;
  el("cueItems").inert = busy;
  el("cueZones").inert = busy;
  for (const id of ["cueName", "cueDurationType", "cueDuration", "cueTransition", "cueIn", "cueOut"])
    el(id).disabled = busy || !draft;
  el("cuePreview").disabled = busy || previewStopping || (!canPreview && !previewing);
  el("cuePreview").title = canPreview ? "Preview this cue on the lights without changing the show" : "Load this show on Maestro to preview its cues";
  el("cuePreview").setAttribute("aria-pressed", String(previewing));
  el("cuePreview").textContent = previewStopping ? "Stopping Preview…" : previewing ? "Stop Preview" : "Preview";
  el("cueSave").disabled = busy || !changes.length;
  el("cueSaveNew").disabled = busy || !draft;
  el("cueRevert").disabled = busy || !changes.length;
  el("cuePlay").disabled = busy || !canPreview;
  if (!draft) return;
  for (const card of el("cueZones").children) {
    const zone = Number(card.dataset.zone);
    const p = draft.params.find((q) => q.zone === zone);
    const before = original.params.find((q) => q.zone === zone) || {};
    if (!p || !before) continue;
    card.classList.toggle("changed", [...FIELDS].some((key) => p[key] !== before[key]));
  }
}

function edited() {
  shared.editing = draft && { label: draft.name + " (editing)", params: draft.params, palettes: data.paletteMap };
  syncBar();
  if (previewUpdates) {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(sendPreview, 250);
  }
}

function swatches(colours) {
  const box = document.createElement("span");
  box.className = "swatches" + (colours.length ? "" : " empty");
  box.setAttribute("aria-hidden", "true");
  for (const colour of colours.slice(0, 6)) {
    const s = document.createElement("span");
    s.style.background = colour;
    box.append(s);
  }
  return box;
}

// Colour Palette picker: shows the full name and colours, with search, instead of a native select.
let pickerCount = 0;
function palettePicker(p) {
  const uid = "pal" + ++pickerCount;
  const field = document.createElement("div");
  field.className = "paletteField";
  const label = document.createElement("span");
  label.className = "eyebrow";
  label.id = uid + "-label";
  label.textContent = "Colour Palette";
  const menu = document.createElement("details");
  menu.className = "popover paletteMenu";
  const button = document.createElement("summary");
  button.className = "paletteButton";
  const name = document.createElement("span");
  name.className = "paletteName";
  name.id = uid + "-value";
  button.setAttribute("aria-labelledby", label.id + " " + name.id);
  button.setAttribute("aria-haspopup", "listbox");
  let swatch = swatches([]);
  // Safari will not lay out <summary> as a flex row, so the row lives in an inner span.
  const row = document.createElement("span");
  row.className = "paletteButtonRow";
  row.append(swatch, name);
  button.append(row);
  const panel = document.createElement("div");
  panel.className = "popPanel glass palettePanel";
  const search = document.createElement("input");
  search.type = "search";
  search.placeholder = "Search palettes";
  search.setAttribute("aria-label", "Search palettes");
  search.setAttribute("role", "combobox");
  search.setAttribute("aria-expanded", "true");
  search.setAttribute("aria-controls", uid + "-list");
  const list = document.createElement("ul");
  list.className = "paletteList";
  list.id = uid + "-list";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-labelledby", label.id);
  panel.append(search, list);
  // The list lives on <body> while open, so blurred and scrolling panels cannot clip it.
  menu.dataset.uid = uid;
  panel.dataset.owner = uid;
  panel.hidden = true;
  menu.append(button);
  field.append(label, menu);

  const current = () => p.paletteId || "";
  function show() {
    const palette = data.paletteMap[current()];
    name.textContent = palette ? palette.name : current() ? "Unknown palette" : "No palette";
    button.title = name.textContent;
    const next = swatches(palette?.colors || []);
    swatch.replaceWith(next);
    swatch = next;
  }
  let options = [];
  let active = 0;
  function setActive(k) {
    active = Math.max(0, Math.min(options.length - 1, k));
    options.forEach((o, j) => o.classList.toggle("active", j === active));
    const o = options[active];
    if (o) {
      search.setAttribute("aria-activedescendant", o.id);
      o.scrollIntoView({ block: "nearest" });
    }
  }
  function choose(id) {
    if (id) p.paletteId = id;
    else delete p.paletteId;
    menu.open = false;
    show();
    edited();
    button.focus();
  }
  function render() {
    const q = search.value.trim().toLowerCase();
    const own = data.palettes.filter((x) => !x.readOnly);
    const builtIn = data.palettes.filter((x) => x.readOnly);
    const entries = [{ id: "", name: "No palette", colors: [] }, ...own, ...builtIn].filter(
      (x) => !q || x.name.toLowerCase().includes(q),
    );
    options = [];
    list.replaceChildren();
    let group = null;
    for (const x of entries) {
      const heading = x.id === "" ? "" : x.readOnly ? "Built-in palettes" : "Your palettes";
      if (heading && heading !== group) {
        const h = document.createElement("li");
        h.className = "paletteGroup";
        h.setAttribute("role", "presentation");
        h.textContent = heading;
        list.append(h);
        group = heading;
      }
      const option = document.createElement("li");
      option.className = "paletteOption";
      option.id = uid + "-o" + options.length;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(current() === x.id));
      const text = document.createElement("span");
      text.className = "paletteName";
      text.textContent = x.name;
      option.append(swatches(x.colors || []), text);
      const k = options.length;
      option.onmousemove = () => active !== k && setActive(k);
      option.onclick = () => choose(x.id);
      options.push(option);
      list.append(option);
    }
    if (!options.length) {
      const none = document.createElement("li");
      none.className = "paletteGroup";
      none.textContent = "No palettes match.";
      list.append(none);
    }
    setActive(options.findIndex((o) => o.getAttribute("aria-selected") === "true"));
  }
  function place() {
    const r = button.getBoundingClientRect();
    const width = Math.min(Math.max(r.width, 480), innerWidth - 24);
    panel.style.width = width + "px";
    panel.style.left = Math.max(12, Math.min(r.left, innerWidth - width - 12)) + "px";
    const below = innerHeight - r.bottom;
    if (below < 340 && r.top > below) {
      panel.style.top = "auto";
      panel.style.bottom = innerHeight - r.top + 6 + "px";
    } else {
      panel.style.bottom = "auto";
      panel.style.top = r.bottom + 6 + "px";
    }
  }
  search.oninput = render;
  search.onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      // Two columns: up and down move a whole row.
      e.preventDefault();
      setActive(active + (e.key === "ArrowDown" ? 2 : -2));
    } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && !search.value) {
      e.preventDefault();
      setActive(active + (e.key === "ArrowRight" ? 1 : -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const o = options[active];
      if (o) o.click();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      menu.open = false;
      button.focus();
    } else if (e.key === "Tab") {
      menu.open = false;
    }
  };
  menu.addEventListener("toggle", () => {
    if (!menu.open) {
      panel.hidden = true;
      panel.remove();
      return;
    }
    for (const other of document.querySelectorAll("details.popover[open]")) if (other !== menu) other.open = false;
    document.body.append(panel);
    panel.hidden = false;
    place();
    search.value = "";
    render();
    requestAnimationFrame(() => search.focus());
  });
  show();
  return field;
}
// An open palette list closes when the zone cards scroll away under it.
el("cueZones").addEventListener("scroll", () => {
  for (const menu of el("cueZones").querySelectorAll(".paletteMenu[open]")) menu.open = false;
});

function zoneCard(p) {
  const card = document.createElement("article");
  card.className = "zoneCard";
  card.dataset.zone = String(p.zone);
  const before = original.params.find((q) => q.zone === p.zone) || {};
  const info = pattern(p.patternId);
  card.classList.toggle("dark", p.patternId === "All Black");

  const head = document.createElement("header");
  const title = document.createElement("h3");
  title.textContent = zoneName(p.zone);
  const tag = document.createElement("span");
  tag.className = "eyebrow";
  tag.textContent = "Zone " + p.zone;
  head.append(title, tag);

  const patternField = document.createElement("label");
  patternField.className = "field";
  patternField.textContent = "Pattern";
  const patternSelect = document.createElement("select");
  const families = {};
  for (const item of data.patterns) (families[item.family] ||= []).push(item);
  for (const [family, items] of Object.entries(families)) {
    const g = document.createElement("optgroup");
    g.label = family + " patterns";
    g.append(...items.map((item) => new Option(item.name, item.id)));
    patternSelect.append(g);
  }
  if (!data.patterns.some((item) => item.id === p.patternId)) patternSelect.prepend(new Option(p.patternId, p.patternId));
  patternSelect.value = p.patternId;
  patternSelect.onchange = () => {
    p.patternId = patternSelect.value;
    card.replaceWith(zoneCard(p));
    edited();
  };
  patternField.append(patternSelect);

  const paletteField = palettePicker(p);

  const fx = document.createElement("div");
  fx.className = "fxRow";
  const fxLabel = document.createElement("span");
  fxLabel.textContent = "FX PALETTE";
  const fxValue = document.createElement("span");
  fxValue.textContent = p.fxPaletteId ? "Set on Maestro" : "None";
  fx.append(fxLabel, fxValue);

  card.append(head, patternField, paletteField, fx);

  const names = Object.fromEntries((info?.params || []).map((x) => [x.param, x.name]));
  const sliderKeys = SLIDERS.filter((key) => (info ? key in names : key in p));
  for (const key of sliderKeys) {
    const row = document.createElement("div");
    row.className = "slider";
    const id = "z" + p.zone + "-" + key;
    const top = document.createElement("div");
    top.className = "sliderHead";
    const label = document.createElement("label");
    label.htmlFor = id;
    label.textContent = (names[key] && !LABELS[key] ? names[key] : LABELS[key]) || key;
    if (key === "energy" && names[key]) label.textContent = names[key];
    const output = document.createElement("output");
    output.htmlFor = id;
    const input = document.createElement("input");
    input.type = "range";
    input.id = id;
    input.min = "0";
    input.max = "100";
    input.step = "1";
    input.value = String(Math.round((p[key] ?? 0.5) * 100));
    const show = () => {
      const changed = p[key] !== before[key];
      row.classList.toggle("changed", changed);
      output.classList.toggle("unset", p[key] === undefined);
      output.textContent =
        p[key] === undefined
          ? "Maestro default"
          : percent(p[key]) + (changed ? " (was " + (before[key] === undefined ? "default" : percent(before[key])) + ")" : "");
      input.setAttribute("aria-valuetext", output.textContent);
    };
    input.oninput = () => {
      p[key] = input.valueAsNumber / 100;
      paintRange(input);
      show();
      edited();
    };
    paintRange(input);
    show();
    top.append(label, output);
    row.append(top, input);
    card.append(row);
  }
  if (!sliderKeys.length) {
    const none = document.createElement("p");
    none.className = "hint";
    none.textContent = "This pattern has no sliders.";
    card.append(none);
  }

  const toggles = ["audioReactivity", "blackout", "blackoutOnSilence"].filter(
    (key) => key in p || (info && key in names),
  );
  const bottom = document.createElement("div");
  bottom.style.cssText = "margin-top:auto;display:grid;gap:8px";
  for (const key of toggles) {
    const label = document.createElement("label");
    label.className = "toggleRow";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = !!p[key];
    box.onchange = () => {
      p[key] = box.checked;
      edited();
    };
    label.append(LABELS[key], box);
    bottom.append(label);
  }
  const allowHead = document.createElement("span");
  allowHead.className = "eyebrow";
  allowHead.textContent = "Allow";
  const allow = document.createElement("div");
  allow.className = "allowList";
  for (const key of ALLOW) {
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = !!p[key];
    box.onchange = () => {
      p[key] = box.checked;
      edited();
    };
    label.append(box, LABELS[key]);
    allow.append(label);
  }
  bottom.append(allowHead, allow);
  card.append(bottom);
  return card;
}

function renderList() {
  const cues = data.show.cues || [];
  el("cueCount").textContent = cues.length + (cues.length === 1 ? " cue" : " cues");
  const playing = playingHere() ? shared.playback.cue.index : -1;
  el("cueItems").replaceChildren(
    ...cues.map((cue, i) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "cueItem";
      button.setAttribute("aria-current", String(i === index));
      const num = document.createElement("span");
      num.className = "num";
      num.textContent = String(i + 1).padStart(2, "0");
      const label = document.createElement("span");
      label.className = "label";
      label.textContent = cue.name;
      const bars = document.createElement("span");
      bars.className = "bars";
      bars.setAttribute("aria-hidden", "true");
      for (const p of [...(cue.params || [])].sort((a, b) => a.zone - b.zone)) {
        const bar = document.createElement("span");
        bar.style.height = Math.max(2, Math.round((p.patternId === "All Black" ? 0 : p.brightness ?? 0) * 16)) + "px";
        const colour = data.paletteMap[p.paletteId]?.colors?.[0];
        if (colour && p.patternId !== "All Black") bar.style.background = colour;
        bars.append(bar);
      }
      button.append(num, label, bars);
      if (i === playing) {
        const tag = document.createElement("span");
        tag.className = "playing";
        tag.textContent = "▶";
        tag.title = "Playing on Maestro";
        label.after(tag);
        button.style.gridTemplateColumns = "22px minmax(0,1fr) auto auto";
      }
      button.onclick = () => chooseCue(i);
      item.append(button);
      return item;
    }),
  );
}

function renderCue() {
  for (const panel of document.querySelectorAll("body > .palettePanel")) panel.remove();
  const empty = !draft;
  el("cueEditor").hidden = false;
  if (empty) {
    el("cueNumber").textContent = "No cue";
    el("cueZones").replaceChildren();
    syncBar();
    return;
  }
  el("cueNumber").textContent = "Cue Number " + (index + 1) + " of " + data.show.cues.length;
  el("cueName").value = draft.name;
  const infinite = draft.duration === -1 || draft.duration == null;
  el("cueDurationType").value = infinite ? "infinite" : "fixed";
  el("cueDurationField").hidden = infinite;
  el("cueDuration").value = infinite ? "" : String(draft.duration);
  el("cueTransition").value = draft.transition?.type || "TRANSITION_TYPE_FADE";
  el("cueIn").value = String(draft.transition?.inDuration ?? 1);
  el("cueOut").value = String(draft.transition?.outDuration ?? 1);
  el("cueZones").replaceChildren(...[...draft.params].sort((a, b) => a.zone - b.zone).map(zoneCard));
  edited();
}

async function guard() {
  if (!dirtyList().length) return true;
  return askConfirm("Your changes to " + draft.name + " have not been saved to Maestro.");
}

async function endPreview() {
  if (!previewing) return true;
  if (previewStopping) return false;
  previewStopping = true;
  previewUpdates = false;
  previewAgain = false;
  clearTimeout(previewTimer);
  syncBar();
  try {
    // An earlier update must finish before the stop can reach Maestro.
    await previewRequest?.catch(() => {});
    const result = await api("preview-end", {});
    if (result?.preview !== false) throw Error("Maestro did not confirm that preview stopped.");
    emit("preview-changed", result);
    previewing = false;
    return true;
  } catch (err) {
    message(err.message + " Preview may still be active. Try Stop Preview again.", "error");
    return false;
  } finally {
    previewStopping = false;
    syncBar();
  }
}

// One preview request at a time; changes made meanwhile are coalesced.
async function sendPreview() {
  if (!previewUpdates || !draft) return;
  if (previewRequest) {
    previewAgain = true;
    return;
  }
  const request = api("preview", { showId: data.show.id, cueId: original.id, change: change() });
  previewRequest = request;
  try {
    const result = await request;
    if (result?.preview !== true) throw Error("Maestro did not confirm that preview started.");
    emit("preview-changed", result);
    if (previewUpdates) message("Preview active on the lights.");
  } catch (err) {
    if (previewUpdates) {
      previewUpdates = false;
      message(err.message + " Preview may still be active. Use Stop Preview.", "error");
    }
  } finally {
    previewRequest = null;
    if (previewAgain) {
      previewAgain = false;
      sendPreview();
    }
  }
}

function selectCue(i) {
  index = i;
  original = data.show.cues[i] ? clone(data.show.cues[i]) : null;
  draft = original && clone(original);
  message("");
  renderList();
  renderCue();
}

async function chooseCue(i) {
  if (i === index || busy || previewStopping || !(await guard()) || !(await endPreview())) return;
  selectCue(i);
}

// While Maestro answers, the cue list says so instead of standing empty.
function showLoading(text = "Loading the show from Maestro…") {
  const item = document.createElement("li");
  item.className = "cueLoading";
  item.textContent = text;
  el("cueItems").replaceChildren(item);
  el("cueCount").textContent = "Cues";
}
async function loadShow(id, cueIndex, { propagate = false } = {}) {
  busy = true;
  if (!data || data.show?.id !== id) showLoading();
  syncBar();
  try {
    const result = await api("show?id=" + encodeURIComponent(id));
    data = { ...result, paletteMap: paletteMap(result.palettes) };
    el("cueShow").value = id;
    const cues = data.show.cues || [];
    const start = Math.min(Math.max(0, cueIndex ?? 0), Math.max(0, cues.length - 1));
    busy = false;
    selectCue(cues.length ? start : -1);
    return result;
  } catch (err) {
    message(err.message, "error");
    restoreList();
    if (propagate) throw err;
  } finally {
    busy = false;
    syncBar();
  }
}

async function openWorkspace() {
  open = true;
  document.body.classList.add("cueMode");
  el("cueWorkspace").hidden = false;
  el("showView").setAttribute("aria-pressed", "true");
  emit("cue-mode", true);
  if (!data) {
    showLoading();
    renderCue();
  }
  busy = true;
  syncBar();
  try {
    const list = await api("shows");
    el("cueShow").replaceChildren(...list.shows.map((s) => new Option(s.name, s.id)));
    const playing = shared.playback?.show?.id;
    const id = list.shows.some((s) => s.id === playing) ? playing : list.selected || list.shows[0]?.id;
    if (!id) {
      message("No saved shows on Maestro.", "error");
      return;
    }
    await loadShow(id, id === playing ? shared.playback.cue.index : 0);
  } catch (err) {
    message(err.message, "error");
    restoreList();
  } finally {
    busy = false;
    syncBar();
  }
}
// After a failed load, show the show that is still open, or say that nothing loaded.
function restoreList() {
  if (data) {
    el("cueShow").value = data.show.id;
    renderList();
  } else showLoading("The show could not be loaded from Maestro.");
}

async function closeWorkspace() {
  if (busy || previewStopping || !(await guard()) || !(await endPreview())) return false;
  open = false;
  shared.editing = null;
  draft = original = null;
  document.body.classList.remove("cueMode");
  el("cueWorkspace").hidden = true;
  el("showView").setAttribute("aria-pressed", "false");
  emit("cue-mode", false);
  return true;
}

el("showView").onclick = () => (open ? closeWorkspace() : openWorkspace());
// Views and Edit layout leave the Show workspace first (asking about unsaved changes),
// then do their own work with a fresh click.
for (const id of ["front", "top", "three", "edit", "rehearse"])
  el(id).addEventListener(
    "click",
    async (event) => {
      // In Program the camera and the rehearsal sit next to the cue editor.
      if (!open || (id !== "edit" && document.body.classList.contains("mode-program"))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (await closeWorkspace()) el(id).click();
    },
    true,
  );

el("cueShow").onchange = async () => {
  const id = el("cueShow").value;
  if (!data || busy || !(await guard()) || !(await endPreview())) {
    el("cueShow").value = data?.show.id || "";
    return;
  }
  await loadShow(id, 0);
};
el("cueName").oninput = () => {
  draft.name = el("cueName").value;
  edited();
};
el("cueDurationType").onchange = () => {
  const infinite = el("cueDurationType").value === "infinite";
  el("cueDurationField").hidden = infinite;
  if (infinite) draft.duration = -1;
  else {
    draft.duration = original.duration > 0 ? original.duration : 30;
    el("cueDuration").value = String(draft.duration);
  }
  edited();
};
el("cueDuration").oninput = () => {
  const v = el("cueDuration").valueAsNumber;
  if (Number.isFinite(v) && v > 0) {
    draft.duration = v;
    edited();
  }
};
el("cueTransition").onchange = () => {
  draft.transition = { ...draft.transition, type: el("cueTransition").value };
  edited();
};
for (const [id, key] of [["cueIn", "inDuration"], ["cueOut", "outDuration"]])
  el(id).oninput = () => {
    const v = el(id).valueAsNumber;
    if (Number.isFinite(v) && v >= 0 && v <= 600) {
      draft.transition = { ...draft.transition, [key]: v };
      edited();
    }
  };

el("cueRevert").onclick = () => {
  draft = clone(original);
  message("Reverted to the saved cue.");
  renderCue();
};
el("cuePreview").onclick = async () => {
  if (previewing) {
    if (await endPreview()) message("Preview stopped.");
    return;
  }
  previewing = true;
  previewUpdates = true;
  syncBar();
  await sendPreview();
};
el("cuePlay").onclick = async () => {
  if (busy || previewStopping || !draft || !(await endPreview())) return;
  try {
    const pb = await api("transport", { action: "start", showId: data.show.id, cueId: original.id });
    emit("playback-changed", pb);
    message("Maestro now plays " + original.name + ".");
    renderList();
  } catch (err) {
    message(err.message, "error");
  }
};

async function save(asNew) {
  if (busy || previewStopping || !draft) return;
  const { name } = draft;
  if (!name.trim()) {
    message("Enter a cue name.", "error");
    return;
  }
  const showId = data.show.id;
  const cueId = original.id;
  const cueIndex = index;
  const changes = change();
  const wasPaletteOpen = document.querySelector("body > .palettePanel:not([hidden])");
  if (wasPaletteOpen) renderCue();
  busy = true;
  syncBar();
  let saved = false;
  try {
    if (!(await endPreview())) return;
    message(asNew ? "Saving a new cue…" : "Saving " + name + " on Maestro…");
    const result = await api("cue", { showId, cueId, change: changes, asNew });
    saved = true;
    el("backupTitle").textContent = "Download Show saved";
    el("backupInfo").textContent = result.backup;
    if (!asNew && result.cue?.id === cueId) {
      original = clone(result.cue);
      draft = clone(result.cue);
      data.show.cues[cueIndex] = clone(result.cue);
    } else {
      draft = clone(original);
    }
    renderList();
    renderCue();
    const updated = await loadShow(showId, asNew ? cueIndex + 1 : cueIndex, { propagate: true });
    emit("show-saved", updated);
    message("Saved " + updated.show.cues[index].name + (asNew ? " as a new cue." : " on Maestro."));
  } catch (err) {
    if (saved) emit("show-saved", { show: { id: showId } });
    message(saved ? "Saved on Maestro. Could not reload the show. " + err.message : err.message, "error");
  } finally {
    busy = false;
    syncBar();
  }
}
el("cueEditor").onsubmit = (event) => {
  event.preventDefault();
  save(false);
};
el("cueSaveNew").onclick = () => save(true);

// Re-render the cue list only when the playing cue changes, so focus and hover survive polling.
let playingKey = "";
shared.events.addEventListener("playback", () => {
  if (!open || !data) return;
  const key = (shared.playback?.show?.id || "") + ":" + (shared.playback?.cue?.index ?? -1);
  if (key !== playingKey) {
    playingKey = key;
    renderList();
  }
  syncBar();
});
window.addEventListener("beforeunload", (event) => {
  if (open && (busy || previewing || dirtyList().length)) event.preventDefault();
});
// pagehide fires only when the page really goes away (not when leaving is cancelled).
window.addEventListener("pagehide", () => {
  if (previewing)
    fetch("/api/preview-end", {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json", "X-Lightstage-Action": "1" },
      body: "{}",
    }).catch(() => {});
});
