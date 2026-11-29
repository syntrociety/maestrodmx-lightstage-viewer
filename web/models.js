// Recognisable drawings per fixture model. These are original schematic drawings of the
// fixtures' form factors (lens layout, yoke, foot), not manufacturer artwork.
export const MODELS = {
  shark: { output: 1.25, label: "Showtec Shark Beam FX One", note: "Beam/wash moving head · 3 × 40 W RGBW behind a rotating front lens" },
  mhl74: { output: 0.9, label: "BeamZ MHL-74", note: "Mini wash moving head · 7 × 10 W RGBW" },
  compar: { output: 0.55, label: "Ayra Compar 50", note: "Compact LED PAR · 5 RGBAW + UV modules" },
  bbp94: { output: 0.6, label: "BeamZ BBP94", note: "Battery uplight · 4 × 10 W RGBAW + UV on an adjustable foot" },
  nano: { output: 0.5, label: "lightmaXX Nano Spot ARC", note: "Compact RGBW spot · 6 LEDs" },
  // Colour change channel after the manual (see fixture-catalog.json): a fixed wheel, no mixing.
  laser: {
    label: "Laserworld CS-1000RGB MK3", note: "RGB show laser",
    wheel: [[0, 24, "Original colour"], [25, 49, "Purple"], [50, 74, "Red"], [75, 99, "Yellow"], [100, 124, "Green"],
      [125, 149, "Cyan"], [150, 174, "Blue"], [175, 199, "White"], [200, 224, "Automatic effect"], [225, 255, "See manual"]],
  },
  fog: { label: "ZR25 fog machine", note: "Fog output" },
  decoder: { label: "LED decoder", note: "RGBW strip driver" },
};

const patterns = [
  [/shark/i, "shark"],
  [/mhl[-\s]?74/i, "mhl74"],
  [/compar/i, "compar"],
  [/bbp ?94/i, "bbp94"],
  [/nano\s*spot/i, "nano"],
  [/cs-?1000|laser/i, "laser"],
  [/zr ?25|fog|haze/i, "fog"],
  [/decoder/i, "decoder"],
];

// Showtec Shark Beam FX One, after the DMX tables in its manual (V1, order code 45024).
// The 8- and 16-channel modes use the same value ranges for these channels.
export const SHARK = { zoom: [4, 60], strobeHz: [0.5, 20], rotatingOpening: 30 };
const macroColours = [
  "R", "G", "B", "W", "RW", "GW", "BW", "RG", "GB", "RB", "RGB", "GBW", "RBW", "RGBW",
].map((s) => [0, 1, 2].map((i) => Math.min(255, (s.includes("RGB"[i]) ? 255 : 0) + (s.includes("W") ? 190 : 0))));
const mix = (a, b, t) => a.map((n, i) => Math.round(n + (b[i] - n) * t));

