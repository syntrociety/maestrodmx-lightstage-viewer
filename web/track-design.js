import { cueKey, emptyPlan, readPlan, withMarker } from "./rehearsal.js";

// Compare sustained changes over several beats. A short fill alone should not become a drop.
export function suggestSections(analysis, duration, bpm = null, downbeat = null) {
  if (!analysis?.dynamics || !(duration > 0)) return [];
  const { energy, bass, treble, interval } = analysis.dynamics;
  const reference = (values) => values.slice().sort()[Math.floor((values.length - 1) * 0.92)] || 0;
  const high = reference(energy), low = reference(bass);
  if (high < 0.0003) return [];
  const tempo = bpm ?? analysis.grid?.bpm;
  const bar = tempo ? 240 / tempo : 2;
  const bassWeight = low > high * 0.08 ? 0.6 : 0;
  const top = treble ? reference(treble) : 0;
  const total = [0], bottom = [0], upper = [0];
  for (let i = 0; i < energy.length; i++) {
    bottom.push(bottom[i] + Math.min(1.5, bass[i] / (low || 1)));
    upper.push(upper[i] + (top > high * 0.025 ? Math.min(1.8, treble[i] / top) : 0));
    total.push(total[i] + (1 - bassWeight) * Math.min(1.5, energy[i] / high) +
      bassWeight * (bottom[i + 1] - bottom[i]));
  }
  const width = Math.max(3, Math.round(2 * bar / interval));
  const mean = (sum, start, end) => (sum[end] - sum[start]) / (end - start);
  const intro = { at: 0, section: "Intro", reason: "Opening look", strength: 0 };
  const candidates = [];
  for (let i = width; i + width <= energy.length; i++) {
    const before = mean(total, i - width, i), after = mean(total, i, i + width);
    const bassGain = mean(bottom, i, i + width) - mean(bottom, i - width, i);
    const gain = after - before;
    if (Math.abs(gain) < 0.22 || (gain > 0 && (after < 0.50 || bassWeight && bassGain < 0.14))) continue;
    const section = gain > 0 ? "Drop" : "Break";
    candidates.push({ i, section, strength: Math.abs(gain),
      reason: gain > 0 ? bassWeight ? "Bass and sustained energy return" : "Sustained energy rises" : "Sustained energy falls" });
  }
  const changes = [];
  for (const c of candidates.sort((a, b) => b.strength - a.strength)) {
    if (changes.length >= 40) break;
    if (changes.every((other) => Math.abs(c.i - other.i) >= width * 2)) changes.push(c);
  }
  changes.sort((a, b) => a.i - b.i);
  for (let k = 1; k < changes.length; k++) {
    const c = changes[k];
    if (c.section === "Drop" && changes[k - 1].section !== "Break" && c.i >= width * 2) {
      const lead = mean(total, c.i - width * 2, c.i - width), after = mean(total, c.i, c.i + width);
      if (after - lead < 0.23) { c.section = "Groove"; c.reason = "Groove returns after a short fill"; }
    }
  }
  const last = changes.at(-1);
  if (last?.section === "Break" && last.i * interval > duration * 0.72 &&
      mean(total, last.i, energy.length) < 0.48) {
    last.section = "Outro"; last.reason = "Energy stays low towards the end";
  }
  // Only add a build when the lead-in measurably grows before the kick returns.
  const builds = [];
  for (let k = 0; k < changes.length; k++) {
    const drop = changes[k];
    if (drop.section !== "Drop") continue;
    const end = drop.i, start = Math.max((changes[k - 1]?.i ?? 0) + width, end - width * 4);
    for (let j = start; j <= end - width * 2; j++) {
      const first = mean(total, j, j + width), final = mean(total, end - width, end);
      const sparkle = mean(upper, end - width, end) - mean(upper, j, j + width);
      const rise = final - first >= 0.10 && mean(total, j + width, end) > first + 0.035;
      if (rise || sparkle > 0.24 && mean(bottom, j, end) < 0.5) {
        builds.push({ i: j, section: "Build-up", reason: rise ? "Energy builds into the return" : "Upper frequencies rise over a restrained bass line", strength: Math.max(sparkle, final - first) });
        break;
      }
    }
  }
  function timestamp(index) {
    const seconds = index * interval;
    if (!tempo) return Math.round(seconds * 1000);
    const step = downbeat != null ? bar : bar / 4;
    const origin = downbeat ?? analysis.grid?.offset ?? 0;
    const snapped = origin + Math.round((seconds - origin) / step) * step;
    return Math.round(1000 * (Math.abs(seconds - snapped) <= Math.min(0.25, step / 2) ? snapped : seconds));
  }
  return [intro, ...changes.concat(builds).sort((a, b) => a.i - b.i).map((c) => ({
    at: timestamp(c.i), section: c.section, reason: c.reason, strength: c.strength,
  }))];
}

