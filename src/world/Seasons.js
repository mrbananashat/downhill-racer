import * as THREE from 'three';

/**
 * Seasons restyle any trail: sky and light, ground and tree colours, snow
 * cover, weather particles and a little bit of grip.
 *
 * Colour notes:
 *  - grassTint multiplies the grass texture on the terrain.
 *  - tree: HSL ranges for each pine's tint; `goldChance` turns some trees
 *    (larches) gold in autumn.
 *  - tuft: multiplies grass tuft colours; `flowers` is the share of tufts
 *    tinted as wildflowers.
 *  - snow: 0..1 snow cover on upward-facing surfaces.
 */
export const SEASONS = [
  {
    id: 'spring',
    name: 'Spring',
    sky: { zenith: '#4486d2', horizon: '#d3e2ea', envGround: '#41532e', sun: '#fff0d4', sunDirection: [0.55, 0.55, 0.62] },
    fog: 0.0012,
    sunIntensity: 3.0,
    hemi: ['#d6e6ff', '#4f6236', 0.6],
    grassTint: [0.92, 1.22, 0.7],
    tree: { hue: 0.27, sat: 0.36, light: 0.48, goldChance: 0 },
    tuft: { tint: [0.9, 1.2, 0.7], density: 1, flowers: 0.24 },
    snow: 0,
    mountainSnow: 400, // altitude where peaks turn white
    mountainForest: '#2f4a29',
    weather: 'petals',
    grip: 1,
  },
  {
    id: 'summer',
    name: 'Summer',
    sky: { zenith: '#3f7cc8', horizon: '#c8d7e2', envGround: '#3c4a2c', sun: '#ffe4ba', sunDirection: [0.55, 0.52, 0.65] },
    fog: 0.0013,
    sunIntensity: 3.1,
    hemi: ['#cfe2ff', '#4d5a33', 0.55],
    grassTint: [1, 1, 1],
    tree: { hue: 0.27, sat: 0.25, light: 0.42, goldChance: 0 },
    tuft: { tint: [1, 1, 1], density: 1, flowers: 0.02 },
    snow: 0,
    mountainSnow: 480,
    mountainForest: '#2c4128',
    weather: 'pollen',
    grip: 1,
  },
  {
    id: 'autumn',
    name: 'Autumn',
    sky: { zenith: '#5576ab', horizon: '#e2cfb4', envGround: '#56462a', sun: '#ffc888', sunDirection: [0.62, 0.34, 0.6] },
    fog: 0.0016,
    sunIntensity: 2.8,
    hemi: ['#f0dcc0', '#5a4a2a', 0.55],
    grassTint: [1.28, 1.0, 0.58],
    tree: { hue: 0.24, sat: 0.22, light: 0.4, goldChance: 0.45 },
    tuft: { tint: [1.45, 1.1, 0.55], density: 0.85, flowers: 0 },
    snow: 0,
    mountainSnow: 430,
    mountainForest: '#5a4a26',
    weather: 'leaves',
    grip: 0.97,
  },
  {
    id: 'winter',
    name: 'Winter',
    sky: { zenith: '#6c93c4', horizon: '#dce5ee', envGround: '#c4ced8', sun: '#fff4e6', sunDirection: [0.6, 0.4, 0.62] },
    fog: 0.0017,
    sunIntensity: 2.9,
    hemi: ['#dfe9ff', '#aebccb', 0.75],
    grassTint: [0.95, 0.95, 0.95],
    tree: { hue: 0.33, sat: 0.18, light: 0.34, goldChance: 0 },
    tuft: { tint: [2.5, 1.75, 1.3], density: 0.2, flowers: 0 }, // dry stalks poking through
    snow: 1,
    mountainSnow: 120,
    mountainForest: '#2a3a2c',
    weather: 'snow',
    grip: 0.88, // slippery: drifts come easier, but corners need more care
  },
];

export const seasonById = (id) => SEASONS.find((s) => s.id === id) ?? SEASONS[1];

/** Sky settings in the shape Sky.js expects. */
export function seasonSky(season) {
  const s = season.sky;
  return { ...s, sunDirection: new THREE.Vector3(...s.sunDirection).normalize() };
}
