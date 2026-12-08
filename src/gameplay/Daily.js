import { TRAILS } from '../config.js';
import { SEASONS } from '../world/Seasons.js';
import { mulberry32 } from '../utils/noise.js';

/**
 * The daily challenge: one trail, season and goal, the same for everyone on
 * a given day (it's picked from the date). Complete it once a day for a
 * coin bonus.
 *
 * A goal is { text, mode, check(run) } where `run` is the end-of-run summary
 * built in Game.endRun (score, finished, time, maxAir, maxMultiplier,
 * tricks, nearMisses, place…). `mode` is 'race' if the goal needs a race.
 */

export const DAILY_REWARD = 500;

const GOALS = [
  (r) => {
    const n = [8000, 12000, 16000][Math.floor(r() * 3)];
    return { id: 'score', text: `Score ${n.toLocaleString()} points`, check: (run) => run.score >= n };
  },
  (r) => {
    const n = [1.6, 2.0, 2.4][Math.floor(r() * 3)];
    return { id: 'air', text: `Get ${n.toFixed(1)} s of air in one jump`, check: (run) => run.maxAir >= n };
  },
  (r) => {
    const n = [4, 5, 6][Math.floor(r() * 3)];
    return { id: 'combo', text: `Reach a ×${n} combo`, check: (run) => run.maxMultiplier >= n };
  },
  (r) => {
    const name = ['Backflip', 'Frontflip', '360', 'Superman', 'No Hander'][Math.floor(r() * 5)];
    return { id: 'trick', text: `Land a ${name}`, check: (run) => run.tricks.some((t) => t.includes(name)) };
  },
  (r) => {
    const n = [3, 5][Math.floor(r() * 2)];
    return { id: 'near', text: `${n} near misses in one run`, check: (run) => run.nearMisses >= n };
  },
  () => ({ id: 'podium', text: 'Finish a race in the top 3', mode: 'race', check: (run) => run.place != null && run.place <= 3 && run.finished }),
  () => ({ id: 'win', text: 'Win a race', mode: 'race', check: (run) => run.place === 1 && run.finished }),
  () => ({ id: 'finish', text: 'Reach the finish line', check: (run) => run.finished }),
];

/** Today's date as 'YYYY-MM-DD' (local time). */
export function todayKey(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export function dailyChallenge(date = new Date()) {
  const key = todayKey(date);
  const rng = mulberry32(Number(key.replaceAll('-', '')) * 7 + 13);
  const pool = TRAILS.filter((t) => !t.circuit); // trick goals need jumps
  const trail = pool[Math.floor(rng() * pool.length)];
  const season = SEASONS[Math.floor(rng() * SEASONS.length)];
  const goal = GOALS[Math.floor(rng() * GOALS.length)](rng);
  return { key, trail, season, goal, mode: goal.mode ?? 'score' };
}
