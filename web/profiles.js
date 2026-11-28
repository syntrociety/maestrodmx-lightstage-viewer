import { attributes, buildMaestroProfile, canReview, hasDefault } from "./profile-export.js";

const el = (id) => document.getElementById(id);
const element = (tag, text = "") => Object.assign(document.createElement(tag), { textContent: text });
let draft;
let modeIndex = 0;
let baseline = null;
let catalogButtons = [];
const catalogDrafts = new WeakMap();

function openDraft(value, source, isCatalog) {
  draft = isCatalog ? catalogDrafts.get(value) : null;
  if (!draft) {
    draft = structuredClone(value);
    draft.lockStatic = draft.category === "Lasers";
    for (const mode of draft.modes) {
      mode.include = true;
      mode.reviewed = false;
    }
    if (isCatalog) catalogDrafts.set(value, draft);
  }
  baseline = null;
  modeIndex = 0;
  el("profileSource").textContent = source;
  el("profileHeading").textContent = [draft.manufacturer, draft.name].filter(Boolean).join(" ") || "Untitled fixture";
  el("profileFields").hidden = !draft.modes.length;
  el("profileModeTools").hidden = !draft.modes.length;
  el("profileModeReview").hidden = !draft.modes.length;
  el("profileMaker").value = draft.manufacturer;
  el("profileName").value = draft.name;
  el("profilePart").value = draft.part;
  const notes = (draft.warnings || []).map((note) => element("li", note));
  if (isCatalog && draft.url) {
    const link = element("a", "Open source manual");
    link.href = draft.url;
    link.target = "_blank";
    link.rel = "noreferrer";
    const li = element("li");
    li.append(link);
    notes.push(li);
  }
  el("profileNotes").replaceChildren(...notes);
  el("profileModes").replaceChildren(...draft.modes.map((mode, i) => new Option(mode.name, String(i))));
  renderMode();
}

function updateExport() {
  if (!draft?.modes.length) {
    el("exportProfile").disabled = true;
    el("exportStatus").textContent = "";
    return;
  }
  const included = draft.modes.filter((m) => m.include);
  const reviewed = included.filter((m) => m.reviewed && canReview(m, draft.lockStatic));
  const unique = new Set(included.map((mode) => mode.name.trim().toLowerCase())).size === included.length;
  el("exportProfile").disabled = !included.length || !draft.name.trim() || !draft.manufacturer.trim() ||
    included.length !== reviewed.length || !unique;
  el("exportStatus").textContent = unique ? reviewed.length + " of " + included.length + " included modes reviewed" :
    "Each included mode needs a distinct name.";
}

const selectedMode = () => draft.modes[modeIndex];

function selectBaseline(mode) {
  const list = baseline?.fixtureProfile?.mode || [];
  const selector = el("compareMode");
  selector.parentElement.hidden = !list.length;
  if (!list.length) return;
  const byCount = list.map((m, i) => [m, i]).filter(([m]) => m.attribute?.length === mode.count);
  const exact = byCount.find(([m]) => m.name.toLowerCase().replace(/\s+mode$/, "") === mode.name.toLowerCase());
  selector.replaceChildren(new Option("Choose a mode", ""), ...list.map((m, i) =>
    new Option(m.name + " · " + m.attribute.length + " CH", String(i))));
  selector.value = exact ? String(exact[1]) : byCount.length === 1 ? String(byCount[0][1]) : "";
}

function rangeCell(channel) {
  const td = element("td");
  const pages = channel.page
    ? [...new Set([channel.page, ...channel.ranges.map((range) => range.page).filter(Boolean)])]
    : [];
  const label = pages.length > 1 ? "PDF pp. " + pages.join(", ") :
    pages.length ? "PDF p. " + pages[0] : "Manual table";
  if (!channel.ranges.length) {
    td.textContent = label + " · See source";
    return td;
  }
  const disclosure = element("details");
  disclosure.append(element("summary", label + " · " + channel.ranges.length + " range" + (channel.ranges.length === 1 ? "" : "s")));
  const list = element("ul");
  for (const range of channel.ranges) {
    const li = element("li");
    const bounds = range.low === range.high ? String(range.low) : range.low + "–" + range.high;
    li.append(element("code", bounds), document.createTextNode(" " + range.label));
    list.append(li);
  }
  disclosure.append(list);
  td.append(disclosure);
  return td;
}

