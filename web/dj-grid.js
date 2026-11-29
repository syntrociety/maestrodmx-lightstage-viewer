// Lexicon times are seconds on the source recording. Pad slots are zero based.
const finite = Number.isFinite;
export function readPreparation(raw, duration) {
  if (!raw || !Number.isSafeInteger(raw.id) || raw.id <= 0 || typeof raw.filename !== "string" ||
      !finite(raw.duration) || Math.abs(raw.duration - duration) > 0.35 ||
      !Array.isArray(raw.grid) || raw.grid.length > 4096 || !Array.isArray(raw.hotCues) || raw.hotCues.length > 64)
    throw Error("The Lexicon preparation does not match this recording.");
  const validTime = t => finite(t) && t >= 0 && t <= duration + .001;
  const grid = raw.grid.map(({at,bpm}) => ({at,bpm})).sort((a,b) => a.at-b.at);
  for (const [i,m] of grid.entries())
    if (!finite(m.at) || m.at < -60 || m.at > duration || !(finite(m.bpm) && m.bpm >= 15 && m.bpm <= 600) ||
        (i && m.at === grid[i-1].at)) throw Error("Invalid Lexicon tempo marker.");
  const slots = new Set();
  const hotCues = raw.hotCues.map(({slot,at,name,color}) => {
    if (!Number.isSafeInteger(slot) || slot < 0 || slot >= 64 || slots.has(slot) || !validTime(at) ||
        typeof name !== "string" || name.length > 512) throw Error("Invalid Lexicon hot cue.");
    slots.add(slot);
    return {slot,at,name,color:/^(?:#[0-9a-f]{6}|[a-z]{1,20})$/i.test(color || "") ? color : ""};
  }).sort((a,b) => a.slot-b.slot);
  return {id:raw.id,filename:raw.filename,duration:raw.duration,sizeBytes:raw.sizeBytes,incoming:raw.incoming === true,grid,hotCues};
}

export function matchesRecording(prep, file, duration) {
  return prep.filename.normalize("NFC").toLowerCase() === file.name.normalize("NFC").toLowerCase() &&
    (!prep.sizeBytes || prep.sizeBytes === file.size) && Math.abs(prep.duration - duration) <= .35;
}

const cache = new WeakMap();
function segments(grid) {
  if (cache.has(grid)) return cache.get(grid);
  const result = [];
  for (const anchor of grid) {
    const prev = result.at(-1);
    const index = prev ? prev.index + Math.max(1, Math.round((anchor.at-prev.at)*prev.bpm/60)) : 0;
    result.push({...anchor,index});
  }
  cache.set(grid,result);
  return result;
}
function segmentAt(list, value, key) {
  let lo=0, hi=list.length;
  while (lo+1<hi) {
    const mid=Math.floor((lo+hi)/2);
    if (list[mid][key] <= value) lo=mid; else hi=mid;
  }
  return list[lo];
}
export function beatAt(grid,time) {
  const s=segmentAt(segments(grid),time,"at");
  return s.index+(time-s.at)*s.bpm/60;
}
export function timeAtBeat(grid,beat) {
  const s=segmentAt(segments(grid),beat,"index");
  return s.at+(beat-s.index)*60/s.bpm;
}
export function bpmAt(grid,time) { return segmentAt(segments(grid),time,"at").bpm; }
export function lexiconTicks(grid,start,end,width) {
  if (end<=start || width<=0) return [];
  const ticks=[], parts=segments(grid);
  for (let j=0;j<parts.length;j++) {
    const s=parts[j], next=parts[j+1], lower=j===0 ? start : Math.max(start,s.at);
    if (lower>end || (next && next.at<=start)) continue;
    const pixels=60/s.bpm*width/(end-start);
    let stride=pixels>=9 ? 1 : 4, label=4;
    while (pixels*stride<9) stride*=2;
    while (pixels*label<46) label*=2;
    const initial=s.index+(lower-s.at)*s.bpm/60;
    for (let i=Math.ceil((initial-1e-7)/stride)*stride; ; i+=stride) {
      const t=s.at+(i-s.index)*60/s.bpm;
      if (t>end+1e-7 || (next && (i>=next.index || t>=next.at))) break;
      ticks.push({x:(t-start)*width/(end-start),bar:i%4===0,
        label:i%label===0 ? String(Math.floor(i/4)+1) : i%4!==0 && pixels>=44 ? String((i%4+4)%4+1) : ""});
    }
  }
  return ticks;
}
