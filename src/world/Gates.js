import * as THREE from 'three';

/** Draws banner text onto a canvas texture. */
function bannerTexture(text, style) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 192;
  const g = c.getContext('2d');
  if (style === 'finish') {
    // Chequered flag ends.
    g.fillStyle = '#111';
    g.fillRect(0, 0, c.width, c.height);
    const sq = 32;
    for (let y = 0; y < c.height; y += sq) {
      for (let x = 0; x < 160; x += sq) {
        if (((x + y) / sq) % 2 === 0) {
          g.fillStyle = '#f4f4f4';
          g.fillRect(x, y, sq, sq);
          g.fillRect(c.width - 160 + x, y, sq, sq);
        }
      }
    }
  } else {
    const grad = g.createLinearGradient(0, 0, c.width, 0);
    grad.addColorStop(0, '#ff6a1f');
    grad.addColorStop(1, '#ff3d2e');
    g.fillStyle = grad;
    g.fillRect(0, 0, c.width, c.height);
  }
  g.fillStyle = '#fff';
  g.font = 'italic 900 120px system-ui, -apple-system, "Segoe UI", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, c.height / 2 + 6);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** A start/finish arch spanning the trail at station `i`. */
export function buildGate({ track, terrain, i, text, style }) {
  const group = new THREE.Group();
  const hw = track.halfWidth;
  const span = hw + 0.9;
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a30, roughness: 0.85 });
  const height = 4.2;

  for (const side of [-1, 1]) {
    const x = track.px[i] + track.rightX(i) * span * side;
    const z = track.pz[i] + track.rightZ(i) * span * side;
    const y = terrain.heightAt(x, z);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, height + 0.6, 10), wood);
    post.position.set(x, y + height / 2 - 0.3, z);
    post.castShadow = true;
    group.add(post);
  }

  const cx = track.px[i];
  const cz = track.pz[i];
  const cy = track.height[i] + height;
  const beam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 0.5, 0.22, 0.22), wood);
  const banner = new THREE.Mesh(
    new THREE.PlaneGeometry(span * 2 - 0.3, 1.0),
    new THREE.MeshStandardMaterial({ map: bannerTexture(text, style), roughness: 0.7, side: THREE.DoubleSide })
  );
  banner.position.y = -0.62;
  beam.castShadow = true;
  banner.castShadow = true;
  const top = new THREE.Group();
  top.add(beam, banner);
  top.position.set(cx, cy, cz);
  // Face the banner up the hill, towards the approaching rider.
  top.rotation.y = track.yaw[i] + Math.PI;
  group.add(top);
  return group;
}