function updateModeReview(mode) {
  el("reviewMode").disabled = !mode.include || !canReview(mode, draft.lockStatic);
  el("reviewMode").checked = mode.reviewed;
  updateExport();
}

function renderRows() {
  const mode = selectedMode();
  const compareIndex = el("compareMode").value;
  const comparison = compareIndex === "" ? null : baseline?.fixtureProfile.mode[Number(compareIndex)]?.attribute;
  el("comparisonHeader").hidden = !comparison;
  el("profileChannels").replaceChildren(...mode.channels.map((channel) => {
    const row = element("tr");
    row.append(element("td", String(channel.number)));
    const nameCell = element("td");
    const name = element("input");
    name.value = channel.name;
    name.maxLength = 80;
    name.setAttribute("aria-label", "Channel " + channel.number + " name");
    nameCell.append(name);
    const typeCell = element("td");
    const type = element("select");
    type.setAttribute("aria-label", "Channel " + channel.number + " Maestro type");
    type.replaceChildren(...Object.entries(attributes)
      .filter(([kind]) => kind !== "COLOR_WHEEL" || channel.ranges.some((r) => r.rgbw))
      .map(([kind, label]) => new Option(label, kind)));
    type.value = channel.kind;
    type.disabled = draft.lockStatic;
    typeCell.append(type);
    const defaultCell = element("td");
    const defaultInput = element("input");
    defaultInput.type = "number";
    defaultInput.min = "0";
    defaultInput.max = "255";
    defaultInput.step = "1";
    defaultInput.value = channel.default ?? "";
    defaultInput.hidden = !hasDefault(channel.kind);
    defaultInput.disabled = draft.lockStatic;
    defaultInput.setAttribute("aria-label", "Channel " + channel.number + " default DMX value");
    defaultCell.append(defaultInput);
    const reference = comparison?.[channel.number - 1];
    const comparisonCell = element("td");
    comparisonCell.hidden = !comparison;
    function markChange() {
      mode.reviewed = false;
      updateModeReview(mode);
      showComparison();
    }
    function showComparison() {
      comparisonCell.textContent = reference ? reference.name + " · " + reference.type : "Missing slot";
      comparisonCell.classList.toggle("different", !!reference && channel.kind !== reference.type);
    }
    showComparison();
    name.oninput = () => { channel.name = name.value; markChange(); };
    type.onchange = () => {
      channel.kind = type.value;
      defaultInput.hidden = !hasDefault(channel.kind);
      if (hasDefault(channel.kind) && channel.default == null) channel.default = 0;
      defaultInput.value = channel.default ?? "";
      markChange();
    };
    defaultInput.oninput = () => {
      channel.default = Number.isInteger(defaultInput.valueAsNumber) ? defaultInput.valueAsNumber : null;
      markChange();
    };
    row.append(nameCell, typeCell, defaultCell, rangeCell(channel), comparisonCell);
    return row;
  }));
}

function renderMode() {
  const mode = selectedMode();
  if (!mode) {
    el("profileChannels").replaceChildren();
    updateExport();
    return;
  }
  el("modeName").value = mode.name;
  el("includeMode").checked = mode.include;
  el("modeEvidence").textContent = mode.count + " DMX slots";
  selectBaseline(mode);
  renderRows();
  updateModeReview(mode);
}

