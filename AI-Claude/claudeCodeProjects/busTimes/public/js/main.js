import { getBoard, routeStops } from './api.js';
import { createMap } from './map.js';
import { renderBoard, noticeText, boardLines, el } from './board.js';
import { initSearch } from './search.js';
import { loadSaved, saveStop, updateStop, removeStop, linesForStop } from './saved.js';

const REFRESH_MS = 20000;
const $ = (id) => document.getElementById(id);
const storage = (() => { try { return window.localStorage; } catch { return null; } })() ?? { getItem: () => null, setItem() {} };

const sheet = $('sheet');
const notice = $('notice');
const hint = $('hint');
const saveForm = $('save-form');

let current = null; // { code, board, pickedRef, ticket }
let pollTimer = null;

// The location message outranks the zoom hint, which fires on every map move and would erase it.
let locationMsg = '';
function showHint(text) {
  const shown = locationMsg || text;
  hint.hidden = !shown;
  hint.textContent = shown;
}

const mapApi = createMap($('map'), {
  onStopClick: (code) => openStop(code),
  onHint: showHint,
});

function showNotice(text) { notice.hidden = !text; notice.textContent = text; }

function draw() {
  const { board, pickedRef } = current;
  renderBoard($('board'), board, {
    mine: linesForStop(loadSaved(storage), current.code),
    onPickBus: (ref) => { current.pickedRef = ref; draw(); const v = board.vehicles.find((b) => b.vehicleRef === ref); if (v) mapApi.map.panTo([v.lat, v.lon]); },
  });
  mapApi.showBuses(board.vehicles, { stale: !board.liveAvailable, pickedRef });
  showNotice([noticeText(board), current.refreshFailed ? 'לא הצלחנו לרענן — מוצג המידע האחרון.' : ''].filter(Boolean).join(' '));
  $('board').classList.remove('stale');
  $('stop-name').textContent = board.stop.name;
  $('stop-code').textContent = `תחנה ${board.stop.code}`;
  $('save-btn').textContent = savedEntry() ? '★ שמור' : '☆ שמור';
  $('updated').textContent = `עודכן ${new Date(board.generatedAt).toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem' })}`;
}

const savedEntry = () => loadSaved(storage).stops.find((s) => String(s.stopCode) === String(current?.code));

async function refresh() {
  if (!current) return;
  const { code } = current;
  const ticket = ++current.ticket;
  try {
    const board = await getBoard(code);
    if (!current || current.code !== code || ticket !== current.ticket) return; // user moved on
    current.board = board;
    current.refreshFailed = false;
    current.receivedAt = Date.now();
    draw();
    if (current.firstLoad) {
      current.firstLoad = false;
      mapApi.markSelected(board.stop);
      mapApi.fitTo([[board.stop.lat, board.stop.lon], ...(board.liveAvailable ? board.vehicles.map((v) => [v.lat, v.lon]) : [])]);
    }
  } catch (err) {
    if (!current || current.code !== code || ticket !== current.ticket) return; // an older request must not warn over newer data
    if (err.code === 'stop_not_found') { $('board').replaceChildren(); showNotice('לא מצאנו תחנה עם הקוד הזה.'); return; }
    if (current.board) { current.refreshFailed = true; draw(); } else showNotice('לא הצלחנו לטעון את זמני ההגעה. נסו שוב בעוד רגע.');
  }
}

function openStop(code, { pan = false, lat, lon } = {}) {
  current = { code: String(code), board: null, pickedRef: null, ticket: 0, firstLoad: true };
  sheet.hidden = false;
  saveForm.hidden = true;
  $('board').replaceChildren(el('div', { className: 'empty', textContent: 'טוען…' }));
  $('stop-name').textContent = '';
  $('stop-code').textContent = `תחנה ${code}`;
  showNotice('');
  if (pan && lat != null) mapApi.focus(lat, lon);
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, REFRESH_MS);
  refresh().then(() => { if (pan && current?.board && lat == null) mapApi.focus(current.board.stop.lat, current.board.stop.lon); });
}

