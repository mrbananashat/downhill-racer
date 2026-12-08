import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../utils/noise.js';
import { sharedUniforms } from './materials.js';
import { smoothstep } from '../utils/math.js';
import { Ragdoll } from './Ragdoll.js';

const MAX_RAGDOLLS = 24; // older ones get back up

/**
 * Spectators lining the kickers and the finish, behind marker tape.
 *
 * Everyone is one InstancedMesh, so hundreds of people cost a single draw
 * call. Their animation runs in the vertex shader: people near the rider jump
 * up and down and wave their arms, and everyone nearby goes wild for a moment
 * after a good trick (cheer()).
 *
 * Ride into someone and they go flying as a ragdoll (see Ragdoll.js): their
 * instance is hidden and a separate physics body takes over until the run
 * is restarted.
 */

// Body part ids (stored per vertex) → which colour the part gets.
const SKIN = 0;
const SHIRT = 1;
const PANTS = 2;
const HAT = 3;
const SHOES = 4;

/** One low-poly person, ~1.75 m tall, facing +z. */
function personGeometry() {
  const parts = [];
  const add = (geo, part, arm, x, y, z) => {
    geo.translate(x, y, z);
    const n = geo.attributes.position.count;
    geo.setAttribute('aPart', new THREE.Float32BufferAttribute(new Array(n).fill(part), 1));
    geo.setAttribute('aArm', new THREE.Float32BufferAttribute(new Array(n).fill(arm), 1));
    geo.deleteAttribute('uv');
    parts.push(geo.index ? geo.toNonIndexed() : geo);
  };
  const torso = () => {
    const g = new THREE.CylinderGeometry(0.21, 0.17, 0.6, 9);
    g.scale(1, 1, 0.62);
    return g;
  };
  for (const s of [-1, 1]) {
    add(new THREE.CylinderGeometry(0.075, 0.062, 0.82, 7), PANTS, 0, s * 0.1, 0.45, 0); // leg
    add(new THREE.BoxGeometry(0.13, 0.08, 0.25), SHOES, 0, s * 0.1, 0.04, 0.04);
    add(new THREE.CylinderGeometry(0.058, 0.048, 0.6, 7), SHIRT, s, s * 0.27, 1.13, 0); // arm
    add(new THREE.IcosahedronGeometry(0.055, 0), SKIN, s, s * 0.27, 0.8, 0); // hand
  }
  add(torso(), SHIRT, 0, 0, 1.15, 0);
  add(new THREE.CylinderGeometry(0.17, 0.15, 0.12, 9).scale(1, 1, 0.62), PANTS, 0, 0, 0.84, 0); // hips
  add(new THREE.CylinderGeometry(0.05, 0.06, 0.08, 6), SKIN, 0, 0, 1.48, 0); // neck
  add(new THREE.IcosahedronGeometry(0.12, 2).scale(0.92, 1.08, 1), SKIN, 0, 0, 1.6, 0.01);
  add(new THREE.SphereGeometry(0.128, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), HAT, 0, 0, 1.64, -0.005); // hair / beanie
  const geo = mergeGeometries(parts);
  geo.computeVertexNormals();
  return geo;
}

const SHIRTS = ['#e5243b', '#ff8a1f', '#ffd21a', '#2ea05a', '#2f86ff', '#7b3fe4', '#ff5fa2', '#f2f2ee', '#22262c', '#1fb6ff', '#c8ff2e'];
const PANTS_C = ['#2a3242', '#3b3f46', '#5a4a38', '#1d1f24', '#4b5e78', '#6b6255'];
const HATS = ['#3a2a1e', '#1a1a1a', '#6b4a2a', '#c9a56a', '#e5243b', '#2f86ff', '#ffd21a', '#f2f2ee'];
const SKINS = ['#f1c7a5', '#e0ac85', '#c68863', '#8d5a3c', '#5e3b26', '#f6d7bd'];

