import { bikeById } from './Catalog.js';

// Persistent player data (bests, coins, garage, settings) in localStorage.
// Every access is wrapped in try/catch: storage can be unavailable in private
// windows, and the game must still work without it.

const KEY = 'ridgeline.save.v1';
const LEGACY_BEST_TIME = 'ridgeline.best.'; // + trail id (stage 1 stored only best times)

export const DEFAULT_SETTINGS = {
  quality: 'auto', // 'auto' | 'low' | 'medium' | 'high'
  resolution: 'auto', // 'auto' (drop resolution if the frame rate dips) | 'full'
  fov: 'normal', // 'normal' | 'wide'
  shake: true,
  units: 'kmh', // 'kmh' | 'mph'
  master: 'high', // volumes: 'off' | 'low' | 'med' | 'high'
  music: 'med',
  sfx: 'high',
  camera: 'chase', // see CAMERA_MODES in camera/ChaseCamera.js
};

function defaults() {
  return {
    coins: 0,
    bestScore: {},
    bestTime: {},
    bike: 'ridge',
    ownedBikes: ['ridge'],
    paints: {}, // bike id -> custom paint (missing = factory paint)
    outfit: 'summit',
    ownedOutfits: ['summit'],
    upgrades: { speed: 0, handling: 0, air: 0, landing: 0 },
    settings: { ...DEFAULT_SETTINGS },
    trail: 'pine-hollow',
    season: 'summer',
    time: 'day', // time of day: morning | day | sunset | night
    mode: 'score', // 'score' (solo run) | 'race' (against computer riders)
    name: 'Rider', // shown to rivals and online friends
    achievements: {}, // id -> time unlocked
    finishedTrails: [], // trail ids you've reached the finish of
    finishedSeasons: [], // seasons you've finished a run in
    daily: null, // date key of the last daily challenge completed
  };
}

export class Save {
  constructor() {
    this.data = defaults();
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const d = defaults();
        const saved = JSON.parse(raw);
        this.data = {
          ...d,
          ...saved,
          upgrades: { ...d.upgrades, ...saved.upgrades },
          settings: { ...d.settings, ...saved.settings },
        };
      }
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

  /** Spends coins if there are enough. Returns true on success. */
  spend(n) {
    if (this.data.coins < n) return false;
    this.data.coins -= n;
    this.write();
    return true;
  }

  // --- Garage ------------------------------------------------------------

  owns(kind, id) {
    return (kind === 'bike' ? this.data.ownedBikes : this.data.ownedOutfits).includes(id);
  }

  /** Buys a bike or outfit. Returns true if bought (or already owned). */
  buy(kind, id, price) {
    if (this.owns(kind, id)) return true;
    if (!this.spend(price)) return false;
    (kind === 'bike' ? this.data.ownedBikes : this.data.ownedOutfits).push(id);
    this.write();
    return true;
  }

  equip(kind, id) {
    if (!this.owns(kind, id)) return;
    this.data[kind === 'bike' ? 'bike' : 'outfit'] = id;
    this.write();
  }

  /** The paint on a bike: your custom job, or the factory scheme. */
  paint(bikeId) {
    return { ...bikeById(bikeId).paint, ...this.data.paints[bikeId] };
  }

  setPaint(bikeId, changes) {
    this.data.paints[bikeId] = { ...this.data.paints[bikeId], ...changes };
    this.write();
  }

  resetPaint(bikeId) {
    delete this.data.paints[bikeId];
    this.write();
  }

  upgradeLevel(id) {
    return this.data.upgrades[id] ?? 0;
  }

  /** Buys the next level of an upgrade. Returns true on success. */
  buyUpgrade(id, cost) {
    if (!this.spend(cost)) return false;
    this.data.upgrades[id] = this.upgradeLevel(id) + 1;
    this.write();
    return true;
  }

  /** Remembers the chosen trail or season. */
  setChoice(key, value) {
    this.data[key] = value;
    this.write();
  }

  get settings() {
    return this.data.settings;
  }

  setSetting(key, value) {
    this.data.settings[key] = value;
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

  /** Remembers that you finished this trail in this season (for achievements). */
  markFinished(trail, season) {
    const d = this.data;
    if (!d.finishedTrails.includes(trail)) d.finishedTrails.push(trail);
    if (!d.finishedSeasons.includes(season)) d.finishedSeasons.push(season);
    this.write();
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
