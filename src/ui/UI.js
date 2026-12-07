import { formatTime } from '../utils/math.js';

const $ = (id) => document.getElementById(id);

/**
 * All DOM-based interface: menu, HUD, pause and results screens.
 * The game calls these methods; buttons call the handlers passed to bind().
 */
export class UI {
  constructor() {
    this.el = {
      hud: $('hud'),
      touch: $('touch'),
      menu: $('menu'),
      pause: $('pause'),
      results: $('results'),
      fade: $('fade'),
      speed: $('hud-speed'),
      dist: $('hud-dist'),
      total: $('hud-total'),
      time: $('hud-time'),
      progress: $('hud-progress'),
      countdown: $('countdown'),
      toasts: $('toasts'),
      loadingFill: $('loading-fill'),
      loadingLabel: $('loading-label'),
      loading: $('loading'),
      ride: $('btn-ride'),
    };
    this.isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (this.isTouch) document.body.classList.add('touch');
    this.last = {};
  }

  /** Connects buttons to game actions. */
  bind(h) {
    const click = (id, fn) => $(id).addEventListener('click', fn);
    click('btn-ride', h.ride);
    click('btn-resume', h.resume);
    click('btn-restart', h.restart);
    click('btn-menu', h.menu);
    click('btn-again', h.restart);
    click('btn-results-menu', h.menu);
    click('btn-hud-pause', h.pause);
  }

  setLoading(progress, label) {
    this.el.loadingFill.style.width = `${Math.round(progress * 100)}%`;
    this.el.loadingLabel.textContent = label;
  }

  ready({ trailName, length, jumps, best }) {
    this.el.loading.classList.add('hidden');
    this.el.ride.disabled = false;
    $('menu-trail').textContent = trailName;
    $('hud-trail').textContent = trailName;
    $('menu-length').textContent = Math.round(length).toLocaleString();
    $('menu-jumps').textContent = jumps;
    this.el.total.textContent = Math.round(length).toLocaleString();
    this.setBest(best);
  }

  setBest(best) {
    $('menu-best').textContent = best ? formatTime(best) : '—';
  }

  /** Shows exactly one screen: 'menu', 'pause', 'results', or null for gameplay. */
  screen(name) {
    for (const s of ['menu', 'pause', 'results']) this.el[s].classList.toggle('hidden', s !== name);
    const inGame = name === null || name === 'pause';
    this.el.hud.classList.toggle('hidden', !inGame);
    this.el.touch.classList.toggle('hidden', !(this.isTouch && name === null));
  }

  updateHUD({ speed, distance, total, time }) {
    const kmh = Math.round(speed * 3.6);
    if (kmh !== this.last.kmh) this.el.speed.textContent = this.last.kmh = kmh;
    const d = Math.round(distance);
    if (d !== this.last.d) {
      this.el.dist.textContent = (this.last.d = d).toLocaleString();
      this.el.progress.style.width = `${Math.min(100, (distance / total) * 100).toFixed(1)}%`;
    }
    const t = formatTime(time);
    if (t !== this.last.t) this.el.time.textContent = this.last.t = t;
  }

  countdown(text) {
    const c = this.el.countdown;
    c.textContent = text;
    c.classList.remove('pop');
    void c.offsetWidth; // restart the CSS animation
    if (text) c.classList.add('pop');
  }

  /** Floating notification, e.g. "AIR 1.2s" or "BAILED!". */
  toast(text, kind = '', sub = '', life = 1.2) {
    const t = document.createElement('div');
    t.className = `toast ${kind}`;
    t.style.setProperty('--life', `${life}s`);
    t.textContent = text;
    if (sub) {
      const s = document.createElement('small');
      s.textContent = sub;
      t.appendChild(s);
    }
    this.el.toasts.appendChild(t);
    setTimeout(() => t.remove(), (life + 0.5) * 1000);
    while (this.el.toasts.children.length > 3) this.el.toasts.firstChild.remove();
  }

  clearToasts() {
    this.el.toasts.innerHTML = '';
  }

  showResults({ time, topSpeed, maxAir, crashes, best, isBest }) {
    $('res-time').textContent = formatTime(time);
    $('res-speed').textContent = `${Math.round(topSpeed * 3.6)} km/h`;
    $('res-air').textContent = `${maxAir.toFixed(1)} s`;
    $('res-crashes').textContent = crashes;
    $('res-best').textContent = best ? formatTime(best) : '—';
    $('res-pb').textContent = isBest ? 'New personal best!' : '';
    this.screen('results');
  }

  fade(on) {
    this.el.fade.classList.toggle('on', on);
  }
}
