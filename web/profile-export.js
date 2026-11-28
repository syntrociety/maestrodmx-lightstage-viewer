export const attributes = {
  STATIC: "Static / manual",
  DIMMER: "Dimmer",
  MASTER_DIMMER: "Master dimmer (held at default)",
  RED: "Red", GREEN: "Green", BLUE: "Blue",
  WARM_WHITE: "White", AMBER: "Amber", UV: "UV",
  PAN: "Pan", PAN_FINE: "Pan fine", TILT: "Tilt", TILT_FINE: "Tilt fine",
  SHUTTER: "Shutter / strobe", ZOOM: "Zoom", FOG: "Fog",
  COLOR_WHEEL: "Colour wheel (verified RGBW steps)",
};

const hasDefault = (kind) => ["STATIC", "MASTER_DIMMER", "SHUTTER"].includes(kind);
export { hasDefault };

const wheelSteps = (channel) => (channel.ranges || []).filter((r) =>
  r.rgbw?.length === 4 && r.rgbw.every((v) => Number.isInteger(v) && v >= 0 && v <= 255) &&
  Number.isInteger(r.low) && Number.isInteger(r.high) && r.low >= 0 && r.high <= 255 && r.low <= r.high,
);

export function canReview(mode, lockStatic = false) {
  return !!mode.name.trim() && mode.channels.length === mode.count &&
    mode.channels.every((channel, index) =>
      channel.number === index + 1 && !!channel.name.trim() && Object.hasOwn(attributes, channel.kind) &&
      (!hasDefault(channel.kind) || (Number.isInteger(channel.default) && channel.default >= 0 && channel.default <= 255)) &&
      (channel.kind !== "COLOR_WHEEL" || wheelSteps(channel).length > 0) &&
      (!lockStatic || (channel.kind === "STATIC" && channel.default === 0)));
}

export function buildMaestroProfile(draft) {
  if (!draft.name.trim() || !draft.manufacturer.trim()) throw Error("Enter the fixture name and manufacturer.");
  const lockStatic = draft.category === "Lasers";
  const selected = draft.modes.filter((mode) => mode.include);
  if (!selected.length || selected.some((mode) => !mode.reviewed || !canReview(mode, lockStatic)))
    throw Error("Review every included mode before exporting.");
  if (new Set(selected.map((mode) => mode.name.trim().toLowerCase())).size !== selected.length)
    throw Error("Each mode needs a distinct name.");
  const mode = selected.map((entry) => ({
    id: crypto.randomUUID(),
    name: entry.name.trim(),
    attribute: entry.channels.map((row) => {
      const type = row.kind;
      const output = { name: row.name.trim(), type };
      if (hasDefault(type)) output.staticValue = { value: row.default };
      if (type === "PAN") output.panSetting = { width: 0.25, offset: 0 };
      if (type === "TILT") output.tiltSetting = { width: 0.5, offset: 0 };
      if (type === "PAN" || type === "TILT") output.range = { lowValue: 0, highValue: 1 };
      if (type === "COLOR_WHEEL") {
        output.colorWheelSetting = {
          allowSplitColors: false,
          colors: wheelSteps(row).map((step) => {
            const [r, g, b, w] = step.rgbw.map((v) => v / 255);
            return { name: step.label, lowValue: step.low, highValue: step.high, color: [{ r, g, b, w }] };
          }),
        };
      }
      return output;
    }),
  }));
  const fixtureProfile = { id: crypto.randomUUID(), name: draft.name.trim(), manufacturer: draft.manufacturer.trim(), mode };
  if (draft.part?.trim()) fixtureProfile.partNo = draft.part.trim();
  if (draft.category?.trim()) fixtureProfile.category = draft.category.trim();
  return { version: 1, type: "FIXTURE_PROFILE", fixtureProfile };
}
