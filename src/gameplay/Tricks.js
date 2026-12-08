// Turns the raw numbers from a landing (spin angle, flip angle, pose times)
// into a trick name and a points value.

const TAU = Math.PI * 2;

// Points tables, indexed by number of full rotations (capped at the last entry).
const SPIN_POINTS = [0, 600, 1600, 3200];
const BACKFLIP_POINTS = [0, 900, 2600, 5000];
const FRONTFLIP_POINTS = [0, 1100, 3000, 5600];
const WHIP_POINTS = [0, 1400, 3600, 6500];
const BARREL_POINTS = [0, 1500, 4000, 7000];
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
  const superman = e.supermanTime > 0.2;
  const noHander = e.noHanderTime > 0.2;
  if (superman) points += 300 + Math.round(e.supermanTime * 900);
  if (noHander) points += 250 + Math.round(e.noHanderTime * 700);
  // Feet off AND hands off at once is a "Nothing" – worth a big bonus.
  if (superman && noHander) {
    parts.push('Nothing');
    points += 800;
  } else if (superman) parts.push('Superman');
  else if (noHander) parts.push('No Hander');
  if (e.canCanTime > 0.2) {
    parts.push('Can Can');
    points += 350 + Math.round(e.canCanTime * 850);
  }

  const flips = Math.round(Math.abs(e.flip) / TAU);
  if (flips > 0) {
    const back = e.flip < 0;
    parts.push(`${MULTI[Math.min(flips, 3)]}${back ? 'Backflip' : 'Frontflip'}`);
    points += pick(back ? BACKFLIP_POINTS : FRONTFLIP_POINTS, flips);
  }

  // 4x4 barrel rolls (either direction).
  const rolls = Math.round(Math.abs(e.barrel ?? 0) / TAU);
  if (rolls > 0) {
    parts.push(`${MULTI[Math.min(rolls, 3)]}Barrel Roll`);
    points += pick(BARREL_POINTS, rolls);
  }

  // Tailwhips: "Tailwhip", "Double Whip", "Triple Whip".
  const whips = Math.round(Math.abs(e.whip ?? 0) / TAU);
  if (whips > 0) {
    parts.push(whips === 1 ? 'Tailwhip' : `${MULTI[Math.min(whips, 3)]}Whip`);
    points += pick(WHIP_POINTS, whips);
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
