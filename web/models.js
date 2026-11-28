// Recognisable drawings per fixture model. These are original schematic drawings of the
// fixtures' form factors (lens layout, yoke, foot), not manufacturer artwork.
export const MODELS = {
  shark: { label: "Showtec Shark Beam FX One", note: "Beam/wash moving head · 3 × 40 W RGBW behind a rotating front lens" },
  mhl74: { label: "BeamZ MHL-74", note: "Mini wash moving head · 7 × 10 W RGBW" },
  compar: { label: "Ayra Compar 50", note: "Compact LED PAR · 5 RGBAW + UV modules" },
  bbp94: { label: "BeamZ BBP94", note: "Battery uplight · 4 × 10 W RGBAW + UV on an adjustable foot" },
  nano: { label: "lightmaXX Nano Spot ARC", note: "Compact RGBW spot · 6 LEDs" },
  laser: { label: "Laserworld CS-1000RGB MK3", note: "RGB show laser" },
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

export function modelOf(f) {
  if (f.model && (MODELS[f.model] || f.model === "generic")) return f.model;
  const hit = patterns.find(([re]) => re.test(f.name || ""));
  if (hit) return hit[1];
  return f.kind === "laser" ? "laser" : "generic";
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
