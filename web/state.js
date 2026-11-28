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

// In-app replacement for window.confirm, styled like the rest of the HUD.
export function askConfirm(text, { title = "Discard changes?", ok = "Discard", cancel = "Keep editing" } = {}) {
  const dialog = document.getElementById("confirmDialog");
  document.getElementById("confirmTitle").textContent = title;
  document.getElementById("confirmText").textContent = text;
  document.getElementById("confirmOk").textContent = ok;
  document.getElementById("confirmCancel").textContent = cancel;
  dialog.returnValue = "cancel";
  dialog.showModal();
  document.getElementById("confirmCancel").focus();
  // Resolve from the buttons and Escape directly; the dialog "close" event is not dispatched reliably everywhere.
  return new Promise((resolve) => {
    const form = dialog.querySelector("form");
    const finish = (ok) => {
      form.removeEventListener("click", onClick);
      dialog.removeEventListener("cancel", onCancel);
      if (dialog.open) dialog.close(ok ? "ok" : "cancel");
      resolve(ok);
    };
    const onClick = (event) => {
      const button = event.target.closest("button");
      if (!button) return;
      event.preventDefault();
      finish(button.value === "ok");
    };
    const onCancel = (event) => {
      event.preventDefault();
      finish(false);
    };
    form.addEventListener("click", onClick);
    dialog.addEventListener("cancel", onCancel);
  });
}

// Range inputs paint their filled part from --fill.
export function paintRange(input) {
  const min = Number(input.min || 0), max = Number(input.max || 100);
  input.style.setProperty("--fill", ((input.valueAsNumber - min) * 100) / (max - min || 1) + "%");
}
