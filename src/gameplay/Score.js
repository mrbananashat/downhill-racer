// Score and combo system.
//
// Two kinds of points:
//  • Steady points (distance travelled, riding fast) go straight into the score.
//  • Action points (tricks, drifts, near misses) go into the current COMBO.
//    Every action raises the multiplier by one (up to x10) and refills the
//    combo timer. When the timer runs out the combo is "banked":
//    pending points × multiplier are added to the score.
//    Crashing loses whatever is still pending.
//
// The timer is paused while airborne or drifting, so you can chain a drift
// into a jump into a trick without the combo running out mid-move.

export const COMBO_WINDOW = 3.5; // seconds to land the next action
const MAX_MULTIPLIER = 10;

const SPEED_THRESHOLD = 45; // km/h above which riding fast earns points
const SPEED_POINTS = 0.6; // points per second per km/h above the threshold
const DRIFT_POINTS = 12; // drift points per metre drifted
const MIN_DRIFT = 0.6; // seconds a drift must last to count
export const FINISH_BONUS = 2000;

export class Score {
  /** @param {(n: object) => void} notify receives UI notifications */
  constructor(notify) {
    this.notify = notify;
    this.reset();
  }

  reset() {
    this.score = 0;
    this.pending = 0;
    this.chain = 0;
    this.timer = 0;
    this.maxMultiplier = 1;
    this.bestTrick = null; // { name, points }
    this.lastDistance = 0;
    this.drift = { time: 0, points: 0 };
    this.counts = { tricks: 0, nearMisses: 0, drifts: 0 };
  }

  get multiplier() {
    return Math.min(MAX_MULTIPLIER, Math.max(1, this.chain));
  }

  /** Called every frame while the run is live. */
  update(dt, bike, distance) {
    // Distance: one point per new metre of trail.
    if (distance > this.lastDistance) {
      this.score += distance - this.lastDistance;
      this.lastDistance = distance;
    }

    // Speed.
    const kmh = bike.speed * 3.6;
    if (kmh > SPEED_THRESHOLD && !bike.crashed) this.score += (kmh - SPEED_THRESHOLD) * SPEED_POINTS * dt;

    // Drifts: points build up while sliding, and are awarded when it ends.
    if (bike.drifting) {
      this.drift.time += dt;
      this.drift.points += bike.speed * DRIFT_POINTS * dt;
    } else if (this.drift.time > 0) {
      if (this.drift.time >= MIN_DRIFT && !bike.crashed) {
        this.counts.drifts++;
        this.action('Drift', Math.round(this.drift.points), `${this.drift.time.toFixed(1)}s slide`);
      }
      this.drift.time = 0;
      this.drift.points = 0;
    }

    // Combo timer.
    if (this.chain > 0 && !bike.airborne && !bike.drifting) {
      this.timer -= dt;
      if (this.timer <= 0) this.bank();
    }
  }

  /** Adds a scoring action to the current combo. */
  action(name, points, sub = '', kind = '') {
    this.pending += points;
    this.chain++;
    this.timer = COMBO_WINDOW;
    this.maxMultiplier = Math.max(this.maxMultiplier, this.multiplier);
    this.notify({ type: 'action', name, points, sub, kind, multiplier: this.multiplier });
  }

  /** A landing scored by scoreLanding(). Also tracks the run's best trick. */
  trick(result) {
    this.counts.tricks++;
    if (!this.bestTrick || result.points > this.bestTrick.points) {
      this.bestTrick = { name: result.name, points: result.points };
    }
    this.action(result.name, result.points, result.sub, result.clean ? 'good' : '');
  }

  nearMiss(gap) {
    this.counts.nearMisses++;
    if (gap < 0.45) this.action('Razor Close', 400, `${gap.toFixed(2)} m`, 'good');
    else this.action('Near Miss', 200, `${gap.toFixed(1)} m`);
  }

  /** Converts the pending combo into score. */
  bank() {
    if (this.chain === 0) return 0;
    const total = Math.round(this.pending * this.multiplier);
    this.score += total;
    this.notify({ type: 'bank', total, multiplier: this.multiplier, chain: this.chain });
    this.pending = 0;
    this.chain = 0;
    this.timer = 0;
    return total;
  }

  /** Crash: the pending combo is gone. */
  lose() {
    if (this.chain > 0) this.notify({ type: 'lost', total: Math.round(this.pending * this.multiplier) });
    this.pending = 0;
    this.chain = 0;
    this.timer = 0;
    this.drift.time = 0;
    this.drift.points = 0;
  }

  addBonus(points) {
    this.score += points;
  }

  /** Score rounded for display. */
  get total() {
    return Math.round(this.score);
  }
}
