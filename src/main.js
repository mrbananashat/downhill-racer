// RIDGELINE entry point.
import './style.css';
import { Game } from './Game.js';

const game = new Game();
game.init().catch((err) => {
  console.error(err);
  const label = document.getElementById('loading-label');
  if (label) label.textContent = `Failed to load: ${err.message}`;
});

// Handy for debugging in the browser console during development.
if (import.meta.env.DEV) window.__game = game;
