import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { clamp, damp, lerp, wrapAngle } from '../utils/math.js';
import { VEHICLE_TYPES } from '../gameplay/Catalog.js';

const G = CONFIG.bike.gravity;
const TAU = Math.PI * 2;

// In-air trick tuning.
const SPIN_RATE = 4.6; // rad/s while holding A/D (a 360 takes ~1.4 s)
const FLIP_RATE = 5.4; // rad/s while holding W/S (a flip takes ~1.2 s)
const SPIN_ASSIST = 2.2; // how quickly a released spin settles to the nearest full turn
const FLIP_ASSIST = 2.6; // same for flips
const POSE_RATE = 9; // how fast the rider moves into/out of Superman, No Hander & Can Can
const WHIP_RATE = 8.4; // rad/s: the bike whips round the bars (a tailwhip takes ~0.75 s)
const WHIP_ASSIST = 4;
const BARREL_RATE = 5.2; // rad/s: 4x4 barrel rolls
const BARREL_ASSIST = 2.4;

/**
 * Arcade bike physics (also drives the dirt bikes and 4x4s: see setVehicle).
 *
 * The bike moves in the direction `moveYaw` at `speed`, while gravity along
 * the slope, pedalling, braking and drag change the speed. Height follows the
 * ground until the ground drops away faster than gravity can pull the bike
 * down – that is what launches you off kickers and crests.
 *
 * Emits events (land, crash) that the game reacts to.
 */
export class BikeController {
  constructor(world) {
    this.world = world;
    this.pos = new THREE.Vector3();
    this.events = [];
    this.grip = 1; // season surface grip (winter snow < 1)
    this.trailDrag = 1; // soft trail surfaces (the motocross track) slow you more
    // Bike + rider upgrade stats (see computeStats in gameplay/Catalog.js).
    this.setStats({ topSpeed: CONFIG.bike.maxSpeed, accel: 5.5, handling: 1, air: 1, landing: 1 });
    this.setVehicle(VEHICLE_TYPES.mtb);
    this.near = { i: 0, dist: 0, lat: 0 };
    this.suspension = { front: 0.04, rear: 0.04, vf: 0, vr: 0 };
    this.reset(CONFIG.startIndex, 0);
  }

  /** Applies bike/upgrade stats. Air drag is tuned so `topSpeed` is reachable. */
  setStats(stats) {
    this.stats = stats;
    // Drag ∝ 1/topSpeed², so a faster bike settles at a proportionally higher speed.
    this.dragCoef = 0.0032 * (CONFIG.bike.maxSpeed / stats.topSpeed) ** 2;
  }

  /** Mountain bike, dirt bike or 4x4 (a profile from VEHICLE_TYPES). */
  setVehicle(profile) {
    this.vehicle = profile;
    this.roll = 0; // 4x4s: sideways tilt of the ground under the wheels
  }

  /** Places the bike on the trail at station `i` (`lat` metres right of centre), facing downhill. */
  reset(i, speed, lat = 0) {
    const T = this.world.track;
    this.pos.set(T.px[i] + T.rightX(i) * lat, 0, T.pz[i] + T.rightZ(i) * lat);
    this.yaw = this.moveYaw = T.yaw[i];
    this.speed = speed;
    this.vy = 0;
    this.airborne = false;
    this.airTime = 0;
    this.crashed = false;
    this.crashTime = 0;
    this.steer = 0;
    this.lean = 0;
    this.slip = 0;
    this.drifting = false;
    this.braking = false;
    this.pedalling = false;
    this.offTrack = false;
    this.landingCrouch = 0;
    this.jumpBuffer = 0;
    this.trackIndex = i;
    this.lat = 0;
    this.wheelie = 0; // how far the front wheel is lifted (radians)
    this.wheelieLift = 0; // the model rises by this so the bike pivots on its back wheel
    this.wheelieTime = 0;
    // Tricks.
    this.flip = 0; // extra pitch rotation from flips (radians, unwrapped)
    this.airPitch = 0; // pitch from the jump's arc, without the flip
    this.spinStart = 0; // yaw at take-off, to measure spins
    this.superman = 0; // 0..1 pose blend
    this.noHander = 0; // 0..1 pose blend
    this.canCan = 0; // 0..1 pose blend (one leg kicked over the bike)
    this.whip = 0; // tailwhip: frame rotation round the steering axis (bikes)
    this.barrel = 0; // barrel roll: rotation round the forward axis (4x4s)
    this.trick = { supermanTime: 0, noHanderTime: 0, canCanTime: 0 };
    // Inputs held at take-off are ignored until released (W is usually held
    // when you hit a kicker – it shouldn't start a front flip by itself).
    // Each key is locked separately, so switching from W to S works at once.
    this.lock = { steer: 0, pedal: false, brake: false, grab: false, hands: false, a: false, b: false };
    const g = this.sampleGround();
    this.pos.y = g.mid;
    this.pitch = g.pitch;
    this.prevGround = g.mid;
    this.prevWheel = [g.front, g.rear];
    this.prevWheelVy = [0, 0];
    Object.assign(this.suspension, { front: 0.04, rear: 0.04, vf: 0, vr: 0 });
  }