function closeStop() {
  clearInterval(pollTimer);
  current = null;
  sheet.hidden = true;
  mapApi.markSelected(null);
  mapApi.showBuses([]);
}

const STALE_AFTER_MS = 45000;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !current) return;
  if (current.board && Date.now() - current.receivedAt > STALE_AFTER_MS) {
    $('board').classList.add('stale');
    $('updated').textContent = 'מעדכן…';
  }
  refresh();
});
$('close-btn').addEventListener('click', closeStop);

// ---- saved stops ----
function renderSaved() {
  const bar = $('saved');
  bar.replaceChildren();
  for (const s of loadSaved(storage).stops) {
    const b = el('button', { type: 'button', textContent: s.name });
    b.addEventListener('click', () => openStop(s.stopCode, { pan: true, lat: s.lat, lon: s.lon }));
    bar.append(b);
  }
}

$('save-btn').addEventListener('click', () => {
  if (!current?.board) return;
  const existing = savedEntry();
  $('save-name').value = existing?.name ?? '';
  const chosen = new Set(existing?.lines ?? []);
  const chips = $('save-lines');
  chips.replaceChildren();
  for (const line of new Set([...boardLines(current.board), ...chosen])) {
    const b = el('button', { type: 'button', textContent: line });
    b.setAttribute('aria-pressed', String(chosen.has(line)));
    b.addEventListener('click', () => {
      if (chosen.has(line)) chosen.delete(line); else chosen.add(line);
      b.setAttribute('aria-pressed', String(chosen.has(line)));
    });
    chips.append(b);
  }
  saveForm._chosen = chosen;
  $('save-delete').hidden = !existing;
  saveForm.hidden = false;
  $('save-name').focus();
});

saveForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const { stop } = current.board;
  const entry = { name: $('save-name').value.trim(), stopCode: String(stop.code), lat: stop.lat, lon: stop.lon, lines: [...saveForm._chosen] };
  const existing = savedEntry();
  if (existing) updateStop(storage, existing.id, entry); else saveStop(storage, entry);
  saveForm.hidden = true;
  renderSaved();
  draw();
});
$('save-cancel').addEventListener('click', () => { saveForm.hidden = true; });
$('save-delete').addEventListener('click', () => {
  const existing = savedEntry();
  if (existing) removeStop(storage, existing.id);
  saveForm.hidden = true;
  renderSaved();
  draw();
});

// ---- search ----
initSearch({
  input: $('q'),
  results: $('results'),
  onPickStop: (s) => { mapApi.clearRoute(); openStop(s.code, { pan: true, lat: s.lat, lon: s.lon }); },
  onPickRoute: async (route) => {
    try {
      const stops = await routeStops(route.lineRef);
      if (!stops.length) { hint.hidden = false; hint.textContent = 'אין כרגע נתוני מסלול לקו הזה'; return; }
      hint.hidden = true;
      mapApi.showRoute(stops, (code) => openStop(code));
    } catch {
      hint.hidden = false; hint.textContent = 'לא הצלחנו לטעון את מסלול הקו';
    }
  },
});

// ---- start ----
$('locate').addEventListener('click', () => mapApi.locate().then((ok) => {
  locationMsg = ok ? '' : 'לא הצלחנו לאתר מיקום (ייתכן שצריך לאשר מיקום או לגלוש בכתובת מאובטחת)';
  showHint('');
}));

renderSaved();
mapApi.locate().then((ok) => {
  if (ok) return;
  const last = loadSaved(storage).stops.at(-1);
  locationMsg = last ? 'המיקום לא זמין — מוצגת התחנה השמורה האחרונה' : 'לא הצלחנו לאתר מיקום — המפה במרכז הארץ';
  if (last) mapApi.focus(last.lat, last.lon, 16);
  showHint('');
  mapApi.refreshStops();
});
