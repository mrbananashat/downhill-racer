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

/** Picks sensible graphics settings for phones/tablets vs. desktops. */
export function detectQuality() {
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  const mobile = coarse || small;
  return {
    mobile,
    maxPixelRatio: mobile ? 1.5 : 2,
    shadowMapSize: mobile ? 1024 : 2048,
    antialias: !mobile,
    grassPerMeter: mobile ? 7 : 16,
    treeAttempts: mobile ? 10000 : 17000,
    textureSize: mobile ? 256 : 512,
  };
}
