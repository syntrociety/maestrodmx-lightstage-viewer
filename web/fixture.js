import { goboPattern, isCs1000Mk3, MODELS, modelOf, prismFacetCount, sharkMacro, sharkShutter, strobeShutter, wheelSpin } from "./models.js";
// Mode channel order is the physical order of DMX slots, including unused slots.
const aliases = {
  MASTER_DIMMER: "Dimmer",
  DIMMER: "Dimmer",
  RED: "R",
  GREEN: "G",
  BLUE: "B",
  WARM_WHITE: "W",
  WHITE: "W",
  COOL_WHITE: "W",
  AMBER: "Amber",
  UV: "UV",
  PAN: "Pan",
  TILT: "Tilt",
  PAN_FINE: "PanFine",
  TILT_FINE: "TiltFine",
};
export function readProfile(data) {
  const rows = data?.fixtureProfile?.mode;
  if (!Array.isArray(rows) || !rows.length)
    throw Error("Choose a MaestroDMX fixture profile with modes.");
  const modes = rows.map((m) => {
    if (
      !Array.isArray(m.attribute) ||
      m.attribute.some((a) => !a || typeof a.name !== "string")
    )
      throw Error("The profile has no channel list.");
    const result = {
      name: m.name,
      channels: m.attribute.map((a) => aliases[a.type] || a.name),
    };
    const i = m.attribute.findIndex(
      (a) => a.type === "COLOR_WHEEL" && a.colorWheelSetting?.colors?.length,
    );
    if (i >= 0) {
      const stops = wheelStops(m.attribute[i].colorWheelSetting.colors);
      if (stops.length) result.wheel = { index: i, stops };
    }
    return result;
  });
  validateModes(modes);
  return modes;
}
// ---- Colour wheels ----
// Stops from a Maestro COLOR_WHEEL setting: { min, max, value, name, rgb }. A colour with
// lowValue/highValue covers that range; one with a single value (or low = high) covers the values
// nearest to it, up to halfway to its neighbours. White in a colour is folded into its RGB.
export function wheelStops(colors) {
  const ok = (v) => Number.isInteger(v) && v >= 0 && v <= 255;
  const entries = (colors || []).flatMap((c) => {
    const rgb = c?.color?.[0];
    if (!rgb) return [];
    const span = ok(c.lowValue) && ok(c.highValue) && c.highValue >= c.lowValue ? [c.lowValue, c.highValue] : ok(c.value) ? [c.value, c.value] : null;
    if (!span) return [];
    const w = rgb.w || 0;
    return [{
      min: span[0], max: span[1], value: ok(c.value) ? c.value : Math.round((span[0] + span[1]) / 2),
      ...(typeof c.name === "string" && c.name.trim() ? { name: c.name.trim() } : {}),
      rgb: [rgb.r, rgb.g, rgb.b].map((v) => Math.max(0, Math.min(255, Math.round(((v || 0) + w) * 255)))),
    }];
  }).sort((a, b) => a.min - b.min);
  const edges = entries.map((s) => [s.min, s.max]);
  entries.forEach((s, i) => {
    if (s.min !== s.max) return;
    s.min = i ? Math.max(edges[i - 1][1] + 1, Math.floor((edges[i - 1][1] + s.value) / 2) + 1) : 0;
    s.max = i < entries.length - 1 ? Math.min(edges[i + 1][0] - 1, Math.floor((s.value + edges[i + 1][0]) / 2)) : 255;
    s.min = Math.min(s.min, s.value);
    s.max = Math.max(s.max, s.value);
  });
  return entries;
}
// "Original colour", automatic effects and black are no single colour of the wheel.
const NOT_A_COLOUR = /original|auto|effect|random|rainbow|see manual|scroll/i;
const notAColour = (name, rgb) => NOT_A_COLOUR.test(name || "") || !rgb || rgb.every((c) => c === 0);
const BASIC = { purple: [128, 0, 255], red: [255, 0, 0], yellow: [255, 255, 0], green: [0, 255, 0], cyan: [0, 255, 255], blue: [0, 0, 255], white: [255, 255, 255], magenta: [255, 0, 255], orange: [255, 128, 0], pink: [255, 105, 180] };
// The colour a fixture's wheel shows at DMX value v: { name, rgb, cycle }. The ranges come from
// the fixture's manual when the viewer knows it (MODELS[...].wheel), else from the Stage. A value
// that is no single colour (original colour, an automatic effect) cycles slowly through the
// wheel's colours. Returns null when no stop covers v.
export function wheelColourAt(f, wheel, v, now = performance.now()) {
  const manual = isCs1000Mk3(f) ? MODELS.laser.wheel : null;
  let name, rgb;
  const range = manual?.find(([lo, hi]) => v >= lo && v <= hi);
  if (range) {
    name = range[2];
    rgb = wheel.stops.find((s) => s.name?.toLowerCase() === name.toLowerCase())?.rgb || BASIC[name.toLowerCase()] || null;
  } else {
    const stop = wheel.stops.find((s) => v >= s.min && v <= s.max);
    if (!stop) return null;
    name = stop.name || "Wheel slot " + v;
    rgb = stop.rgb;
  }
  const cycle = notAColour(name, rgb);
  if (cycle) {
    const colours = wheel.stops.filter((s) => !notAColour(s.name, s.rgb)).map((s) => s.rgb);
    rgb = colours.length ? colours[Math.floor(now / 1500) % colours.length] : [255, 255, 255];
  }
  return { name, rgb, cycle };
}
// The wheel colour a palette colour most likely becomes: the nearest stop by RGB distance, with
// white folded into RGB and both scaled to full brightness, skipping stops that are no single
// colour. This is a guess at how Maestro picks a wheel colour; it is kept in this one function.
export function nearestWheelStop(wheel, rgb, white = 0) {
  const full = (c) => {
    const peak = Math.max(...c);
    return peak > 0 ? c.map((v) => (v * 255) / peak) : c;
  };
  const want = full(rgb.map((v) => Math.min(255, v + white)));
  if (want.every((v) => v === 0)) return null;
  let best = null, bestDistance = Infinity;
  for (const s of wheel.stops) {
    if (notAColour(s.name, s.rgb)) continue;
    const c = full(s.rgb);
    const distance = c.reduce((sum, v, k) => sum + (v - want[k]) ** 2, 0);
    if (distance < bestDistance) [best, bestDistance] = [s, distance];
  }
  return best;
}
export function validateModes(modes) {
  if (!Array.isArray(modes) || modes.length > 128 || !modes.length)
    throw Error("Invalid mode list.");
  const names = new Set();
  for (const m of modes) {
    if (
      !m ||
      typeof m.name !== "string" ||
      !m.name.trim() ||
      names.has(m.name) ||
      !Array.isArray(m.channels) ||
      !m.channels.length ||
      m.channels.length > 512 ||
      m.channels.some((c) => typeof c !== "string" || !c.trim())
    )
      throw Error("A mode has an invalid name or channel order.");
    names.add(m.name);
    if (
      m.wheel &&
      (!Number.isInteger(m.wheel.index) ||
        m.wheel.index < 0 ||
        m.wheel.index >= m.channels.length ||
        !Array.isArray(m.wheel.stops) ||
        m.wheel.stops.some(
          (s) =>
            !Number.isInteger(s.min) ||
            !Number.isInteger(s.max) ||
            s.min < 0 ||
            s.max > 255 ||
            s.max < s.min ||
            !Array.isArray(s.rgb) ||
            s.rgb.length !== 3 ||
            s.rgb.some((v) => !Number.isInteger(v) || v < 0 || v > 255),
        ))
    )
      throw Error("Invalid colours in the fixture profile.");
  }
}
export const sameChannels = (a, b) =>
  a.length === b.length && a.every((s, i) => s === b[i]);
