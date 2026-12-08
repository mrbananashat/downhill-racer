import * as THREE from 'three';
import { BikeController } from '../bike/BikeController.js';
import { createVehicleModel } from '../vehicles/index.js';
import { BIKES, OUTFITS, PAINT_SWATCHES, RIM_SWATCHES, vehicleType } from './Catalog.js';
import { clamp, wrapAngle } from '../utils/math.js';

/**
 * Computer-controlled riders for Race mode.
 *
 * Each rival rides the same physics as you (a BikeController) on a bike of
 * the same kind as yours. The "AI" is a simple driver:
 *   - steer towards a point a little way down the trail, on its own line
 *   - throttle/pedal, but slow down for tight corners coming up
 *   - fly straight in the air (and sometimes show off with a No Hander)
 * Rivals have different skill levels, and a gentle "rubber band" keeps the
 * pack together: riders far behind you get a small boost, far ahead ease off.
 * If a rival crashes it is back on the trail a moment later.
 */

const NAMES = ['Kai', 'Marta', 'Jonas', 'Lena', 'Sora', 'Finn', 'Ava', 'Mateo', 'Ines', 'Rhys'];
// Skill = share of your bike's power and speed (the first rival is the fastest).
const SKILLS = [1.0, 0.975, 0.95, 0.925, 0.9];
// Start grid: [stations ahead of the start, metres right of centre].
export const GRID = [
  [6, 1.3], // you
  [6, -1.3],
  [2, 1.3],
  [2, -1.3],
  [-2, 0],
];

const pick = (list) => list[Math.floor(Math.random() * list.length)];

export class Rivals {
  /**
   * @param {World} world
   * @param {object} o  count, type (vehicle type id), stats (your stats), startIndex,
   *                    grip and trailDrag (the trail surface, same as yours)
   */
  constructor(world, scene, { count, type, stats, startIndex, grip = 1, trailDrag = 1 }) {
    this.world = world;
    this.list = [];
    const bikes = BIKES.filter((b) => (b.type ?? 'mtb') === type);
    const names = [...NAMES].sort(() => Math.random() - 0.5);
    for (let k = 0; k < count; k++) {
      const def = pick(bikes);
      const outfit = pick(OUTFITS);
      const colors = {
        ...def.paint,
        frame: pick(PAINT_SWATCHES),
        rim: pick(RIM_SWATCHES),
        number: 10 + Math.floor(Math.random() * 89),
        jersey: outfit.jersey,
        jerseyAccent: outfit.jerseyAccent,
        pants: outfit.pants,
        helmet: outfit.helmet,
      };
      const model = createVehicleModel(def.id, colors);
      scene.add(model.root);
      const bike = new BikeController(world);
      bike.setVehicle(vehicleType(def.id));
      bike.grip = grip;
      bike.trailDrag = trailDrag;
      const skill = SKILLS[k] ?? 0.9;
      const base = {
        ...stats,
        topSpeed: stats.topSpeed * skill,
        accel: stats.accel * skill,
        landing: stats.landing * 1.4, // they don't do risky tricks
      };
      bike.setStats(base);
      const [ahead, lat] = GRID[k + 1];
      const r = {
        name: names[k],
        number: colors.number,
        bike,
        model,
        base,
        grid: { i: Math.max(0, startIndex + ahead), lat },
        line: lat * 0.6, // each rider keeps to their own line
        lineGoal: lat * 0.6,
        showOff: Math.random() < 0.5,
        tag: nameTag(names[k], colors.frame),
      };
      scene.add(r.tag);
      this.list.push(r);
    }
    this.reset();
  }

  /** Back to the start grid. */
  reset() {
    for (const r of this.list) {
      r.bike.reset(r.grid.i, 0, r.grid.lat);
      r.bike.events.length = 0;
      r.finished = false;
      r.time = null;
      r.respawn = 0;
      r.model.update(0, r.bike);
    }
  }

  /** Physics step for every rival (called alongside the player's physics). */
  step(dt, racing) {
    const finish = this.world.finishIndex;
    for (const r of this.list) {
      const b = r.bike;
      const c = racing && !r.finished ? this.drive(r) : this.coast(r);
      b.update(dt, c);
      for (const e of b.events) {
        if (e.type !== 'crash') continue;
        r.respawn = 1.4;
        this.onCrash?.(r);
      }
      b.events.length = 0;
      if (b.crashed && r.respawn > 0) {
        r.respawn -= dt;
        if (r.respawn <= 0) b.reset(Math.min(finish, b.trackIndex + 2), 8, r.line);
      }
    }
  }

