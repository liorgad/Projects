const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const c of children.flat()) if (c != null) node.append(c);
  return node;
};

export const clock = (iso) =>
  new Date(iso).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' });

const ago = (s) => (s < 90 ? `${s} שנ׳` : `${Math.round(s / 60)} דק׳`);
const minutesLabel = (m) => (m === 0 ? 'עכשיו' : `${m} דק׳`);

// Lines the parent marked for this child go first and are highlighted; order is otherwise unchanged.
const mineFirst = (rows, mine) => [...rows.filter((r) => mine.has(r.line)), ...rows.filter((r) => !mine.has(r.line))];

function liveRow(v, mine, onPickBus) {
  const hasBus = v.lat !== null;
  const sub = hasBus ? `נראה לפני ${ago(v.seenSecondsAgo)}` : 'האוטובוס עוד לא יצא';
  const row = el(hasBus ? 'button' : 'div', { className: `row${mine.has(v.line) ? ' mine' : ''}`, type: hasBus ? 'button' : undefined },
    el('span', { className: 'badge', textContent: v.line }),
    el('span', { className: 'dest' }, el('b', { textContent: v.destination }), el('span', { textContent: sub })),
    el('span', { className: 'eta' }, el('big', { textContent: minutesLabel(v.minutes) }), el('span', { className: 'muted', textContent: clock(v.etaIso) })),
  );
  if (hasBus) row.addEventListener('click', () => onPickBus(v.vehicleRef));
  return row;
}

function scheduledRow(r, mine) {
  return el('div', { className: `row scheduled${mine.has(r.line) ? ' mine' : ''}` },
    el('span', { className: 'badge', textContent: r.line }),
    el('span', { className: 'dest' }, el('b', { textContent: r.destination }), el('span', { textContent: 'לפי לו"ז' })),
    el('span', { className: 'eta' }, el('big', { textContent: clock(r.timeIso) }), el('span', { className: 'muted', textContent: `בעוד ${r.minutes} דק׳` })),
  );
}

export function renderBoard(container, board, { mine, onPickBus }) {
  container.replaceChildren();

  if (board.liveAvailable) {
    container.append(el('h3', { textContent: 'בדרך אליך — חי' }));
    if (!board.live.length) container.append(el('div', { className: 'empty', textContent: 'אין כרגע אוטובוסים בדרך' }));
    for (const v of mineFirst(board.live, mine)) container.append(liveRow(v, mine, onPickBus));
  }

  if (board.scheduleAvailable && !board.scheduled.length) {
    container.append(el('div', { className: 'empty', textContent: 'אין נסיעות מתוכננות בשעה הקרובה' }));
  }
  if (board.scheduled.length) {
    container.append(el('h3', { textContent: 'לפי לו"ז — עוד לא יצא' }));
    for (const r of mineFirst(board.scheduled, mine)) container.append(scheduledRow(r, mine));
  }
}

export function noticeText(board) {
  const parts = [];
  if (!board.liveAvailable) parts.push('אין כרגע נתון חי — זמנים לפי לו"ז בלבד.');
  if (!board.scheduleAvailable) parts.push('לא הצלחנו לטעון את הלו"ז.');
  if (!board.liveAvailable && board.vehicles.length) parts.push('האוטובוסים האפורים במפה הם מיקומים ישנים של קווים באזור, לא בהכרח לתחנה הזו.');
  return parts.join(' ');
}

export function boardLines(board) {
  return [...new Set([...board.live, ...board.scheduled].map((r) => r.line))];
}

export { el };
