// Show workspace: edit one Maestro cue at a time with Maestro's own Preview, then Save Cue.
import { shared, api, emit, paletteMap } from "./state.js";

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

function change() {
  return {
    name: draft.name,
    duration: draft.duration,
    transition: draft.transition,
    params: draft.params.map((p) =>
      Object.fromEntries(Object.entries(p).filter(([key]) => key === "zone" || FIELDS.has(key))),
    ),
  };
}

function syncBar() {
  const changes = dirtyList();
  el("cueChanges").textContent = changes.length
    ? changes.length + (changes.length === 1 ? " unsaved change · " : " unsaved changes · ") + changes.slice(0, 2).join(", ") + (changes.length > 2 ? " …" : "")
    : "";
  const canPreview = playingHere();
  el("cuePreview").disabled = busy || !draft || (!canPreview && !previewing);
  el("cuePreview").title = canPreview ? "Preview this cue on the lights without changing the show" : "Load this show on Maestro to preview its cues";
  el("cuePreview").setAttribute("aria-pressed", String(previewing));
  el("cuePreview").textContent = previewing ? "Stop Preview" : "Preview";
  el("cueSave").disabled = busy || !changes.length;
  el("cueSaveNew").disabled = busy || !draft;
  el("cueRevert").disabled = busy || !changes.length;
  el("cuePlay").disabled = busy || !canPreview;
  for (const card of el("cueZones").children) {
    const zone = Number(card.dataset.zone);
    const p = draft.params.find((q) => q.zone === zone);
    const before = original.params.find((q) => q.zone === zone) || {};
    card.classList.toggle("changed", [...FIELDS].some((key) => p[key] !== before[key]));
  }
}

function edited() {
  shared.editing = draft && { label: draft.name + " (editing)", params: draft.params, palettes: data.paletteMap };
  syncBar();
  if (previewing) {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(sendPreview, 250);
  }
}

function swatches(colours) {
  const box = document.createElement("span");
  box.className = "swatches";
  box.setAttribute("aria-hidden", "true");
  for (const colour of colours.length ? colours : ["#2a3034"]) {
    const s = document.createElement("span");
    s.style.background = colour;
    box.append(s);
  }
  return box;
}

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

  const paletteField = document.createElement("div");
  paletteField.className = "paletteField";
  const paletteLabel = document.createElement("label");
  paletteLabel.className = "eyebrow";
  paletteLabel.textContent = "Colour Palette";
  const paletteRow = document.createElement("div");
  paletteRow.className = "paletteRow";
  const paletteSelect = document.createElement("select");
  paletteSelect.id = "palette-" + p.zone;
  paletteLabel.htmlFor = paletteSelect.id;
  const own = data.palettes.filter((x) => !x.readOnly);
  const builtIn = data.palettes.filter((x) => x.readOnly);
  paletteSelect.append(new Option("No palette", ""));
  for (const [label, list] of [["Your palettes", own], ["Built-in palettes", builtIn]]) {
    if (!list.length) continue;
    const g = document.createElement("optgroup");
    g.label = label;
    g.append(...list.map((x) => new Option(x.name, x.id)));
    paletteSelect.append(g);
  }
  paletteSelect.value = p.paletteId || "";
  let swatch = swatches(data.paletteMap[p.paletteId]?.colors || []);
  paletteSelect.onchange = () => {
    if (paletteSelect.value) p.paletteId = paletteSelect.value;
    else delete p.paletteId;
    const next = swatches(data.paletteMap[p.paletteId]?.colors || []);
    swatch.replaceWith(next);
    swatch = next;
    edited();
  };
  paletteRow.append(swatch, paletteSelect);
  paletteField.append(paletteLabel, paletteRow);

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
      show();
      edited();
    };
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
  const empty = !draft;
  el("cueEditor").hidden = false;
  for (const id of ["cueName", "cueDurationType", "cueDuration", "cueTransition", "cueIn", "cueOut"]) el(id).disabled = empty || busy;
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

