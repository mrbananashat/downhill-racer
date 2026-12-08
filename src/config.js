// Central tuning values. Tweak these to change the feel of the game.

export const CONFIG = {
  terrain: {
    cell: 2.5, // metres between terrain vertices
    margin: 130, // metres of detailed terrain either side of the trail
    chunkRows: 48, // terrain rows per mesh chunk (for frustum culling)
  },
  bike: {
    gravity: 9.81,
    maxSpeed: 31, // m/s (~112 km/h) – the reference top speed
  },
  startIndex: 4, // track station (metres) where the rider starts
};

/**
 * The trails (maps). Each one is generated from its seed, so it is the same
 * every time, and its numbers shape the mountain and the riding:
 *   grade       – average steepness of the mountainside
 *   relief      – how lumpy the natural terrain is
 *   wander      – how twisty the trail is
 *   trees/rocks – density multipliers
 *   jumpGap     – [min, random extra] metres between kickers
 *   jumpScale   – kicker size
 *   surface     – trail surface: a key of SURFACES below
 *   lakeColor   – colour of the lake below the finish
 * Optional:
 *   berm        – how steeply corners are banked (1 = normal)
 *   drag        – rolling drag multiplier (soft, prepped dirt keeps speeds sane)
 *   features    – 'kickers' (default) or 'mx' (tabletops, doubles, triples, whoops)
 *   vehicles    – vehicle types allowed (VEHICLE_TYPES keys); missing = any
 *   gate        – text on the start arch
 *   tag         – short badge shown in the menu
 *   broadleaf   – share of the forest that is oak/beech instead of spruce
 *   treeGap     – metres of clear ground between the trail edge and the trees
 *   circuit     – a closed road circuit from Circuits.js (one lap, start = finish)
 */
export const TRAILS = [
  {
    id: 'pine-hollow',
    name: 'Pine Hollow',
    region: 'Alpine Forest',
    blurb: 'Flowing forest singletrack with big kickers. A classic.',
    seed: 20261206,
    length: 1650,
    halfWidth: 3.1,
    grade: 0.19,
    relief: 1,
    wander: 1,
    trees: 1,
    rocks: 1,
    jumpGap: [150, 90],
    jumpScale: 1,
    surface: 'dirt',
    lakeColor: '#1d5470',
  },
  {
    id: 'glacier-ridge',
    name: 'Glacier Ridge',
    region: 'High Alpine',
    blurb: 'Steep, fast and rocky above the tree line, on loose alpine gravel. Huge air.',
    seed: 77031,
    length: 2000,
    halfWidth: 2.9,
    grade: 0.26,
    relief: 1.45,
    wander: 0.75,
    trees: 0.35,
    rocks: 2.4,
    jumpGap: [175, 80],
    jumpScale: 1.25,
    surface: 'gravel',
    lakeColor: '#23808f', // glacial turquoise
  },
  {
    id: 'foxglove-flow',
    name: 'Foxglove Flow',
    region: 'Valley Woods',
    blurb: 'Twisty sandy-gravel jump line through dense woods. Kickers come thick and fast.',
    seed: 4410,
    length: 1500,
    halfWidth: 3.4,
    grade: 0.15,
    relief: 0.7,
    wander: 1.35,
    trees: 1.35,
    rocks: 0.6,
    jumpGap: [85, 45],
    jumpScale: 0.85,
    surface: 'sandgravel',
    lakeColor: '#2a5a58',
  },
  {
    id: 'redstone-canyon',
    name: 'Redstone Canyon',
    region: 'Red Rock Country',
    blurb: 'Fast, open red-clay ridgeline through sandstone country. Boulders everywhere and long, floaty kickers.',
    seed: 90917,
    length: 1800,
    halfWidth: 3.3,
    grade: 0.2,
    relief: 1.7,
    wander: 0.9,
    trees: 0.25,
    rocks: 2.8,
    jumpGap: [95, 50],
    jumpScale: 1.1,
    surface: 'redclay',
    lakeColor: '#2f7a7c',
  },
  {
    id: 'blackwood-steeps',
    name: 'Blackwood Steeps',
    region: 'Dark Forest',
    blurb: 'The steepest, narrowest line on the mountain. Dense trees, dark loam, no room for error.',
    seed: 31337,
    length: 1350,
    halfWidth: 2.6,
    grade: 0.3,
    relief: 1.15,
    wander: 1.1,
    trees: 1.7,
    rocks: 1.4,
    jumpGap: [90, 45],
    jumpScale: 0.95,
    surface: 'darkloam',
    lakeColor: '#173f52',
    tag: 'Expert',
  },
  {
    id: 'fernwood-forest',
    name: 'Fernwood Forest',
    region: 'Ancient Woodland',
    blurb: 'Deep in an old oak and spruce forest. The trees crowd right up to the trail, so pick your lines.',
    seed: 60606,
    length: 1600,
    halfWidth: 3.0,
    grade: 0.17,
    relief: 0.9,
    wander: 1.15,
    trees: 2.3,
    rocks: 0.8,
    jumpGap: [140, 70],
    jumpScale: 0.95,
    surface: 'dirt',
    lakeColor: '#1f4a3c',
    broadleaf: 0.55,
    treeGap: 1.3,
    tag: 'Forest',
  },
  {
    id: 'thunder-valley-mx',
    name: 'Thunder Valley MX',
    region: 'Motocross Park',
    blurb: 'A wide motocross circuit: tabletops, doubles, triples, whoops and big bermed turns.',
    seed: 5150,
    length: 1900,
    halfWidth: 4.6,
    grade: 0.055,
    relief: 0.45,
    wander: 0.85,
    trees: 0.2,
    rocks: 0.15,
    jumpGap: [55, 30],
    jumpScale: 1,
    surface: 'mxdirt',
    lakeColor: '#2a5a58',
    berm: 1.9,
    drag: 5,
    features: 'mx',
    vehicles: ['moto'],
    gate: 'THUNDER MX',
    tag: 'Dirt bikes only',
  },
  {
    id: 'portimao',
    name: 'Algarve GP',
    region: 'Portimão, Portugal',
    blurb: 'A MotoGP circuit inspired by Portimão: a flat-out main straight, blind crests, hairpins and rollercoaster hills. One lap.',
    seed: 46512,
    circuit: 'portimao',
    length: 4600,
    halfWidth: 6.5,
    grade: 0,
    relief: 0.8,
    wander: 1,
    trees: 0.35,
    rocks: 0.2,
    jumpGap: [0, 0],
    jumpScale: 1,
    surface: 'asphalt',
    lakeColor: '#2a6a80',
    berm: 1,
    features: 'none',
    vehicles: ['road'],
    gate: 'ALGARVE GP',
    tag: 'MotoGP only',
    treeGap: 32,
  },
];

