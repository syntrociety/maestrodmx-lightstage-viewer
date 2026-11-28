// Offline approximation of a Maestro cue: each zone's Pattern, Colour Palette and sliders.
// Maestro itself reacts to live audio; this simulation uses a steady 124 BPM pulse instead.
const BPM = 124;
const hexRgb = (hex) => {
  const n = parseInt(String(hex || "#000000").slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const smooth = (t) => t * t * (3 - 2 * t);

function colourAt(colours, position) {
  if (!colours.length) return [255, 255, 255];
  const n = colours.length,
    p = ((position % n) + n) % n,
    i = Math.floor(p);
  return mix(colours[i], colours[(i + 1) % n], smooth(p - i));
}

const calm = new Set(["Still", "Beam", "Ambient", "Chill"]);
const chase = new Set(["Party"]);
const beats = new Set(["Energetic", "Dance", "Party"]);

// Returns { level 0–1, rgb 0–255, pan 0–1, tilt 0–1 } for one fixture.
export function cueLook(params, palettes, t, i) {
  if (!params || params.patternId === "All Black") return { level: 0, rgb: [0, 0, 0], pan: 0.5, tilt: 0.5 };
  const colours = (palettes[params.paletteId]?.colors || ["#ffffff"]).map(hexRgb);
  const pattern = params.patternId || "Still";
  const brightness = params.brightness ?? 1;
  const reactive = params.audioReactivity !== false;
  const excitement = params.intensity ?? 0.5;
  const background = params.background ?? (calm.has(pattern) ? 1 : 0.4);
  const beat = (t * BPM) / 60;

  let pulse = 1;
  if (reactive && beats.has(pattern)) {
    const phase = chase.has(pattern) ? beat + i * 0.25 : beat;
    const hit = Math.exp(-((phase % 1) * (pattern === "Dance" ? 6 : 4)));
    pulse = background + (1 - background) * (excitement * hit + (1 - excitement) * 0.55);
  } else if (reactive && (pattern === "Ambient" || pattern === "Chill")) {
    const wave = 0.5 + 0.5 * Math.sin(t * (pattern === "Chill" ? 0.6 : 1.1) + i * 0.9);
    pulse = background + (1 - background) * (excitement * wave + (1 - excitement) * 0.5);
  }

  const speed = calm.has(pattern) ? 0.05 : 0.25;
  const spread = pattern === "Still" || pattern === "Beam" ? 0 : 0.35;
  const rgb = colourAt(colours, reactive ? t * speed + i * spread : i * spread);

  const range = params.motion ?? 0;
  const rate = 0.15 + (params.motionSpeed ?? 0) * 1.4;
  return {
    level: Math.max(0, Math.min(1, brightness * pulse)),
    rgb,
    pan: 0.5 + range * 0.42 * Math.sin(t * rate + i * 1.3),
    tilt: 0.5 + range * 0.3 * Math.cos(t * rate * 0.8 + i * 0.7),
  };
}

// Writes a look into the fixture's own DMX slots, so the inspector shows plausible values.
export function lookToSlots(f, look) {
  const hasDimmer = f.channels.includes("Dimmer");
  const scale = hasDimmer ? 1 : look.level;
  const values = {
    Dimmer: look.level * 255,
    R: look.rgb[0] * scale,
    G: look.rgb[1] * scale,
    B: look.rgb[2] * scale,
    Pan: look.pan * 255,
    Tilt: look.tilt * 255,
  };
  return f.channels.map((c) => Math.round(Math.max(0, Math.min(255, values[c] ?? 0))));
}
