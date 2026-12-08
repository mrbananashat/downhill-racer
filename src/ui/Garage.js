import {
  BIKES,
  VEHICLE_TYPES,
  OUTFITS,
  UPGRADES,
  MAX_LEVEL,
  PAINT_SWATCHES,
  RIM_SWATCHES,
  FORK_SWATCHES,
  FINISHES,
  bikeById,
  computeStats,
  statBars,
} from '../gameplay/Catalog.js';

const fmt = (n) => Math.round(n).toLocaleString();
const coin = (n) => `<span class="coin"></span>${fmt(n)}`;

const TABS = [
  { id: 'bikes', name: 'Vehicles' },
  { id: 'paint', name: 'Paint shop' },
  { id: 'rider', name: 'Rider kit' },
  { id: 'upgrades', name: 'Upgrades' },
];

/**
 * The garage screen: buy and choose bikes, repaint them, buy rider kits and
 * upgrade the rider. The 3D bike behind the panel previews whatever is
 * selected; leaving the garage puts the equipped bike and kit back.
 *
 * All clicks go through one delegated listener using data-act attributes.
 */
export class Garage {
  /**
   * @param {HTMLElement} root  the #garage overlay
   * @param {Save} save
   * @param {{ preview: (bikeId, outfitId) => void, changed: () => void, close: () => void }} hooks
   */
  constructor(root, save, hooks) {
    this.root = root;
    this.save = save;
    this.hooks = hooks;
    this.tab = 'bikes';
    this.body = root.querySelector('.garage-body');
    this.coinsEl = root.querySelector('.garage-coins');
    this.tabsEl = root.querySelector('.garage-tabs');
    this.tabsEl.innerHTML = TABS.map((t) => `<button data-act="tab" data-id="${t.id}">${t.name}</button>`).join('');
    root.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (el && !el.disabled) this.act(el.dataset.act, el.dataset);
    });
  }

  open() {
    const d = this.save.data;
    this.sel = { bike: d.bike, outfit: d.outfit };
    this.tab = 'bikes';
    this.render();
  }

  /** The bike the paint shop works on: the selected one if owned, else the equipped one. */
  paintTarget() {
    return this.save.owns('bike', this.sel.bike) ? this.sel.bike : this.save.data.bike;
  }

  act(act, ds) {
    const save = this.save;
    switch (act) {
      case 'back':
        this.hooks.close();
        return;
      case 'tab':
        this.tab = ds.id;
        if (ds.id === 'paint') this.sel.bike = this.paintTarget();
        break;
      case 'sel-bike':
        this.sel.bike = ds.id;
        break;
      case 'sel-outfit':
        this.sel.outfit = ds.id;
        break;
      case 'buy-bike': {
        const b = bikeById(ds.id);
        if (save.buy('bike', b.id, b.price)) {
          save.equip('bike', b.id);
          this.hooks.purchased?.();
        }
        break;
      }
      case 'equip-bike':
        save.equip('bike', ds.id);
        break;
      case 'buy-outfit': {
        const o = OUTFITS.find((x) => x.id === ds.id);
        if (save.buy('outfit', o.id, o.price)) {
          save.equip('outfit', o.id);
          this.hooks.purchased?.();
        }
        break;
      }
      case 'equip-outfit':
        save.equip('outfit', ds.id);
        break;
      case 'paint':
        save.setPaint(this.paintTarget(), { [ds.key]: ds.key === 'number' ? Number(ds.value) : ds.value });
        break;
      case 'paint-reset':
        save.resetPaint(this.paintTarget());
        break;
      case 'upgrade': {
        const u = UPGRADES.find((x) => x.id === ds.id);
        const lv = save.upgradeLevel(u.id);
        if (lv < MAX_LEVEL && save.buyUpgrade(u.id, u.costs[lv])) this.hooks.purchased?.();
        break;
      }
      default:
        return;
    }
    this.hooks.changed();
    this.render();
  }

  render() {
    const save = this.save;
    this.coinsEl.innerHTML = coin(save.coins);
    for (const b of this.tabsEl.children) b.classList.toggle('on', b.dataset.id === this.tab);
    this.body.innerHTML = this[`render_${this.tab}`]();
    // Preview the selection on the 3D bike behind the panel.
    const bike = this.tab === 'paint' ? this.paintTarget() : this.sel.bike;
    this.hooks.preview(bike, this.sel.outfit);
  }

  /** Buy / equip button shared by bikes and outfits. */
  button(kind, item, equippedId) {
    const save = this.save;
    if (equippedId === item.id) return `<button class="btn small" disabled>Equipped</button>`;
    if (save.owns(kind, item.id)) {
      return `<button class="btn small primary" data-act="equip-${kind}" data-id="${item.id}">${kind === 'bike' ? 'Ride this' : 'Wear this'}</button>`;
    }
    const short = item.price - save.coins;
    if (short > 0) return `<button class="btn small" disabled>Need ${coin(short)} more</button>`;
    return `<button class="btn small primary" data-act="buy-${kind}" data-id="${item.id}">Buy · ${coin(item.price)}</button>`;
  }

  render_bikes() {
    const save = this.save;
    let lastType = null;
    return BIKES.map((b) => {
      // A heading before each group: mountain bikes, dirt bikes, 4x4s.
      const type = b.type ?? 'mtb';
      const heading = type !== lastType ? `<div class="g-group">${VEHICLE_TYPES[type].name}s</div>` : '';
      lastType = type;
      const sel = b.id === this.sel.bike;
      const tag = save.data.bike === b.id ? 'Equipped' : save.owns('bike', b.id) ? 'Owned' : coin(b.price);
      const bars = statBars(computeStats(b.id, save.data.upgrades))
        .map((s) => `<div class="stat"><span>${s.name}</span><i><b style="width:${(s.value * 100).toFixed(0)}%"></b></i></div>`)
        .join('');
      return `${heading}
        <div class="g-card${sel ? ' sel' : ''}" data-act="sel-bike" data-id="${b.id}">
          <div class="g-card-head"><b>${b.name}</b><span class="g-tag">${tag}</span></div>
          <p>${b.blurb}</p>
          <div class="stats">${bars}</div>
          ${sel ? `<div class="g-actions">${this.button('bike', b, save.data.bike)}</div>` : ''}
        </div>`;
    }).join('');
  }

  render_paint() {
    const id = this.paintTarget();
    const p = this.save.paint(id);
    const swatches = (key, list) =>
      `<div class="swatches">${list
        .map((c) => `<button class="swatch${p[key] === c ? ' on' : ''}" style="--c:${c}" data-act="paint" data-key="${key}" data-value="${c}" aria-label="${c}"></button>`)
        .join('')}</div>`;
    const finishes = `<div class="seg">${FINISHES.map(
      (f) => `<button class="${p.finish === f.id ? 'on' : ''}" data-act="paint" data-key="finish" data-value="${f.id}">${f.name}</button>`
    ).join('')}</div>`;
    const num = Number(p.number) || 1;
    // Same paint slots on every vehicle, named for what they colour.
    const type = bikeById(id).type ?? 'mtb';
    const L = {
      mtb: { frame: 'Frame', spring: 'Shock spring', stanchion: 'Fork legs', rim: 'Rims' },
      moto: { frame: 'Plastics', spring: 'Shock spring', stanchion: 'Fork tubes', rim: 'Rims' },
      road: { frame: 'Fairing', spring: 'Accents', stanchion: 'Fork tubes', rim: 'Wheels' },
      truck: { frame: 'Body', spring: 'Coil springs', stanchion: 'Roll cage', rim: 'Wheels' },
    }[type];
    return `
      <div class="g-note">Build your own look for the <b>${bikeById(id).name}</b>. Repainting is free.</div>
      <div class="g-row"><label>${L.frame}</label>${swatches('frame', PAINT_SWATCHES)}</div>
      <div class="g-row"><label>Finish</label>${finishes}</div>
      <div class="g-row"><label>${L.spring}</label>${swatches('spring', PAINT_SWATCHES)}</div>
      <div class="g-row"><label>${L.stanchion}</label>${swatches('stanchion', type === 'truck' ? PAINT_SWATCHES : FORK_SWATCHES)}</div>
      <div class="g-row"><label>${L.rim}</label>${swatches('rim', RIM_SWATCHES)}</div>
      <div class="g-row"><label>Race number</label>
        <div class="seg number">
          <button data-act="paint" data-key="number" data-value="${num <= 1 ? 99 : num - 1}">−</button>
          <span>${num}</span>
          <button data-act="paint" data-key="number" data-value="${num >= 99 ? 1 : num + 1}">+</button>
        </div>
      </div>
      <button class="btn small ghost" data-act="paint-reset">Reset to factory paint</button>`;
  }

  render_rider() {
    const save = this.save;
    return OUTFITS.map((o) => {
      const sel = o.id === this.sel.outfit;
      const tag = save.data.outfit === o.id ? 'Wearing' : save.owns('outfit', o.id) ? 'Owned' : coin(o.price);
      const dots = [o.helmet, o.jersey, o.jerseyAccent, o.pants].map((c) => `<i style="--c:${c}"></i>`).join('');
      return `
        <div class="g-card compact${sel ? ' sel' : ''}" data-act="sel-outfit" data-id="${o.id}">
          <div class="g-card-head"><span class="dots">${dots}</span><b>${o.name}</b><span class="g-tag">${tag}</span></div>
          ${sel ? `<div class="g-actions">${this.button('outfit', o, save.data.outfit)}</div>` : ''}
        </div>`;
    }).join('');
  }

  render_upgrades() {
    const save = this.save;
    return (
      `<div class="g-note">Upgrades train your rider and apply to every vehicle.</div>` +
      UPGRADES.map((u) => {
        const lv = save.upgradeLevel(u.id);
        const pips = Array.from({ length: MAX_LEVEL }, (_, i) => `<i class="${i < lv ? 'on' : ''}"></i>`).join('');
        let btn;
        if (lv >= MAX_LEVEL) btn = `<button class="btn small" disabled>Maxed</button>`;
        else {
          const cost = u.costs[lv];
          btn =
            save.coins >= cost
              ? `<button class="btn small primary" data-act="upgrade" data-id="${u.id}">Upgrade · ${coin(cost)}</button>`
              : `<button class="btn small" disabled>${coin(cost)}</button>`;
        }
        return `
          <div class="g-card compact upgrade">
            <div class="g-card-head"><b>${u.name}</b><span class="pips">${pips}</span></div>
            <p>${u.desc}</p>
            <div class="g-actions">${btn}</div>
          </div>`;
      }).join('')
    );
  }
}
