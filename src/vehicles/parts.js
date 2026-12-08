import * as THREE from 'three';

/**
 * Shared pieces for the motor vehicles: materials from a paint scheme,
 * knobbly wheels and a model-disposal helper.
 */

/** Materials for a paint scheme (same fields as the bike paint shop). */
export function paintMaterials(col) {
  const finish = {
    gloss: { roughness: 0.3, metalness: 0.15, clearcoat: 1 },
    matte: { roughness: 0.78, metalness: 0.05, clearcoat: 0 },
    metallic: { roughness: 0.22, metalness: 0.85, clearcoat: 0.6 },
  }[col.finish] ?? {};
  return {
    paint: new THREE.MeshPhysicalMaterial({ color: col.frame, clearcoatRoughness: 0.12, ...finish }),
    black: new THREE.MeshStandardMaterial({ color: 0x18191c, roughness: 0.6, metalness: 0.2 }),
    plastic: new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.45 }),
    engine: new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.45, metalness: 0.7 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xc9ccd2, roughness: 0.2, metalness: 1 }),
    stanchion: new THREE.MeshStandardMaterial({ color: col.stanchion, roughness: 0.25, metalness: 0.9 }),
    spring: new THREE.MeshStandardMaterial({ color: col.spring, roughness: 0.35, metalness: 0.5 }),
    rim: new THREE.MeshStandardMaterial({ color: col.rim, roughness: 0.4, metalness: 0.8 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x161618, roughness: 0.95 }),
    spoke: new THREE.LineBasicMaterial({ color: 0x9a9ea5 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x9fc4d8, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.35 }),
    light: new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xfff0b0, emissiveIntensity: 1.2 }),
    tail: new THREE.MeshStandardMaterial({ color: 0xff3020, emissive: 0xff2010, emissiveIntensity: 0.6 }),
  };
}

/**
 * A knobbly off-road wheel spinning around the local x axis.
 * @param {object} o { radius, tyre (tube radius), width (x scale), spokes, disc, m }
 */
export function knobbyWheel({ radius, tyre, width = 1, spokes = 36, disc = true, solidRim = false, knobs = true, m }) {
  const spin = new THREE.Group();
  const geo = new THREE.TorusGeometry(radius - tyre, tyre, 12, 64);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const r = Math.hypot(x, y);
    if (r > radius - tyre * 0.6) {
      const phi = Math.atan2(y, x);
      const knob = knobs && Math.sin(phi * 30) > 0.2 ? tyre * 0.22 : 0; // (slicks: none)
      const s = (r + knob) / r;
      p.setXY(i, x * s, y * s);
    }
    p.setZ(i, p.getZ(i) * width);
  }
  geo.computeVertexNormals();
  geo.rotateY(Math.PI / 2);
  const t = new THREE.Mesh(geo, m.rubber);
  t.castShadow = true;
  spin.add(t);

  const rimR = radius - tyre * 1.9;
  if (solidRim) {
    // Truck wheel: a dished rim with a few cut-out "spokes".
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(rimR, rimR, tyre * 1.7 * width, 20), m.rim);
    rim.rotation.z = Math.PI / 2;
    spin.add(rim);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(rimR * 0.35, rimR * 0.35, tyre * 1.8 * width, 10), m.chrome);
    cap.rotation.z = Math.PI / 2;
    spin.add(cap);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const bolt = new THREE.Mesh(new THREE.BoxGeometry(tyre * 1.85 * width, rimR * 0.18, rimR * 0.5), m.black);
      bolt.position.set(0, Math.sin(a) * rimR * 0.62, Math.cos(a) * rimR * 0.62);
      bolt.rotation.x = -a;
      spin.add(bolt);
    }
  } else {
    const rimGeo = new THREE.TorusGeometry(rimR, tyre * 0.3, 6, 48);
    rimGeo.rotateY(Math.PI / 2);
    spin.add(new THREE.Mesh(rimGeo, m.rim));
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.16, 12), m.engine);
    hub.rotation.z = Math.PI / 2;
    spin.add(hub);
    const pts = [];
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2;
      const side = i % 2 ? 0.06 : -0.06;
      const a2 = a + (i % 2 ? 0.3 : -0.3);
      pts.push(side, Math.sin(a2) * 0.04, Math.cos(a2) * 0.04, 0, Math.sin(a) * rimR, Math.cos(a) * rimR);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    spin.add(new THREE.LineSegments(sg, m.spoke));
  }
  if (disc) {
    const rotor = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.42, radius * 0.42, 0.008, 28), m.chrome);
    rotor.rotation.z = Math.PI / 2;
    rotor.position.x = 0.08;
    spin.add(rotor);
  }
  return spin;
}

const _q = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const _p = new THREE.Vector3();

/**
 * Tailwhip: swings the bike's sprung body round its steering axis while the
 * rider and the bars stay where they are (both are counter-rotated).
 * Call resetTailwhip() before posing the bike each frame, and applyTailwhip()
 * at the end. Needs model.body, model.steer (inside a steer pivot on the body)
 * and model.rider.
 */
export function resetTailwhip(model) {
  const r = model.rider.group;
  model._riderRest ??= r.position.clone();
  model.body.quaternion.identity();
  model.body.position.x = model.body.position.z = 0;
  r.position.copy(model._riderRest);
  r.quaternion.identity();
}

export function applyTailwhip(model, angle) {
  if (Math.abs(angle) < 1e-4) return;
  const pivot = model.steer.parent;
  const body = model.body;
  _axis.set(0, 1, 0).applyQuaternion(pivot.quaternion);
  _q.setFromAxisAngle(_axis, angle);
  body.quaternion.copy(_q);
  _p.copy(pivot.position).applyQuaternion(_q);
  body.position.x += pivot.position.x - _p.x;
  body.position.y += pivot.position.y - _p.y;
  body.position.z += pivot.position.z - _p.z;
  model.steer.rotation.y -= angle; // the bars stay pointing ahead
  _q.invert(); // the rider stays put too
  const r = model.rider.group;
  r.position.sub(pivot.position).applyQuaternion(_q).add(pivot.position);
  r.quaternion.copy(_q);
}

/** Frees GPU memory used by a model's meshes, materials and textures. */
export function disposeModel(root) {
  const seen = new Set();
  root.traverse((o) => {
    o.geometry?.dispose();
    for (const mat of [].concat(o.material ?? [])) {
      if (seen.has(mat)) continue;
      seen.add(mat);
      mat.map?.dispose();
      mat.dispose();
    }
  });
  root.removeFromParent();
}

/** A rounded box (a box with bevelled look via a scaled capsule). */
export function pod(w, h, l, mat) {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.5, 1, 4, 10), mat);
  m.rotation.x = Math.PI / 2;
  m.scale.set(w, l / 2, h);
  m.castShadow = true;
  return m;
}

export function box(w, h, l, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