export class Crowd {
  /**
   * @param {object} o
   *   track, terrain, jumps, colliders (vegetation), waterLevel,
   *   startIndex, finishIndex, seed, winter
   */
  constructor({ track, terrain, jumps, colliders, waterLevel, startIndex, finishIndex, seed, winter, standBack = 0, extraLines = [], wet = () => false }) {
    const rng = mulberry32(seed + 11);
    // What ragdolls land on: the ground plus any jump under them.
    this.ground = (x, z) => terrain.heightAt(x, z) + jumps.heightAt(x, z);
    this.ragdolls = [];
    const pick = (list) => list[Math.floor(rng() * list.length)];
    this.group = new THREE.Group();
    this.group.name = 'crowd';
    this.people = []; // { x, z } – also used for collisions
    this.spots = []; // crowd centres, for cheering and the crowd sound
    const posts = [];
    const tapes = [];

    const slopeOk = (x, z) => {
      const h = terrain.heightAt(x, z);
      if (h < waterLevel + 1 || wet(x, z)) return false;
      const dx = terrain.heightAt(x + 0.6, z) - terrain.heightAt(x - 0.6, z);
      const dz = terrain.heightAt(x, z + 0.6) - terrain.heightAt(x, z - 0.6);
      return Math.hypot(dx, dz) < 0.9; // not on a steep bank
    };
    const clearOfTrees = (x, z) => {
      let blocked = false;
      colliders.query(x, z, (o) => {
        if (Math.hypot(x - o.x, z - o.z) < o.r + 0.5) blocked = true;
        return blocked;
      });
      return !blocked && jumps.heightAt(x, z) === 0;
    };

    /**
     * A crowd on one side of the trail from station i0 to i1.
     * @param side   +1 right, -1 left
     * @param rows   how many people deep
     * @param every  metres between people along the trail
     */
    const line = (i0, i1, side, rows, every, back = standBack) => {
      const edge = track.halfWidth + 1.6 + back;
      let added = 0;
      let cx = 0;
      let cz = 0;
      const step = Math.max(1, Math.round(every / track.ds));
      for (let i = Math.max(0, i0); i <= Math.min(track.count - 1, i1); i += step) {
        const rx = track.rightX(i) * side;
        const rz = track.rightZ(i) * side;
        for (let r = 0; r < rows; r++) {
          if (rng() < 0.18) continue; // gaps make it look natural
          const lat = edge + 0.9 + r * 0.85 + rng() * 0.4;
          const jitter = (rng() - 0.5) * every * 0.5;
          const x = track.px[i] + rx * lat + track.tx[i] * jitter;
          const z = track.pz[i] + rz * lat + track.tz[i] * jitter;
          if (!slopeOk(x, z) || !clearOfTrees(x, z)) continue;
          // Face the trail (with a little variety).
          const yaw = Math.atan2(-rx, -rz) + (rng() - 0.5) * 0.6;
          this.people.push({ x, z, y: terrain.heightAt(x, z), yaw, s: 0.92 + rng() * 0.16 });
          added++;
          cx += x;
          cz += z;
        }
        // Marker tape between the crowd and the trail.
        const px = track.px[i] + rx * edge;
        const pz = track.pz[i] + rz * edge;
        posts.push(new THREE.Vector3(px, terrain.heightAt(px, pz), pz));
      }
      if (posts.length > 1) tapes.push(posts.length); // remember where this line ends
      if (added) this.spots.push({ x: cx / added, z: cz / added, n: added });
      return added;
    };

    const per = (m) => Math.round(m / track.ds); // metres → stations
    // Every kicker: fans on both sides from the take-off to the landing.
    for (const j of jumps.list) {
      const big = j.size.big;
      for (const side of [-1, 1]) {
        if (!big && rng() < 0.35) continue; // smaller kickers draw smaller crowds
        line(j.i - per(4), j.i + per(j.len + (big ? 16 : 10)), side, big ? 2 : 1, 2.2 + (j.w > 6 ? 0.5 : 0));
        tapes.push(-1); // break the tape between lines
      }
    }
    // Finish straight: packed both sides. Start: a few friends.
    for (const side of [-1, 1]) {
      line(finishIndex - per(45), finishIndex + per(6), side, 3, 1.7);
      tapes.push(-1);
      line(startIndex - per(2), startIndex + per(14), side, 1, 2.6);
      tapes.push(-1);
    }

    // Circuits: grandstand-style crowds at the best corners (behind the run-off).
    for (const l of extraLines) {
      line(l.i0, l.i1, l.side, l.rows, l.every, l.back);
      tapes.push(-1);
    }

    this.buildPeople(pick, winter);
    this.buildTape(posts, tapes);
    this.cheerLevel = 0;
    this.uniforms = { uFocus: { value: new THREE.Vector3() }, uCheer: { value: 0 } };
    this.material.userData.uniforms = this.uniforms;
  }

