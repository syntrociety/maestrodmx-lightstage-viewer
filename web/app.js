const el = (id) => document.getElementById(id);
const canvas = el("stage"),
  ctx = canvas.getContext("2d");
const supported = ["moving", "par", "flood", "monitor"];
let rig,
  mode = "demo",
  selected = 0,
  paused = false,
  demoTime = 0;
let frame = [],
  fresh = false,
  streamKey = "",
  hitAreas = [],
  lastTick = 0,
  lastPanel = 0;

function validate(data) {
  if (
    !data ||
    typeof data.name !== "string" ||
    !Array.isArray(data.fixtures) ||
    !data.fixtures.length ||
    data.fixtures.length > 128
  )
    throw Error("Ongeldige rig of leeg armaturenregister.");
  for (const f of data.fixtures) {
    if (
      !f ||
      typeof f.name !== "string" ||
      !supported.includes(f.kind) ||
      !Number.isInteger(f.address) ||
      f.address < 1 ||
      !Array.isArray(f.channels) ||
      !f.channels.length ||
      f.channels.some((c) => typeof c !== "string") ||
      f.address + f.channels.length - 1 > 512 ||
      ![f.x, f.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)
    )
      throw Error(
        "Controleer het armatuurtype, de positie en het DMX-adres in het rigbestand.",
      );
  }
  return data;
}
function install(data) {
  rig = validate(data);
  selected = 0;
  el("rigName").textContent = rig.name;
  el("fixture").replaceChildren(
    ...rig.fixtures.map((f, i) => new Option(f.name, String(i))),
  );
  select(0);
}
function select(i) {
  selected = i;
  el("fixture").value = String(i);
  const f = rig.fixtures[i];
  el("detail").textContent =
    "DMX " +
    f.address +
    "–" +
    (f.address + f.channels.length - 1) +
    (f.note ? " · " + f.note : "");
  lastPanel = -1000;
}
el("fixture").onchange = () => select(Number(el("fixture").value));
el("file").onchange = async (e) => {
  try {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 500000) throw Error("Rigbestand is te groot.");
    install(JSON.parse(await file.text()));
    el("notice").textContent = "";
  } catch (err) {
    el("notice").textContent = err.message;
  }
  e.target.value = "";
};
function setMode(next) {
  mode = next;
  frame = [];
  fresh = false;
  el("demo").setAttribute("aria-pressed", String(mode === "demo"));
  el("live").setAttribute("aria-pressed", String(mode === "live"));
  el("lookLabel").hidden = el("pause").hidden = mode === "live";
  el("streamLabel").hidden = mode === "demo";
  el("status").textContent =
    mode === "demo" ? "Demo · simulatie" : "Wachten op Art-Net";
  lastPanel = -1000;
}
el("live").onclick = () => setMode("live");
el("demo").onclick = () => setMode("demo");
el("pause").onclick = () => {
  paused = !paused;
  el("pause").textContent = paused ? "Hervat demo" : "Pauzeer demo";
};
el("stream").onchange = () => {
  streamKey = el("stream").value;
  fresh = false;
  frame = [];
};
async function poll() {
  if (mode === "live") {
    const requested = streamKey;
    try {
      const res = await fetch(
        "/frame?stream=" + encodeURIComponent(requested),
        { signal: AbortSignal.timeout(2500) },
      );
      const d = await res.json();
      if (mode === "live" && requested === streamKey) {
        const options = [
          ...new Set([...(requested ? [requested] : []), ...d.streams]),
        ];
        const menu = el("stream");
        if (JSON.stringify(options) !== menu.dataset.list) {
          menu.replaceChildren(
            new Option("Automatisch bij één bron", ""),
            ...options.map((x) => new Option(x, x)),
          );
          menu.value = requested;
          menu.dataset.list = JSON.stringify(options);
        }
        frame = d.slots;
        fresh = d.fresh;
        el("status").textContent =
          d.error ||
          (fresh
            ? "Live · " + d.selected + " · " + frame.length + " kanalen"
            : d.streams.length > 1 && !requested
              ? "Kies een bron en universe"
              : "Geen actueel Art-Net-signaal");
      }
    } catch {
      fresh = false;
      frame = [];
      if (mode === "live") el("status").textContent = "Ontvanger onbereikbaar";
    }
  }
  setTimeout(poll, 85);
}