  /** Ground heights under both wheels (using the bike's facing). */
  sampleGround() {
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const w = this.world;
    const hw = this.vehicle.halfWheelbase;
    const front = w.groundHeight(this.pos.x + fx * hw, this.pos.z + fz * hw);
    const rear = w.groundHeight(this.pos.x - fx * hw, this.pos.z - fz * hw);
    const g = { front, rear, mid: (front + rear) / 2, pitch: Math.atan2(rear - front, hw * 2), roll: 0 };
    const ht = this.vehicle.halfTrack;
    if (ht) {
      // Four wheels: the body also tilts with the ground side to side.
      // The vehicle's left (+x in model space) is (cos yaw, -sin yaw).
      const left = w.groundHeight(this.pos.x + fz * ht, this.pos.z - fx * ht);
      const right = w.groundHeight(this.pos.x - fz * ht, this.pos.z + fx * ht);
      g.roll = Math.atan2(left - right, ht * 2);
      g.mid = Math.max(g.mid, (left + right) / 2);
    }
    return g;
  }

  /**
   * Advances the simulation by dt seconds.
   * @param {object} c controls: { steer -1..1, pedal, brake, drift, jump }
   */
  update(dt, c) {
    if (this.crashed) {
      this.updateCrash(dt);
      return;
    }
    const T = this.world.track;
    this.steer = damp(this.steer, c.steer, 9, dt);
    if (c.jump) this.jumpBuffer = 0.15;
    this.jumpBuffer -= dt;

    const fx = Math.sin(this.moveYaw);
    const fz = Math.cos(this.moveYaw);

    if (!this.airborne) {
      // --- Speed -----------------------------------------------------------
      const w = this.world;
      const ahead = w.groundHeight(this.pos.x + fx * 0.6, this.pos.z + fz * 0.6);
      const behind = w.groundHeight(this.pos.x - fx * 0.6, this.pos.z - fz * 0.6);
      const slope = (ahead - behind) / 1.2;
      let acc = (-G * slope) / Math.sqrt(1 + slope * slope);

      // Auto-pedal when slow so the bike always keeps rolling downhill.
      // (`pedalling` means "on the throttle" for vehicles with an engine.)
      this.pedalling = c.pedal || (this.speed < 5 && !c.brake);
      if (this.vehicle.engine) {
        // Engines pull all the way up to top speed, fading near the limit.
        if (this.pedalling) acc += (c.pedal ? this.stats.accel : 3) * clamp(1 - (this.speed / this.stats.topSpeed) ** 2, 0, 1);
        else acc -= 0.8; // engine braking
      } else if (this.pedalling) {
        acc += (c.pedal ? this.stats.accel : 3) * clamp(1 - this.speed / 15, 0, 1);
      }
      this.braking = c.brake && this.speed > 0.5;
      if (this.braking) acc -= this.vehicle.brake ?? 8.5;

      const off = this.offTrack ? 1 : 0;
      // Off the trail: grass and gravel slow you (capped, so a 300 km/h bike isn't stopped dead).
      const offV = Math.min(this.speed, 35);
      acc -= 0.3 + this.dragCoef * this.trailDrag * this.speed * this.speed + off * (1.4 + 0.012 * offV * offV);

      this.drifting = c.drift && this.speed > 7 && Math.abs(c.steer) > 0.2;
      if (this.drifting) acc -= 2.2;

      this.speed = clamp(this.speed + acc * dt, 0, this.stats.topSpeed);

      // --- Wheelie ------------------------------------------------------------
      // Hold wheelie to lift the front. Throttle lifts it higher – too much
      // and you loop out – and the brake brings it down. Not for 4x4s.
      if (c.wheelie && !this.vehicle.halfTrack && this.speed > 2.5 && !this.drifting) {
        const target = 0.36 + (c.pedal ? 0.36 : 0) - (c.brake ? 0.5 : 0);
        this.wheelie = damp(this.wheelie, Math.max(0, target), c.pedal ? 1.5 : 3.2, dt);
        if (this.wheelie > 0.64) {
          this.endWheelie();
          this.crash('Looped out!');
          return;
        }
      } else {
        this.wheelie = damp(this.wheelie, 0, 6, dt);
      }
      if (this.wheelie > 0.2) this.wheelieTime += dt;
      else if (this.wheelie < 0.08) this.endWheelie();

      // --- Steering --------------------------------------------------------
      const grip = (this.drifting ? 1.6 : 1) * (1 - Math.min(0.55, this.wheelie));
      let rate = lerp(2.3, 1.05, clamp(this.speed / 24, 0, 1)) * clamp(this.speed / 2.5, 0, 1) * grip * this.stats.handling * this.grip;
      // Road racers: the tyres can only hold so much, so the faster you go the wider you turn.
      if (this.vehicle.maxLateral) rate = Math.min(rate, (this.vehicle.maxLateral * this.grip * this.stats.handling) / Math.max(this.speed, 1));
      this.moveYaw -= this.steer * rate * dt;
      // While drifting the rear steps out, so the bike faces into the turn.
      this.slip = damp(this.slip, this.drifting ? -this.steer * 0.5 * (2 - this.grip) : 0, this.drifting ? 5 : 8, dt);
      this.yaw = this.moveYaw + this.slip;

      // --- Lean ------------------------------------------------------------
      const leanAmount = this.drifting ? this.vehicle.lean * 1.36 : this.vehicle.lean;
      const leanTarget = this.steer * clamp(this.speed / 9, 0, 1) * leanAmount;
      this.lean = damp(this.lean, leanTarget, 7, dt);
      this.superman = damp(this.superman, 0, POSE_RATE * 1.5, dt);
      this.noHander = damp(this.noHander, 0, POSE_RATE * 1.5, dt);
      this.canCan = damp(this.canCan, 0, POSE_RATE * 1.5, dt);
    } else {
      this.airTime += dt;
      this.updateTricks(dt, c);
      this.slip = wrapAngle(this.yaw - this.moveYaw);
      this.speed -= 0.0012 * this.speed * this.speed * dt;
      this.lean = damp(this.lean, 0, 3, dt);
      this.pedalling = false;
      this.braking = false;
      this.drifting = false;
    }

    // --- Horizontal movement -------------------------------------------------
    this.pos.x += Math.sin(this.moveYaw) * this.speed * dt;
    this.pos.z += Math.cos(this.moveYaw) * this.speed * dt;

    // --- Vertical movement ---------------------------------------------------
    const g = this.sampleGround();
    this.vy -= G * dt;
    this.pos.y += this.vy * dt;

    const rise = g.mid - this.pos.y;
    if (!this.airborne && rise > this.vehicle.clip && rise > this.speed * dt * 0.9 && this.speed > 3) {
      // Ground jumped up in front of us (side of a kicker, a rock face).
      // A steep-but-smooth kicker lip at speed also rises fast, so this
      // only counts when the step is steeper than ~45° over the frame.
      this.crash('Clipped it!');
      return;
    }

    if (this.pos.y <= g.mid) {
      if (this.airborne) this.land(g);
      this.pos.y = g.mid;
      this.vy = (g.mid - this.prevGround) / dt;
    } else if (!this.airborne) {
      // Ground falls away: stick to it over small undulations, otherwise fly.
      // On a jump, a sudden change of slope (the lip of a tabletop, the crest
      // of a whoop) also launches you, even though the ground doesn't drop.
      const groundVy = (g.mid - this.prevGround) / dt;
      const popped = this.vy - groundVy > 1.5 && this.speed > 4 && this.world.jumps.heightAt(this.pos.x, this.pos.z) > 0.25;
      if (!popped && this.pos.y - g.mid < 0.1 + this.speed * 0.004) {
        this.pos.y = g.mid;
        this.vy = (g.mid - this.prevGround) / dt;
      } else {
        this.takeOff(c);
      }
    }
    // Bunny hop.
    if (!this.airborne && this.jumpBuffer > 0) {
      this.vy = Math.max(this.vy, 0) + this.vehicle.hop;
      this.pos.y += 0.02;
      this.takeOff(c);
      this.jumpBuffer = 0;
    }
    this.prevGround = g.mid;

    // --- Pitch -----------------------------------------------------------------
    if (this.airborne) {
      // Nose follows the arc of the jump, plus any flip rotation.
      this.airPitch = damp(this.airPitch, -Math.atan2(this.vy, Math.max(this.speed, 1)) * 0.7, 2.5, dt);
      this.pitch = this.airPitch + this.flip;
    } else {
      this.pitch = damp(this.pitch, g.pitch - this.wheelie, 18, dt);
    }
    this.wheelieLift = damp(this.wheelieLift, this.airborne ? 0 : this.vehicle.halfWheelbase * Math.sin(this.wheelie), 25, dt);
    // 4x4s sit on the ground across their width too (lean adds body roll).
    this.roll = this.airborne ? damp(this.roll, 0, 2, dt) : damp(this.roll, g.roll, 14, dt);

    this.updateSuspension(dt, g);
    this.landingCrouch = damp(this.landingCrouch, 0, 3, dt);

    // --- Where are we on the trail? ----------------------------------------------
    T.nearestLocal(this.pos.x, this.pos.z, this.trackIndex, 30, this.near);
    this.trackIndex = this.near.i;
    this.lat = this.near.lat;
    this.offTrack = Math.abs(this.lat) > T.halfWidth + 0.5 && this.world.jumps.heightAt(this.pos.x, this.pos.z) === 0;
    if (this.near.dist > (this.airborne ? 90 : 45)) {
      this.crash('Off course');
      return;
    }

    // --- Obstacles -----------------------------------------------------------------
    const r = this.vehicle.hitRadius;
    const hit = this.world.hitObstacle(this.pos.x, this.pos.z, r, this.pos.y);
    if (hit && hit.person !== undefined && this.speed > 3) {
      // Spectators don't stop you: they go flying (ragdolls) and you lose speed.
      this.knockFans(r);
    } else if (hit) {
      if (this.speed > 5) {
        this.crash(hit.reason ?? 'Bailed!');
      } else {
        // Slow bump: push the bike out of the obstacle.
        const dx = this.pos.x - hit.x;
        const dz = this.pos.z - hit.z;
        const d = Math.hypot(dx, dz) || 1;
        this.pos.x = hit.x + (dx / d) * (hit.r + r + 0.01);
        this.pos.z = hit.z + (dz / d) * (hit.r + r + 0.01);
        this.speed *= 0.3;
      }
    }
  }

