// The timeline uses integer milliseconds and stable show/cue IDs. Keep the small
// cue snapshots with the track so the same rehearsal also opens without Maestro.
import { beatAt } from "./dj-grid.js";
export const sections = ["Intro", "Groove", "Build-up", "Break", "Drop", "Outro"];
export const cueKey = (showId, cueId) => JSON.stringify([showId, cueId]);
export const emptyPlan = () => ({ version: 1, markers: [], cues: {}, bpm: null, downbeat: null });

export function readPlan(json) {
  if (!json) return emptyPlan();
  const plan = JSON.parse(json);
  if (plan?.version !== 1 || !Array.isArray(plan.markers) || !plan.cues || typeof plan.cues !== "object")
    throw Error("This track's saved rehearsal could not be read.");
  const ids = new Set(), times = new Set();
  for (const m of plan.markers) {
    if (!m || !Number.isSafeInteger(m.at) || m.at < 0 || times.has(m.at) ||
        typeof m.id !== "string" || ids.has(m.id) || !sections.includes(m.section) ||
        !Object.hasOwn(plan.cues, m.cue) || !Array.isArray(plan.cues[m.cue]?.params))
      throw Error("This track's saved markers could not be read.");
    ids.add(m.id);
    times.add(m.at);
  }
  return { ...plan, markers: plan.markers.sort((a, b) => a.at - b.at) };
}

export function rehearsalCues(data) {
  const { show, palettes = [], zones = {} } = data;
  return (show.cues || []).filter((c) => c.id && Array.isArray(c.params)).map((c) => {
    const used = new Set(c.params.map((p) => String(p.paletteId)));
    return { showId: show.id, showName: show.name, id: c.id, name: c.name, params: c.params, zones,
      palettes: Object.fromEntries(palettes.filter((p) => used.has(String(p.id))).map((p) => [p.id, p])) };
  });
}

// Studio cues work on a local rig with or without Maestro fixture groups.
export const studioCues = [
  ["amber", "Amber wash", "Still", ["#ffa23e"], 0.55, 0.1],
  ["blue", "Blue drift", "Ambient", ["#273fa4", "#40b8dd"], 0.65, 0.35],
  ["chase", "Colour chase", "Party", ["#e64978", "#713bd0", "#ffb061"], 1, 0.8],
].map(([id, name, patternId, colors, brightness, motion]) => ({
  showId: "studio", showName: "Studio cues", id, name,
  params: [{ patternId, brightness, motion, motionSpeed: motion / 2, paletteId: id }],
  palettes: { [id]: { colors } },
}));

export function withMarker(plan, id, at, section, cue) {
  if (!Number.isSafeInteger(at) || at < 0 || !sections.includes(section) || !cue)
    throw Error("Choose a time, section and cue.");
  if (plan.markers.some((m) => m.id !== id && m.at === at))
    throw Error("There is already a marker here. Select it to edit.");
  const key = cueKey(cue.showId, cue.id);
  const markers = plan.markers.filter((m) => m.id !== id).concat({ id, at, section, cue: key });
  return keepUsedCues({ ...plan, cues: { ...plan.cues, [key]: cue } }, markers.sort((a, b) => a.at - b.at));
}

function keepUsedCues(plan, markers) {
  return { ...plan, markers, cues: Object.fromEntries(markers.map((m) => [m.cue, plan.cues[m.cue]])) };
}

export function withoutMarker(plan, id) {
  return keepUsedCues(plan, plan.markers.filter((m) => m.id !== id));
}

function markerIndex(markers, seconds) {
  const at = Math.floor(seconds * 1000 + 1e-6);
  let left = 0, right = markers.length;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    if (markers[mid].at <= at) left = mid + 1;
    else right = mid;
  }
  return left - 1;
}

export function markerAt(markers, seconds) {
  return markers[markerIndex(markers, seconds)] ?? null;
}

