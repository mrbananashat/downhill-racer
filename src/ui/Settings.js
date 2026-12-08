// Settings screen: every option applies immediately and is saved.
import { CAMERA_MODES } from '../camera/ChaseCamera.js';

const VOL = [['off', 'Off'], ['low', 'Low'], ['med', 'Med'], ['high', 'High']];

const ROWS = [
  {
    key: 'quality',
    label: 'Graphics',
    hint: 'Resolution and shadow detail',
    options: [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']],
  },
  {
    key: 'resolution',
    label: 'Resolution',
    hint: 'Adaptive lowers it slightly if the game slows down',
    options: [['auto', 'Adaptive'], ['full', 'Always sharp']],
  },
  { key: 'fov', label: 'Field of view', options: [['normal', 'Normal'], ['wide', 'Wide']] },
  {
    key: 'camera',
    label: 'Camera',
    hint: 'Press C (or the camera button) while riding to switch',
    options: CAMERA_MODES.map((m) => [m.id, m.name.replace(' cam', '')]),
  },
  { key: 'shake', label: 'Camera shake', options: [[true, 'On'], [false, 'Off']] },
  { key: 'units', label: 'Speed units', options: [['kmh', 'km/h'], ['mph', 'mph']] },
  { key: 'master', label: 'Master volume', options: VOL },
  { key: 'music', label: 'Music', options: VOL },
  { key: 'sfx', label: 'Sound effects', options: VOL },
];

export class Settings {
  /**
   * @param {HTMLElement} root  the #settings overlay
   * @param {Save} save
   * @param {{ changed: () => void, close: () => void }} hooks
   */
  constructor(root, save, hooks) {
    this.root = root;
    this.save = save;
    this.hooks = hooks;
    this.body = root.querySelector('.settings-body');
    root.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (!el) return;
      if (el.dataset.act === 'back') return hooks.close();
      const row = ROWS.find((r) => r.key === el.dataset.key);
      const opt = row.options[Number(el.dataset.i)];
      save.setSetting(row.key, opt[0]);
      hooks.changed();
      this.render();
    });
  }

  render() {
    const s = this.save.settings;
    this.body.innerHTML = ROWS.map(
      (r) => `
      <div class="g-row">
        <label>${r.label}${r.hint ? `<small>${r.hint}</small>` : ''}</label>
        <div class="seg">${r.options
          .map(([v, name], i) => `<button class="${s[r.key] === v ? 'on' : ''}" data-act="set" data-key="${r.key}" data-i="${i}">${name}</button>`)
          .join('')}</div>
      </div>`
    ).join('');
  }
}
