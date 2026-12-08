import * as THREE from 'three';
import { Ragdoll } from '../world/Ragdoll.js';

/**
 * Riders thrown off their bikes in a crash.
 *
 * When a bike crashes, its rider is hidden and a ragdoll in the same kit is
 * launched from the saddle with the bike's speed, so they tumble down the
 * trail. When the bike is put back on the trail, the rider reappears on it.
 * (4x4 drivers stay inside – the truck rolls over instead.)
 *
 * Every fall is remembered for the run, so the instant replay can show it.
 */
const MAX = 16;
const _push = new THREE.Vector3();

export class Falls {
  constructor(scene, ground) {
    this.scene = scene;
    this.ground = ground;
    this.list = []; // { bike, model, ragdoll, born, end }
    this.clock = 0;
    this.replaying = false;
  }

  /** Throws `bike`'s rider off (model = its vehicle model). */
  fall(bike, model) {
    if (bike.vehicle.halfTrack || !model?.rider) return; // 4x4 drivers stay inside
    if (this.list.some((f) => f.bike === bike && f.end == null)) return;
    if (this.list.length >= MAX) this.list.shift().ragdoll.dispose();
    const c = model.colors ?? {};
    const sp = Math.max(bike.speed, 3);
    _push.set(Math.sin(bike.moveYaw) * sp * 0.8, 2.5 + Math.random() * 1.5 + Math.max(0, bike.vy) * 0.5, Math.cos(bike.moveYaw) * sp * 0.8);
    const person = {
      x: bike.pos.x,
      y: bike.pos.y + 0.35,
      z: bike.pos.z,
      yaw: bike.yaw,
      s: 1,
      colors: { shirt: c.jersey ?? '#d33', pants: c.pants ?? '#222', skin: '#e2b48c', hat: c.helmet ?? '#eee' },
    };
    const ragdoll = new Ragdoll(person, _push, this.ground, this.clock);
    this.scene.add(ragdoll.group);
    model.rider.group.visible = false;
    this.list.push({ bike, model, ragdoll, born: this.clock, end: null });
  }

  /** (`clock` is set by the game to the replay recorder's time.) */
  update(dt) {
    if (this.replaying) return;
    for (const f of this.list) {
      if (f.end != null) continue;
      if (!f.bike.crashed) {
        // Back on the bike.
        f.end = this.clock;
        f.ragdoll.group.visible = false;
        f.model.rider.group.visible = true;
        continue;
      }
      f.ragdoll.update(dt);
    }
  }

  /** Replay: show each fall as it was at run time t (Infinity = now). */
  replayAt(t) {
    for (const f of this.list) {
      const on = t >= f.born && (f.end == null || t < f.end);
      f.ragdoll.group.visible = on;
      if (on) t === Infinity ? f.ragdoll.showLatest() : f.ragdoll.showAt(t - f.born);
    }
    // A rider is hidden while any of their falls is showing.
    for (const f of this.list) f.model.rider.group.visible = true;
    for (const f of this.list) if (f.ragdoll.group.visible) f.model.rider.group.visible = false;
  }

  /** New run (or leaving the world). */
  clear() {
    for (const f of this.list) {
      f.ragdoll.dispose();
      if (f.model.rider) f.model.rider.group.visible = true;
    }
    this.list.length = 0;
    this.clock = 0;
  }
}

/**
 * Bumping into other riders.
 *
 * `riders` are { bike, ai, remote } – you, computer rivals and online players.
 * Two riders closer than their hit radii are pushed apart. If they hit hard
 * enough, whoever got hit falls off (onHit(rider, by, speed)) – but you
 * only get a wobble and lose some speed, so it's you that knocks others off.
 */
export function bump(riders, onHit) {
  for (let a = 0; a < riders.length; a++) {
    for (let b = a + 1; b < riders.length; b++) {
      const A = riders[a].bike;
      const B = riders[b].bike;
      if (A.crashed || B.crashed) continue;
      if (riders[a].remote && riders[b].remote) continue; // they sort it out on their own screens
      const dx = B.pos.x - A.pos.x;
      const dz = B.pos.z - A.pos.z;
      const dy = B.pos.y - A.pos.y;
      const r = (A.vehicle.hitRadius + B.vehicle.hitRadius) * 1.6 + 0.2;
      const d2 = dx * dx + dz * dz;
      if (d2 > r * r || Math.abs(dy) > 1.3) continue;
      const d = Math.sqrt(d2) || 0.01;
      const nx = dx / d;
      const nz = dz / d;
      // Closing speed along the line between them.
      const avx = Math.sin(A.moveYaw) * A.speed;
      const avz = Math.cos(A.moveYaw) * A.speed;
      const bvx = Math.sin(B.moveYaw) * B.speed;
      const bvz = Math.cos(B.moveYaw) * B.speed;
      const closing = (avx - bvx) * nx + (avz - bvz) * nz;
      // Push apart (local bikes only; remote ones move themselves).
      const overlap = (r - d) * 0.5;
      if (!riders[a].remote) {
        A.pos.x -= nx * overlap;
        A.pos.z -= nz * overlap;
      }
      if (!riders[b].remote) {
        B.pos.x += nx * overlap;
        B.pos.z += nz * overlap;
      }
      if (closing < 2.5) continue;
      // Whoever was moving into the other is the rammer.
      const aRams = avx * nx + avz * nz > -(bvx * nx + bvz * nz);
      const [rammer, victim] = aRams ? [riders[a], riders[b]] : [riders[b], riders[a]];
      rammer.bike.speed *= 0.85;
      onHit(victim, rammer, closing);
    }
  }
}