// Zoom 0–255: gradual, small to big (4–60°).
export function sharkZoom(v) {
  return SHARK.zoom[0] + (v / 255) * (SHARK.zoom[1] - SHARK.zoom[0]);
}
// Strobe/Shutter: 0–9 and 251–255 open, 10–250 strobe from low to high frequency.
export function sharkShutter(v, now) {
  if (v <= 9 || v >= 251) return 1;
  const [lo, hi] = SHARK.strobeHz;
  const hz = lo + ((v - 10) / 240) * (hi - lo);
  return (now / 1000) * hz % 1 < 0.3 ? 1 : 0;
}
// Any other fixture's shutter or strobe channel, without its manual: the value Maestro holds
// when the shutter is open (its static value) and 0–9 are open; on a combined shutter channel
// 251–255 is open too. Everything else strobes, from about 1 Hz up to 20 Hz.
export const STROBE_HZ = [1, 20];
export function strobeShutter(v, { open = null, combined = false } = {}, now) {
  if (v === open || v <= 9 || (combined && v >= 251)) return 1;
  const [lo, hi] = STROBE_HZ;
  const hz = lo + (Math.min(245, v - 10) / 245) * (hi - lo);
  return (now / 1000) * hz % 1 < 0.3 ? 1 : 0;
}
// A prism or gobo rotation channel, without the fixture's manual: 0–127 set an angle (indexing),
// 128–191 turn clockwise and 192–255 counterclockwise, each from slow to fast. Radians.
export function wheelSpin(v, now) {
  if (v == null) return 0;
  if (v <= 127) return (v / 127) * 2 * Math.PI;
  const ccw = v >= 192;
  const turns = 0.05 + ((ccw ? v - 192 : v - 128) / 63) * 1.45;
  return (ccw ? -1 : 1) * turns * 2 * Math.PI * (now / 1000);
}
// A prism channel: 0–7 out of the beam, then 3, 4, 5, 6 and 8 facets in equal bands.
export const PRISM_FACETS = [3, 4, 5, 6, 8];
export function prismFacetCount(v) {
  if (v == null || v < 8) return 0;
  return PRISM_FACETS[Math.min(PRISM_FACETS.length - 1, Math.floor((v - 8) / 50))];
}
// A gobo wheel channel: 0–7 open, then one slot per 16 values through the procedural patterns.
export const GOBOS = ["dots", "star", "ring", "breakup"];
export function goboPattern(v) {
  if (v == null || v < 8) return null;
  return GOBOS[Math.floor((v - 8) / 16) % GOBOS.length];
}
// Color Macros, only when the shutter is set to 251–255: 0–10 off, then fixed colours per 10,
// 151–200 colour switch and 201–255 colour flow, from slow to fast. Returns null when off.
export function sharkMacro(v, shutter, now) {
  if (v <= 10 || shutter < 251) return null;
  if (v <= 150) return macroColours[Math.min(13, Math.floor((v - 11) / 10))];
  const fast = v <= 200 ? (v - 151) / 49 : (v - 201) / 54;
  const step = (now / 1000) * (0.4 + fast * 5.6);
  const n = macroColours.length;
  const a = macroColours[Math.floor(step) % n], b = macroColours[(Math.floor(step) + 1) % n];
  return v <= 200 ? a : mix(a, b, step % 1);
}
// Beam (the rotating three-lens front): 0–100 opens the three beams from closed to 90°,
// 101–133 bounces between closed and open, 134–194 turns counterclockwise from fast to slow,
// 195–255 clockwise from slow to fast. Spin is in radians; clockwise is positive.
export function sharkBeam(v, now) {
  const t = now / 1000;
  if (v <= 100) return { mode: "open", opening: (v / 100) * 90, spin: 0 };
  if (v <= 133) {
    const hz = 0.25 + ((v - 101) / 32) * 1.75;
    return { mode: "bounce", opening: 45 * (1 - Math.cos(2 * Math.PI * hz * t)), spin: 0 };
  }
  const ccw = v <= 194;
  const turns = ccw ? 1.5 - ((v - 134) / 60) * 1.4 : 0.1 + ((v - 195) / 60) * 1.4;
  return { mode: ccw ? "ccw" : "cw", opening: SHARK.rotatingOpening, spin: (ccw ? -1 : 1) * turns * 2 * Math.PI * t };
}

// A short reading of a Shark channel value for the inspector, or "" when the manual gives none.
export function sharkMeaning(name, v) {
  if (v == null || typeof v !== "number") return "";
  if (/^zoom$/i.test(name)) return Math.round(sharkZoom(v)) + "°";
  if (/^(beam|prism|lens fx|fx)$/i.test(name)) {
    if (v === 0) return "closed";
    if (v <= 100) return "open " + Math.round((v / 100) * 90) + "°";
    if (v <= 133) return "bouncing " + Math.round(((v - 101) / 32) * 100) + "%";
    return v <= 194 ? "↺ " + Math.round((1 - (v - 134) / 60) * 100) + "%" : "↻ " + Math.round(((v - 195) / 60) * 100) + "%";
  }
  if (/shutter|strobe/i.test(name)) {
    if (v <= 9 || v >= 251) return "open";
    const [lo, hi] = SHARK.strobeHz;
    return "strobe " + (lo + ((v - 10) / 240) * (hi - lo)).toFixed(1) + " Hz";
  }
  if (/^colou?r macros?$/i.test(name)) {
    if (v <= 10) return "off";
    if (v <= 150) return ["Red", "Green", "Blue", "White", "Red+White", "Green+White", "Blue+White", "Red+Green", "Green+Blue", "Red+Blue", "Red+Green+Blue", "Green+Blue+White", "Red+Blue+White", "Red+Green+Blue+White"][Math.min(13, Math.floor((v - 11) / 10))];
    return v <= 200 ? "colour switch" : "colour flow";
  }
  if (/^pan\/?tilt speed$/i.test(name)) return v === 0 ? "max speed" : Math.round((1 - v / 255) * 100) + "% speed";
  if (/built-in|functions/i.test(name)) {
    if (v <= 10 || v >= 241) return "off";
    if (v <= 90) return "program " + Math.floor((v - 1) / 10);
    return v <= 230 ? "sound" : "reset";
  }
  return "";
}

