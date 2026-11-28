import { emit } from "./state.js";
const el = (id) => document.getElementById(id);
const shows = el("maestroShow");
const tracks = el("lexiconTrack");
const lexiconPanel = el("lexiconTools");
let showBusy = false;
let lexiconBusy = false;
let lexiconConnected = false;

async function api(path, data) {
  const options = data === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Lightstage-Action": "1" },
    body: JSON.stringify(data),
  };
  const response = await fetch("/api/" + path, options);
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.error)
    throw Error(result?.error || "Could not connect to the viewer.");
  return result;
}

function sync() {
  shows.disabled = showBusy || shows.options.length === 1;
  el("activateShow").disabled = showBusy || !shows.value;
  el("reloadShows").disabled = showBusy;
  el("showActions").setAttribute("aria-busy", String(showBusy));

  el("pairLexicon").hidden = lexiconConnected;
  el("pairLexicon").disabled = lexiconBusy;
  el("lexiconSearch").hidden = !lexiconConnected;
  el("lexiconAssignment").hidden = !lexiconConnected;
  el("lexiconSearch").setAttribute("aria-busy", String(lexiconBusy));
  for (const control of el("lexiconSearch").querySelectorAll("input, button"))
    control.disabled = lexiconBusy;
  tracks.disabled = lexiconBusy || tracks.options.length === 1;
  el("assignShow").disabled = lexiconBusy || !shows.value || !tracks.value;
  el("assignmentTarget").textContent = !shows.value
    ? "Select a show above."
    : !tracks.value
      ? "Choose a track to assign " + shows.selectedOptions[0].text + "."
      : "Save " + shows.selectedOptions[0].text + " for this track.";
}

async function run(scope, action, pending) {
  const showAction = scope === "show";
  if (showAction ? showBusy : lexiconBusy) return;
  if (showAction) showBusy = true;
  else lexiconBusy = true;
  const message = el(showAction ? "showMessage" : "lexiconMessage");
  message.dataset.state = "pending";
  message.textContent = pending;
  sync();
  try {
    message.textContent = (await action()) || "";
    message.dataset.state = "success";
  } catch (error) {
    message.textContent = error.message;
    message.dataset.state = "error";
  } finally {
    if (showAction) showBusy = false;
    else lexiconBusy = false;
    sync();
  }
}

function options(select, entries, label, placeholder, active = "") {
  select.replaceChildren(
    new Option(placeholder, ""),
    ...entries.map((entry) => new Option(label(entry), String(entry.id))),
  );
  if (entries.some((entry) => String(entry.id) === active)) select.value = active;
}

const trackLabel = (track) =>
  [track.artist, track.title || "Untitled", track.albumTitle, track.location?.split("/").pop()]
    .filter(Boolean)
    .join(" · ");

function setTracks(entries, active = "") {
  options(tracks, entries, trackLabel, "Choose a track", active);
  sync();
}

function showActive(name) {
  el("activeShowName").textContent = name || "";
  el("activeShow").hidden = !name;
}

async function loadShows() {
  const previous = shows.value;
  const result = await api("shows");
  const label = (show) =>
    result.shows.filter((entry) => entry.name === show.name).length > 1
      ? show.name + " (" + show.id.slice(-8) + ")"
      : show.name;
  const selected = result.shows.some((show) => show.id === previous)
    ? previous
    : result.selected;
  options(shows, result.shows, label, "Choose a show", selected);
  showActive(result.shows.find((show) => show.id === result.selected)?.name);
  if (!result.shows.length) return "No saved shows on Maestro.";
}

function setConnection(connected) {
  lexiconConnected = connected;
  el("lexiconState").textContent = connected
    ? "Lexicon connected"
    : "Connect Lexicon to search and tag tracks.";
}
lexiconPanel.ontoggle = () => {
  if (!lexiconPanel.open || lexiconConnected) return;
  run("lexicon", async () => {
    const state = await api("lexicon-status");
    setConnection(state.connected);
  }, "Checking Lexicon…");
};

el("reloadShows").onclick = () => run("show", loadShows, "Refreshing shows…");
shows.onchange = tracks.onchange = sync;
el("activateShow").onclick = () => run("show", async () => {
  const result = await api("activate", { showId: shows.value });
  showActive(result.name);
  emit("show-loaded", result);
  const live = el("live");
  if (live.getAttribute("aria-pressed") !== "true") live.click();
  return result.playing
    ? "Playing " + result.name
    : "Loaded " + result.name + ". This show has no cues yet.";
}, "Loading show…");
el("pairLexicon").onclick = () => run("lexicon", async () => {
  await api("pair", {});
  setConnection(true);
}, "Approve Lightstage Viewer in Lexicon when prompted.");
el("trackQuery").oninput = () => setTracks([]);
el("lexiconSearch").onsubmit = (event) => {
  event.preventDefault();
  run("lexicon", async () => {
    const q = el("trackQuery").value.trim();
    if (!q) return "Enter a track title.";
    const matches = await api("tracks?q=" + encodeURIComponent(q));
    setTracks(matches);
    if (!matches.length) return "No tracks found.";
  }, "Searching Lexicon…");
};
el("useSelectedTrack").onclick = () => run("lexicon", async () => {
  setTracks([]);
  const selected = await api("selected-track");
  setTracks([selected], String(selected.id));
}, "Reading Lexicon selection…");
el("assignShow").onclick = () => run("lexicon", async () => {
  const name = shows.selectedOptions[0].text;
  const result = await api("assign", { showId: shows.value, trackId: Number(tracks.value) });
  return "Assigned " + name + " to " + (result.track.title || "the selected track") + ". Sync the track to Engine DJ.";
}, "Saving assignment…");

options(shows, [], () => "", "Choose a show");
setTracks([]);
run("show", loadShows, "Loading shows…");