/** Display names, grip and dust colour for each trail surface. */
export const SURFACES = {
  dirt: { name: 'Loam', grip: 1, dust: '#b49a78' },
  gravel: { name: 'Gravel', grip: 0.94, dust: '#a8a49c' },
  sandgravel: { name: 'Sandy gravel', grip: 0.95, dust: '#cdb48e' },
  redclay: { name: 'Red clay', grip: 0.97, dust: '#c4795a' },
  darkloam: { name: 'Dark loam', grip: 1.02, dust: '#7a6450' },
  mxdirt: { name: 'Prepped dirt', grip: 1.04, dust: '#a07e5c' },
  asphalt: { name: 'Asphalt', grip: 1.25, dust: '#9a9a9a' }, // "dust" = tyre smoke
};

export const trailById = (id) => TRAILS.find((t) => t.id === id) ?? TRAILS[0];

/** Picks sensible build-time settings for phones/tablets vs. desktops. */
export function detectQuality() {
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  const mobile = coarse || small;
  return {
    mobile,
    grassPerMeter: mobile ? 7 : 16,
    treeAttempts: mobile ? 10000 : 17000,
    textureSize: 512,
  };
}

/**
 * Graphics presets the player can pick in Settings ('auto' picks by device).
 * They change resolution and shadow detail live, without reloading.
 */
export function graphicsPreset(name, mobile) {
  const presets = {
    low: { maxRatio: 1, shadowMapSize: 1024 },
    medium: { maxRatio: 1.5, shadowMapSize: 2048 },
    high: { maxRatio: 2, shadowMapSize: 4096 },
  };
  if (name === 'auto') return mobile ? presets.medium : { maxRatio: 2, shadowMapSize: 2048 };
  return presets[name] ?? presets.medium;
}