  buildPeople(pick, winter) {
    const n = this.people.length;
    const geo = personGeometry();
    const shirt = new Float32Array(n * 3);
    const pants = new Float32Array(n * 3);
    const hat = new Float32Array(n * 3);
    const skin = new Float32Array(n * 3);
    const phase = new Float32Array(n);
    const c = new THREE.Color();
    const put = (arr, i, hex) => {
      c.set(hex);
      arr.set([c.r, c.g, c.b], i * 3);
      return hex;
    };
    for (let i = 0; i < n; i++) {
      // Colours are kept per person so a ragdoll can wear the same clothes.
      this.people[i].colors = {
        shirt: put(shirt, i, pick(SHIRTS)),
        pants: put(pants, i, pick(PANTS_C)),
        skin: put(skin, i, pick(SKINS)),
        // Hair most of the year; bright beanies in winter.
        hat: put(hat, i, winter ? pick(HATS.slice(4)) : pick(HATS)),
      };
      phase[i] = Math.random();
    }
    geo.setAttribute('iShirt', new THREE.InstancedBufferAttribute(shirt, 3));
    geo.setAttribute('iPants', new THREE.InstancedBufferAttribute(pants, 3));
    geo.setAttribute('iHat', new THREE.InstancedBufferAttribute(hat, 3));
    geo.setAttribute('iSkin', new THREE.InstancedBufferAttribute(skin, 3));
    geo.setAttribute('iPhase', new THREE.InstancedBufferAttribute(phase, 1));

    this.material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = sharedUniforms.uTime;
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float aPart, aArm, iPhase;
          attribute vec3 iShirt, iPants, iHat, iSkin;
          uniform float uTime, uCheer;
          uniform vec3 uFocus;
          varying vec3 vPerson;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vPerson = aPart < 0.5 ? iSkin : aPart < 1.5 ? iShirt : aPart < 2.5 ? iPants : aPart < 3.5 ? iHat : vec3(0.08);
          // Excitement: the rider is close, or just landed something big.
          vec3 home = vec3(instanceMatrix[3]);
          float d = distance(home.xz, uFocus.xz);
          float keen = 0.55 + 0.45 * fract(iPhase * 7.31);
          float exc = clamp(smoothstep(48.0, 14.0, d) + uCheer * smoothstep(80.0, 10.0, d), 0.0, 1.0) * keen;
          float ph = iPhase * 6.2832;
          // Arms swing up from the shoulders and wave.
          if (abs(aArm) > 0.5) {
            vec3 shoulder = vec3(aArm * 0.24, 1.42, 0.0);
            float idle = 0.08 + 0.05 * sin(uTime * 1.3 + ph);
            float wave = 2.55 + 0.4 * sin(uTime * 9.0 + ph);
            float a = mix(idle, wave, exc) * aArm;
            vec3 p = transformed - shoulder;
            transformed = shoulder + vec3(p.x * cos(a) - p.y * sin(a), p.x * sin(a) + p.y * cos(a), p.z);
          }
          // Jumping up and down.
          transformed.y += exc * max(0.0, sin(uTime * 7.5 + ph)) * 0.22;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vPerson;')
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * vPerson, opacity );');
    };
    this.material.customProgramCacheKey = () => 'crowd';

    const mesh = new THREE.InstancedMesh(geo, this.material, Math.max(1, n));
    mesh.count = n;
    this.mesh = mesh;
    this.people.forEach((p, i) => this.stand(i, true));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false; // spread along the whole trail
    this.group.add(mesh);
  }

  /** Posts every few metres with red-and-white tape strung between them. */
  buildTape(posts, breaks) {
    const postGeo = new THREE.CylinderGeometry(0.03, 0.03, 1.0, 5);
    postGeo.translate(0, 0.5, 0);
    const postMesh = new THREE.InstancedMesh(postGeo, new THREE.MeshStandardMaterial({ color: '#e8e8e4', roughness: 0.7 }), Math.max(1, posts.length));
    const o = new THREE.Object3D();
    posts.forEach((p, i) => {
      o.position.copy(p);
      o.rotation.set(0, 0, 0);
      o.scale.set(1, 1, 1);
      o.updateMatrix();
      postMesh.setMatrixAt(i, o.matrix);
    });
    postMesh.count = posts.length;
    postMesh.castShadow = true;
    postMesh.frustumCulled = false;
    this.group.add(postMesh);

    // Tape segments between consecutive posts of the same line.
    const ends = new Set(breaks.filter((b) => b > 0).map((b) => b - 1));
    const segs = [];
    for (let i = 0; i < posts.length - 1; i++) {
      if (ends.has(i)) continue;
      const a = posts[i];
      const b = posts[i + 1];
      if (a.distanceTo(b) > 6) continue;
      segs.push([a, b]);
    }
    const tapeGeo = new THREE.BoxGeometry(0.01, 0.07, 1);
    const tapeTex = (() => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 8;
      const g = c.getContext('2d');
      for (let i = 0; i < 8; i++) {
        g.fillStyle = i % 2 ? '#f4f4f0' : '#e5243b';
        g.fillRect(i * 8, 0, 8, 8);
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      return t;
    })();
    const tapeMesh = new THREE.InstancedMesh(tapeGeo, new THREE.MeshStandardMaterial({ map: tapeTex, roughness: 0.6 }), Math.max(1, segs.length));
    segs.forEach(([a, b], i) => {
      o.position.addVectors(a, b).multiplyScalar(0.5);
      o.position.y += 0.9;
      o.lookAt(b.x, b.y + 0.9, b.z);
      o.scale.set(1, 1, a.distanceTo(b));
      o.updateMatrix();
      tapeMesh.setMatrixAt(i, o.matrix);
    });
    tapeMesh.count = segs.length;
    tapeMesh.frustumCulled = false;
    this.group.add(tapeMesh);
  }

  /** Shows person i standing (or hides them while they're a ragdoll). */
  stand(i, visible) {
    const p = this.people[i];
    const o = (this._o ??= new THREE.Object3D());
    o.position.set(p.x, p.y, p.z);
    o.rotation.set(0, p.yaw, 0);
    o.scale.setScalar(visible ? p.s : 0);
    o.updateMatrix();
    this.mesh.setMatrixAt(i, o.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Knocks person i flying with velocity `push` (m/s). */
  knock(i, push) {
    const p = this.people[i];
    if (p.down) return;
    p.down = true;
    this.stand(i, false);
    const r = new Ragdoll(p, push, this.ground, this.clock ?? 0);
    r.person = i;
    this.ragdolls.push(r);
    this.group.add(r.group);
    if (this.ragdolls.length > MAX_RAGDOLLS) this.getUp(this.ragdolls.shift());
    this.cheerLevel = 1; // everyone else goes wild
  }

  getUp(r) {
    r.dispose();
    this.people[r.person].down = false;
    this.stand(r.person, true);
  }

  /**
   * Replay: everyone knocked over is shown as they were at run time `t`
   * (still standing if they hadn't been hit yet). Infinity = back to now.
   */
  replayAt(t) {
    for (const r of this.ragdolls) {
      const fallen = t >= r.born;
      r.group.visible = fallen;
      this.stand(r.person, !fallen);
      if (!fallen) continue;
      if (t === Infinity) r.showLatest();
      else r.showAt(t - r.born);
    }
  }

  /** New run: everyone gets back up. */
  reset() {
    for (const r of this.ragdolls) this.getUp(r);
    this.ragdolls.length = 0;
  }

  /** The crowd near the rider goes wild for a couple of seconds. */
  cheer() {
    this.cheerLevel = 1;
  }

  /** 0..1: how close the rider is to a crowd (for the crowd sound). */
  nearness(pos) {
    let best = 0;
    for (const s of this.spots) {
      const d = Math.hypot(pos.x - s.x, pos.z - s.z);
      best = Math.max(best, smoothstep(55, 12, d) * Math.min(1, s.n / 12));
    }
    return best;
  }

  /** A person within `radius` of (x, z), so riding into the crowd crashes. */
  hit(x, z, radius, y = -Infinity) {
    for (let i = 0; i < this.people.length; i++) {
      const p = this.people[i];
      if (p.down || y > p.y + 1.85 * p.s) continue; // already down, or flying over their heads
      const dx = x - p.x;
      const dz = z - p.z;
      if (dx * dx + dz * dz < (radius + 0.3) ** 2) return { x: p.x, z: p.z, r: 0.3, reason: 'Watch the crowd!', person: i };
    }
    return null;
  }

  update(dt, focus) {
    this.cheerLevel = Math.max(0, this.cheerLevel - dt * 0.45);
    this.uniforms.uFocus.value.copy(focus);
    this.uniforms.uCheer.value = this.cheerLevel;
    if (!this.replaying) for (const r of this.ragdolls) r.update(dt);
  }
}
