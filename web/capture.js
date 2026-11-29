import { api } from "./state.js";

export async function patchDigest(rig) {
  const fixtures = rig.fixtures.map((f) => [f.maestroId || f.name, f.output, f.universe, f.address, f.channels]);
  fixtures.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), "en"));
  const shape = JSON.stringify([rig.source?.id || rig.source?.name || rig.name, fixtures]);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(shape));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function decodeCapture(data, patch) {
  if (data?.format !== "lightstage-artnet" || data.version !== 1 || data.patch !== patch)
    throw Error("This capture requires the Stage and DMX patch it was recorded with.");
  if (!Number.isInteger(data.universe) || data.universe < 0 || data.universe > 32767 ||
      !Number.isInteger(data.durationMs) || data.durationMs < 0 || data.durationMs > 600000 ||
      !Array.isArray(data.frames) || !data.frames.length || data.frames.length > 30000) throw Error("Invalid capture.");
  let last = -3000;
  return data.frames.map((row) => {
    if (!Array.isArray(row) || row.length !== 3) throw Error("Invalid frame.");
    const [at, sequence, encoded] = row;
    if (!Number.isInteger(at) || at < last || at > data.durationMs || !Number.isInteger(sequence) || sequence < 0 || sequence > 255 ||
        typeof encoded !== "string" || encoded.length > 684) throw Error("Invalid frame.");
    const bytes = atob(encoded);
    if (bytes.length < 2 || bytes.length > 512 || bytes.length % 2) throw Error("Invalid DMX channel count.");
    last = at;
    return { at, slots: Uint8Array.from(bytes, (c) => c.charCodeAt(0)) };
  });
}

export function replayFrame(frames, ms) {
  let left = 0, right = frames.length;
  while (left < right) { const mid = (left + right) >> 1; if (frames[mid].at <= ms) left = mid + 1; else right = mid; }
  const last = frames[left - 1];
  return last && ms - last.at <= 3000 ? last.slots : null;
}

const el = (id) => document.getElementById(id);
export function createCapture({ getRig, getMode, getStream, setMode }) {
  let status = {}, take = null, frames = [], cursor = 0, since = null, busy = false, acceptedRig = null;
  let check = 0, generation = 0;
  const note = (s) => { el("captureMessage").textContent = s; };
  function controls() {
    const recording = !!status.recording;
    el("recordDmx").disabled = busy || !recording && (getMode() !== "live" || !getStream());
    el("recordDmx").textContent = recording ? "Stop recording" : "Record this stream";
    el("reviewDmx").hidden = el("menuReviewCapture").hidden = !status.id || recording;
    el("reviewDmx").disabled = el("menuReviewCapture").disabled = busy;
    el("captureReplay").hidden = !take || getMode() !== "replay";
    el("playCapture").textContent = since == null ? "Play capture" : "Pause";
    el("captureLamp").hidden = !recording; el("captureFile").disabled = el("menuOpenCapture").disabled = busy || recording;
  }
  function time(ms = performance.now()) {
    if (since == null) return cursor;
    const t = Math.min(take.durationMs, cursor + ms - since);
    if (t >= take.durationMs) { since = null; cursor = t; controls(); }
    return t;
  }
  function pause() { if (since != null) cursor = time(); since = null; controls(); }
  async function run(fn) {
    if (busy) return;
    generation++; busy = true; controls();
    try { await fn(); } catch (err) { note(err.message); }
    finally { busy = false; controls(); }
  }
  async function load(data) {
    const rig = getRig(), hash = await patchDigest(rig);
    const read = decodeCapture(data, hash);
    if (rig !== getRig()) throw Error("The Stage changed. Reopen this capture.");
    take = data; frames = read; cursor = 0; since = null; acceptedRig = rig;
    el("captureSeek").max = take.durationMs;
    setMode("replay"); controls(); note(frames.length + " received frames · " + (take.durationMs / 1000).toFixed(1) + " s");
  }
  async function checkRig() {
    const version = ++check, rig = getRig();
    acceptedRig = null;
    if (!rig || (!take && !status.recording)) return;
    const hash = await patchDigest(rig);
    if (version !== check || getRig() !== rig) return;
    if (take && take.patch === hash) acceptedRig = rig;
    else if (getMode() === "replay") { pause(); note("Replay paused because the Stage patch changed."); }
    if (status.recording && status.patch !== hash)
      await run(async () => { status = await api("capture-stop", { id: status.id }); note("Recording stopped because the Stage patch changed."); });
  }
  el("recordDmx").onclick = () => run(async () => {
    if (status.recording) {
      status = await api("capture-stop", { id: status.id }); note("Capture ready. Choose Review capture to play it back.");
    } else {
      const rig = getRig(), patch = await patchDigest(rig);
      if (rig !== getRig() || getMode() !== "live") return;
      status = await api("capture-start", { stream: getStream(), patch }); note("Recording " + status.stream);
    }
  });
  el("reviewDmx").onclick = () => run(async () => load(await api("capture?id=" + encodeURIComponent(status.id))));
  el("captureFile").onchange = (e) => {
    const f = e.target.files[0]; e.target.value = "";
    if (f) run(async () => { if (f.size > 28 * 1024 * 1024) throw Error("Choose a capture under 28 MB."); await load(JSON.parse(await f.text())); });
  };
  el("playCapture").onclick = () => {
    if (since != null) pause();
    else if (acceptedRig === getRig()) { if (cursor >= take.durationMs) cursor = 0; since = performance.now(); controls(); }
  };
  el("captureSeek").oninput = () => { cursor = el("captureSeek").valueAsNumber; if (since != null) since = performance.now(); };
  el("saveCapture").onclick = () => {
    if (!take) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(take)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = "Art-Net-U" + take.universe + ".lightstage-capture.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  async function sync() {
    if (busy) return; const request = generation;
    try { const s = await api("capture-status"); if (!busy && request === generation) { status = s; controls(); } } catch { /* Receiver offline. */ }
  }
  el("captureTools").addEventListener("toggle", () => { if (el("captureTools").open) sync(); });
  setInterval(() => { if (status.recording && !document.hidden) sync(); }, 2000); sync();
  return { controls, pause, checkRig, frame(ms) {
    if (!take || acceptedRig !== getRig()) return null;
    const t = Math.max(0, time(ms)), slots = replayFrame(frames, t);
    el("captureSeek").value = t;
    const label = (t / 1000).toFixed(1) + " / " + (take.durationMs / 1000).toFixed(1) + " s" + (slots ? "" : " · Signal gap");
    if (el("captureTime").textContent !== label) el("captureTime").textContent = label;
    return { time: t, slots, universe: take.universe };
  }};
}
