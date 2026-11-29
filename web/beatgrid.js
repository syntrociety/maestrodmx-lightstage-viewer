import {beatAt, timeAtBeat, lexiconTicks} from "./dj-grid.js";
export function beatPosition(seconds, bpm, first, grid) {
  if (!(bpm > 0)) return null;
  const index = Math.floor(grid?.length ? beatAt(grid,seconds + .0005) : (seconds-first+.0005)*bpm/60);
  return { bar: Math.floor(index / 4) + 1, beat: (index % 4 + 4) % 4 + 1 };
}

export function waveWindow(seconds, duration, bpm, first, bars, previous) {
  const bar = bpm > 0 ? 240 / bpm : 2;
  const span = bars ? Math.min(duration, bars * bar) : duration;
  if (previous && Math.abs(previous.end - previous.start - span) < 0.001 &&
      previous.end <= duration && seconds >= previous.start && (seconds < previous.end || seconds === duration)) return previous;
  const centred = first + Math.round((seconds - first - span / 2) / bar) * bar;
  const start = Math.max(0, Math.min(duration - span, centred));
  return { start, end: start + span };
}

export function gridTicks(start, end, bpm, first, width, grid) {
  if (grid?.length) return lexiconTicks(grid,start,end,width);
  if (!(bpm > 0 && end > start && width > 0)) return [];
  const beat = 60 / bpm, pixels = beat * width / (end - start);
  let stride = pixels >= 9 ? 1 : 4;
  while (pixels * stride < 9) stride *= 2;
  let label = 4;
  while (pixels * label < 46) label *= 2;
  const ticks = [];
  for (let i = Math.ceil((start - first) / (beat * stride) - 1e-8) * stride; first + i * beat <= end + 1e-8; i += stride)
    ticks.push({ x: (first + i * beat - start) / (end - start) * width, bar: i % 4 === 0,
      label: i % label === 0 ? String(Math.floor(i / 4) + 1) : i % 4 !== 0 && pixels >= 44 ? String((i % 4 + 4) % 4 + 1) : "" });
  return ticks;
}

export function snapTime(seconds, bpm, first, duration, grid) {
  if (grid?.length && seconds !== 0) return Math.max(0, Math.min(duration,timeAtBeat(grid,Math.round(beatAt(grid,seconds)))));
  if (!(bpm > 0) || seconds === 0) return seconds;
  return Math.max(0, Math.min(duration, first + Math.round((seconds - first) * bpm / 60) * 60 / bpm));
}

export function transitionLoop(at, duration, bpm, grid) {
  if (grid?.length) {
    const beat = beatAt(grid,at);
    return {start:Math.max(0,timeAtBeat(grid,beat-8)),end:Math.min(duration,timeAtBeat(grid,beat+8))};
  }
  const side = bpm > 0 ? 480 / bpm : 4;
  return { start: Math.max(0, at - side), end: Math.min(duration, at + side) };
}
