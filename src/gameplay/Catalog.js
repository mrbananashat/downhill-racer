// Everything you can buy, build or upgrade in the garage.
// Prices are in coins, earned at the end of every run (see endRun in Game.js).

/**
 * Vehicle types. Each one changes how the physics, camera and sound behave.
 *   halfWheelbase – metres from the centre to each axle (ground sampling)
 *   halfTrack     – 4x4s: metres from the centre to each side (body roll)
 *   lean          – how far it banks into turns (4x4s roll outwards a little)
 *   engine        – motor instead of pedals: power all the way to top speed
 *   hitRadius     – size for tree/rock collisions
 *   hop           – bunny-hop strength (m/s)
 *   clip          – how big a sudden step it can ride up before crashing
 *   travel        – suspension travel (metres)
 *   bodyTricks    – Superman / No Hander possible (not from a driver's seat!)
 *   camera        – chase camera distance multiplier
 *   barCam        – where the bar / bonnet camera sits (model space: x left, y up, z forward)
 * Optional:
 *   brake         – braking deceleration (m/s², default 8.5)
 *   maxLateral    – grip limit in corners (m/s²): faster means wider turns, so you
 *                   must brake for corners (road racing). Missing = arcade turning.
 */
export const VEHICLE_TYPES = {
  mtb: { name: 'Mountain bike', halfWheelbase: 0.63, lean: 0.55, engine: false, hitRadius: 0.35, hop: 4.6, clip: 0.55, travel: 0.19, bodyTricks: true, camera: 1, barCam: [0, 1.22, 0.5] },
  moto: { name: 'Dirt bike', halfWheelbase: 0.74, lean: 0.62, engine: true, hitRadius: 0.4, hop: 5.0, clip: 0.65, travel: 0.28, bodyTricks: true, camera: 1.12, barCam: [0, 1.3, 0.55] },
  road: { name: 'MotoGP', halfWheelbase: 0.7, lean: 1.0, engine: true, hitRadius: 0.4, hop: 2.4, clip: 0.3, travel: 0.12, bodyTricks: false, camera: 1.15, barCam: [0, 1.0, 0.42], brake: 15, maxLateral: 24 },
  truck: { name: '4x4', halfWheelbase: 1.35, halfTrack: 0.86, lean: -0.07, engine: true, hitRadius: 0.95, hop: 4.2, clip: 0.85, travel: 0.3, bodyTricks: false, camera: 1.38, barCam: [0, 1.35, 1.75] },
};

/**
 * Bikes and other vehicles. Stats:
 *   topSpeed  – m/s the bike can reach (lower air drag on faster bikes)
 *   accel     – pedalling power
 *   handling  – steering response multiplier
 *   air       – spin/flip speed multiplier
 * `paint` is the factory colour scheme; you can repaint any vehicle you own.
 * `type` is a key of VEHICLE_TYPES (mountain bikes if left out).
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
  // --- Dirt bikes: engines mean more speed on the flat and bigger air.
  {
    id: 'scrambler',
    type: 'moto',
    name: 'Scrambler 250',
    blurb: 'Light two-stroke dirt bike. Revs hard and flicks around in the air.',
    price: 2500,
    stats: { topSpeed: 38, accel: 9, handling: 1.05, air: 1.1 },
    paint: { frame: '#ff8a1f', spring: '#16181c', rim: '#16181c', stanchion: '#d7a246', finish: 'gloss', number: 14 },
  },
  {
    id: 'thunder',
    type: 'moto',
    name: 'Thunder 450',
    blurb: 'Big four-stroke race bike. Brutal pull and the highest top speed.',
    price: 6000,
    stats: { topSpeed: 43, accel: 11.5, handling: 1.0, air: 1.05 },
    paint: { frame: '#1f5bff', spring: '#ffd21a', rim: '#e8e8e4', stanchion: '#d7a246', finish: 'gloss', number: 45 },
  },
  // --- MotoGP: a prototype road racer. Ridiculously fast, built for tarmac.
  {
    id: 'apex',
    type: 'road',
    name: 'Apex RR MotoGP',
    blurb: 'A 300 km/h prototype race bike with wings and slick tyres. Brake hard, lean harder.',
    price: 9000,
    stats: { topSpeed: 86, accel: 17, handling: 1.0, air: 0.7 },
    paint: { frame: '#d4001a', spring: '#16181c', rim: '#16181c', stanchion: '#d7a246', finish: 'gloss', number: 8 },
  },
  // --- 4x4s: heavy and stable, slower to spin, but they shrug off rough landings.
  {
    id: 'rockhopper',
    type: 'truck',
    name: 'Rockhopper 4x4',
    blurb: 'Open-top trail 4x4 with a roll cage. Steady, tough and great fun off the kickers.',
    price: 3500,
    stats: { topSpeed: 35, accel: 7.5, handling: 0.85, air: 0.75 },
    paint: { frame: '#2ea05a', spring: '#ffd21a', rim: '#2a2c30', stanchion: '#16181c', finish: 'matte', number: 4 },
  },
  {
    id: 'titan',
    type: 'truck',
    name: 'Titan Trophy Truck',
    blurb: 'Long-travel desert racer. Flat out it is a rocket, and it soaks up anything.',
    price: 8000,
    stats: { topSpeed: 41, accel: 10, handling: 0.9, air: 0.85 },
    paint: { frame: '#e8e8e4', spring: '#ff2d55', rim: '#16181c', stanchion: '#ff2d55', finish: 'gloss', number: 1 },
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
export const vehicleType = (bikeId) => VEHICLE_TYPES[bikeById(bikeId).type ?? 'mtb'];
export const typeId = (bikeId) => bikeById(bikeId).type ?? 'mtb';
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
    // Widens landing tolerances; 4x4 suspension forgives a lot more.
    landing: (1 + lv('landing') * 0.07) * (bikeById(bikeId).type === 'truck' ? 1.25 : 1),
  };
}

/** 0..1 ratings for the stat bars in the garage. */
export function statBars(stats) {
  const r = (v, lo, hi) => Math.max(0.04, Math.min(1, (v - lo) / (hi - lo)));
  return [
    { name: 'Top speed', value: r(stats.topSpeed, 27, 46) },
    { name: 'Acceleration', value: r(stats.accel, 4.5, 13) },
    { name: 'Handling', value: r(stats.handling, 0.8, 1.6) },
    { name: 'Air', value: r(stats.air, 0.8, 1.6) },
  ];
}