function demoValues(f, i, t) {
  const look = el("look").value;
  const palette =
    look === "deep"
      ? [48, 98, 246]
      : look === "warm"
        ? [255, 138, 45]
        : [0, 2, 4].map(
            (shift) => 125 + 115 * Math.sin(t * 0.8 + i * 0.42 + shift),
          );
  const values = {
    R: palette[0],
    G: palette[1],
    B: palette[2],
    W: 0,
    Dimmer: 160 + 75 * Math.sin(t * 0.8 + i * 0.45),
    Pan: 127 + 90 * Math.sin(t * 0.31 + i),
    Tilt: 130 + 70 * Math.cos(t * 0.41 + i),
    PanFine: 0,
    TiltFine: 0,
  };
  return f.channels.map((c) => Math.round(values[c] || 0));
}
function values(f, i) {
  if (mode === "demo") return demoValues(f, i, demoTime);
  return fresh
    ? frame.slice(f.address - 1, f.address - 1 + f.channels.length)
    : [];
}
function project(f) {
  return [98 + f.x * 804, 79 + f.y * 330];
}
function drawFixture(f, i) {
  const [x, y] = project(f),
    v = values(f, i);
  const get = (key, alt = 0) => {
    const idx = f.channels.indexOf(key);
    return idx < 0 ? alt : (v[idx] ?? 0);
  };
  const level = v.length === f.channels.length ? get("Dimmer", 255) / 255 : 0;
  const rgb = ["R", "G", "B"].map((c, k) =>
    Math.min(255, get(c) + get("W") + get("Amber") * [1, 0.48, 0.03][k]),
  );
  const brightness = (level * Math.max(...rgb)) / 255;
  const dye = (a) => "rgba(" + rgb.join(",") + "," + a + ")";
  const axis = (key) => (get(key, 128) * 256 + get(key + "Fine")) / 65535;
  const moving = f.kind === "moving",
    flood = f.kind === "flood",
    monitor = f.kind === "monitor";
  const dx = moving ? (axis("Pan") - 0.5) * 250 : 0,
    dy = moving ? 42 + axis("Tilt") * 102 : flood ? 63 : 41;
  const endX = x + dx,
    endY = y + dy,
    radius = flood ? 84 : moving ? 22 : 29;
  if (!monitor && brightness > 0) {
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const grad = ctx.createLinearGradient(x, y, endX, endY);
    grad.addColorStop(0, dye(level * 0.55));
    grad.addColorStop(1, dye(level * 0.025));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(x - 3, y);
    ctx.lineTo(endX - radius, endY);
    ctx.quadraticCurveTo(endX, endY + 12, endX + radius, endY);
    ctx.lineTo(x + 3, y);
    ctx.fill();
    ctx.translate(endX, endY);
    ctx.scale(1, 0.35);
    const spot = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
    spot.addColorStop(0, dye(level * 0.82));
    spot.addColorStop(1, dye(0));
    ctx.fillStyle = spot;
    ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
    ctx.restore();
  }
  ctx.save();
  ctx.translate(x, y);
  const shell = ctx.createLinearGradient(-12, -8, 11, 10);
  shell.addColorStop(0, "#526166");
  shell.addColorStop(0.38, "#2a3338");
  shell.addColorStop(1, "#0e1417");
  ctx.fillStyle = shell;
  ctx.strokeStyle = "#849497";
  ctx.lineWidth = 1.2;
  function housing(x0, y0, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x0, y0, w, h, r);
    ctx.fill();
    ctx.stroke();
  }
  function lens(x0, y0, r) {
    ctx.beginPath();
    ctx.arc(x0, y0, r, 0, 2 * Math.PI);
    ctx.fillStyle = brightness ? dye(0.3 + level * 0.7) : "#485257";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x0 - r * 0.24, y0 - r * 0.32, r * 0.27, 0, 2 * Math.PI);
    ctx.fillStyle = brightness ? "rgba(255,255,255,.68)" : "#68767b";
    ctx.fill();
  }
  if (moving) {
    housing(-14, -14, 28, 7, 2);
    ctx.beginPath();
    ctx.moveTo(-11, -7);
    ctx.lineTo(-11, 1);
    ctx.quadraticCurveTo(-9, 10, -5, 9);
    ctx.lineTo(6, 9);
    ctx.quadraticCurveTo(11, 7, 11, 0);
    ctx.lineTo(11, -7);
    ctx.strokeStyle = "#55656b";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.rotate(-Math.atan2(dx, dy));
    ctx.fillStyle = shell;
    ctx.strokeStyle = "#8a9698";
    ctx.lineWidth = 1;
    housing(-7, -8, 14, 17, 4);
    lens(0, 5, 5);
  } else if (flood) {
    housing(-16, -7, 32, 14, 3);
    for (let col = 0; col < 4; col++)
      for (let row = 0; row < 2; row++) lens(-10 + 7 * col, -3 + 6 * row, 2.35);
    ctx.strokeStyle = "#708184";
    ctx.beginPath();
    ctx.moveTo(-12, 8);
    ctx.lineTo(-8, 11);
    ctx.lineTo(8, 11);
    ctx.lineTo(12, 8);
    ctx.stroke();
  } else if (monitor) {
    housing(-12, -5, 24, 10, 2);
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    lens(0, 0, 2.7);
    for (let n = 0; n < 6; n++)
      lens(
        5.6 * Math.cos((n * Math.PI) / 3),
        5.6 * Math.sin((n * Math.PI) / 3),
        2.15,
      );
  }
  ctx.restore();
  if (i === selected) {
    ctx.strokeStyle = "#d8ebb3";
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(x - 18, y - 17, 36, 33);
    ctx.setLineDash([]);
  }
  hitAreas.push({ x, y, i });
}
function paint(ms) {
  if (!paused && mode === "demo")
    demoTime += Math.min(0.08, (ms - lastTick) / 1000);
  lastTick = ms;
  const rect = canvas.getBoundingClientRect(),
    dpr = Math.min(2, devicePixelRatio || 1);
  const width = Math.round(rect.width * dpr),
    height = Math.round(rect.height * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.setTransform(width / 1000, 0, 0, height / 560, 0, 0);
  const bg = ctx.createLinearGradient(0, 0, 0, 560);
  bg.addColorStop(0, "#0b1014");
  bg.addColorStop(1, "#1b2427");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1000, 560);
  ctx.strokeStyle = "#344045";
  ctx.lineWidth = 0.8;
  for (let x = -280; x < 1280; x += 44) {
    ctx.beginPath();
    ctx.moveTo(500 + (x - 500) * 0.52, 80);
    ctx.lineTo(x, 515);
    ctx.stroke();
  }
  for (let row = 0; row <= 12; row++) {
    const y = 80 + row * 15 + row * row * 1.75;
    ctx.beginPath();
    ctx.moveTo(40, y);
    ctx.lineTo(960, y);
    ctx.stroke();
  }
  ctx.strokeStyle = "#454e50";
  ctx.strokeRect(76, 65, 848, 13);
  for (let x = 76; x < 913; x += 26) {
    ctx.beginPath();
    ctx.moveTo(x, 78);
    ctx.lineTo(x + 13, 65);
    ctx.lineTo(x + 26, 78);
    ctx.stroke();
  }
  hitAreas = [];
  if (rig) {
    const sorted = rig.fixtures
      .map((f, i) => ({ f, i }))
      .sort((a, b) => a.f.y - b.f.y);
    for (const { f, i } of sorted) drawFixture(f, i);
    if (ms - lastPanel > 125) {
      updatePanel();
      lastPanel = ms;
    }
  }
  requestAnimationFrame(paint);
}
function updatePanel() {
  const f = rig.fixtures[selected],
    v = values(f, selected),
    panel = el("channels");
  const rows = f.channels.map((name, i) => {
    const row = document.createElement("div");
    row.className = "channel";
    for (const value of [f.address + i, name, v[i] ?? "—"]) {
      const s = document.createElement("span");
      s.textContent = value;
      row.append(s);
    }
    return row;
  });
  panel.replaceChildren(...rows);
}
canvas.addEventListener("click", (e) => {
  const r = canvas.getBoundingClientRect(),
    x = ((e.clientX - r.left) * 1000) / r.width,
    y = ((e.clientY - r.top) * 560) / r.height;
  const hit = hitAreas.toReversed
    ? hitAreas.toReversed()
    : [...hitAreas].reverse();
  const target = hit.find(
    (h) => Math.abs(h.x - x) < 20 && Math.abs(h.y - y) < 20,
  );
  if (target) select(target.i);
});
try {
  install(await (await fetch("/rig.json")).json());
} catch (err) {
  el("notice").textContent = "Rig laden mislukt. " + err.message;
}
setMode("demo");
poll();
requestAnimationFrame(paint);
