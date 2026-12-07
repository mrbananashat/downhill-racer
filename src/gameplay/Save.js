// Persistent player data (personal bests, coins) in localStorage.
// Every access is wrapped in try/catch: storage can be unavailable in private
// windows, and the game must still work without it.

const KEY = 'ridgeline.save.v1';
const LEGACY_BEST_TIME = 'ridgeline.best.'; // + trail id (stage 1 stored only best times)

function defaults() {
  return { coins: 0, bestScore: {}, bestTime: {} };
}

export class Save {
  constructor() {
    this.data = defaults();
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) this.data = { ...defaults(), ...JSON.parse(raw) };
    } catch {
      /* ignore – start fresh */
    }
  }

  write() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      /* storage full or blocked – progress just won't persist */
    }
  }

  get coins() {
    return this.data.coins;
  }

  addCoins(n) {
    this.data.coins += n;
    this.write();
  }

  bestScore(trail) {
    return this.data.bestScore[trail] ?? null;
  }

  bestTime(trail) {
    if (this.data.bestTime[trail] == null) {
      // Pick up a best time saved by the first version of the game.
      try {
        const v = parseFloat(localStorage.getItem(LEGACY_BEST_TIME + trail));
        if (Number.isFinite(v)) this.data.bestTime[trail] = v;
      } catch {
        /* ignore */
      }
    }
    return this.data.bestTime[trail] ?? null;
  }

  /** Records a finished or crashed run. Returns which records were beaten. */
  recordRun(trail, { score, time, finished }) {
    const prevScore = this.bestScore(trail);
    const prevTime = this.bestTime(trail);
    const newScore = prevScore == null || score > prevScore;
    const newTime = finished && (prevTime == null || time < prevTime);
    if (newScore) this.data.bestScore[trail] = score;
    if (newTime) this.data.bestTime[trail] = time;
    this.write();
    return { newScore, newTime, prevScore, prevTime };
  }
}
