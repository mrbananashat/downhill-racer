// Turns the raw numbers from a landing (spin angle, flip angle, pose times)
// into a trick name and a points value.

const TAU = Math.PI * 2;

// Points tables, indexed by number of full rotations (capped at the last entry).
const SPIN_POINTS = [0, 600, 1600, 3200];
const BACKFLIP_POINTS = [0, 900, 2600, 5000];
const FRONTFLIP_POINTS = [0, 1100, 3000, 5600];
const MULTI = ['', '', 'Double ', 'Triple '];

const pick = (table, n) => table[Math.min(n, table.length - 1)];

// Air shorter than this (a bunny hop) earns nothing on its own.
const MIN_AIR = 0.5;

/**
 * @param {object} e land event from BikeController
 * @returns {{ name: string, points: number, sub: string, clean: boolean } | null}
 *   null when the landing isn't worth any points.
 */
export function scoreLanding(e) {
  const parts = [];
  let points = 0;

  // Body tricks first, so names read "Superman Backflip 360".
  if (e.supermanTime > 0.2) {
    parts.push('Superman');
    points += 300 + Math.round(e.supermanTime * 900);
  }
  if (e.noHanderTime > 0.2) {
    parts.push('No Hander');
    points += 250 + Math.round(e.noHanderTime * 700);
  }

  const flips = Math.round(Math.abs(e.flip) / TAU);
  if (flips > 0) {
    const back = e.flip < 0;
    parts.push(`${MULTI[Math.min(flips, 3)]}${back ? 'Backflip' : 'Frontflip'}`);
    points += pick(back ? BACKFLIP_POINTS : FRONTFLIP_POINTS, flips);
  }

  // Spins are counted in half turns, but you can only ride away from whole ones.
  const spinDeg = Math.round(Math.abs(e.spin) / Math.PI) * 180;
  if (spinDeg >= 360) {
    parts.push(String(spinDeg));
    points += pick(SPIN_POINTS, Math.round(spinDeg / 360));
  }

  if (parts.length === 0 && e.airTime < MIN_AIR) return null;

  // Hang time always counts.
  points += Math.round(e.airTime * 150);
  if (parts.length === 0) parts.push(e.airTime > 1.2 ? 'Big Air' : 'Air');

  const clean = e.quality === 'clean';
  points = Math.round(points * (clean ? 1.25 : 0.5));
  const sub = `${clean ? 'Clean landing' : 'Sketchy'} · ${e.airTime.toFixed(1)}s`;
  return { name: parts.join(' '), points, sub, clean };
}
