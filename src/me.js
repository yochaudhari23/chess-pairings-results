// "This is me": one saved player, kept in localStorage so every page (and other tabs) knows who you are.
import { samePlayer } from '../shared/players.js';

const KEY = 'hoh.me';
const listeners = new Set();

let cache; // undefined = not read yet
/** The saved player { key, name, fideId, federation }, or null. */
export function getMe() {
  if (cache !== undefined) return cache;
  cache = read();
  return cache;
}
function read() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    return v && typeof v.key === 'string' && typeof v.name === 'string' ? v : null;
  } catch { return null; }
}
export function setMe(p) {
  try { localStorage.setItem(KEY, JSON.stringify({ key: p.key, name: p.name, fideId: p.fideId ?? null, federation: p.federation ?? null })); } catch { /* storage off */ }
  emit();
}
export function clearMe() {
  try { localStorage.removeItem(KEY); } catch { /* storage off */ }
  emit();
}
/** True when `p` ({ key?, name, fideId?, federation? }) is the saved player. */
export const isMe = (p) => samePlayer(getMe(), p);
/** Run `fn` whenever the saved player changes, here or in another tab. */
export function onMeChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { cache = undefined; for (const fn of listeners) fn(getMe()); }
window.addEventListener('storage', (e) => { if (e.key === KEY) emit(); });