export function availableModes(f) {
  return f.modes || [{ name: "Current patch", channels: f.channels }];
}
export function currentMode(f) {
  return (
    availableModes(f).find(
      (m) => m.name === f.mode && sameChannels(m.channels, f.channels),
    ) || availableModes(f).find((m) => sameChannels(m.channels, f.channels))
  );
}
export function applyMode(f, m) {
  if (f.address + m.channels.length - 1 > 512)
    throw Error(
      "This mode exceeds channel 512. Lower the start address first.",
    );
  f.channels = [...m.channels];
  f.mode = m.name;
}
export function overlap(rig, f) {
  if (f.enabled === false) return [];
  return rig.fixtures.filter(
    (other) =>
      other !== f &&
      other.enabled !== false &&
      (!f.maestroId || !other.maestroId || (f.output === other.output && f.universe === other.universe)) &&
      f.address < other.address + other.channels.length &&
      other.address < f.address + f.channels.length,
  );
}
export function optics(f) {
  const p = f.position,
    m = f.kind === "moving";
  return {
    // A show laser fans out over the audience, a little below eye level at the far end.
    pitch: p.pitch ?? (f.kind === "flood" ? -12 : f.kind === "laser" ? 6 : 32),
    spread: p.spread ?? (m ? 12 : f.kind === "flood" ? 50 : 26),
    panTravel: p.panTravel ?? 360,
    tiltTravel: p.tiltTravel ?? 180,
    orientation: m && p.orientation === "side" ? "side" : "upright",
  };
}
// The axes a moving head pans and tilts in, as world vectors [x, y, z] of its own frame.
// Upright (standing on a truss or floor): the pan axis points up and the head faces the heading.
// Side (bracket on the base, bolted to the front of a truss): the pan axis points along the heading,
// towards the audience, and the head's own "forward" points down.
export function mountAxes(yaw, orientation) {
  const a = (yaw * Math.PI) / 180;
  const heading = [Math.sin(a), Math.cos(a), 0], right = [Math.cos(a), -Math.sin(a), 0];
  return orientation === "side" ? [right, [0, 0, -1], heading] : [right, heading, [0, 0, 1]];
}
// The tilt angle (from the head's own horizontal plane) at the tilt midpoint. Pitch keeps one
// meaning for both mountings: the beam's angle below horizontal at the pan and tilt midpoint.
export function basePitch(o) {
  return o.orientation === "side" ? o.pitch - 90 : o.pitch;
}
// A laser's Offset X/Y channel as a pan or tilt (0–1, 0.5 centred): 0–127 a position, 128–255
// automatic movement, drawn as a sweep around the centre that is faster towards 255.
export function laserOffset(v, t) {
  if (v == null) return 0.5;
  if (v <= 127) return v / 127;
  return 0.5 + 0.3 * Math.sin(2 * Math.PI * t * (0.1 + ((v - 128) / 127) * 0.6));
}
// The fan's turn around the beam (radians): Rotation Z 128–191 counterclockwise and 192–255
// clockwise, slow to fast. 0–127 selects the pattern's own angle and leaves the fan flat.
export function laserRoll(v, t) {
  if (v == null || v <= 127) return 0;
  const ccw = v <= 191;
  const turns = 0.05 + ((ccw ? v - 128 : v - 192) / 63) * 0.75;
  return (ccw ? -1 : 1) * turns * 2 * Math.PI * t;
}
const LASER_COLOURS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [0, 255, 255], [255, 0, 255], [255, 255, 255]];
export function photometry(f, values, now = performance.now()) {
  const get = (k, alt = 0) => {
    const i = f.channels.indexOf(k);
    return i < 0 ? alt : (values[i] ?? 0);
  };
  const axis = (k) => {
    if (!f.channels.includes(k)) return 0.5;
    return f.channels.includes(k + "Fine")
      ? (get(k) * 256 + get(k + "Fine")) / 65535
      : get(k) / 255;
  };
  const wheel = currentMode(f)?.wheel;
  const wheelColour = wheel && values.length ? wheelColourAt(f, wheel, values[wheel.index] ?? 0, now) : null;
  const rgb =
    wheelColour?.rgb ||
    ["R", "G", "B"].map((c, i) =>
      Math.min(255, get(c) + get("W") + get("Amber") * [1, 0.48, 0.03][i]),
    );
  // Zoom and the rotating lens / prism effect, by channel or Maestro label name.
  const named = (re) => f.channels.findIndex((c, i) => re.test(c) || re.test(f.labels?.[i] || ""));
  const zoomAt = named(/^zoom$/i), lensAt = named(/^(beam|prism|lens fx|fx)$/i);
  let level = values.length === f.channels.length ? get("Dimmer", 255) / 255 : 0;
  let colour = rgb;
  // A shutter or strobe channel, by channel or Maestro label name: the Shark's after its manual,
  // any other fixture's by the common layout (see strobeShutter), so Maestro's strobe cues show.
  const shutterAt = named(/^(shutter|strobe)(\s*[\/&+]\s*(shutter|strobe))?$/i);
  const shutter = shutterAt >= 0 && values.length ? (values[shutterAt] ?? 0) : null;
  if (shutter != null) {
    const name = f.channels[shutterAt] + " " + (f.labels?.[shutterAt] || "");
    level *= modelOf(f) === "shark"
      ? sharkShutter(shutter, now)
      : strobeShutter(shutter, { open: f.statics?.[shutterAt] ?? null, combined: /shutter/i.test(name) }, now);
  }
  // The Shark's Color Macros channel, after its manual.
  if (modelOf(f) === "shark" && values.length) {
    const macroAt = named(/^colou?r macros?$/i);
    const macro = macroAt < 0 ? null : (values[macroAt] ?? 0);
    const fixed = macro != null && sharkMacro(macro, shutter ?? 255, now);
    if (fixed) colour = fixed;
  }
  // A channel's value by channel or label name, or null when the fixture has none.
  const at = (re) => { const i = named(re); return i < 0 || !values.length ? null : (values[i] ?? 0); };
  let pan = axis("Pan"), tilt = axis("Tilt"), laser = null, laserMode = null;
  if (f.kind === "laser") {
    // A laser fans its beams out, centred on its aim (see laserAim) and to both sides. In the
    // simulation its zone's look rides along on the slots (values.look, see demoValues); on
    // Art-Net the CS-1000 MK3's mode determines whether DMX describes the beam.
    // Colour comes from R/G/B or a Colour channel, Offset X/Y 0–127 a position
    // (64 centred) and 128–255 automatic movement, Rotation Z 128–191 turning counterclockwise and
    // 192–255 clockwise. Rotation Z 0–127 only turns the pattern itself, so the fan stays flat.
    // Size X widens the fan, unless Maestro drives it as the laser's dimmer. Without the manual
    // this is a likeness, not the laser's exact pattern.
    const look = values.look;
    const t = now / 1000;
    const modeAt = named(/^(?:operation\s+|operating\s+)?modes?$|^(?:control|laser on|on\s*\/\s*off)$/i);
    const mode = look ? f.statics?.[modeAt] : values[modeAt];
    if (values.length && isCs1000Mk3(f) && (!look || mode != null))
      laserMode = mode == null ? "Unknown mode" : mode < 50 ? "Off" : mode < 100 ? "Sound-to-light" : mode < 150 ? "Stand-alone" : "DMX";
    if (look) {
      level = look.level;
      // A laser with a colour wheel shows the wheel colour the simulation chose, never a mix.
      colour = wheelColour?.rgb || look.rgb;
      pan = look.pan;
      tilt = look.tilt;
    } else if (values.length) {
      if (!laserMode && (mode ?? Math.max(0, ...values)) === 0) level = 0;
      if (!wheelColour && !colour.some((c) => c > 0)) {
        const c = at(/^colou?rs?(?:\s+change)?$/i) ?? 0;
        if (isCs1000Mk3(f)) {
          colour = wheelColourAt(f, { stops: [] }, c, now).rgb;
        } else {
          colour = c < 16 ? [255, 255, 255] : LASER_COLOURS[Math.floor((c - 16) / 34) % LASER_COLOURS.length];
        }
      }
      pan = laserOffset(at(/^offset\s*x(\s*-?\s*axis)?$/i), t);
      tilt = laserOffset(at(/^offset\s*y(\s*-?\s*axis)?$/i), t * 0.8);
    }
    const sizeAt = named(/^size\s*x(\s*-?\s*axis)?$/i);
    const size = sizeAt < 0 || f.channels[sizeAt] === "Dimmer" || !values.length ? null : (values[sizeAt] ?? 0);
    if (!laserMode || laserMode === "DMX")
      laser = { count: 9, width: size == null ? 40 : 12 + (size / 255) * 48, roll: laserRoll(at(/^rotation\s*z(\s*-?\s*axis)?$/i), t) };
    else level = 0;
  }
  // A prism and a gobo wheel, by channel or label name, each with an optional rotation channel.
  const facets = modelOf(f) === "shark" ? 0 : prismFacetCount(at(/^prism(\s*(1|insert|select|selection))?$/i));
  const prism = facets ? { facets, spin: wheelSpin(at(/^prism\s*(1\s*)?rot(ation)?(\s*speed)?$/i), now) } : null;
  const pattern = goboPattern(at(/^gobo(\s*wheel)?(\s*1)?$/i));
  const gobo = pattern ? { pattern, angle: wheelSpin(at(/^gobo\s*(1\s*)?rot(ation)?(\s*speed)?$/i), now) } : null;
  return {
    wheel: wheelColour && { name: wheelColour.name, cycle: wheelColour.cycle },
    prism,
    gobo,
    laser,
    laserMode,
    zoom: zoomAt >= 0 && values.length ? (values[zoomAt] ?? 0) / 255 : null,
    lensFx: lensAt >= 0 && values.length ? (values[lensAt] ?? 0) / 255 : 0,
    rgb: colour,
    level,
    pan,
    tilt,
  };
}

// How a light reads to the eye: its hue at full strength, and its output on a perceptual scale.
// A PAR at 10% (whether by its Dimmer or by low RGB values with the Dimmer fixed open) is a
// faint but clearly coloured light, not dark paint.
export function lightOf(state) {
  const peak = Math.max(0, ...state.rgb);
  if (!(peak > 0) || !(state.level > 0)) return { hue: [0, 0, 0], power: 0 };
  return {
    hue: state.rgb.map((c) => Math.round((Math.max(0, c) * 255) / peak)),
    power: Math.sqrt(Math.min(1, (peak / 255) * state.level)),
  };
}