  /** Per-frame: race clock, finish line, rubber band, models and name tags. */
  update(dt, clock, playerIndex, camera) {
    const finish = this.world.finishIndex;
    const ds = this.world.track.ds;
    for (const r of this.list) {
      if (!r.finished && r.bike.trackIndex >= finish) {
        r.finished = true;
        r.time = clock;
      }
      // Rubber band: within ±5% depending on the gap to you (in metres).
      const gap = (r.bike.trackIndex - playerIndex) * ds;
      const k = 1 - clamp(gap / 80, -1, 1) * 0.05;
      if (Math.abs((r.k ?? 1) - k) > 0.004) {
        r.k = k;
        r.bike.setStats({ ...r.base, topSpeed: r.base.topSpeed * k, accel: r.base.accel * k });
      }
      // Wander slowly between lines so they don't ride nose to tail.
      if (Math.random() < dt * 0.25) r.lineGoal = (Math.random() - 0.5) * this.world.track.halfWidth * 1.1;
      r.line += clamp(r.lineGoal - r.line, -dt * 0.6, dt * 0.6);

      r.model.update(dt, r.bike);
      const p = r.bike.pos;
      r.tag.position.set(p.x, p.y + 2.35 * (r.bike.vehicle.camera ?? 1), p.z);
      r.tag.visible = camera.position.distanceTo(p) < 90;
    }
  }

  /** Steering, throttle and brakes for one rival. */
  drive(r) {
    const b = r.bike;
    const T = this.world.track;
    const c = { steer: 0, pedal: false, brake: false, drift: false, jump: false, jumpHeld: false, trickA: false, trickB: false };
    if (b.airborne) {
      // Show off on big air, but let go well before landing.
      if (r.showOff && b.vehicle.bodyTricks && b.airTime > 0.25 && b.vy > -2.5) c.jumpHeld = true;
      return c;
    }
    const look = clamp(Math.round((6 + b.speed * 0.55) / T.ds), 6, 30);
    const i = Math.min(T.count - 1, b.trackIndex + look);
    const tx = T.px[i] + T.rightX(i) * r.line;
    const tz = T.pz[i] + T.rightZ(i) * r.line;
    const want = Math.atan2(tx - b.pos.x, tz - b.pos.z);
    c.steer = clamp(wrapAngle(b.moveYaw - want) * 2.4, -1, 1);
    // Corner speed: every bend ahead sets a safe speed, and we must be able to
    // brake down to it in the distance left. (Fast road bikes look far ahead.)
    const lateral = (b.vehicle.maxLateral ?? 13) * 0.85 * b.grip;
    const brake = (b.vehicle.brake ?? 8.5) * 0.7;
    const range = Math.max(55, (b.speed * b.speed) / (2 * brake) + 25);
    let allowed = Infinity;
    for (let d = 12; d < range; d += 3) {
      const k = Math.min(T.count - 1, b.trackIndex + Math.round(d / T.ds));
      const safe = Math.sqrt(lateral / Math.max(Math.abs(T.curv[k]), 0.0008));
      allowed = Math.min(allowed, Math.sqrt(safe * safe + 2 * brake * Math.max(0, d - 10)));
    }
    c.pedal = b.speed < allowed * 0.97;
    c.brake = b.speed > allowed * 1.04;
    return c;
  }

  /** After the finish (or before the start): roll to a stop along the trail. */
  coast(r) {
    const b = r.bike;
    const T = this.world.track;
    const want = T.yaw[Math.min(T.count - 1, b.trackIndex + 6)];
    return { steer: clamp(wrapAngle(b.moveYaw - want) * 2, -1, 1), pedal: false, brake: r.finished, drift: false, jump: false, jumpHeld: false, trickA: false, trickB: false };
  }

  dispose() {
    for (const r of this.list) {
      r.model.dispose();
      r.tag.material.map.dispose();
      r.tag.material.dispose();
      r.tag.removeFromParent();
    }
    this.list.length = 0;
  }
}

/** A name label that floats above a rival (same size on screen at any distance). */
export function nameTag(name, color) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(10, 14, 22, 0.72)';
  g.beginPath();
  g.roundRect(4, 8, 248, 48, 24);
  g.fill();
  g.fillStyle = color;
  g.beginPath();
  g.arc(34, 32, 11, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff';
  g.font = '800 28px system-ui, sans-serif';
  g.textBaseline = 'middle';
  g.fillText(name.toUpperCase(), 56, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthWrite: false, transparent: true }));
  sprite.scale.set(0.12, 0.03, 1);
  sprite.renderOrder = 5;
  return sprite;
}