// Relative light output for the picture: LED power and optics, so a 3 × 40 W beam head
// outshines a compact PAR. Unknown fixtures fall back on their kind.
export function outputOf(f) {
  const m = MODELS[modelOf(f)];
  if (m?.output) return m.output;
  return f.kind === "moving" ? 0.9 : f.kind === "flood" ? 0.6 : 0.7;
}
export function modelOf(f) {
  if (f.model && (MODELS[f.model] || f.model === "generic")) return f.model;
  const hit = patterns.find(([re]) => re.test(f.profileName || "")) || patterns.find(([re]) => re.test(f.name || ""));
  if (hit) return hit[1];
  return f.kind === "laser" ? "laser" : "generic";
}

// The CS-1000 MK3's channel table only applies to this model and revision.
export function isCs1000Mk3(f) {
  const model = /\bcs[\s-]*1000[\s-]*(?:rgb[\s-]*)?(?:mk|mark)[\s.-]*(?:3|iii)\b/i;
  return model.test(f.profileName || "") || model.test(f.name || "");
}

// ---------- 2D canvas drawings, centred on the lens, roughly 32 px wide ----------
const shellGradient = (ctx) => {
  const g = ctx.createLinearGradient(-12, -12, 12, 12);
  g.addColorStop(0, "#56656a");
  g.addColorStop(0.4, "#2b3539");
  g.addColorStop(1, "#0f1518");
  return g;
};
function rounded(ctx, x, y, w, h, r, fill, stroke = "#8a9a9d", width = 1.1) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = width;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}
function lens(ctx, x, y, r, look) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (look.lit) {
    ctx.save();
    ctx.shadowColor = look.colour(0.9);
    ctx.shadowBlur = r * 2.2;
    ctx.fillStyle = look.colour(0.35 + 0.65 * look.level);
    ctx.fill();
    ctx.restore();
  } else {
    ctx.fillStyle = "#3a4448";
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(x - r * 0.28, y - r * 0.3, r * 0.3, 0, Math.PI * 2);
  ctx.fillStyle = look.lit ? "rgba(255,255,255,.7)" : "#5d6a6f";
  ctx.fill();
}
function yoke(ctx, top) {
  rounded(ctx, -13, 7, 26, 7, 2, shellGradient(ctx));
  ctx.beginPath();
  ctx.moveTo(-11, 7);
  ctx.lineTo(-11, top);
  ctx.moveTo(11, 7);
  ctx.lineTo(11, top);
  ctx.strokeStyle = "#617176";
  ctx.lineWidth = 3;
  ctx.stroke();
}

