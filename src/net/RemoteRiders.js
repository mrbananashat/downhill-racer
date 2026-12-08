import * as THREE from 'three';
import { createVehicleModel } from '../vehicles/index.js';
import { vehicleType } from '../gameplay/Catalog.js';
import { nameTag } from '../gameplay/Rivals.js';
import { SIZE, writeBike, readBike } from '../gameplay/Replay.js';

/**
 * The other players in an online race, as seen on this screen.
 *
 * Each player's game sends its rider's state about 15 times a second. Those
 * snapshots arrive a little late and a little uneven, so riders are drawn
 * ~120 ms in the past, blending between the two snapshots either side of
 * that moment – smooth movement instead of jumps.
 */
const DELAY = 0.12;
const now = () => performance.now() / 1000;

/** Packs my bike's state for sending. */
export function packState(bike) {
  const f = new Array(SIZE);
  writeBike(f, 0, bike);
  return f.map((v) => Math.round(v * 1000) / 1000); // smaller messages
}

export class RemoteRiders {
  /** @param {(rider) => void} onCrash  a rider just fell off */
  constructor(scene, onCrash) {
    this.scene = scene;
    this.onCrash = onCrash;
    this.map = new Map(); // id -> rider
  }

  get list() {
    return [...this.map.values()];
  }

  add(player) {
    if (this.map.has(player.id)) return;
    const model = createVehicleModel(player.bike, player.colors);
    model.colors = player.colors;
    this.scene.add(model.root);
    const bike = {
      pos: new THREE.Vector3(0, -1000, 0),
      suspension: { front: 0, rear: 0 },
      vehicle: vehicleType(player.bike),
      grip: 1,
      speed: 0,
      moveYaw: 0,
      trackIndex: 0,
      crashed: false,
      remote: true,
    };
    const tag = nameTag(player.name, player.colors.frame ?? '#ff5a1f');
    this.scene.add(tag);
    this.map.set(player.id, { id: player.id, name: player.name, bike, model, tag, frames: [], finished: false, time: null, seen: false });
  }

  remove(id) {
    const r = this.map.get(id);
    if (!r) return;
    r.model.dispose();
    r.tag.material.map.dispose();
    r.tag.material.dispose();
    r.tag.removeFromParent();
    this.map.delete(id);
  }

  /** A state message arrived. */
  state(id, s) {
    const r = this.map.get(id);
    if (!r) return;
    r.frames.push({ t: now(), f: s });
    if (r.frames.length > 30) r.frames.shift();
  }

  finish(id, time) {
    const r = this.map.get(id);
    if (r) {
      r.finished = true;
      r.time = time;
    }
  }

  /** New race: forget positions and results. */
  reset() {
    for (const r of this.map.values()) {
      r.frames.length = 0;
      r.finished = false;
      r.time = null;
      r.seen = false;
      r.bike.pos.set(0, -1000, 0);
      r.bike.crashed = false;
    }
  }

  update(dt, camera) {
    const t = now() - DELAY;
    for (const r of this.map.values()) {
      const fr = r.frames;
      if (!fr.length) {
        r.model.root.visible = r.tag.visible = false;
        continue;
      }
      // Drop snapshots we're past, keeping one before t to blend from.
      while (fr.length > 2 && fr[1].t <= t) fr.shift();
      const a = fr[0];
      const b = fr[1] ?? fr[0];
      const span = b.t - a.t;
      const u = span > 0 ? THREE.MathUtils.clamp((t - a.t) / span, 0, 1) : 1;
      const wasCrashed = r.bike.crashed;
      readBike(a.f, b.f, u, 0, r.bike);
      if (r.bike.crashed && !wasCrashed && r.seen) this.onCrash(r);
      r.seen = true;
      r.model.root.visible = true;
      r.model.update(dt, r.bike);
      const p = r.bike.pos;
      r.tag.position.set(p.x, p.y + 2.35 * (r.bike.vehicle.camera ?? 1), p.z);
      r.tag.visible = camera.position.distanceTo(p) < 120;
    }
  }

  dispose() {
    for (const id of [...this.map.keys()]) this.remove(id);
  }
}
