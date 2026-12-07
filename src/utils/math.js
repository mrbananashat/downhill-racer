// Small maths helpers shared across the game.

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

export const lerp = (a, b, t) => a + (b - a) * t;

/** Hermite smoothstep. Works with edge0 > edge1 too (gives a falling curve). */
export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Frame-rate independent smoothing: moves `current` towards `target`.
 * `lambda` is roughly "how many times per second" it catches up.
 */
export function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

/** Wraps an angle to the range [-PI, PI]. */
export function wrapAngle(a) {
  return a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
}

/** Interpolates between two angles along the shortest path. */
export function lerpAngle(a, b, t) {
  return a + wrapAngle(b - a) * t;
}

/** Formats seconds as m:ss.t */
export function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

/** Waits one animation frame – lets the browser paint during long loading work. */
export const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