const colours = {
  melodic: { cool: ["#162976", "#60429d"], bright: ["#7052dd", "#d4c5ff"], impact: ["#ffad53", "#ffe1ad"] },
  progressive: { cool: ["#164372", "#067f95"], bright: ["#00bec4", "#ff7840"], impact: ["#ff6938", "#fff0d6"] },
};
const names = {
  melodic: ["Indigo entrance", "Suspended violet", "Violet opening", "Wide violet beams", "Amber return", "Indigo tail"],
  progressive: ["Teal pulse", "Still blue", "Chase build", "Cross-floor chase", "Copper downbeat", "Teal exit"],
};
export function sectionLook(style, section, peak = false) {
  if (!Object.hasOwn(colours, style)) throw Error("Choose a lighting style.");
  const slot = { Intro: 0, Break: 1, "Build-up": 2, Groove: 3, Drop: peak ? 4 : 3, Outro: 5 }[section];
  const chase = style === "progressive", drop = section === "Drop", build = section === "Build-up";
  const par = { kind: "par", patternId: build || drop ? (chase ? "Party" : "Dance") : "Still",
    paletteId: drop ? "bright" : "cool", brightness: [0.27, 0.12, 0.75, 0.79, 0.92, 0.20][slot],
    intensity: chase ? 0.95 : 0.55, background: chase ? 0.26 : 0.58 };
  if (build) par.startBrightness = 0.18;
  const head = { kind: "moving", patternId: drop ? "Dance" : "Still", paletteId: peak ? "impact" : "bright",
    brightness: [0.12, 0, 0.23, 0.85, 1, 0.06][slot], motion: drop ? (chase ? 0.91 : 0.78) : 0.05,
    motionSpeed: drop ? (chase ? 0.62 : 0.30) : 0.08, background: 0.82 };
  const flood = { kind: "flood", patternId: "Still", paletteId: peak ? "impact" : "cool",
    brightness: [0.29, 0.37, 0.24, 0.50, 0.57, 0.19][slot] };
  if (peak) { flood.firstBeatAccent = true; par.firstBeatAccent = true; }
  const palettes = Object.fromEntries(Object.entries(colours[style]).map(([id, colors]) => [id, { colors }]));
  const groove = section === "Groove";
  if (groove) { par.patternId = "Dance"; par.brightness = 0.52; head.brightness = 0.29; head.motion = 0.24; }
  return { showId: "design-" + style, showName: chase ? "Progressive house design" : "Melodic techno design",
    id: groove ? "groove" : String(slot), name: groove ? (chase ? "Teal groove" : "Violet groove") : names[style][slot], params: [par, head, flood], palettes };
}

function cueEnergy(cue) {
  if (!cue.params.length) return 0;
  return cue.params.reduce((sum, p) => sum + (!p || p.patternId === "All Black" ? 0 :
    (p.brightness ?? 1) * (0.5 + 0.2 * (p.intensity ?? 0.5) + 0.3 * (p.motion ?? 0))), 0) / cue.params.length;
}