export function draw2D(ctx, model, look, kind) {
  switch (model) {
    case "shark": {
      yoke(ctx, -3);
      ctx.rotate(look.angle);
      rounded(ctx, -9, -11, 18, 21, 9, shellGradient(ctx));
      ctx.beginPath();
      ctx.arc(0, 4, 7, 0, Math.PI * 2);
      ctx.fillStyle = "#11181b";
      ctx.fill();
      ctx.strokeStyle = "#9aa8aa";
      ctx.lineWidth = 1;
      ctx.stroke();
      for (let k = 0; k < 3; k++) {
        const a = -Math.PI / 2 + (k * 2 * Math.PI) / 3 + (look.spin || 0);
        lens(ctx, 3.3 * Math.cos(a), 4 + 3.3 * Math.sin(a), 2.4, look);
      }
      return;
    }
    case "mhl74": {
      yoke(ctx, -2);
      ctx.rotate(look.angle);
      rounded(ctx, -8.5, -9, 17, 19, 4, shellGradient(ctx));
      lens(ctx, 0, 3, 1.9, look);
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3;
        lens(ctx, 4.1 * Math.cos(a), 3 + 4.1 * Math.sin(a), 1.8, look);
      }
      return;
    }
    case "compar": {
      ctx.beginPath();
      ctx.moveTo(-13, -2);
      ctx.lineTo(-13, 12);
      ctx.lineTo(13, 12);
      ctx.lineTo(13, -2);
      ctx.strokeStyle = "#6f7f84";
      ctx.lineWidth = 2;
      ctx.stroke();
      rounded(ctx, -11, -11, 22, 22, 5, shellGradient(ctx));
      for (const [x, y] of [[-5.2, -5.2], [5.2, -5.2], [0, 0], [-5.2, 5.2], [5.2, 5.2]])
        lens(ctx, x, y, 3, look);
      return;
    }
    case "bbp94": {
      ctx.beginPath();
      ctx.moveTo(-9, 9);
      ctx.lineTo(-13, 14);
      ctx.moveTo(9, 9);
      ctx.lineTo(13, 14);
      ctx.moveTo(-14, 14);
      ctx.lineTo(14, 14);
      ctx.strokeStyle = "#6f7f84";
      ctx.lineWidth = 2;
      ctx.stroke();
      rounded(ctx, -12, -10, 24, 20, 3, shellGradient(ctx));
      for (const [x, y] of [[-5.3, -4.3], [5.3, -4.3], [-5.3, 4.3], [5.3, 4.3]]) lens(ctx, x, y, 3.3, look);
      return;
    }
    case "nano": {
      rounded(ctx, -2, 7, 4, 6, 1, "#4b585c", "#6f7f84");
      ctx.beginPath();
      ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
      ctx.fillStyle = shellGradient(ctx);
      ctx.fill();
      ctx.strokeStyle = "#8a9a9d";
      ctx.stroke();
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3 + Math.PI / 6;
        lens(ctx, 5 * Math.cos(a), 5 * Math.sin(a), 2.2, look);
      }
      return;
    }
    case "laser": {
      rounded(ctx, -15, -7, 30, 14, 2, shellGradient(ctx));
      ctx.strokeStyle = "#5c6a6e";
      ctx.lineWidth = 1;
      for (let k = -10; k <= 2; k += 3) {
        ctx.beginPath();
        ctx.moveTo(k, -5);
        ctx.lineTo(k, 5);
        ctx.stroke();
      }
      rounded(ctx, 7, -3.5, 6, 7, 1, "#0d1215", "#9aa8aa");
      lens(ctx, 10, 0, 1.8, look);
      return;
    }
    case "fog": {
      rounded(ctx, -16, -7, 26, 14, 3, shellGradient(ctx));
      rounded(ctx, 10, -2.5, 6, 5, 1, "#2a3337", "#8a9a9d");
      if (look.level > 0) {
        const g = ctx.createRadialGradient(22, 0, 0, 22, 0, 12);
        g.addColorStop(0, "rgba(220,230,235," + 0.5 * look.level + ")");
        g.addColorStop(1, "rgba(220,230,235,0)");
        ctx.fillStyle = g;
        ctx.fillRect(10, -12, 24, 24);
      }
      return;
    }
    case "decoder": {
      rounded(ctx, -15, -3.5, 30, 7, 2, "#1a2124");
      for (let k = 0; k < 6; k++) lens(ctx, -12.5 + k * 5, 0, 1.5, look);
      return;
    }
    default:
      drawGeneric(ctx, kind, look);
  }
}

function drawGeneric(ctx, kind, look) {
  if (kind === "moving") {
    yoke(ctx, -3);
    ctx.rotate(look.angle);
    rounded(ctx, -7, -8, 14, 17, 4, shellGradient(ctx));
    lens(ctx, 0, 5, 5, look);
  } else if (kind === "flood") {
    rounded(ctx, -16, -7, 32, 14, 3, shellGradient(ctx));
    for (let col = 0; col < 4; col++) for (let row = 0; row < 2; row++) lens(ctx, -10 + 7 * col, -3 + 6 * row, 2.35, look);
  } else if (kind === "monitor") {
    rounded(ctx, -12, -5, 24, 10, 2, shellGradient(ctx));
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fillStyle = shellGradient(ctx);
    ctx.fill();
    ctx.strokeStyle = "#8a9a9d";
    ctx.stroke();
    lens(ctx, 0, 0, 2.7, look);
    for (let n = 0; n < 6; n++) lens(ctx, 5.6 * Math.cos((n * Math.PI) / 3), 5.6 * Math.sin((n * Math.PI) / 3), 2.15, look);
  }
}

