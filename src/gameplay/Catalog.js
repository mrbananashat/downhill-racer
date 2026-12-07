// Everything you can buy, build or upgrade in the garage.
// Prices are in coins (you earn 1 coin per 100 points).

/**
 * Bikes. Stats:
 *   topSpeed  – m/s the bike can reach (lower air drag on faster bikes)
 *   accel     – pedalling power
 *   handling  – steering response multiplier
 *   air       – spin/flip speed multiplier
 * `paint` is the factory colour scheme; you can repaint any bike you own.
 */
export const BIKES = [
  {
    id: 'ridge',
    name: 'Ridge DH',
    blurb: 'Dependable alloy downhill rig. Does everything well enough.',
    price: 0,
    stats: { topSpeed: 31, accel: 5.5, handling: 1.0, air: 1.0 },
    paint: { frame: '#ff5a1f', spring: '#ffd21a', rim: '#2a2c30', stanchion: '#d7a246', finish: 'gloss', number: 7 },
  },
  {
    id: 'talon',
    name: 'Talon Enduro',
    blurb: 'Light and flickable. Turns on a dime and spins fast in the air.',
    price: 1200,
    stats: { topSpeed: 30.5, accel: 6.6, handling: 1.2, air: 1.15 },
    paint: { frame: '#1fb6ff', spring: '#ffffff', rim: '#1a1c20', stanchion: '#1a1c20', finish: 'matte', number: 23 },
  },
  {
    id: 'vortex',
    name: 'Vortex DH Pro',
    blurb: 'Long, low and stable. Built for flat-out speed.',
    price: 3000,
    stats: { topSpeed: 34.5, accel: 6.0, handling: 0.95, air: 0.95 },
    paint: { frame: '#e8e8e4', spring: '#ff2d55', rim: '#ff2d55', stanchion: '#d7a246', finish: 'gloss', number: 1 },
  },
  {
    id: 'phantom',
    name: 'Phantom Carbon',
    blurb: 'Full carbon race bike. Fast, nimble and loves the air.',
    price: 7000,
    stats: { topSpeed: 35.5, accel: 7.2, handling: 1.15, air: 1.2 },
    paint: { frame: '#16181c', spring: '#c8ff2e', rim: '#c8ff2e', stanchion: '#16181c', finish: 'metallic', number: 99 },
  },
];

/** Colours offered in the paint shop (repainting is free). */
export const PAINT_SWATCHES = [
  '#ff5a1f', '#ff2d55', '#ffd21a', '#c8ff2e', '#2ee59d', '#1fb6ff',
  '#4a5bff', '#a64dff', '#ff7ad9', '#e8e8e4', '#8a8f98', '#16181c',
];
export const FINISHES = [
  { id: 'gloss', name: 'Gloss' },
  { id: 'matte', name: 'Matte' },
  { id: 'metallic', name: 'Metallic' },
];
export const RIM_SWATCHES = ['#2a2c30', '#e8e8e4', '#ff5a1f', '#ff2d55', '#ffd21a', '#c8ff2e', '#1fb6ff', '#a64dff'];
export const FORK_SWATCHES = ['#d7a246', '#16181c', '#c9ccd2', '#1fb6ff'];

/** Rider kits (jersey, sleeves/stripe, pants, helmet). */
export const OUTFITS = [
  { id: 'summit', name: 'Summit', price: 0, jersey: '#1b2a44', jerseyAccent: '#ff5a1f', pants: '#2a2e35', helmet: '#f1f1ee' },
  { id: 'glacier', name: 'Glacier', price: 300, jersey: '#e9f2f7', jerseyAccent: '#1fb6ff', pants: '#3a4a5a', helmet: '#1fb6ff' },
  { id: 'lava', name: 'Lava', price: 500, jersey: '#141416', jerseyAccent: '#ff3b2f', pants: '#1c1c1f', helmet: '#ff3b2f' },
  { id: 'forest', name: 'Forest Ranger', price: 700, jersey: '#3f5a2a', jerseyAccent: '#c9b27a', pants: '#4b3a28', helmet: '#2b3a1f' },
  { id: 'neon', name: 'Neon Rush', price: 1000, jersey: '#c8ff2e', jerseyAccent: '#ff2d9a', pants: '#16181c', helmet: '#ff2d9a' },
  { id: 'royal', name: 'Royal', price: 1500, jersey: '#3b1f7a', jerseyAccent: '#ffd21a', pants: '#1d1440', helmet: '#ffd21a' },
  { id: 'gold', name: 'Gold Rush', price: 2500, jersey: '#141416', jerseyAccent: '#e8b730', pants: '#141416', helmet: '#e8b730' },
];

/** Rider upgrades: five levels each, bought in order. */
export const UPGRADES = [
  { id: 'speed', name: 'Speed', desc: 'Higher top speed and stronger pedalling', costs: [200, 450, 800, 1300, 2000] },
  { id: 'handling', name: 'Handling', desc: 'Sharper steering and drifts', costs: [150, 350, 650, 1000, 1500] },
  { id: 'air', name: 'Air Control', desc: 'Faster spins and flips', costs: [200, 450, 800, 1300, 2000] },
  { id: 'landing', name: 'Landing', desc: 'More forgiving landings', costs: [150, 350, 650, 1000, 1500] },
];
export const MAX_LEVEL = 5;

export const bikeById = (id) => BIKES.find((b) => b.id === id) ?? BIKES[0];
export const outfitById = (id) => OUTFITS.find((o) => o.id === id) ?? OUTFITS[0];

/**
 * Combines the chosen bike with the rider's upgrade levels into the numbers
 * the physics uses.
 */
export function computeStats(bikeId, upgrades) {
  const b = bikeById(bikeId).stats;
  const lv = (k) => upgrades[k] ?? 0;
  return {
    topSpeed: b.topSpeed + lv('speed') * 0.8,
    accel: b.accel + lv('speed') * 0.25,
    handling: b.handling * (1 + lv('handling') * 0.05),
    air: b.air * (1 + lv('air') * 0.06),
    landing: 1 + lv('landing') * 0.07, // widens landing tolerances
  };
}

/** 0..1 ratings for the stat bars in the garage. */
export function statBars(stats) {
  const r = (v, lo, hi) => Math.max(0.04, Math.min(1, (v - lo) / (hi - lo)));
  return [
    { name: 'Top speed', value: r(stats.topSpeed, 27, 40) },
    { name: 'Acceleration', value: r(stats.accel, 4.5, 8.5) },
    { name: 'Handling', value: r(stats.handling, 0.8, 1.6) },
    { name: 'Air', value: r(stats.air, 0.8, 1.6) },
  ];
}
