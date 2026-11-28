// Mode channel order is the physical order of DMX slots, including unused slots.
const aliases = {
  MASTER_DIMMER: "Dimmer",
  RED: "R",
  GREEN: "G",
  BLUE: "B",
  WARM_WHITE: "W",
  AMBER: "Amber",
  PAN: "Pan",
  TILT: "Tilt",
  PAN_FINE: "PanFine",
  TILT_FINE: "TiltFine",
};
export function readProfile(data) {
  const rows = data?.fixtureProfile?.mode;
  if (!Array.isArray(rows) || !rows.length)
    throw Error("Kies een MaestroDMX fixtureprofiel met modes.");
  const modes = rows.map((m) => {
    if (
      !Array.isArray(m.attribute) ||
      m.attribute.some((a) => !a || typeof a.name !== "string")
    )
      throw Error("Kanaallijst ontbreekt in het profiel.");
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
    throw Error("Ongeldige modelijst.");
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
      throw Error("Een mode heeft een ongeldige naam of kanaalvolgorde.");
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
      throw Error("Ongeldige kleuren in het fixtureprofiel.");
  }
}
export const sameChannels = (a, b) =>
  a.length === b.length && a.every((s, i) => s === b[i]);
export function availableModes(f) {
  return f.modes || [{ name: "Huidige patch", channels: f.channels }];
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
      "Deze mode valt buiten kanaal 512. Verlaag eerst het startadres.",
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
  };
}
export function photometry(f, values) {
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
  return {
    rgb,
    level: values.length === f.channels.length ? get("Dimmer", 255) / 255 : 0,
    pan: axis("Pan"),
    tilt: axis("Tilt"),
  };
}
