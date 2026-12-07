// Central tuning values. Tweak these to change the feel of the game.

export const CONFIG = {
  seed: 20261206,
  trail: {
    id: 'pine-hollow',
    name: 'Pine Hollow',
    length: 1650, // metres of trail (approx.)
    halfWidth: 3.1, // half the rideable trail width in metres
  },
  terrain: {
    cell: 2.5, // metres between terrain vertices
    margin: 130, // metres of detailed terrain either side of the trail
    chunkRows: 48, // terrain rows per mesh chunk (for frustum culling)
  },
  bike: {
    gravity: 9.81,
    maxSpeed: 31, // m/s (~112 km/h)
  },
  startIndex: 4, // track station (metres) where the rider starts
};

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
