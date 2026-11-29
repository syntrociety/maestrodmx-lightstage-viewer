import { basePitch, currentMode, mountAxes, nearestWheelStop } from "./fixture.js";
// Offline approximation of a Maestro cue: each zone's Pattern, Colour Palette and sliders.
// Rehearsal can supply measured kick and energy envelopes instead of a free-running pulse.
const BPM = 124;
const hexRgb = (hex) => {
  const n = parseInt(String(hex || "#000000").slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const smooth = (t) => t * t * (3 - 2 * t);

function colourAt(colours, position) {
  if (!colours.length) return [255, 255, 255, 0, 0, 0];
  const n = colours.length,
    p = ((position % n) + n) % n,
    i = Math.floor(p);
  return mix(colours[i], colours[(i + 1) % n], smooth(p - i));
}

const calm = new Set(["Still", "Beam", "Ambient", "Chill"]);
const chase = new Set(["Party"]);
const beats = new Set(["Energetic", "Dance", "Party"]);
const measuredPatterns = new Set(["Beam", "Energetic", "Dance", "Party", "Still", "Ambient", "Chill"]);

// Returns { level 0–1, rgb 0–255, pan 0–1, tilt 0–1 } for one fixture.
export function cueLook(params, palettes, t, i, rhythm = null) {
  if (!params || params.patternId === "All Black") return { level: 0, rgb: [0, 0, 0], pan: 0.5, tilt: 0.5 };
  const palette = palettes[params.paletteId];
  const colours = palette?.colorChannels?.length
    ? palette.colorChannels.map((colour) => ["r", "g", "b", "w", "am", "u"].map((key) => (colour[key] ?? 0) * 255))
    : (palette?.colors || ["#ffffff"]).map((hex) => [...hexRgb(hex), 0, 0, 0]);
  const pattern = params.patternId || "Still";
  let brightness = params.brightness ?? 1;
  if (rhythm && params.startBrightness != null)
    brightness = params.startBrightness + (brightness - params.startBrightness) * smooth(rhythm.progress ?? 0);
  if (params.firstBeatAccent && rhythm?.sectionBeat != null && rhythm.sectionBeat >= 0 && rhythm.sectionBeat < 1)
    brightness += (1 - brightness) * (1 - rhythm.sectionBeat);
  const reactive = params.audioReactivity !== false;
  const excitement = params.intensity ?? 0.5;
  const measured = reactive && rhythm?.audio && measuredPatterns.has(pattern);
  const defaultBackground = measured && pattern === "Beam" ? 0.35 : calm.has(pattern) ? (measured ? 0.7 : 1) : 0.4;
  const background = params.background ?? defaultBackground;
  const beat = rhythm ? rhythm.beat : (t * BPM) / 60;

  let pulse = 1;
  if (measured) {
    const { kick, energy } = rhythm.audio;
    // Beam and the dance patterns give the kick more weight. Washes use the slower envelope.
    const kickWeight = pattern === "Beam" || beats.has(pattern) ? 0.5 + 0.35 * excitement : 0.15 * excitement;
    const response = energy * (1 - kickWeight) + kick * kickWeight;
    // The background stays visible between kicks and in quieter passages.
    pulse = background + (1 - background) * response;
  } else if (reactive && beats.has(pattern)) {
    const phase = beat + (chase.has(pattern) ? i * 0.25 : 0);
    const hit = beat == null ? rhythm.pulse : Math.exp(-(phase - Math.floor(phase)) * (pattern === "Dance" ? 6 : 4));
    pulse = background + (1 - background) * (excitement * hit + (1 - excitement) * 0.55);
  } else if (reactive && (pattern === "Ambient" || pattern === "Chill")) {
    const wave = 0.5 + 0.5 * Math.sin(t * (pattern === "Chill" ? 0.6 : 1.1) + i * 0.9);
    pulse = background + (1 - background) * (excitement * wave + (1 - excitement) * 0.5);
  }

  const speed = calm.has(pattern) ? 0.05 : 0.25;
  const spread = pattern === "Still" || pattern === "Beam" ? 0 : 0.35;
  const [r, g, b, white, amber, uv] = colourAt(colours, reactive ? t * speed + i * spread : i * spread);

  const range = params.motion ?? 0;
  const rate = 0.15 + (params.motionSpeed ?? 0) * 1.4;
  return {
    level: Math.max(0, Math.min(1, brightness * pulse)),
    rgb: [r, g, b], white, amber, uv,
    pan: 0.5 + range * 0.42 * Math.sin(t * rate + i * 1.3),
    tilt: 0.5 + range * 0.3 * Math.cos(t * rate * 0.8 + i * 0.7),
  };
}

// Writes a look into the fixture's own DMX slots, so the inspector shows plausible values.
// Channels Maestro holds fixed (f.statics, from the Stage) keep that value, as on the real output.
// When the dimmer is fixed, the look's level goes into the colour channels instead.
export function lookToSlots(f, look, upmixWhite = false) {
  const statics = f.statics || [];
  const dimmerAt = f.channels.indexOf("Dimmer");
  const hasDimmer = dimmerAt >= 0 && statics[dimmerAt] == null;
  const scale = hasDimmer ? 1 : look.level;
  const hasDynamic = (name) => f.channels.some((channel, i) => channel === name && statics[i] == null);
  const white = look.white ?? 0;
  const amber = look.amber ?? 0;
  const addedWhite = upmixWhite && !white && hasDynamic("W") &&
    ["R", "G", "B"].every(hasDynamic) ? Math.min(...look.rgb) : 0;
  const rgb = look.rgb.map((value, i) => value - addedWhite +
    (hasDynamic("W") ? 0 : white) + (hasDynamic("Amber") ? 0 : amber * [1, 0.48, 0.03][i]));
  const values = {
    Dimmer: look.level * 255,
    R: rgb[0] * scale,
    G: rgb[1] * scale,
    B: rgb[2] * scale,
    W: (white + addedWhite) * scale,
    Amber: amber * scale,
    UV: (look.uv ?? 0) * scale,
    Pan: look.pan * 255,
    Tilt: look.tilt * 255,
  };
  for (const axis of ["Pan", "Tilt"]) {
    if (!f.channels.includes(axis + "Fine")) continue;
    const wide = Math.round(Math.max(0, Math.min(1, look[axis.toLowerCase()])) * 65535);
    values[axis] = wide >> 8;
    values[axis + "Fine"] = wide & 255;
  }
  // A colour wheel cannot mix: it gets the DMX value of the nearest wheel colour (see nearestWheelStop).
  const wheel = currentMode(f)?.wheel;
  const stop = wheel && statics[wheel.index] == null ? nearestWheelStop(wheel, look.rgb, white) : null;
  return f.channels.map((c, i) =>
    Math.round(Math.max(0, Math.min(255, statics[i] != null ? statics[i] : stop && i === wheel.index ? stop.value ?? Math.round((stop.min + stop.max) / 2) : values[c] ?? 0))),
  );
}

// ---- Moving heads aim at the dance floor in front of the booth ----
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// The floor area in front of the booth, in metres (positive Y is towards the audience).
export function stageArea(rig) {
  const booth = rig.structures?.find((s) => s.type === "booth");
  const floor = rig.structures?.find((s) => s.type === "floor");
  const front = booth ? booth.y + booth.depth / 2 : 0;
  const ymin = front + 0.8;
  if (floor) {
    const xmin = floor.x - (floor.width / 2) * 0.85, xmax = floor.x + (floor.width / 2) * 0.85;
    const ymax = Math.max(ymin + 1, floor.y + floor.depth / 2 - 0.4);
    return { xmin, xmax, ymin: Math.max(ymin, floor.y - floor.depth / 2 + 0.3), ymax };
  }
  return { xmin: -4, xmax: 4, ymin, ymax: ymin + 5 };
}

// A floor point that wanders with Mover Range (size) and Mover Speed (tempo).
export function moverTarget(area, lens, range, speed, t, i) {
  const cx = (area.xmin + area.xmax) / 2, cy = area.ymin + (area.ymax - area.ymin) * 0.4;
  const rx = (area.xmax - area.xmin) / 2, ry = (area.ymax - area.ymin) / 2;
  const home = clamp(cx + (lens.x - cx) * 0.45, area.xmin, area.xmax);
  const rate = 0.15 + speed * 1.4;
  return {
    x: clamp(home + rx * range * Math.sin(t * rate + i * 1.3), area.xmin, area.xmax),
    y: clamp(cy + ry * range * Math.cos(t * rate * 0.8 + i * 0.7), area.ymin, area.ymax),
  };
}

// Inverse of beamRay: the pan and tilt (0–1) that point a lens at a floor point.
// Keep a 0–1 value inside the share of travel Maestro allows for this fixture.
export function withinLimits(value, limit) {
  return Array.isArray(limit) ? Math.max(limit[0], Math.min(limit[1], value)) : value;
}
export function aimAt(lens, target, optics, yaw = 0) {
  // Express the direction to the target in the head's own frame (see mountAxes), then read
  // pan as the turn around its up axis and tilt as the angle from its own horizontal plane.
  const to = [target.x - lens.x, target.y - lens.y, (target.z ?? 0) - Math.max(lens.z, 0.05)];
  const [x, y, z] = mountAxes(yaw, optics.orientation).map((a) => a[0] * to[0] + a[1] * to[1] + a[2] * to[2]);
  const turn = (Math.atan2(x, y) * 180) / Math.PI;
  const down = (Math.atan2(-z, Math.hypot(x, y)) * 180) / Math.PI;
  return {
    pan: clamp(0.5 + turn / (optics.panTravel || 360), 0, 1),
    tilt: clamp(0.5 + (down - basePitch(optics)) / (optics.tiltTravel || 180), 0, 1),
  };
}
