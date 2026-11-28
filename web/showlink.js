const el = (id) => document.getElementById(id);
const panel = el("showTools");
const shows = el("maestroShow");
const tracks = el("lexiconTrack");
const status = el("showMessage");
const activeShow = el("activeShowName");
let busy = false;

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
  shows.disabled = tracks.disabled = busy;
  el("activateShow").disabled = busy || !shows.value;
  el("assignShow").disabled = busy || !shows.value || !tracks.value;
  for (const button of panel.querySelectorAll("button:not(#activateShow, #assignShow)"))
    button.disabled = busy;
}

async function run(action, message = "Working…") {
  if (busy) return;
  busy = true;
  sync();
  status.textContent = message;
  try {
    status.textContent = (await action()) || "";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    busy = false;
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

async function loadShows() {
  const previous = shows.value;
  const result = await api("shows");
  const label = (show) =>
    result.shows.filter((entry) => entry.name === show.name).length > 1
      ? show.name + " (" + show.id.slice(-8) + ")"
      : show.name;
  options(shows, result.shows, label, "Choose a show", previous || result.selected);
  const current = result.shows.find((show) => show.id === result.selected);
  if (current) showActive(current.name);
  if (!result.shows.length) return "No saved shows on Maestro.";
}

function showActive(name) {
  activeShow.textContent = "Loaded · " + name;
  activeShow.hidden = false;
}

el("reloadShows").onclick = () => run(loadShows);
shows.onchange = tracks.onchange = sync;
el("activateShow").onclick = () => run(async () => {
  const result = await api("activate", { showId: shows.value });
  showActive(result.name);
  const live = el("live");
  if (live.getAttribute("aria-pressed") !== "true") live.click();
  return result.playing
    ? "Playing on Maestro: " + result.name
    : result.name + " loaded. This show has no cues yet.";
});
el("pairLexicon").onclick = () => run(async () => {
  await api("pair", {});
  return "Lexicon connected.";
}, "Approve Lightstage Viewer in Lexicon when prompted.");
el("lexiconSearch").onsubmit = (event) => {
  event.preventDefault();
  run(async () => {
    options(tracks, [], trackLabel, "Choose a track");
    const q = el("trackQuery").value.trim();
    if (!q) return "Enter a track title.";
    const matches = await api("tracks?q=" + encodeURIComponent(q));
    options(tracks, matches, trackLabel, "Choose a track");
    if (!matches.length) return "No tracks found.";
  });
};
el("useSelectedTrack").onclick = () => run(async () => {
  options(tracks, [], trackLabel, "Choose a track");
  const selected = await api("selected-track");
  options(tracks, [selected], trackLabel, "Choose a track", String(selected.id));
});
el("assignShow").onclick = () => run(async () => {
  const result = await api("assign", { showId: shows.value, trackId: Number(tracks.value) });
  return "Saved for " + result.track.title + ". Sync the track to Engine DJ.";
});

options(shows, [], () => "", "Choose a show");
options(tracks, [], trackLabel, "Choose a track");
sync();
run(loadShows);