for (const [id, property] of [["profileMaker", "manufacturer"], ["profileName", "name"], ["profilePart", "part"]]) {
  el(id).oninput = () => {
    draft[property] = el(id).value;
    for (const mode of draft.modes) mode.reviewed = false;
    el("profileHeading").textContent = [draft.manufacturer, draft.name].filter(Boolean).join(" ");
    updateModeReview(selectedMode());
  };
}
el("profileModes").onchange = () => { modeIndex = Number(el("profileModes").value); renderMode(); };
el("compareMode").onchange = renderRows;
el("modeName").oninput = () => {
  const mode = selectedMode();
  mode.name = el("modeName").value;
  mode.reviewed = false;
  el("profileModes").options[modeIndex].textContent = mode.name || "Unnamed mode";
  updateModeReview(mode);
};
el("includeMode").onchange = () => {
  selectedMode().include = el("includeMode").checked;
  selectedMode().reviewed = false;
  updateModeReview(selectedMode());
};
el("reviewMode").onchange = () => {
  selectedMode().reviewed = el("reviewMode").checked && canReview(selectedMode(), draft.lockStatic);
  updateModeReview(selectedMode());
};

el("manualFile").onchange = async ({ target }) => {
  const file = target.files[0];
  target.value = "";
  if (!file) return;
  target.disabled = true;
  el("importStatus").textContent = "Reading " + file.name + "…";
  try {
    if (file.size > 12 * 1024 * 1024) throw Error("Choose a PDF file up to 12 MB.");
    const response = await fetch("/api/fixture-manual", {
      method: "POST", headers: { "Content-Type": "application/pdf", "X-Lightstage-Action": "1" },
      body: file,
    });
    const value = await response.json().catch(() => null);
    if (!response.ok || !value) throw Error(value?.error || "Could not read this PDF.");
    for (const button of catalogButtons) button.setAttribute("aria-pressed", "false");
    openDraft(value, file.name, false);
    el("importStatus").textContent = "Read " + value.modes.length + " DMX modes.";
  } catch (error) {
    el("importStatus").textContent = error.message;
  } finally {
    target.disabled = false;
  }
};

el("compareFile").onchange = async ({ target }) => {
  const file = target.files[0];
  target.value = "";
  if (!file) return;
  const before = draft;
  try {
    if (file.size > 2_000_000) throw Error("Choose a Maestro JSON file up to 2 MB.");
    const data = JSON.parse(await file.text());
    if (before !== draft) return;
    const modes = data?.fixtureProfile?.mode;
    if (!Array.isArray(modes) || !modes.length || modes.length > 128 ||
        modes.some((m) => typeof m?.name !== "string" || !Array.isArray(m.attribute) ||
          m.attribute.length > 512 || m.attribute.some((a) => typeof a?.name !== "string" || typeof a?.type !== "string")))
      throw Error("Choose a valid Maestro fixture profile.");
    baseline = data;
    renderMode();
  } catch (error) {
    el("importStatus").textContent = error.message;
  }
};

el("exportProfile").onclick = () => {
  try {
    const result = buildMaestroProfile(draft);
    const link = element("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2) + "\n"], { type: "application/json" }));
    link.download = ([draft.manufacturer, draft.name].join("-").replace(/[^a-z0-9_-]+/gi, "-") || "fixture") + "-reviewed.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    el("exportStatus").textContent = "Profile downloaded. Import it in Maestro under Fixture Profiles, then patch the fixture on the active Stage.";
  } catch (error) {
    el("exportStatus").textContent = error.message;
  }
};

try {
  const response = await fetch("/fixture-catalog.json");
  if (!response.ok) throw Error("The fixture catalog could not be loaded.");
  const catalog = await response.json();
  catalogButtons = catalog.map((entry) => {
    const button = element("button");
    button.type = "button";
    button.setAttribute("aria-pressed", "false");
    button.append(element("span", entry.name),
      element("small", entry.manufacturer || "Model unconfirmed"));
    button.onclick = () => {
      for (const item of catalogButtons) item.setAttribute("aria-pressed", String(item === button));
      openDraft(entry, entry.source || "Manual required", true);
    };
    return button;
  });
  el("fixtureCatalog").replaceChildren(...catalogButtons);
  if (catalogButtons.length) catalogButtons[0].click();
} catch (error) {
  el("importStatus").textContent = error.message;
}