export function rehearsalMoment(plan, analysis, seconds, duration) {
  const index = markerIndex(plan.markers, seconds), marker = plan.markers[index] ?? null;
  const end = (plan.markers[index + 1]?.at ?? duration * 1000) / 1000;
  const start = marker ? marker.at / 1000 : 0, elapsed = Math.max(0, seconds - start);
  const tempo = plan.bpm ?? analysis?.grid?.bpm;
  const sourceGrid = !plan.manualGrid && plan.lexicon?.grid;
  const beat = sourceGrid?.length ? beatAt(sourceGrid,seconds) : tempo ? (seconds - (plan.downbeat ?? analysis?.grid?.offset ?? 0)) * tempo / 60 : null;
  const pulse = analysis?.onsets[Math.floor(seconds * analysis.hz)] ?? 0;
  const response = analysis?.response;
  const frame = Math.min((response?.kick.length ?? 1) - 1, Math.max(0, seconds * (analysis?.hz ?? 0)));
  const progress = marker ? Math.min(1, elapsed / Math.max(0.001, end - start)) : 0;
  return { marker, start, end, seconds, elapsed, progress, sectionBeat: tempo ? elapsed * tempo / 60 : null,
    cue: marker ? plan.cues[marker.cue] : null, beat, pulse,
    audio: response && frame >= 0 ? { kick: interpolate(response.kick, frame), energy: interpolate(response.energy, frame) } : null };
}

export async function audioKey(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return "lightstage/rehearsal/1/" + Array.from(digest, (v) => v.toString(16).padStart(2, "0")).join("");
}

// Estimate a steady beat from positive energy changes in the most active 40 seconds.
// Flat audio and weak periodicity yield no estimate. Marker times are independent of tempo.
function estimateGrid(onsets, hz) {
  const size = Math.min(onsets.length, Math.round(40 * hz));
  if (size < hz * 4) return null;
  let start = 0, sum = 0, bestSum = 0;
  for (let i = 0; i < onsets.length; i++) {
    sum += onsets[i];
    if (i >= size) sum -= onsets[i - size];
    if (i >= size - 1 && sum > bestSum) { bestSum = sum; start = i - size + 1; }
  }
  if (bestSum < 0.1) return null;
  const first = Math.ceil(60 * hz / 185), last = Math.floor(60 * hz / 70);
  function correlate(lag) {
    let dot = 0, a2 = 0, b2 = 0;
    for (let i = start + lag; i < start + size; i++) {
      const a = onsets[i], b = onsets[i - lag];
      dot += a * b; a2 += a * a; b2 += b * b;
    }
    return dot / (Math.sqrt(a2 * b2) || 1);
  }
  let peak = first, best = 0;
  for (let lag = first; lag <= last; lag++) {
    const score = correlate(lag);
    if (score > best) { peak = lag; best = score; }
  }
  if (best < 0.3) return null;
  const half = Math.round(peak / 2);
  if (half >= first && correlate(half) >= 0.65 * best) peak = half;
  // Several beats span many more samples, giving a steadier tempo over long tracks.
  const beats = Math.min(16, Math.max(1, Math.floor(size / (4 * peak))));
  let span = peak * beats, bestSpan = correlate(span);
  for (let lag = Math.floor((peak - 0.8) * beats); lag <= Math.ceil((peak + 0.8) * beats); lag++) {
    const score = correlate(lag);
    if (score > bestSpan) { span = lag; bestSpan = score; }
  }
  const a = correlate(span - 1), b = bestSpan, c = correlate(span + 1);
  const bend = a - 2 * b + c;
  const period = (span + (bend < 0 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * bend))) : 0)) / beats;
  let x = 0, y = 0;
  for (let i = start; i < start + size; i++) {
    const angle = 2 * Math.PI * i / period;
    x += Math.cos(angle) * onsets[i]; y += Math.sin(angle) * onsets[i];
  }
  const phase = ((Math.atan2(y, x) / (2 * Math.PI)) + 1) % 1;
  return { bpm: Math.round(600 * hz / period) / 10, offset: phase * period / hz };
}

function interpolate(series, frame) {
  const i = Math.floor(frame);
  return series[i] + ((series[i + 1] ?? series[i]) - series[i]) * (frame - i);
}

function percentile(series, fraction) {
  const sorted = series.slice().sort();
  return sorted[Math.floor((sorted.length - 1) * fraction)] ?? 0;
}

function audioResponse(level, lowBand, kick, envelope, bass, hz) {
  const energyRef = Math.max(0.015, percentile(envelope, 0.9));
  const bassRef = Math.max(0.008, percentile(bass, 0.9));
  const kickRef = Math.max(0.003, percentile(kick, 0.96));
  const kickDecay = Math.exp(-1 / (hz * 0.095));
  const energyAttack = 1 - Math.exp(-1 / (hz * 0.1));
  const energyRelease = 1 - Math.exp(-1 / (hz * 0.28));
  let sustained = 0, transient = 0;
  for (let i = 0; i < level.length; i++) {
    const power = 0.58 * level[i] / energyRef + 0.42 * lowBand[i] / bassRef;
    sustained += (power - sustained) * (power > sustained ? energyAttack : energyRelease);
    transient = Math.max(Math.min(1, kick[i] / kickRef * 0.85), transient * kickDecay);
    kick[i] = transient;
    level[i] = Math.min(1, sustained * 0.85);
  }
  return { kick, energy: level };
}