// ---------- Inspector illustrations (SVG). Lenses use var(--lens) so they light up. ----------
const L = (cx, cy, r) =>
  `<circle class="lens" cx="${cx}" cy="${cy}" r="${r}"/><circle class="glint" cx="${(cx - r * 0.3).toFixed(1)}" cy="${(cy - r * 0.32).toFixed(1)}" r="${(r * 0.28).toFixed(1)}"/>`;
const ring = (cx, cy, radius, count, r, offset = 0) =>
  Array.from({ length: count }, (_, k) => {
    const a = offset + (k * 2 * Math.PI) / count;
    return L((cx + radius * Math.cos(a)).toFixed(1), (cy + radius * Math.sin(a)).toFixed(1), r);
  }).join("");
const ART = {
  shark: `<rect class="body" x="20" y="74" width="56" height="16" rx="4"/><rect class="screen" x="40" y="79" width="16" height="6" rx="1"/><path class="arm" d="M22 74V40M74 74V40"/><rect class="body" x="27" y="16" width="42" height="52" rx="21"/><circle class="bezel" cx="48" cy="46" r="17"/>${ring(48, 46, 8, 3, 5.4, -Math.PI / 2)}`,
  mhl74: `<rect class="body" x="22" y="74" width="52" height="16" rx="3"/><path class="arm" d="M24 74V40M72 74V40"/><rect class="body" x="29" y="18" width="38" height="50" rx="9"/>${L(48, 48, 4.2)}${ring(48, 48, 9.6, 6, 4)}`,
  compar: `<path class="arm" d="M16 40V84H80V40"/><rect class="body" x="22" y="20" width="52" height="52" rx="12"/>${L(35, 33, 6.8)}${L(61, 33, 6.8)}${L(48, 46, 6.8)}${L(35, 59, 6.8)}${L(61, 59, 6.8)}`,
  bbp94: `<path class="arm" d="M28 70L20 86M68 70L76 86M16 86H80"/><rect class="body" x="18" y="22" width="60" height="50" rx="7"/>${L(35, 36, 7.6)}${L(61, 36, 7.6)}${L(35, 58, 7.6)}${L(61, 58, 7.6)}`,
  nano: `<rect class="body" x="44" y="66" width="8" height="18" rx="2"/><path class="arm" d="M30 86H66"/><circle class="body" cx="48" cy="44" r="25"/>${ring(48, 44, 12.5, 6, 5, Math.PI / 6)}`,
  laser: `<rect class="body" x="10" y="32" width="76" height="34" rx="4"/><path class="fin" d="M18 38v22M25 38v22M32 38v22M39 38v22M46 38v22M53 38v22"/><rect class="screen" x="62" y="40" width="16" height="18" rx="2"/>${L(70, 49, 4)}`,
  fog: `<rect class="body" x="8" y="34" width="62" height="32" rx="6"/><rect class="bezel" x="70" y="44" width="12" height="12" rx="2"/><circle class="mist" cx="88" cy="50" r="7"/><path class="fin" d="M16 42h40M16 50h40M16 58h40"/>`,
  decoder: `<rect class="body" x="10" y="38" width="76" height="20" rx="4"/>${[0, 1, 2, 3, 4, 5].map((k) => L(20 + k * 11, 48, 3.4)).join("")}`,
  par: `<circle class="body" cx="48" cy="46" r="28"/>${L(48, 46, 6)}${ring(48, 46, 13, 6, 5.4)}`,
  moving: `<rect class="body" x="22" y="74" width="52" height="16" rx="3"/><path class="arm" d="M24 74V40M72 74V40"/><rect class="body" x="31" y="18" width="34" height="50" rx="9"/>${L(48, 52, 10)}`,
  flood: `<rect class="body" x="8" y="28" width="80" height="40" rx="6"/>${[0, 1, 2, 3].map((c) => L(22 + c * 17, 40, 5) + L(22 + c * 17, 56, 5)).join("")}`,
  monitor: `<rect class="body" x="14" y="34" width="68" height="28" rx="5"/><path class="fin" d="M24 48h48"/>`,
};

export function artSVG(model, kind) {
  const body = ART[model] || ART[kind] || ART.par;
  return `<svg viewBox="0 0 96 96" role="presentation" aria-hidden="true">${body}</svg>`;
}