  /** Sends every spectator you're touching flying, and slows you down. */
  knockFans(r) {
    const crowd = this.world.crowd;
    const fx = Math.sin(this.moveYaw);
    const fz = Math.cos(this.moveYaw);
    let hit;
    let count = 0;
    while ((hit = crowd.hit(this.pos.x, this.pos.z, r, this.pos.y)) && count < 8) {
      // Thrown forwards with the bike, away from its path, and up.
      const ax = hit.x - this.pos.x;
      const az = hit.z - this.pos.z;
      const side = Math.sign(ax * fz - az * fx) || 1;
      const v = this.speed;
      const push = new THREE.Vector3(fx * v * 0.75 + fz * side * v * 0.25, 2.5 + v * 0.18, fz * v * 0.75 - fx * side * v * 0.25);
      crowd.knock(hit.person, push);
      count++;
    }
    this.speed *= Math.pow(0.82, count);
    this.events.push({ type: 'knock', count });
  }

  /** A wheelie has come down: score it if it lasted. */
  endWheelie() {
    if (this.wheelieTime > 0.8) this.events.push({ type: 'wheelie', time: this.wheelieTime });
    this.wheelieTime = 0;
  }

  takeOff(c) {
    this.endWheelie();
    this.wheelie = 0;
    this.events.push({ type: 'takeoff' });
    this.airborne = true;
    this.airTime = 0;
    this.airPitch = this.pitch;
    this.flip = 0;
    this.spinStart = this.yaw;
    this.trick.supermanTime = 0;
    this.trick.noHanderTime = 0;
    this.trick.canCanTime = 0;
    this.whip = 0;
    this.barrel = 0;
    this.lock.steer = Math.abs(c.steer) > 0.1 ? Math.sign(c.steer) : 0;
    this.lock.pedal = c.pedal;
    this.lock.brake = c.brake;
    this.lock.grab = c.drift;
    this.lock.hands = c.jumpHeld;
    this.lock.a = c.trickA;
    this.lock.b = c.trickB;
  }

