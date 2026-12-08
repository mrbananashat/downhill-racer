// Detects close passes by trees and boulders.
//
// While an obstacle is within RANGE metres of the bike we remember the
// closest gap. When it drops out of range (we've passed it without hitting
// it) the near miss is reported.

const RANGE = 1.2; // gap (metres) that counts as "near"
const MIN_SPEED = 9; // m/s – no points for tiptoeing past at walking pace

export class NearMiss {
  constructor(world) {
    this.world = world;
    this.tracking = new Map(); // obstacle -> closest gap so far
    this.seen = new Set();
  }

  reset() {
    this.tracking.clear();
  }

  /**
   * @param {BikeController} bike
   * @param {(gap: number) => void} onMiss called once per obstacle passed
   */
  update(bike, onMiss) {
    if (bike.crashed) {
      this.tracking.clear();
      return;
    }
    const { x, z } = bike.pos;
    const radius = bike.vehicle.hitRadius; // matches the crash checks
    const seen = this.seen;
    seen.clear();
    this.world.vegetation.colliders.query(x, z, (o) => {
      if (bike.pos.y > o.top) return false; // flying high over it isn't a near miss
      const gap = Math.hypot(x - o.x, z - o.z) - o.r - radius;
      if (gap < RANGE) {
        seen.add(o);
        const prev = this.tracking.get(o);
        this.tracking.set(o, prev === undefined ? gap : Math.min(prev, gap));
      }
      return false; // keep searching
    });

    for (const [o, gap] of this.tracking) {
      if (seen.has(o)) continue;
      this.tracking.delete(o);
      if (bike.speed >= MIN_SPEED) onMiss(Math.max(0, gap));
    }
  }
}
