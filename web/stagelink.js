import { wheelStops } from "./fixture.js";
import { modelOf } from "./models.js";
// Maestro owns the Stage: fixture names, patch, channel order and fixture groups.
// The viewer keeps only what Maestro does not know: 3D position, beam optics and drawing style.
const roles = {
  MASTER_DIMMER: "Dimmer",
  DIMMER: "Dimmer",
  RED: "R",
  GREEN: "G",
  BLUE: "B",
  WARM_WHITE: "W",
  COOL_WHITE: "W",
  WHITE: "W",
  AMBER: "Amber",
  UV: "UV",
  PAN: "Pan",
  TILT: "Tilt",
  PAN_FINE: "PanFine",
  TILT_FINE: "TiltFine",
};

function wheelFrom(attributes) {
  const index = attributes.findIndex(
    (a) => a.type === "COLOR_WHEEL" && a.colorWheelSetting?.colors?.length,
  );
  if (index < 0) return undefined;
  const stops = wheelStops(attributes[index].colorWheelSetting.colors);
  return stops.length ? { index, stops } : undefined;
}

const modelKinds = { laser: "laser", shark: "moving", mhl74: "moving", compar: "par", bbp94: "flood", nano: "par", fog: "monitor", decoder: "monitor" };

function profileKind(unit) {
  if (/^lasers?$/i.test(unit.profileCategory || "")) return "laser";
  const model = modelOf(unit);
  if (modelKinds[model]) return modelKinds[model];
  if (/^moving heads?$/i.test(unit.profileCategory || "")) return "moving";
  if (/^floodlights?$/i.test(unit.profileCategory || "")) return "flood";
  if (/^pars?$/i.test(unit.profileCategory || "")) return "par";
}

function kindFor(types) {
  if (types.includes("PAN") && types.includes("TILT")) return "moving";
  if (types.some((t) => ["RED", "GREEN", "BLUE", "WARM_WHITE", "COOL_WHITE", "WHITE"].includes(t)))
    return "par";
  return "monitor";
}

export function mergeStage(rig, stage) {
  const used = new Set();
  const claim = (test) => {
    const index = rig.fixtures.findIndex((f, i) => !used.has(i) && test(f));
    if (index < 0) return null;
    used.add(index);
    return rig.fixtures[index];
  };
  // Ids that still exist on Maestro. A layout fixture whose id vanished (Stage switched,
  // fixture re-created) may be matched again by address or name, so its position survives.
  const liveIds = new Set(
    stage.fixtures.flatMap((u) => (u.count > 1 ? Array.from({ length: u.count }, (_, k) => u.id + "#" + (k + 1)) : [u.id])),
  );
  const free = (f) => !f.maestroId || !liveIds.has(f.maestroId);
  const fixtures = [];
  const addressCounts = new Map();
  for (const unit of stage.fixtures) {
    for (let k = 0; k < unit.count; k++) {
      const address = unit.address + k * unit.attributes.length;
      addressCounts.set(address, (addressCounts.get(address) || 0) + 1);
    }
  }
  for (const unit of stage.fixtures) {
    const attributes = unit.attributes;
    const types = attributes.map((a) => a.type);
    for (let k = 0; k < unit.count; k++) {
      const maestroId = unit.count > 1 ? unit.id + "#" + (k + 1) : unit.id;
      const address = unit.address + k * attributes.length;
      const name = unit.count > 1 ? unit.name + " · " + (k + 1) : unit.name;
      const local =
        claim((f) => f.maestroId === maestroId) ||
        claim((f) => free(f) && f.name === name) ||
        (addressCounts.get(address) === 1 && claim((f) => free(f) && f.address === address));
      const channels = attributes.map((a) => roles[a.type] || a.name || "Slot");
      const wheel = wheelFrom(attributes);
      // What Maestro holds fixed per channel, and the share of pan/tilt it may use.
      const statics = attributes.map((a) => (Number.isInteger(a.static) ? a.static : null));
      const limit = (type) => attributes.find((a) => a.type === type && Array.isArray(a.range))?.range;
      const mode = unit.modeName || "Maestro Stage";
      const sameProfile = unit.profileModeId && unit.profileModeId === local?.profileModeId;
      const profileName = unit.profileName || (sameProfile && local.profileName);
      const inferred = profileKind({ ...unit, profileName });
      // Older Stage drafts marked unrecognised lasers as monitors or moving heads.
      // Preserve local drawing choices, including an explicit override for a known profile.
      const kind = local?.kindOverride || (inferred === "laser" ? inferred : local?.kind || inferred) || kindFor(types);
      fixtures.push({
        name,
        kind,
        ...(local?.kindOverride ? { kindOverride: local.kindOverride } : {}),
        ...(profileName ? { profileName } : {}),
        ...(unit.profileModeId ? { profileModeId: unit.profileModeId } : {}),
        address,
        channels,
        labels: attributes.map((a) => a.name || a.type),
        modes: [{ name: mode, channels, ...(wheel ? { wheel } : {}) }],
        mode,
        group: unit.group || "",
        enabled: unit.enabled,
        output: unit.output ?? null,
        universe: unit.universe ?? null,
        maestroId,
        ...(statics.some((v) => v !== null) ? { statics } : {}),
        ...(limit("PAN") || limit("TILT") ? { limits: { pan: limit("PAN"), tilt: limit("TILT") } } : {}),
        note: unit.note || local?.note || "",
        position: local?.position
          ? structuredClone(local.position)
          : { x: 0, y: 2, z: 1, placed: false },
      });
    }
  }
  const valid = fixtures
    .filter((f) => f.address >= 1 && f.address + f.channels.length - 1 <= 512)
    .sort((a, b) => a.address - b.address);
  const dropped = fixtures.length - valid.length;
  return {
    ...rig,
    fixtures: valid,
    groups: stage.groups.map((g) => ({ id: g.id, name: g.name, zone: g.zone, enabled: g.enabled !== false })),
    source: { type: "maestro", id: stage.id, name: stage.name, dropped },
  };
}

export const fromMaestro = (rig) => rig?.source?.type === "maestro";

// A Stage may have multiple outputs, including USB fixtures at the same DMX address.
export function liveOutput(rig, universe) {
  if (!fromMaestro(rig)) return undefined;
  if (!Number.isInteger(universe)) return null;
  const outputs = new Set(rig.fixtures
    .filter((f) => f.enabled !== false && f.universe === universe && f.output)
    .map((f) => f.output));
  return outputs.size === 1 ? [...outputs][0] : null;
}

export function simulationEnabled(rig, fixture) {
  return fixture.enabled !== false && !rig.groups.some((g) => g.id === fixture.group && g.enabled === false);
}

export function stageLayoutKey(stage) {
  return "lightstage/stage/" + encodeURIComponent(stage.id ?? stage.name);
}
