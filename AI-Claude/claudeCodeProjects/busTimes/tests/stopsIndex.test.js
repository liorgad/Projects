import { describe, it, expect } from 'vitest';
import { createStopsIndex } from '../server/stopsIndex.js';

const stops = [
  { id: 1, code: 4237, name: 'יעקב דורי/דרך מנחם בגין', city: 'רמת גן', lat: 32.085, lon: 34.799 },
  { id: 2, code: 4238, name: 'ביאליק/הרצל', city: 'רמת גן', lat: 32.09, lon: 34.81 },
  { id: 3, code: 99001, name: 'הרוזמרין', city: 'ירושלים', lat: 31.73, lon: 35.19 },
];

describe('stopsIndex', () => {
  const idx = createStopsIndex(stops);

  it('inBbox returns only stops inside the box', () => {
    const r = idx.inBbox({ south: 32.0, west: 34.7, north: 32.2, east: 34.9 });
    expect(r.map((s) => s.code)).toEqual([4237, 4238]);
  });

  it('inBbox respects the limit', () => {
    const r = idx.inBbox({ south: 32.0, west: 34.7, north: 32.2, east: 34.9 }, 1);
    expect(r).toHaveLength(1);
  });

  it('search by numeric prefix finds stop codes', () => {
    expect(idx.search('4237').map((s) => s.code)).toEqual([4237]);
    expect(idx.search('423').map((s) => s.code)).toEqual([4237, 4238]);
  });

  it('search by name or city substring', () => {
    expect(idx.search('דורי').map((s) => s.code)).toEqual([4237]);
    expect(idx.search('ירושלים').map((s) => s.code)).toEqual([99001]);
  });

  it('search with blank query returns nothing', () => {
    expect(idx.search('  ')).toEqual([]);
  });

  it('byCode accepts string or number', () => {
    expect(idx.byCode('4237')).toEqual(idx.byCode(4237));
    expect(idx.byCode(4237).name).toContain('דורי');
    expect(idx.byCode(123)).toBeUndefined();
  });
});
