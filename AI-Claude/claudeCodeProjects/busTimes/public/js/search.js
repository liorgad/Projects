import { searchStops, searchRoutes } from './api.js';
import { el } from './board.js';

const DEBOUNCE_MS = 250;

export function initSearch({ input, results, onPickStop, onPickRoute }) {
  let timer;
  let ticket = 0;

  const hide = () => { results.hidden = true; results.replaceChildren(); };

  async function run(q) {
    const mine = ++ticket;
    const numeric = /^\d+$/.test(q);
    // A number can be a line or a stop code, so ask for both.
    const [routes, stops] = await Promise.all([
      numeric ? searchRoutes(q).catch(() => []) : [],
      searchStops(q).catch(() => []),
    ]);
    if (mine !== ticket) return; // a newer keystroke superseded this one

    results.replaceChildren();
    if (routes.length) {
      results.append(el('h3', { textContent: 'קווים' }));
      for (const r of routes) {
        const b = el('button', { type: 'button' }, `${r.line} · ${r.from} ← ${r.to}`, el('span', { className: 'sub', textContent: r.agency }));
        b.addEventListener('click', () => { hide(); onPickRoute(r); });
        results.append(b);
      }
    }
    if (stops.length) {
      results.append(el('h3', { textContent: 'תחנות' }));
      for (const s of stops) {
        const b = el('button', { type: 'button' }, s.name, el('span', { className: 'sub', textContent: `${s.city} · תחנה ${s.code}` }));
        b.addEventListener('click', () => { hide(); onPickStop(s); });
        results.append(b);
      }
    }
    if (!routes.length && !stops.length) results.append(el('div', { className: 'empty', textContent: 'לא נמצאו קווים או תחנות' }));
    results.hidden = false;
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (!q) { ticket++; hide(); return; }
    timer = setTimeout(() => run(q), DEBOUNCE_MS);
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { input.blur(); hide(); } });
}
