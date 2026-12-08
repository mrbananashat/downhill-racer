import { TRAILS } from '../config.js';
import { SEASONS } from '../world/Seasons.js';

/**
 * Achievements: one-off goals with a coin reward.
 *
 * Each has a `check(ctx)` that is tried whenever something happens:
 *   ctx.event  – 'trick' (ctx.trick = scored landing), 'run' (ctx.run = end-of-run
 *                summary), 'coins', 'garage', 'daily'
 *   ctx.save   – the save data (for totals like coins owned or trails finished)
 * Optional `progress(save)` returns [done, total] for the list screen.
 */
export const ACHIEVEMENTS = [
  { id: 'first-finish', name: 'First Descent', desc: 'Reach the finish line of any trail', coins: 100, check: (c) => c.event === 'run' && c.run.finished },
  { id: 'big-air', name: 'Hang Time', desc: 'Get 2 seconds of air in one jump', coins: 150, check: (c) => c.event === 'trick' && c.trick.airTime >= 2 },
  { id: 'backflip', name: 'Flip Out', desc: 'Land a Backflip', coins: 150, check: (c) => c.event === 'trick' && /Backflip/.test(c.trick.name) },
  { id: 'frontflip', name: 'Over the Bars', desc: 'Land a Frontflip', coins: 200, check: (c) => c.event === 'trick' && /Frontflip/.test(c.trick.name) },
  { id: 'spin720', name: 'Spin Doctor', desc: 'Land a 720', coins: 300, check: (c) => c.event === 'trick' && /\b(720|1080)\b/.test(c.trick.name) },
  { id: 'double', name: 'Seeing Double', desc: 'Land any Double (flip, whip or roll)', coins: 400, check: (c) => c.event === 'trick' && /Double/.test(c.trick.name) },
  { id: 'tailwhip', name: 'Whiplash', desc: 'Land a Tailwhip', coins: 200, check: (c) => c.event === 'trick' && /Whip/.test(c.trick.name) },
  { id: 'nothing', name: 'Nothing To It', desc: 'Land a Nothing (Superman + No Hander)', coins: 250, check: (c) => c.event === 'trick' && /Nothing/.test(c.trick.name) },
  { id: 'barrel', name: 'Barrel of Laughs', desc: 'Barrel roll a 4x4', coins: 250, check: (c) => c.event === 'trick' && /Barrel/.test(c.trick.name) },
  { id: 'combo8', name: 'Combo King', desc: 'Reach a ×8 combo', coins: 300, check: (c) => c.event === 'run' && c.run.maxMultiplier >= 8 },
  { id: 'score25k', name: 'High Roller', desc: 'Score 25,000 points in one run', coins: 400, check: (c) => c.event === 'run' && c.run.score >= 25000 },
  { id: 'near10', name: 'Close Shave', desc: '10 near misses in one run', coins: 250, check: (c) => c.event === 'run' && c.run.nearMisses >= 10 },
  { id: 'bowling', name: 'Strike!', desc: 'Knock over 5 fans in one run', coins: 150, check: (c) => c.event === 'run' && c.run.knocks >= 5 },
  { id: 'splash', name: 'Making Waves', desc: 'Hit a stream ford at 50 km/h', coins: 150, check: (c) => c.event === 'splash' && c.speed >= 13.9 },
  { id: 'takedown', name: 'Bumper Bikes', desc: 'Knock another rider off their bike', coins: 150, check: (c) => c.event === 'takedown' },
  { id: 'takedown3', name: 'Demolition Derby', desc: 'Knock 3 riders off in one race', coins: 400, check: (c) => c.event === 'takedown' && c.count >= 3 },
  { id: 'online', name: 'Squad Up', desc: 'Finish an online race with friends', coins: 300, check: (c) => c.event === 'run' && c.run.finished && c.run.mode === 'online' },
  { id: 'podium', name: 'Podium', desc: 'Finish a race in the top 3', coins: 200, check: (c) => c.event === 'run' && c.run.finished && c.run.place <= 3 },
  { id: 'win', name: 'Champion', desc: 'Win a race', coins: 400, check: (c) => c.event === 'run' && c.run.finished && c.run.place === 1 },
  { id: 'flawless', name: 'Flawless', desc: 'Win a race without crashing', coins: 600, check: (c) => c.event === 'run' && c.run.finished && c.run.place === 1 && c.run.crashes === 0 },
  { id: 'mx-win', name: 'Moto Master', desc: 'Win a race at Thunder Valley MX', coins: 500, check: (c) => c.event === 'run' && c.run.finished && c.run.place === 1 && c.run.trail === 'thunder-valley-mx' },
  {
    id: 'explorer', name: 'Explorer', desc: 'Finish every trail', coins: 750,
    check: (c) => TRAILS.every((t) => c.save.finishedTrails.includes(t.id)),
    progress: (s) => [TRAILS.filter((t) => s.finishedTrails.includes(t.id)).length, TRAILS.length],
  },
  {
    id: 'seasons', name: 'All Year Round', desc: 'Finish a run in every season', coins: 400,
    check: (c) => SEASONS.every((x) => c.save.finishedSeasons.includes(x.id)),
    progress: (s) => [SEASONS.filter((x) => s.finishedSeasons.includes(x.id)).length, SEASONS.length],
  },
  { id: 'daily', name: 'Daily Grind', desc: 'Complete a daily challenge', coins: 200, check: (c) => c.event === 'daily' },
  {
    id: 'collector', name: 'Collector', desc: 'Own 3 vehicles', coins: 300,
    check: (c) => c.save.ownedBikes.length >= 3,
    progress: (s) => [Math.min(3, s.ownedBikes.length), 3],
  },
  {
    id: 'rich', name: 'Deep Pockets', desc: 'Have 10,000 coins', coins: 500,
    check: (c) => c.save.coins >= 10000,
    progress: (s) => [Math.min(10000, s.coins), 10000],
  },
];

export class Achievements {
  /**
   * @param {Save} save
   * @param {(a: object) => void} onUnlock  shows the "achievement unlocked" toast
   */
  constructor(save, onUnlock) {
    this.save = save;
    this.onUnlock = onUnlock;
  }

  has(id) {
    return !!this.save.data.achievements[id];
  }

  get count() {
    return ACHIEVEMENTS.filter((a) => this.has(a.id)).length;
  }

  /** Tries every locked achievement against what just happened. */
  check(ctx) {
    const full = { ...ctx, save: this.save.data };
    for (const a of ACHIEVEMENTS) {
      if (this.has(a.id)) continue;
      let ok = false;
      try {
        ok = a.check(full);
      } catch {
        ok = false;
      }
      if (ok) {
        this.save.data.achievements[a.id] = Date.now();
        this.save.addCoins(a.coins); // also saves
        this.onUnlock(a);
      }
    }
  }
}
