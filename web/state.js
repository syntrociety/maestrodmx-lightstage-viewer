// State shared between the stage renderer, the Maestro panels and the cue editor.
export const shared = {
  playback: null, // latest /api/playback answer
  playingShow: null, // /api/show answer for the show Maestro is playing
  editing: null, // { label, params, palettes } while the cue editor is open
  selectedGroup: "",
  events: new EventTarget(),
};

export const paletteMap = (list) =>
  Object.fromEntries((list || []).filter(Boolean).map((p) => [String(p.id), p]));

export function emit(type, detail) {
  shared.events.dispatchEvent(new CustomEvent(type, { detail }));
}

export async function api(path, data) {
  const options =
    data === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Lightstage-Action": "1" },
          body: JSON.stringify(data),
        };
  const response = await fetch("/api/" + path, options);
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.error)
    throw Error(result?.error || "Could not connect to the viewer.");
  return result;
}
