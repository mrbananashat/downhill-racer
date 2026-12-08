import * as THREE from 'three';

/**
 * Times of day restyle any season: where the sun is, the colour of the sky
 * and light, how much the sky fills in the shadows, haze, and exposure.
 * Night swaps the sun for the moon, adds stars and turns on your headlight.
 *
 * Each time mixes its colours into the season's own palette (`mix` 0..1), so
 * a winter sunset still looks wintry. Sun directions point towards the sun;
 * riders mostly head towards -Z.
 */
export const TIMES = [
  {
    id: 'morning',
    name: 'Morning',
    mix: 0.65,
    sky: { zenith: '#7da7d9', horizon: '#f6d4b8', sun: '#ffc68f', envGround: '#4a4a36' },
    sunDirection: [-0.78, 0.24, -0.3],
    sunIntensity: 0.8, // × the season's
    hemi: ['#d9e2f0', '#5b5240', 0.9],
    fog: 1.55, // morning mist
    exposure: 1.02,
    env: 0.5,
    clouds: '#ffe9dc',
    glow: 1.3,
  },
  {
    id: 'day',
    name: 'Midday',
    mix: 0,
    sunDirection: null, // the season's own (mid-afternoon)
    sunIntensity: 1,
    hemi: null,
    fog: 1,
    exposure: 1,
    env: 0.55,
    clouds: '#ffffff',
    glow: 1,
  },
  {
    id: 'sunset',
    name: 'Sunset',
    mix: 0.75,
    sky: { zenith: '#3d4f8f', horizon: '#ff9b62', sun: '#ff8a3d', envGround: '#3f2e2a' },
    sunDirection: [0.82, 0.14, -0.4],
    sunIntensity: 0.85,
    hemi: ['#f4b48c', '#3d3036', 0.75],
    fog: 1.25,
    exposure: 1.06,
    env: 0.45,
    clouds: '#ffb28a',
    glow: 2.2,
  },
  {
    id: 'night',
    name: 'Night',
    mix: 1,
    sky: { zenith: '#040a1c', horizon: '#1b2744', sun: '#b8c8ff', envGround: '#0a0e14' },
    sunDirection: [-0.45, 0.6, 0.45], // the moon
    sunIntensity: 0.2,
    hemi: ['#5a6fa8', '#181c26', 0.42],
    fog: 1.35,
    exposure: 1.35,
    env: 0.3,
    clouds: '#1e2840',
    glow: 0.25,
    stars: 1,
    headlight: 1,
  },
];

export const timeById = (id) => TIMES.find((t) => t.id === id) ?? TIMES[1];

const mixHex = (a, b, t) => '#' + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();

/** The season as lit at this time of day (same shape as a SEASONS entry). */
export function applyTime(season, time) {
  const out = { ...season, sky: { ...season.sky }, time };
  out.exposure = time.exposure;
  out.envIntensity = time.env;
  out.stars = time.stars ?? 0;
  out.headlight = time.headlight ?? 0;
  out.sky.clouds = time.clouds;
  out.sky.glow = time.glow;
  out.sky.stars = out.stars;
  if (time.id === 'day') return out;
  const m = time.mix;
  // Snow reflects a lot of light: keep winter nights a little brighter.
  const snowy = season.snow > 0.5;
  for (const k of ['zenith', 'horizon', 'sun', 'envGround']) out.sky[k] = mixHex(season.sky[k], time.sky[k], snowy && k === 'envGround' && time.id === 'night' ? 0.8 : m);
  out.sky.sunDirection = time.sunDirection;
  out.sunIntensity = season.sunIntensity * time.sunIntensity * (snowy && time.id === 'night' ? 1.3 : 1);
  const [hs, hg, hi] = time.hemi;
  out.hemi = [mixHex(season.hemi[0], hs, m), mixHex(season.hemi[1], hg, m), season.hemi[2] * hi * (snowy && time.id === 'night' ? 1.25 : 1)];
  out.fog = season.fog * time.fog;
  return out;
}