export function analyseAudio(buffer) {
  const step = Math.max(1, Math.round(buffer.sampleRate / 100));
  const hz = buffer.sampleRate / step;
  const blocks = Math.ceil(buffer.length / step);
  const peaks = new Float32Array(Math.min(96000, blocks)), onsets = new Float32Array(blocks);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const bucket = Math.max(1, Math.round(hz / 4));
  const count = Math.ceil(blocks / bucket);
  const envelope = new Float64Array(count), bass = new Float64Array(count), treble = new Float64Array(count);
  const level = new Float32Array(blocks), lowBand = new Float32Array(blocks), kick = new Float32Array(blocks);
  const rumble = new Float64Array(channels.length);
  const rumbleCutoff = 1 - Math.exp(-2 * Math.PI * 38 / buffer.sampleRate);
  const low = new Float64Array(channels.length), mid = new Float64Array(channels.length);
  const cutoff = 1 - Math.exp(-2 * Math.PI * 130 / buffer.sampleRate);
  const highCutoff = 1 - Math.exp(-2 * Math.PI * 1800 / buffer.sampleRate);
  const followBass = 1 - Math.exp(-1 / (hz * 0.085));
  let previous = 0, maxPeak = 0, maxOnset = 0, bassBaseline = 0;
  for (let block = 0; block < blocks; block++) {
    const from = block * step, to = Math.min(from + step, buffer.length);
    let power = 0, bassPower = 0, kickPower = 0, treblePower = 0, peak = 0;
    for (let ch = 0; ch < channels.length; ch++) {
      const samples = channels[ch];
      let filtered = low[ch], body = mid[ch], sub = rumble[ch];
      for (let i = from; i < to; i++) {
        power += samples[i] * samples[i];
        filtered += cutoff * (samples[i] - filtered);
        bassPower += filtered * filtered;
        sub += rumbleCutoff * (filtered - sub);
        kickPower += (filtered - sub) ** 2;
        body += highCutoff * (samples[i] - body);
        treblePower += (samples[i] - body) ** 2;
        peak = Math.max(peak, Math.abs(samples[i]));
      }
      rumble[ch] = sub;
      low[ch] = filtered;
      mid[ch] = body;
    }
    const interval = Math.floor(block / bucket);
    envelope[interval] += power;
    bass[interval] += bassPower;
    treble[interval] += treblePower;
    const bin = Math.floor(block * peaks.length / blocks);
    peaks[bin] = Math.max(peaks[bin], peak);
    maxPeak = Math.max(maxPeak, peak);
    const samples = (to - from) * channels.length;
    const energy = Math.sqrt(power / samples);
    const kickLevel = Math.sqrt(kickPower / samples);
    level[block] = energy;
    lowBand[block] = Math.sqrt(bassPower / samples);
    kick[block] = Math.max(0, kickLevel - 1.35 * bassBaseline - 0.002);
    bassBaseline += (kickLevel - bassBaseline) * followBass;
    onsets[block] = Math.max(0, energy - previous);
    maxOnset = Math.max(maxOnset, onsets[block]);
    previous = energy;
  }
  const grid = estimateGrid(onsets, hz);
  for (let i = 0; i < peaks.length; i++) peaks[i] /= maxPeak || 1;
  // Give transients a short visual decay when no beat grid is available.
  for (let i = 0; i < onsets.length; i++)
    onsets[i] = Math.max(onsets[i] / (maxOnset || 1), i ? onsets[i - 1] * 0.88 : 0);
  for (let i = 0; i < count; i++) {
    const samples = Math.min(bucket * step, buffer.length - i * bucket * step) * channels.length;
    envelope[i] = Math.sqrt(envelope[i] / samples);
    bass[i] = Math.sqrt(bass[i] / samples);
    treble[i] = Math.sqrt(treble[i] / samples);
  }
  return { peaks, onsets, hz, grid, response: audioResponse(level, lowBand, kick, envelope, bass, hz), dynamics: { energy: envelope, bass, treble, interval: bucket / hz } };
}