function guard() {
  return !dirtyList().length || confirm("Discard the unsaved changes to " + draft.name + "?");
}

async function endPreview() {
  if (!previewing) return;
  previewing = false;
  clearTimeout(previewTimer);
  try {
    await api("preview-end", {});
  } catch (err) {
    message(err.message, "error");
  }
  syncBar();
}

async function sendPreview() {
  if (!previewing || !draft) return;
  try {
    await api("preview", { showId: data.show.id, cueId: original.id, change: change() });
    message("Preview active on the lights. The show itself is unchanged.");
  } catch (err) {
    previewing = false;
    message(err.message, "error");
    syncBar();
  }
}

async function chooseCue(i) {
  if (i !== index && !guard()) return;
  await endPreview();
  index = i;
  original = data.show.cues[i] ? clone(data.show.cues[i]) : null;
  draft = original && clone(original);
  message("");
  renderList();
  renderCue();
}

async function loadShow(id, cueIndex) {
  busy = true;
  syncBarSafe();
  try {
    const result = await api("show?id=" + encodeURIComponent(id));
    data = { ...result, paletteMap: paletteMap(result.palettes) };
    el("cueShow").value = id;
    const cues = data.show.cues || [];
    const start = Math.min(Math.max(0, cueIndex ?? 0), Math.max(0, cues.length - 1));
    busy = false;
    index = -1;
    await chooseCue(cues.length ? start : -1);
  } catch (err) {
    message(err.message, "error");
  } finally {
    busy = false;
    syncBarSafe();
  }
}
const syncBarSafe = () => draft && syncBar();

async function openWorkspace() {
  open = true;
  document.body.classList.add("cueMode");
  el("cueWorkspace").hidden = false;
  el("showView").setAttribute("aria-pressed", "true");
  emit("cue-mode", true);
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
  }
}

async function closeWorkspace() {
  if (!guard()) return false;
  await endPreview();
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
for (const id of ["front", "top", "three"])
  el(id).addEventListener("click", () => open && closeWorkspace());

el("cueShow").onchange = async () => {
  const id = el("cueShow").value;
  if (!guard()) {
    el("cueShow").value = data.show.id;
    return;
  }
  draft = original;
  await endPreview();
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
    await endPreview();
    message("Preview stopped. Maestro plays the show again.");
    return;
  }
  previewing = true;
  syncBar();
  await sendPreview();
};
el("cuePlay").onclick = async () => {
  try {
    const pb = await api("transport", { action: "start", index });
    emit("playback-changed", pb);
    message("Maestro now plays " + original.name + ".");
    renderList();
  } catch (err) {
    message(err.message, "error");
  }
};

async function save(asNew) {
  if (busy || !draft) return;
  if (!draft.name.trim()) {
    message("Enter a cue name.", "error");
    return;
  }
  busy = true;
  syncBar();
  message(asNew ? "Saving a new cue…" : "Saving " + draft.name + " on Maestro…");
  try {
    const result = await api("cue", { showId: data.show.id, cueId: original.id, change: change(), asNew });
    el("backupTitle").textContent = "Download Show saved";
    el("backupInfo").textContent = result.backup;
    await endPreview();
    const name = draft.name;
    busy = false;
    draft = original;
    await loadShow(data.show.id, asNew ? index + 1 : index);
    message((asNew ? "Saved as a new cue after " : "Saved ") + name + " on Maestro.");
  } catch (err) {
    message(err.message, "error");
  } finally {
    busy = false;
    syncBarSafe();
  }
}
el("cueEditor").onsubmit = (event) => {
  event.preventDefault();
  save(false);
};
el("cueSaveNew").onclick = () => save(true);

shared.events.addEventListener("playback", () => {
  if (open && data) {
    renderList();
    syncBar();
  }
});
window.addEventListener("beforeunload", (event) => {
  if (open && dirtyList().length) event.preventDefault();
  if (previewing)
    fetch("/api/preview-end", {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json", "X-Lightstage-Action": "1" },
      body: "{}",
    }).catch(() => {});
});
