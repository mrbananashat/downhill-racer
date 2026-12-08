import * as THREE from 'three';

/**
 * Sky colours are defined as sRGB hex values. The fog uses the same horizon
 * colour, and both are mixed in *after* tone mapping (exactly like three.js
 * fog), so distant terrain melts seamlessly into the sky.
 */
export const SKY = {
  zenith: '#3f7cc8',
  horizon: '#c8d7e2',
  envGround: '#3c4a2c',
  sun: '#ffe4ba',
  // Sun direction: behind-right of the rider (who rides towards -Z), mid-afternoon.
  sunDirection: new THREE.Vector3(0.55, 0.52, 0.65).normalize(),
  clouds: '#ffffff', // cloud colour (time of day)
  glow: 1, // strength of the haze around the sun
  stars: 0, // night sky
};

const srgbVec = (hex) => {
  const c = new THREE.Color(hex);
  const out = { r: 0, g: 0, b: 0 };
  c.getRGB(out, THREE.SRGBColorSpace);
  return new THREE.Vector3(out.r, out.g, out.b);
};
const linearVec = (hex) => {
  const c = new THREE.Color(hex);
  return new THREE.Vector3(c.r, c.g, c.b);
};

/** Switches sky colours/sun (per season). Call before building the world. */
export function setSky(palette) {
  Object.assign(SKY, palette);
}

/** A gradient sky dome with a sun glow and drifting procedural clouds. */
export function createSkyDome() {
  const uniforms = {
    uZenith: { value: linearVec(SKY.zenith) },
    uHorizonLinear: { value: linearVec(SKY.horizon) },
    uHorizonOut: { value: srgbVec(SKY.horizon) },
    uGround: { value: linearVec(SKY.horizon) },
    uSun: { value: linearVec(SKY.sun) },
    uSunDir: { value: SKY.sunDirection.clone() },
    uTime: { value: 0 },
    uEnvMode: { value: 0 },
    uClouds: { value: linearVec(SKY.clouds) },
    uGlow: { value: SKY.glow },
    uStars: { value: SKY.stars },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDir = wp.xyz - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * wp;
        gl_Position.z = gl_Position.w; // always at the far plane
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith, uHorizonLinear, uHorizonOut, uGround, uSun, uSunDir;
      uniform float uTime, uEnvMode, uGlow, uStars;
      uniform vec3 uClouds;
      varying vec3 vDir;

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 5; i++) { v += a * vnoise(p); p *= 2.03; a *= 0.5; }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(uHorizonLinear, uZenith, pow(clamp(h, 0.0, 1.0), 0.5));
        float sd = max(dot(d, uSunDir), 0.0);
        col += uSun * (pow(sd, 8.0) * 0.35 * uGlow + pow(sd, 90.0) * 0.6 * min(uGlow, 1.4));
        // The sun's disc – or at night a bigger, softer moon.
        col += uSun * (uStars > 0.5 ? smoothstep(0.99955, 0.99975, sd) * 1.6 : smoothstep(0.9993, 0.9996, sd) * 6.0);

        // Stars: a sprinkle of twinkling points, fading out near the horizon.
        if (uStars > 0.5 && h > 0.0 && uEnvMode < 0.5) {
          vec3 p = d * 240.0;
          vec3 cell = floor(p);
          float r = hash(cell.xy + cell.z * 17.13);
          if (r > 0.986) {
            float s = smoothstep(0.22, 0.0, length(fract(p) - 0.5));
            float tw = 0.65 + 0.35 * sin(uTime * 2.7 + r * 400.0);
            col += vec3(0.85, 0.9, 1.0) * s * tw * (r - 0.986) * 160.0 * smoothstep(0.03, 0.3, h);
          }
        }

        // Soft clouds projected onto a high plane.
        if (h > 0.0) {
          vec2 uv = d.xz / (h + 0.15) * 1.3 + vec2(uTime * 0.006, uTime * 0.002);
          float c = fbm(uv);
          c = smoothstep(0.52, 0.85, c) * smoothstep(0.0, 0.18, h);
          vec3 cloudCol = mix(uClouds, uSun, 0.3 * (1.0 - uStars)) * (0.9 + 0.5 * pow(sd, 4.0) * uGlow);
          col = mix(col, cloudCol, c * 0.8);
        }
        if (uEnvMode > 0.5) col = mix(col, uGround, smoothstep(0.02, -0.2, h));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // Haze towards the horizon, using the same colour/space as the fog.
        if (uEnvMode < 0.5) {
          float haze = 1.0 - smoothstep(-0.02, 0.22, h);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uHorizonOut, haze);
        }
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(4500, 32, 16), material);
  mesh.name = 'sky';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

/** Renders the sky into a pre-filtered environment map for PBR reflections. */
export function createEnvironment(renderer, sky) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const skyCopy = sky.clone();
  skyCopy.material = sky.material.clone();
  skyCopy.material.uniforms.uEnvMode.value = 1;
  skyCopy.material.uniforms.uGround.value = linearVec(SKY.envGround);
  skyCopy.position.set(0, 0, 0);
  envScene.add(skyCopy);
  const target = pmrem.fromScene(envScene, 0, 0.1, 6000);
  pmrem.dispose();
  skyCopy.material.dispose();
  return target.texture;
}
