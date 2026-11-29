import { addSuggestions, designSections, exportDesign, importDesign, suggestSections } from "./track-design.js";

const el = (id) => document.getElementById(id);

export function createTrackDesign({ context, apply, audition, endAudition, timeText }) {
  const dialog = el("designDialog"), style = el("designStyle"), list = el("designRows");
  const accept = el("applyDesign"), status = el("designMessage"), input = el("designFile");
  let draft = null, generation = 0;

  function reset() {
    generation++;
    endAudition();
    draft = null;
    list.replaceChildren();
    status.textContent = "";
    accept.hidden = true;
  }
  function refresh() {
    const track = context();
    el("openDesign").disabled = !track.ready;
    el("suggestDesign").disabled = !track.analysis;
    style.options[2].text = "Cues from " + (track.showName || "selected show");
  }
  function close() {
    reset();
    if (dialog.open) dialog.close();
  }
  function review(track, rows, imported = null) {
    draft = { key: track.key, rows, imported, previous: JSON.stringify(track.plan) };
    const preview = imported || addSuggestions(track.plan, rows);
    for (const row of rows) {
      const li = document.createElement("li"), title = document.createElement("strong");
      const detail = document.createElement("small"), hear = document.createElement("button");
      li.dataset.section = row.section;
      title.textContent = timeText(row.at / 1000) + " · " + row.section;
      detail.textContent = row.cue.name + (row.reason ? " · " + row.reason : "");
      hear.type = "button"; hear.textContent = "Audition";
      hear.setAttribute("aria-label", "Audition " + title.textContent);
      hear.onclick = () => audition(preview, row.at / 1000);
      li.append(title, detail, hear);
      list.append(li);
    }
    if (imported) {
      status.textContent = track.plan.markers.length
        ? "Importing replaces the " + track.plan.markers.length + " markers on this recording. Audition the design first."
        : "This design matches the recording. Audition a section before importing.";
      accept.textContent = track.plan.markers.length ? "Replace timeline" : "Import timeline";
      accept.hidden = false;
    } else {
      status.textContent = rows.length ? "Audition the proposed cues. Existing markers are kept." : "No new section changes found. You can place markers on the waveform.";
      accept.textContent = "Add " + rows.length + (rows.length === 1 ? " marker" : " markers");
      accept.hidden = !rows.length;
    }
  }
  el("openDesign").onclick = () => {
    reset(); refresh();
    el("designTrack").textContent = context().name;
    dialog.showModal();
  };
  el("closeDesign").onclick = close;
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
  style.onchange = reset;
  el("suggestDesign").onclick = () => {
    reset();
    const track = context();
    try {
      const sections = suggestSections(track.analysis, track.duration, track.plan.bpm, track.plan.downbeat);
      const occupied = new Set(track.plan.markers.map((m) => m.at));
      const rows = designSections(sections, style.value, track.cues).filter((row) => !occupied.has(row.at));
      review(track, rows);
    } catch (error) { status.textContent = error.message; }
  };
  el("exportDesign").onclick = () => {
    const track = context();
    const data = exportDesign(track.key, track.name, track.duration, track.plan);
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = track.name.replace(/\.[^.]+$/, "") + ".lightstage.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  el("importDesign").onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    reset();
    const track = context(), request = generation;
    try {
      if (file.size > 4 * 1024 * 1024) throw Error("Choose a track design under 4 MB.");
      const json = await file.text();
      if (request !== generation || track.key !== context().key || !dialog.open) return;
      const plan = importDesign(json, track.key, track.duration);
      review(track, plan.markers.map((m) => ({ ...m, cue: plan.cues[m.cue] })), plan);
    } catch (error) { if (request === generation) status.textContent = error.message; }
  };
  accept.onclick = () => {
    if (!draft || context().key !== draft.key) return;
    if (draft.imported && draft.previous !== JSON.stringify(context().plan)) {
      reset(); status.textContent = "This timeline changed while you reviewed it. Open the design again."; return;
    }
    const { imported, rows, previous } = draft;
    const ok = apply((base) => {
      if (imported && previous !== JSON.stringify(base)) throw Error("This timeline changed. Open the design again.");
      return imported || addSuggestions(base, rows);
    });
    if (ok) close();
    else status.textContent = el("rehearsalMessage").textContent;
  };
  return { refresh, close };
}
