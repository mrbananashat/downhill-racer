import * as THREE from 'three';

/**
 * Closed road-racing circuits.
 *
 * A circuit is a loop of hand-placed points [x, z, height] (metres, before
 * scaling), traced clockwise. A smooth closed curve is run through them, so
 * corners come out as clean arcs and the elevation rises and falls smoothly.
 *
 * The race is one lap: it starts on the grid just behind the start/finish
 * line, and the track data carries on past the line so you can coast after
 * the finish.
 */

/**
 * Inspired by the Algarve International Circuit at Portimão, Portugal:
 * clockwise, ~4.5 km, a long main straight that crests before plunging into
 * Turn 1, a twisty climb, two hairpins, a blind crest and the long final
 * right-hander back onto the straight. The "rollercoaster" hills are the
 * circuit's signature.
 */
export const PORTIMAO = {
  scale: 1.5,
  // Start/finish line on the main straight (unscaled x, z).
  startLine: [640, 653],
  points: [
    [950, 650, 10], // end of the final corner (T15)
    [700, 655, 15],
    [450, 650, 22], // crest on the main straight
    [200, 640, 15],
    [100, 600, 5], // T1: downhill right
    [80, 520, 0],
    [110, 440, 3], // T2
    [160, 390, 8],
    [240, 370, 5], // T3
    [330, 385, -3],
    [420, 360, 5], // T4: left over a crest
    [480, 300, 15],
    [540, 220, 24],
    [600, 195, 28], // T5: hairpin right at the top
    [625, 245, 26],
    [580, 300, 17],
    [520, 420, 5], // down the hill
    [500, 470, -3], // T6/T7: left at the bottom
    [540, 520, -1],
    [620, 540, 6], // T8
    [700, 520, 14],
    [780, 430, 24], // T9: climbing to the blind crest
    [820, 330, 31],
    [860, 250, 28], // T10: hairpin right over the top
    [920, 260, 24],
    [930, 320, 15], // plunging downhill
    [910, 420, 5], // T11
    [960, 480, 2], // T12–T13
    [1000, 540, 4], // T14
    [1000, 620, 7], // T15: long final right onto the straight
  ],
};

export const CIRCUITS = { portimao: PORTIMAO };

/**
 * Track points for a circuit: evenly spaced (~2 m) Vector3s (y = elevation)
 * from `before` metres behind the start line, round a full lap, to `after`
 * metres past it. Also returns the lap length.
 */
export function circuitControlPoints(def, before = 12, after = 140) {
  const s = def.scale;
  const curve = new THREE.CatmullRomCurve3(
    def.points.map(([x, z, h]) => new THREE.Vector3(x * s, h, z * s)),
    true,
    'centripetal'
  );
  curve.arcLengthDivisions = 6000;
  const lap = curve.getLength();
  const n = Math.round(lap / 2);
  const pts = curve.getSpacedPoints(n);
  pts.pop(); // closed: last == first
  // Rotate so the loop starts at the start/finish line.
  const lx = def.startLine[0] * s;
  const lz = def.startLine[1] * s;
  let start = 0;
  let best = Infinity;
  pts.forEach((p, k) => {
    const d = (p.x - lx) ** 2 + (p.z - lz) ** 2;
    if (d < best) {
      best = d;
      start = k;
    }
  });
  const per = lap / pts.length;
  const out = [];
  const k0 = start - Math.round(before / per);
  const k1 = start + pts.length + Math.round(after / per);
  for (let k = k0; k <= k1; k++) out.push(pts[((k % pts.length) + pts.length) % pts.length].clone());
  return { points: out, lap, before };
}
