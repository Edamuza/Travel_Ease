export interface Sample { t: number; p: number }

// Positions in CSS pixels, DOM timestamps in ms. Include pointerup so holding
// a displaced sheet still before letting go cancels the fling.
export function velocity(samples: readonly Sample[]) {
  const end = samples[samples.length - 1];
  if (!end) return 0;
  const start = samples.find(s => end.t - s.t <= 80);
  return start && end.t > start.t ? (end.p - start.p) / (end.t - start.t) : 0;
}

export function project(position: number, speed: number) {
  return position + Math.max(-3, Math.min(3, speed)) * 180;
}

export function snap(position: number, stops: readonly [number, ...number[]]) {
  return stops.reduce((best, stop) =>
    Math.abs(position - stop) < Math.abs(position - best) ? stop : best);
}

export function rubberBand(position: number, min: number, max: number) {
  const edge = Math.max(min, Math.min(max, position));
  const beyond = position - edge;
  // Saturate at 64px so a long pull never uncovers the base of the sheet.
  return edge + beyond * 0.55 / (1 + Math.abs(beyond) * 0.55 / 64);
}