  /**
   * In-air controls:
   *   A / D      spin (360, 720…)
   *   W / S      front flip / backflip
   *   Shift      Superman (feet off the pedals, legs stretched back)
   *   Space      No Hander (arms off the bars)
   *   Q          Tailwhip (the bike whips round under you)  · 4x4: barrel roll left
   *   E          Can Can (one leg kicked over the bike)    · 4x4: barrel roll right
   * Releasing a spin or flip lets it settle towards the nearest full turn,
   * so a nearly-complete rotation can still be landed.
   */
  updateTricks(dt, c) {
    const L = this.lock;
    if (Math.sign(c.steer) !== L.steer) L.steer = 0;
    if (!c.pedal) L.pedal = false;
    if (!c.brake) L.brake = false;
    if (!c.drift) L.grab = false;
    if (!c.jumpHeld) L.hands = false;
    if (!c.trickA) L.a = false;
    if (!c.trickB) L.b = false;
    const qIn = c.trickA && !L.a;
    const eIn = c.trickB && !L.b;

    // Spin around the vertical axis.
    const spinIn = L.steer ? 0 : c.steer;
    if (spinIn !== 0) this.yaw -= spinIn * SPIN_RATE * this.stats.air * dt;
    else this.yaw -= wrapAngle(this.yaw - this.moveYaw) * (1 - Math.exp(-SPIN_ASSIST * dt));

    // Flip around the axles' axis (positive pitch = nose down).
    const flipIn = (c.pedal && !L.pedal ? 1 : 0) - (c.brake && !L.brake ? 1 : 0);
    if (flipIn !== 0) this.flip += flipIn * FLIP_RATE * this.stats.air * dt;
    else this.flip = damp(this.flip, Math.round(this.flip / TAU) * TAU, FLIP_ASSIST, dt);

    if (!this.vehicle.bodyTricks) {
      // 4x4: Q / E barrel-roll the whole truck round its length.
      const rollIn = (qIn ? 1 : 0) - (eIn ? 1 : 0);
      if (rollIn !== 0) this.barrel += rollIn * BARREL_RATE * this.stats.air * dt;
      else this.barrel = damp(this.barrel, Math.round(this.barrel / TAU) * TAU, BARREL_ASSIST, dt);
      return;
    }

    // Tailwhip: the frame swings round the steering axis while you hold the bars.
    if (qIn) this.whip += WHIP_RATE * this.stats.air * dt;
    else this.whip = damp(this.whip, Math.round(this.whip / TAU) * TAU, WHIP_ASSIST, dt);

    // Body tricks: blend the pose in/out and time how long it is held.
    // (Not possible from the driver's seat of a 4x4.)
    this.superman = damp(this.superman, !L.grab && c.drift ? 1 : 0, POSE_RATE, dt);
    this.noHander = damp(this.noHander, !L.hands && c.jumpHeld ? 1 : 0, POSE_RATE, dt);
    this.canCan = damp(this.canCan, eIn ? 1 : 0, POSE_RATE, dt);
    if (this.superman > 0.7) this.trick.supermanTime += dt;
    if (this.noHander > 0.7) this.trick.noHanderTime += dt;
    if (this.canCan > 0.7) this.trick.canCanTime += dt;
  }

