import { lightOf, photometry } from "./fixture.js";
import { platformTops } from "./platform.js";
import { beamRay, rayExit, roomOf } from "./scene3d.js";
import { simulationEnabled } from "./stagelink.js";

export function sampleCoverage(rig, start, end, momentAt, valuesAt) {
  const floor = rig.structures.find((s) => s.type === "floor");
  const booth = rig.structures.find((s) => s.type === "booth");
  const room = roomOf(rig);
  const rows = rig.fixtures.map((f, i) => ({ f, i, onFloor: 0, rear: 0, lit: 0, firstMiss: null, hits: [] }))
    .filter(({ f }) => ["moving", "par"].includes(f.kind) && f.position.placed !== false && simulationEnabled(rig, f));
  const steps = Math.max(1, Math.min(240, Math.ceil((end - start) * 4)));
  for (let j = 0; j < steps && end > start; j++) {
    const seconds = start + (end - start) * j / steps;
    const moment = momentAt(seconds);
    for (const row of rows) {
      const slots = valuesAt(row.f, row.i, moment);
      if (!slots?.length) continue;
      const state = photometry(row.f, slots, seconds * 1000);
      if (lightOf(state).power <= 0.005) continue;
      row.lit++;
      const ray = beamRay(rig, row.f, state), exit = rayExit(ray.p, ray.d, room, true, platformTops(rig));
      const p = exit?.point;
      const onFloor = p && floor && exit.plane.name === "floor" &&
        Math.abs(p[0] - floor.x) <= floor.width / 2 && Math.abs(p[1] - floor.y) <= floor.depth / 2;
      const rear = p && booth && p[1] < booth.y - booth.depth / 2;
      if (onFloor) row.onFloor++;
      if (rear) row.rear++;
      if (!onFloor && floor && row.firstMiss == null) row.firstMiss = seconds;
      if (p) row.hits.push({ x: p[0], y: p[1], onFloor, rear });
    }
  }
  return { floor, booth, room, rows, steps };
}

function mapCoverage(canvas, { room, floor, booth, rows }) {
  const ctx = canvas.getContext("2d"), w = canvas.width, h = canvas.height;
  const scale = Math.min((w - 30) / (room.right - room.left), (h - 24) / (room.front - room.back));
  const x = (v) => w / 2 + (v - (room.right + room.left) / 2) * scale;
  const y = (v) => h / 2 - (v - (room.front + room.back) / 2) * scale;
  ctx.fillStyle = "#101820"; ctx.fillRect(0, 0, w, h);
  for (const [object, fill, stroke] of [[floor, "#19332f", "#60978c"], [booth, "#2d3441", "#9ca8b5"]]) {
    if (!object) continue;
    const box = [x(object.x - object.width / 2), y(object.y + object.depth / 2), object.width * scale, object.depth * scale];
    ctx.fillStyle = fill; ctx.fillRect(...box); ctx.strokeStyle = stroke; ctx.strokeRect(...box);
  }
  for (const row of rows) {
    for (const p of row.hits) {
      ctx.fillStyle = p.rear ? "#ff9276" : p.onFloor ? "#acdebe" : "#eac47a";
      ctx.fillRect(x(p.x) - 1.5, y(p.y) - 1.5, 3, 3);
    }
  }
}

export function openCoverage(report, name, jumpTo) {
  const el = (id) => document.getElementById(id), dialog = el("coverageDialog");
  el("coverageName").textContent = name;
  mapCoverage(el("coverageMap"), report);
  el("coverageText").textContent = !report.floor ? "Add a dance floor in Edit layout to measure coverage."
    : "Green points landed on the dance floor, amber outside it and coral behind the booth. " +
      report.steps + " positions sampled per fixture across this section.";
  const list = el("coverageRows");
  list.replaceChildren();
  for (const row of report.rows) {
    const li = document.createElement("li"), detail = document.createElement("span");
    const fraction = (n) => Math.round(n / row.lit * 100) + "%";
    detail.textContent = row.f.name + " · " + (!row.lit ? "Dark" : !report.floor ? "Floor undefined"
      : fraction(row.onFloor) + " on floor" + (row.rear ? " · " + fraction(row.rear) + " behind booth" : ""));
    li.append(detail);
    if (row.firstMiss != null) {
      const jump = document.createElement("button"); jump.type = "button"; jump.textContent = "Inspect miss";
      jump.onclick = () => { dialog.close(); jumpTo(row.firstMiss, row.i); };
      li.append(jump);
    }
    list.append(li);
  }
  if (!report.rows.length) el("coverageText").textContent = "Place an enabled moving head or PAR on this Stage.";
  el("closeCoverage").onclick = () => dialog.close();
  dialog.showModal();
}
