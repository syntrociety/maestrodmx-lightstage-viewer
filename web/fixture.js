import { modelOf, sharkMacro, sharkShutter, strobeShutter } from "./models.js";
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
      result.wheel = {
        index: i,
        stops: m.attribute[i].colorWheelSetting.colors.flatMap((c) => {
          const rgb = c.color?.[0];
          return rgb
            ? [
                {
                  min: c.lowValue,
                  max: c.highValue,
                  rgb: [rgb.r, rgb.g, rgb.b].map((v) => Math.round(v * 255)),
                },
              ]
            : [];
        }),
      };
    }
    return result;
  });
  validateModes(modes);
  return modes;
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
    pitch: p.pitch ?? (f.kind === "flood" ? -12 : 32),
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
  const stop = wheel?.stops.find(
    (s) => values[wheel.index] >= s.min && values[wheel.index] <= s.max,
  );
  const rgb =
    stop?.rgb ||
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
  return {
    zoom: zoomAt >= 0 && values.length ? (values[zoomAt] ?? 0) / 255 : null,
    lensFx: lensAt >= 0 && values.length ? (values[lensAt] ?? 0) / 255 : 0,
    rgb: colour,
    level,
    pan: axis("Pan"),
    tilt: axis("Tilt"),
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