export function designSections(sections, style, showCues = []) {
  const ranked = showCues.slice().sort((a, b) => cueEnergy(a) - cueEnergy(b));
  if (style === "show" && !ranked.length) throw Error("Choose a show with cues in the rehearsal timeline.");
  const drops = sections.filter((s) => s.section === "Drop");
  const peak = drops.reduce((best, s) => !best || s.strength >= best.strength ? s : best, null);
  return sections.map((s) => {
    const level = { Intro: 0.30, Groove: 0.62, Break: 0, "Build-up": 0.53, Drop: s === peak ? 1 : 0.78, Outro: 0.18 }[s.section];
    const cue = style === "show" ? ranked[Math.round((ranked.length - 1) * level)] : sectionLook(style, s.section, s === peak);
    return { ...s, cue };
  });
}

export function addSuggestions(plan, rows) {
  const occupied = new Set(plan.markers.map((m) => m.at));
  for (const row of rows) {
    if (!occupied.has(row.at)) {
      const existing = plan.cues[cueKey(row.cue.showId, row.cue.id)];
      plan = withMarker(plan, crypto.randomUUID(), row.at, row.section, existing || row.cue);
      occupied.add(row.at);
    }
  }
  return plan;
}

import {readPreparation} from "./dj-grid.js";

export function exportDesign(key, name, duration, plan) {
  return { format: "lightstage-track-show", version: 1, recording: {
    name, sha256: key.split("/").at(-1), durationMs: Math.round(1000 * duration),
  }, plan };
}

export function importDesign(json, key, duration) {
  const data = JSON.parse(json);
  if (data?.format !== "lightstage-track-show" || data.version !== 1) throw Error("Choose a Lightstage track design (version 1).");
  if (data.recording?.sha256 !== key.split("/").at(-1)) throw Error("This design belongs to a different recording. Open the original audio file.");
  const limit = Math.round(duration * 1000);
  if (!Number.isSafeInteger(data.recording.durationMs) || Math.abs(data.recording.durationMs - limit) > 1000)
    throw Error("The recording duration does not match this design.");
  if (!data.plan || !Array.isArray(data.plan.markers) || data.plan.markers.length > 4096) throw Error("Invalid marker list.");
  const plan = readPlan(JSON.stringify(data.plan));
  if (plan.markers.some((m) => m.at > limit) || (plan.bpm != null && !(Number.isFinite(plan.bpm) && plan.bpm >= 30 && plan.bpm <= 300)) ||
      (plan.downbeat != null && !(Number.isFinite(plan.downbeat) && plan.downbeat >= 0 && plan.downbeat * 1000 <= limit + 1)))
    throw Error("Check the marker times, tempo and first beat in this design.");
  const cues = {};
  for (const m of plan.markers) {
    if (Object.hasOwn(cues, m.cue)) continue;
    const c = plan.cues[m.cue];
    const label = (v) => typeof v === "string" && v.length > 0 && v.length <= 512;
    const levels = ["brightness", "intensity", "motion", "motionSpeed", "background", "startBrightness"];
    if (!label(c.showId) || !label(c.id) || !label(c.name) || !label(c.showName) || m.cue !== cueKey(c.showId, c.id) ||
        c.params.some((p) => !p || typeof p !== "object" || Array.isArray(p) ||
          (p.paletteId != null && typeof p.paletteId !== "string" && !Number.isFinite(p.paletteId)) ||
          levels.some((key) => p[key] != null && !Number.isFinite(p[key]))) ||
        !c.palettes || typeof c.palettes !== "object" || Array.isArray(c.palettes))
      throw Error("Invalid cue snapshot in this design.");
    for (const p of Object.values(c.palettes)) {
      if (!p || (p.colors != null && (!Array.isArray(p.colors) || p.colors.some((v) => typeof v !== "string"))) ||
          (p.colorChannels != null && (!Array.isArray(p.colorChannels) || p.colorChannels.some((v) =>
            !v || typeof v !== "object" || ["r", "g", "b", "w", "am", "u"].some((key) => v[key] != null && !Number.isFinite(v[key]))))))
        throw Error("Invalid cue palette in this design.");
    }
    cues[m.cue] = c;
  }
  return { ...emptyPlan(), bpm: plan.bpm ?? null, downbeat: plan.downbeat ?? null, markers: plan.markers, cues,
    ...(plan.lexicon ? {lexicon:readPreparation(plan.lexicon,duration), manualGrid:plan.manualGrid === true} : {}) };
}
