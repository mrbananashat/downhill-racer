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
 *   surface     – trail surface: 'dirt', 'gravel' (grey alpine) or 'sandgravel'
 *   lakeColor   – colour of the lake below the finish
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
];

/** Display names, grip and dust colour for each trail surface. */
export const SURFACES = {
  dirt: { name: 'Loam', grip: 1, dust: '#b49a78' },
  gravel: { name: 'Gravel', grip: 0.94, dust: '#a8a49c' },
  sandgravel: { name: 'Sandy gravel', grip: 0.95, dust: '#cdb48e' },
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
