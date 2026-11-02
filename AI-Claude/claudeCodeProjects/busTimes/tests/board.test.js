import { describe, it, expect } from 'vitest';
import { buildBoard, isSameTrip } from '../server/board.js';

const NOW = new Date('2026-11-02T18:00:00Z');
const stop = { code: '4237', name: 'דורי', lat: 32, lon: 34 };

const liveVisit = (o = {}) => ({
  tripId: 'T1_021126', line: '480', destination: 'ירושלים', etaIso: '2026-11-02T18:10:00+00:00',
  seenIso: '2026-11-02T17:59:30+00:00', vehicleRef: 'v1', lat: 32.1, lon: 34.1, source: 'live', ...o,
});
const sched = (o = {}) => ({
  tripId: 'S1_021126', line: '480', destination: 'ירושלים', timeIso: '2026-11-02T18:40:00+00:00', source: 'scheduled', ...o,
});

describe('isSameTrip', () => {
  it('matches on equal tripId', () => {
    expect(isSameTrip(liveVisit({ tripId: 'X' }), sched({ tripId: 'X', line: '999' }))).toBe(true);
  });
  it('matches the same line within 10 minutes', () => {
    expect(isSameTrip(liveVisit(), sched({ timeIso: '2026-11-02T18:05:00+00:00' }))).toBe(true);
  });
  it('does not match the same line 25 minutes apart', () => {
    expect(isSameTrip(liveVisit(), sched({ timeIso: '2026-11-02T18:35:00+00:00' }))).toBe(false);
  });
  it('does not match a different line at the same time', () => {
    expect(isSameTrip(liveVisit(), sched({ line: '5', timeIso: '2026-11-02T18:10:00+00:00' }))).toBe(false);
  });
});

describe('buildBoard', () => {
  const base = { stop, now: NOW, vehicles: [] };

  it('computes minutes and how long ago the live bus was seen', () => {
    const b = buildBoard({ ...base, live: { available: true, visits: [liveVisit()] }, scheduled: { available: true, rows: [] } });
    expect(b.live[0].minutes).toBe(10);
    expect(b.live[0].seenSecondsAgo).toBe(30);
    expect(b.liveAvailable).toBe(true);
  });

  it('sorts live visits by eta', () => {
    const b = buildBoard({
      ...base,
      live: { available: true, visits: [liveVisit({ tripId: 'B', etaIso: '2026-11-02T18:20:00+00:00' }), liveVisit({ tripId: 'A', etaIso: '2026-11-02T18:05:00+00:00' })] },
      scheduled: { available: true, rows: [] },
    });
    expect(b.live.map((v) => v.tripId)).toEqual(['A', 'B']);
  });

  it('drops scheduled rows that match a live visit, keeps the rest', () => {
    const b = buildBoard({
      ...base,
      live: { available: true, visits: [liveVisit()] },
      scheduled: { available: true, rows: [sched({ tripId: 'T1_021126', timeIso: '2026-11-02T18:09:00+00:00' }), sched({ tripId: 'S2', timeIso: '2026-11-02T18:40:00+00:00' })] },
    });
    expect(b.scheduled.map((r) => r.tripId)).toEqual(['S2']);
    expect(b.scheduled[0].minutes).toBe(40);
  });

  it('drops scheduled rows already in the past', () => {
    const b = buildBoard({
      ...base,
      live: { available: false, visits: [] },
      scheduled: { available: true, rows: [sched({ timeIso: '2026-11-02T17:50:00+00:00' })] },
    });
    expect(b.scheduled).toEqual([]);
  });

  it('with live unavailable, returns no live rows and uses the fallback vehicles', () => {
    const fallback = [{ vehicleRef: 'z', lineRef: 7020, lat: 1, lon: 2, seenIso: '2026-11-02T17:54:00+00:00' }];
    const b = buildBoard({ ...base, vehicles: fallback, live: { available: false, visits: [] }, scheduled: { available: true, rows: [sched()] } });
    expect(b.liveAvailable).toBe(false);
    expect(b.live).toEqual([]);
    expect(b.vehicles).toEqual(fallback);
    expect(b.scheduled).toHaveLength(1);
  });

  it('with live available, vehicles come from live visits that have a position', () => {
    const b = buildBoard({
      ...base,
      vehicles: [{ vehicleRef: 'ignored' }],
      live: { available: true, visits: [liveVisit(), liveVisit({ tripId: 'N', vehicleRef: 'v2', lat: null, lon: null })] },
      scheduled: { available: true, rows: [] },
    });
    expect(b.vehicles.map((v) => v.vehicleRef)).toEqual(['v1']);
  });

  it('a visit without a bus position has no "seen" age', () => {
    const b = buildBoard({
      ...base,
      live: { available: true, visits: [liveVisit({ lat: null, lon: null, seenIso: '2026-11-02T07:30:00+00:00' })] },
      scheduled: { available: true, rows: [] },
    });
    expect(b.live[0].seenSecondsAgo).toBeNull();
  });

  it('reports scheduleAvailable from the scheduled source', () => {
    const b = buildBoard({ ...base, live: { available: true, visits: [] }, scheduled: { available: false, rows: [] } });
    expect(b.scheduleAvailable).toBe(false);
    expect(b.live).toEqual([]);
  });
});