  land(g) {
    const impact = Math.max(0, -this.vy);
    const yawErr = Math.abs(wrapAngle(this.yaw - this.moveYaw));
    const pitchErr = Math.abs(wrapAngle(this.pitch - g.pitch));
    const airTime = this.airTime;
    const spin = this.yaw - this.spinStart;
    const flip = this.flip;
    const whip = this.whip;
    const barrel = this.barrel;
    this.airborne = false;
    // Drop whole turns so the ground-following pitch doesn't "unwind" a flip.
    this.pitch = g.pitch + wrapAngle(this.pitch - g.pitch);
    this.flip = 0;

    if (this.superman > 0.45) return this.crash('Feet off the pedals!');
    if (this.noHander > 0.45) return this.crash('No hands on the bars!');
    if (this.canCan > 0.45) return this.crash('Leg still over the bike!');
    const tol = this.stats.landing; // upgrades widen every landing window
    const whipErr = Math.abs(wrapAngle(whip));
    const rollErr = Math.abs(wrapAngle(barrel));
    this.whip = 0;
    if (whipErr > 0.9 * tol) return this.crash('Tailwhip not caught!');
    if (rollErr > 0.8 * tol) return this.crash(rollErr > 2 ? 'Landed on the roof!' : 'Rolled it!');
    if ((airTime > 0.25 && yawErr > 1.25 * tol) || pitchErr > 0.85 * tol) return this.crash('Bad landing');
    this.barrel = 0;

    let quality = 'clean';
    if (yawErr > 0.5 * tol || pitchErr > 0.45 * tol || whipErr > 0.4 * tol || rollErr > 0.35 * tol) {
      quality = 'sketchy';
      this.speed *= 0.75;
    }
    // Carry the new facing into the travel direction (spins realign the bike).
    this.moveYaw = this.yaw - clamp(wrapAngle(this.yaw - this.moveYaw), -0.25, 0.25);
    this.slip = wrapAngle(this.yaw - this.moveYaw);

    this.suspension.vf += impact * 0.09;
    this.suspension.vr += impact * 0.11;
    this.landingCrouch = clamp(impact * 0.05, 0, 0.45);
    this.events.push({
      type: 'land',
      airTime,
      impact,
      quality,
      spin,
      flip,
      whip,
      barrel,
      supermanTime: this.trick.supermanTime,
      noHanderTime: this.trick.noHanderTime,
      canCanTime: this.trick.canCanTime,
    });
  }

