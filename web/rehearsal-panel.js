import { bpmAt, matchesRecording, readPreparation } from "./dj-grid.js";
import { api, shared } from "./state.js";
import { createTrackDesign } from "./track-design-panel.js";
import { importDesign } from "./track-design.js";
import { beatPosition, gridTicks, snapTime, transitionLoop, waveWindow } from "./beatgrid.js";
import { analyseAudio, audioKey, emptyPlan, readPlan, rehearsalCues, rehearsalMoment, studioCues, withMarker, withoutMarker } from "./rehearsal.js";

const el = (id) => document.getElementById(id);
const timeText = (seconds) => {
  const tenths = Math.floor(Math.max(0, seconds || 0) * 10);
  return Math.floor(tenths / 600) + ":" + String(Math.floor(tenths / 10) % 60).padStart(2, "0") + "." + (tenths % 10);
};

export function createRehearsal(player) {
  const panel = el("rehearsalPanel"), show = el("rehearsalShow"), cue = el("rehearsalCue");
  const section = el("markerSection"), rail = el("markerRail"), seek = el("waveSeek");
  const bpm = el("trackBpm"), markerButtons = new Map();
  const library = new Map([["studio", studioCues]]);
  const available = new Map(), fetching = new Set();
  let active = false, file = null, openedFile = null, key = "", plan = emptyPlan(), analysis = null;
  let selected = null, current = null, lastTime = -1, preferredShow = "", listRequest = 0;
  let canSave = true;
  let auditionPlan = null, resume = null;
  let windowRange = null, loop = null, gridOn = true, snap = false;
  const grid = () => plan.manualGrid ? null : plan.lexicon?.grid;
  const tempo = () => grid()?.length ? bpmAt(grid(),player.currentTime || 0) : (auditionPlan || plan).bpm ?? analysis?.grid?.bpm;
  const origin = () => grid()?.[0]?.at ?? (auditionPlan || plan).downbeat ?? analysis?.grid?.offset ?? 0;
  const padLabel = slot => slot < 26 ? String.fromCharCode(65+slot) : String(slot+1);
  function renderPads() {
    const prep = plan.lexicon, pads = el("djPads");
    pads.replaceChildren();
    el("djGridSource").textContent = prep
      ? (grid()?.length ? "Lexicon grid" : "Local grid") + " · " + prep.hotCues.length + " hot cues" + (prep.incoming ? " · Incoming" : "")
      : "";
    el("readLexicon").textContent = prep ? "Refresh from Lexicon" : "Use Lexicon grid & hot cues";
    for (const c of prep?.hotCues || []) {
      const button = document.createElement("button");
      button.textContent = padLabel(c.slot) + (c.name ? " · " + c.name : "");
      button.title = "Jump to hot cue " + padLabel(c.slot) + " at " + timeText(c.at);
      if (c.color) button.style.setProperty("--pad-color",c.color);
      button.onclick = () => {
        clearLoop(); player.currentTime = Math.min(duration(),c.at);
        selected = null; renderMarkers(); frame();
      };
      pads.append(button);
    }
  }
  let readingFor = null;
  el("readLexicon").onclick = () => readLexicon(plan.lexicon?.id);
  // A track opened from a Lexicon playlist reads its grid and hot cues by ID as soon as the audio is ready.
  function useLexicon(id, tries = 0) {
    if (!ready()) {
      if (tries < 100) setTimeout(() => useLexicon(id, tries + 1), 100);
      return;
    }
    readLexicon(id);
  }
  async function readLexicon(id) {
    if (!ready() || readingFor === file) return;
    const currentFile = file;
    readingFor = currentFile; controls();
    try {
      const raw = await api("lexicon-preparation" + (id ? "?id=" + id : ""));
      if (file !== currentFile) return;
      const prep = readPreparation(raw,duration());
      if (!matchesRecording(prep,file,duration())) throw Error("Select the same mix in Lexicon. Its filename, size and duration must match the open recording.");
      if (change(base => ({...base,lexicon:prep,manualGrid:false})))
        message("Loaded the beatgrid and " + prep.hotCues.length + " hot cues from Lexicon.");
    } catch (error) { if (file === currentFile) message(error.message); }
    finally { if (readingFor === currentFile) readingFor=null; controls(); }
  }

  const message = (text) => { el("rehearsalMessage").textContent = text; };
  const duration = () => Number.isFinite(player.duration) ? player.duration : 0;
  const ready = () => Boolean(key && player.readyState >= 1 && duration() > 0);
  const localCues = () => Object.values(plan.cues);
  function choices() {
    const choices = new Map(localCues().filter((c) => c.showId === show.value).map((c) => [c.id, c]));
    for (const c of library.get(show.value) || []) choices.set(c.id, c);
    return choices;
  }

  const designer = createTrackDesign({
    timeText,
    context: () => ({ key, name: file?.name, ready: ready(), plan, analysis, duration: duration(),
      showName: show.selectedOptions[0]?.text, cues: [...choices().values()] }),
    apply: (edit) => {
      if (!change(edit)) return false;
      selected = null;
      preferredShow = plan.cues[plan.markers[0]?.cue]?.showId || show.value;
      renderShows(preferredShow); renderMarkers(); readShow(show.value);
      return true;
    },
    audition: (preview, seconds) => {
      resume ??= { seconds: player.currentTime, paused: player.paused, src: player.src };
      auditionPlan = preview; current = undefined;
      player.currentTime = seconds;
      frame();
      player.play().catch(() => message("Audio playback is unavailable."));
    },
    endAudition: () => {
      if (!resume) return;
      if (active && resume.src === player.src) {
        if (resume.paused) player.pause();
        if (duration()) player.currentTime = resume.seconds;
        if (!resume.paused) player.play().catch(() => {});
      }
      resume = auditionPlan = null; current = undefined;
      frame();
    },
  });

  function controls() {
    const ok = ready();
    el("readLexicon").disabled = !ok || readingFor === file;
    el("rehearsalPlay").disabled = !file;
    el("rehearsalPlay").textContent = player.paused ? "Play" : "Pause";
    seek.disabled = !duration();
    el("addMarker").disabled = !ok || !cue.value;
    el("updateMarker").disabled = !ok || !cue.value;
    el("editMarkerActions").hidden = !selected;
    el("alignBeat").disabled = bpm.disabled = !ok;
    el("rehearsalTrack").textContent = file?.name || "Choose a track";
    const edit = plan.markers.find((m) => m.id === selected);
    el("editingMarkerLabel").textContent = edit ? "Editing " + timeText(edit.at / 1000) + " · " + edit.section : "";
    el("previousMarker").disabled = el("nextMarker").disabled = el("loopTransition").disabled = !plan.markers.length;
    el("snapBeat").disabled = !tempo();
    designer.refresh();
  }

  function renderCues(prefer = cue.value) {
    cue.replaceChildren(...Array.from(choices(), ([id, c]) => new Option(c.name, id)));
    if (Array.from(cue.options).some((o) => o.value === prefer)) cue.value = prefer;
    if (!cue.options.length) cue.append(new Option(fetching.has(show.value) ? "Reading cues…" : "No cues available", ""));
    cue.disabled = !cue.value;
    controls();
  }

  function renderShows(prefer = show.value) {
    const entries = new Map([["studio", "Studio cues"]]);
    for (const c of localCues()) entries.set(c.showId, c.showName);
    for (const [id, name] of available) entries.set(id, name);
    show.replaceChildren(...Array.from(entries, ([id, name]) => new Option(name, id)));
    show.value = entries.has(prefer) ? prefer : "studio";
    renderCues();
  }

  function acceptShow(data) {
    if (!data?.show?.id || !Array.isArray(data.show.cues)) return;
    available.set(data.show.id, data.show.name);
    library.set(data.show.id, rehearsalCues(data));
    if (active) renderShows();
  }
  shared.events.addEventListener("playing-show", (e) => acceptShow(e.detail));
  shared.events.addEventListener("show-saved", (e) => acceptShow(e.detail));

  async function readShow(id) {
    if (!id || id === "studio" || library.has(id) || !available.has(id) || fetching.has(id)) return;
    fetching.add(id);
    renderCues();
    try {
      acceptShow(await api("show?id=" + encodeURIComponent(id)));
    } catch (error) {
      if (active && show.value === id) message("Could not read this show. " + error.message);
    } finally {
      fetching.delete(id);
      if (active && show.value === id) renderCues();
    }
  }

  async function readShows() {
    const request = ++listRequest;
    if (shared.playingShow) acceptShow(shared.playingShow);
    try {
      const list = await api("shows");
      if (!active || listRequest !== request) return;
      for (const s of list.shows || []) available.set(s.id, s.name);
      renderShows(preferredShow || list.selected || show.value);
      await readShow(show.value);
    } catch {
      // Studio cues and cue snapshots saved with the track remain available offline.
    }
  }

  function drawWave() {
    const canvas = el("waveform"), box = canvas.getBoundingClientRect();
    if (!active || !box.width || !box.height) return;
    const ratio = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(box.width * ratio);
    canvas.height = Math.round(box.height * ratio);
    const ctx = canvas.getContext("2d");
    ctx.scale(ratio, ratio);
    const d = duration(), win = windowRange || { start: 0, end: d };
    const mid = (box.height + 12) / 2;
    ctx.fillStyle = "#34414e";
    ctx.fillRect(0, mid, box.width, 1);
    const peaks = analysis?.peaks;
    if (!peaks?.length || !d) return;
    ctx.fillStyle = "#99c3bd";
    const bars = Math.max(1, Math.floor(box.width / 3));
    for (let i = 0; i < bars; i++) {
      const start = win.start / d * peaks.length, bins = (win.end - win.start) / d * peaks.length;
      const from = Math.floor(start + i * bins / bars), to = Math.min(peaks.length, Math.ceil(start + (i + 1) * bins / bars));
      let peak = 0;
      for (let j = from; j < to; j++) peak = Math.max(peak, peaks[j]);
      const h = Math.max(1, peak * (box.height - mid - 2));
      ctx.fillRect(i * box.width / bars, mid - h, 2, 2 * h);
    }
    if (gridOn) {
      ctx.font = "11px monospace";
      for (const tick of gridTicks(win.start, win.end, tempo(), origin(), box.width, grid())) {
        ctx.fillStyle = tick.bar ? "#b9cba3" : "rgba(171,194,212,0.58)";
        ctx.fillRect(Math.round(tick.x), 14, tick.bar ? 2 : 1, box.height - 14);
        if (tick.label) { ctx.fillStyle = tick.bar ? "#d5f3a0" : "#bed0db"; ctx.fillText(tick.label, tick.x + 4, 11); }
      }
    }
  }

  function drawPins() {
    const pins = el("wavePins");
    pins.replaceChildren();
    if (!windowRange || windowRange.end <= windowRange.start) return;
    for (const c of plan.lexicon?.hotCues || []) {
      if (c.at < windowRange.start || c.at > windowRange.end) continue;
      const pin = document.createElement("i"); pin.className = "djPin"; pin.textContent = padLabel(c.slot);
      pin.style.left = (c.at-windowRange.start)*100/(windowRange.end-windowRange.start) + "%";
      if (c.color) pin.style.setProperty("--pad-color",c.color);
      pins.append(pin);
    }
    for (const m of (auditionPlan || plan).markers) {
      const t = m.at / 1000;
      if (t < windowRange.start || t > windowRange.end) continue;
      const pin = document.createElement("i"); pin.dataset.section = m.section;
      pin.style.left = (t - windowRange.start) * 100 / (windowRange.end - windowRange.start) + "%";
      pins.append(pin);
    }
  }

  function tempoFields() {
    bpm.value = tempo() ?? "";
    bpm.title = plan.bpm != null ? "Track tempo" : analysis?.grid ? "Estimated from this recording" : "Enter the track tempo";
    if (grid()?.length) bpm.title = "Imported from Lexicon. Edit to use a manual grid.";
    el("alignBeat").title = grid()?.length ? "Lexicon beat 1 at " + grid()[0].at.toFixed(3) + " s" : plan.downbeat == null ? "Align the beat grid to the playhead" : "Beat 1 at " + timeText(plan.downbeat);
    windowRange = null;
    el("snapBeat").disabled = !tempo();
  }

  function renderMarkers() {
    current = undefined;
    renderPads();
    markerButtons.clear();
    rail.replaceChildren();
    for (const m of plan.markers) {
      const c = plan.cues[m.cue];
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = timeText(m.at / 1000) + " · " + m.section + " · " + c.name;
      button.title = "Seek to marker and edit its cue";
      button.setAttribute("aria-pressed", String(m.id === selected));
      button.dataset.section = m.section;
      button.onclick = () => selectMarker(m);
      rail.append(button);
      markerButtons.set(m.id, button);
    }
    drawPins();
    rail.hidden = !plan.markers.length;
    controls();
  }

  function selectMarker(m) {
    clearLoop();
    const c = plan.cues[m.cue];
    selected = m.id;
    section.value = m.section;
    renderShows(c.showId);
    preferredShow = c.showId;
    renderCues(c.id);
    readShow(c.showId);
    if (duration()) player.currentTime = Math.min(m.at / 1000, duration());
    renderMarkers();
    markerButtons.get(selected)?.focus({ preventScroll: true });
    markerButtons.get(selected)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    frame();
  }

  function restoreSaved() {
    let exists = false;
    try { const saved = localStorage.getItem(key); plan = readPlan(saved); exists = saved != null; }
    catch (error) {
      canSave = false;
      message(error.message + " Edits will last for this session.");
    }
    if (!plan.markers.some((m) => m.id === selected)) selected = null;
    return exists;
  }

  // Read the latest plan before each edit so another tab's newly added markers survive.
  function change(edit) {
    if (!ready()) return;
    try {
      const base = canSave ? readPlan(localStorage.getItem(key)) : plan;
      plan = edit(base);
    } catch (error) { message(error.message); return; }
    if (canSave) {
      try { localStorage.setItem(key, JSON.stringify(plan)); message("Saved on this computer."); }
      catch { canSave = false; message("Browser storage is full or unavailable. Edits will last for this session."); }
    }
    renderMarkers();
    tempoFields();
    frame();
    return true;
  }

  function editMarker(replace, move = false) {
    const chosen = choices().get(cue.value);
    change((base) => {
      const old = replace && base.markers.find((m) => m.id === selected);
      if (replace && !old) throw Error("This marker has been removed.");
      const id = replace ? old.id : crypto.randomUUID();
      const t = snap ? snapTime(player.currentTime, tempo(), origin(), duration(), grid()) : player.currentTime;
      const at = replace && !move ? old.at : Math.round(t * 1000);
      const next = move ? withMarker(base, id, at, old.section, base.cues[old.cue])
        : withMarker(base, id, at, section.value, chosen);
      selected = id;
      return next;
    });
  }

  let pairedDesign = null, initialFocus = null;
  async function openAudio(toOpen) {
    if (!toOpen || openedFile === toOpen) return;
    openedFile = toOpen;
    const loading = el("waveState");
    loading.textContent = "Reading waveform…";
    try {
      const bytes = await toOpen.arrayBuffer();
      if (file !== toOpen) return;
      const id = await audioKey(bytes);
      if (file !== toOpen) return;
      key = id;
      const exists = restoreSaved();
      preferredShow = plan.cues[plan.markers[0]?.cue]?.showId || preferredShow;
      renderShows(preferredShow || show.value);
      readShow(show.value);
      renderMarkers();
      tempoFields();
      const context = new OfflineAudioContext(1, 1, 12000);
      const decoded = await context.decodeAudioData(bytes);
      if (file !== toOpen) return;
      if (pairedDesign) {
        try {
          const imported = importDesign(pairedDesign, key, decoded.duration);
          if (exists || plan.markers.length) {
            // Overlay only preparation on an established timeline. Upgrade untouched factory markers
            // when the original estimated grid was a few milliseconds away from the library grid.
            if (imported.lexicon && !plan.lexicon) {
              const proposed = new Map(imported.markers.map(m => [m.id,m]));
              const markers = plan.markers.map(m => {
                const other=proposed.get(m.id);
                if (!other || m.section!==other.section || m.cue!==other.cue || !plan.bpm || plan.downbeat==null ||
                    !(Math.abs(m.at-other.at)>0 && Math.abs(m.at-other.at)<=10)) return m;
                const oldBeat=(m.at/1000-plan.downbeat)*plan.bpm/60;
                const onOldGrid=Math.abs(oldBeat-Math.round(oldBeat))*60000/plan.bpm <= .51;
                return onOldGrid && !plan.markers.some(p=>p!==m && p.at===other.at) ? {...m,at:other.at} : m;
              });
              plan={...plan, markers, lexicon:imported.lexicon};
              if (canSave) { try { localStorage.setItem(key,JSON.stringify(plan)); } catch { canSave=false; } }
              renderMarkers();
            }
            message("Opened your saved timeline. Use Import design to replace it.");
          }
          else {
            plan = imported;
            if (canSave) { try { localStorage.setItem(key, JSON.stringify(plan)); } catch { canSave = false; } }
            preferredShow = plan.cues[plan.markers[0]?.cue]?.showId || show.value;
            renderShows(preferredShow); renderMarkers(); readShow(show.value);
            message(canSave ? "Opened the matching track design." : "Opened the design for this session.");
          }
        } catch (error) { message(error.message); }
      }
      analysis = analyseAudio(decoded);
      if (initialFocus && Number.isFinite(initialFocus.at)) {
        const t = Math.max(0, Math.min(decoded.duration, initialFocus.at));
        el("waveZoom").value = [2, 8].includes(initialFocus.bars) ? String(initialFocus.bars) : "0";
        player.currentTime = t;
        const m = plan.markers.find((m) => Math.abs(m.at - t * 1000) < 2);
        if (m) selectMarker(m);
        initialFocus = null;
      }
      loading.textContent = "";
      tempoFields();
      drawWave();
      designer.refresh();
    } catch {
      if (file === toOpen) loading.textContent = key
        ? "Waveform unavailable. You can still seek and place markers."
        : "Could not read this audio file. Choose the file again.";
    }
  }

  function setFile(next, design = null, focus = null) {
    designer.close();
    clearLoop(); windowRange = null;
    file = next;
    pairedDesign = design;
    initialFocus = focus;
    openedFile = null;
    analysis = selected = current = null;
    key = ""; canSave = true; lastTime = -1;
    plan = emptyPlan();
    message("");
    el("waveState").textContent = "";
    renderShows(preferredShow || show.value);
    renderMarkers();
    tempoFields();
    drawWave();
    if (active) openAudio(file);
  }

  function setActive(value) {
    if (active === value) return;
    active = value;
    panel.hidden = !active;
    if (!active) { listRequest++; clearLoop(); designer.close(); return; }
    renderShows(preferredShow || shared.playback?.show?.id);
    readShows();
    openAudio(file);
    tempoFields();
    renderMarkers();
    drawWave();
    frame();
  }

  function frame() {
    if (!active) return null;
    const length = duration();
    if (loop && !auditionPlan && !player.paused && player.currentTime >= loop.end) player.currentTime = loop.start;
    const seconds = player.currentTime || 0;
    const win = waveWindow(seconds, length, tempo(), origin(), Number(el("waveZoom").value), windowRange);
    const changed = win !== windowRange;
    if (changed) {
      windowRange = win; seek.min = win.start; seek.max = win.end; drawWave(); drawPins();
    }
    if (seconds !== lastTime || current === undefined || changed) {
      el("waveCursor").style.left = (win.end > win.start ? 100 * (seconds - win.start) / (win.end - win.start) : 0) + "%";
      seek.value = seconds;
      seek.setAttribute("aria-valuetext", timeText(seconds));
      el("rehearsalTime").textContent = timeText(seconds) + " / " + timeText(length);
      const pos = beatPosition(seconds, tempo(), origin(), grid());
      const text = pos ? (pos.bar < 1 ? "Lead-in" : "Bar " + pos.bar + " · Beat " + pos.beat) : file ? "Set BPM for beatgrid" : "";
      if (el("beatReadout").textContent !== text) el("beatReadout").textContent = text;
      lastTime = seconds;
    }
    const timeline = auditionPlan || plan;
    const moment = rehearsalMoment(timeline, analysis, seconds, length);
    const { marker, cue: snapshot } = moment;
    const here = marker && Math.abs(marker.at - seconds * 1000) <= 1;
    const primary = el("addMarker"), action = here ? selected === marker.id ? "Update this marker" : "Edit this marker" : "Add at playhead";
    if (primary.textContent !== action) primary.textContent = action;
    el("updateMarker").hidden = here && selected === marker.id;
    if (marker !== current) {
      markerButtons.get(current?.id)?.removeAttribute("aria-current");
      markerButtons.get(marker?.id)?.setAttribute("aria-current", "time");
      current = marker;
      el("showCoverage").disabled = !marker;
      el("rehearsalNow").disabled = !marker || !!auditionPlan;
      el("rehearsalNow").textContent = marker ? (auditionPlan ? "Audition · " : "") + marker.section + " · " + snapshot.name
        : timeline.markers.length ? "Before first marker" : file ? "Add the first marker" : "No track loaded";
    }
    return moment;
  }

  show.onchange = () => { preferredShow = show.value; renderCues(); readShow(show.value); };
  function clearLoop() {
    loop = null; el("loopTransition").setAttribute("aria-pressed", "false");
  }
  el("rehearsalNow").onclick = () => { if (current) selectMarker(current); };
  el("previousMarker").onclick = () => {
    const m = plan.markers.findLast((m) => m.at < player.currentTime * 1000 - 50) || plan.markers[0];
    if (m) selectMarker(m);
  };
  el("nextMarker").onclick = () => {
    const m = plan.markers.find((m) => m.at > player.currentTime * 1000 + 1) || plan.markers.at(-1);
    if (m) selectMarker(m);
  };
  el("loopTransition").onclick = () => {
    if (loop) return clearLoop();
    const at = player.currentTime * 1000;
    const marker = plan.markers.reduce((best, m) => !best || Math.abs(m.at - at) < Math.abs(best.at - at) ? m : best, null);
    if (!marker) return;
    loop = transitionLoop(marker.at / 1000, duration(), tempo(), grid());
    el("loopTransition").setAttribute("aria-pressed", "true");
    player.currentTime = loop.start;
    player.play().catch(() => clearLoop());
  };
  el("toggleGrid").onclick = () => { gridOn = !gridOn; el("toggleGrid").setAttribute("aria-pressed", String(gridOn)); drawWave(); };
  el("snapBeat").onclick = () => { snap = !snap; el("snapBeat").setAttribute("aria-pressed", String(snap)); };
  el("waveZoom").onchange = () => { windowRange = null; frame(); };
  cue.onchange = controls;
  el("rehearsalFile").onclick = () => el("rehearsalFiles").click();
  el("rehearsalPlay").onclick = () => {
    if (!player.paused) player.pause();
    else player.play().catch(() => message("This audio file could not be played."));
  };
  el("addMarker").onclick = () => {
    const marker = plan.markers.find((m) => Math.abs(m.at - player.currentTime * 1000) <= 1);
    if (marker && selected !== marker.id) selectMarker(marker);
    else editMarker(!!marker);
  };
  el("updateMarker").onclick = () => editMarker(true);
  el("moveMarker").onclick = () => editMarker(true, true);
  el("deleteMarker").onclick = () => change((base) => {
    const next = withoutMarker(base, selected);
    selected = null;
    return next;
  });
  document.addEventListener("keydown", (event) => {
    if (active && !event.repeat && event.code === "Space" && event.target.closest?.("#markerRail")) {
      event.preventDefault(); el("rehearsalPlay").click(); return;
    }
    if (!active || event.repeat || event.metaKey || event.ctrlKey || event.altKey ||
        event.target.closest?.("input, select, textarea, button, a, summary, dialog, .hudListbox, [contenteditable]")) return;
    if (event.code === "Space") {
      event.preventDefault();
      el("rehearsalPlay").click();
    } else if (event.key.toLowerCase() === "m" && !el("addMarker").disabled) {
      event.preventDefault();
      el("addMarker").click();
    }
  });
  bpm.onchange = () => {
    if (!bpm.reportValidity()) return tempoFields();
    change((base) => ({ ...base, manualGrid: true, bpm: bpm.value ? bpm.valueAsNumber : null, downbeat: origin() }));
  };
  el("alignBeat").onclick = () => change((base) => ({ ...base, manualGrid: true, bpm: tempo(), downbeat: player.currentTime }));
  seek.oninput = () => {
    clearLoop();
    if (duration()) player.currentTime = Math.min(duration(), seek.valueAsNumber);
    frame();
  };
  seek.onkeydown = (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const step = (e.shiftKey ? 0.1 : 1) * (e.key === "ArrowRight" ? 1 : -1);
    player.currentTime = Math.max(0, Math.min(duration(), player.currentTime + step));
    frame();
  };
  for (const type of ["loadedmetadata", "durationchange", "emptied"])
    player.addEventListener(type, () => { windowRange = null; if (active) { renderMarkers(); frame(); } });
  for (const type of ["play", "pause", "ended"]) player.addEventListener(type, controls);
  player.addEventListener("ended", () => {
    if (active && loop && !auditionPlan) { player.currentTime = loop.start; player.play().catch(clearLoop); }
  });
  player.addEventListener("error", () => { if (active) message("This audio file could not be played."); });
  window.addEventListener("storage", (event) => {
    if (key && event.key === key && canSave) {
      restoreSaved(); renderShows(); renderMarkers(); tempoFields(); frame();
    }
  });
  new ResizeObserver(() => {
    drawWave();
    if (active && panel.offsetHeight)
      document.body.style.setProperty("--rehearsal-height", panel.offsetHeight + "px");
  }).observe(panel);
  return { setFile, setActive, frame, message, useLexicon, at: (seconds) => rehearsalMoment(plan, analysis, seconds, duration()) };
}