  /** Spring-damper per wheel, excited by bumps under each tyre. */
  updateSuspension(dt, g) {
    const s = this.suspension;
    const wheels = [g.front, g.rear];
    for (let k = 0; k < 2; k++) {
      const wheelVy = (wheels[k] - this.prevWheel[k]) / dt;
      const dv = clamp(wheelVy - this.prevWheelVy[k], -6, 6);
      this.prevWheel[k] = wheels[k];
      this.prevWheelVy[k] = wheelVy;
      const key = k === 0 ? 'front' : 'rear';
      const vkey = k === 0 ? 'vf' : 'vr';
      if (!this.airborne) s[vkey] += dv * 0.35;
      const rest = this.airborne ? 0 : 0.04 + (this.braking && k === 0 ? 0.03 : 0);
      s[vkey] += (-180 * (s[key] - rest) - 16 * s[vkey]) * dt;
      s[key] = clamp(s[key] + s[vkey] * dt, -0.01, this.vehicle.travel);
    }
  }

  crash(reason) {
    if (this.crashed) return;
    this.crashed = true;
    this.crashTime = 0;
    this.crashSide = this.lean >= 0 ? 1 : -1;
    this.wheelie = 0;
    this.wheelieTime = 0;
    this.airborne = false;
    this.pitch = wrapAngle(this.pitch);
    this.flip = 0;
    this.whip = 0;
    this.barrel = wrapAngle(this.barrel); // a 4x4 crashing mid-roll may stay on its roof
    this.events.push({ type: 'crash', reason });
  }

  /** The bike slides and topples over; the game respawns it after a moment. */
  updateCrash(dt) {
    this.crashTime += dt;
    this.speed = Math.max(0, this.speed - 14 * dt);
    this.pos.x += Math.sin(this.moveYaw) * this.speed * dt;
    this.pos.z += Math.cos(this.moveYaw) * this.speed * dt;
    const g = this.sampleGround();
    this.pos.y = damp(this.pos.y, g.mid, 10, dt);
    this.lean = damp(this.lean, this.crashSide * 1.45, 6, dt);
    this.yaw += this.crashSide * this.speed * 0.08 * dt;
    this.pitch = damp(this.pitch, g.pitch, 5, dt);
    this.superman = damp(this.superman, 0, 6, dt);
    this.noHander = damp(this.noHander, 0, 6, dt);
    this.canCan = damp(this.canCan, 0, 6, dt);
    this.barrel = damp(this.barrel, Math.abs(this.barrel) > Math.PI / 2 ? Math.sign(this.barrel) * Math.PI : 0, 4, dt);
    this.pedalling = false;
  }
}
