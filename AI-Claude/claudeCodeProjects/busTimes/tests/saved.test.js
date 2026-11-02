import { describe, it, expect } from 'vitest';
import { loadSaved, saveStop, removeStop, updateStop, linesForStop } from '../public/js/saved.js';

const memoryStorage = (initial = {}) => {
  const data = { ...initial };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, data };
};
const entry = { name: 'נועה – בית ספר', stopCode: '4237', lat: 32.1, lon: 34.8, lines: ['2', '480'] };

describe('saved stops', () => {
  it('starts empty', () => {
    expect(loadSaved(memoryStorage())).toEqual({ version: 1, stops: [] });
  });

  it('treats garbage JSON as empty', () => {
    expect(loadSaved(memoryStorage({ 'busTimes.saved': '{not json' })).stops).toEqual([]);
    expect(loadSaved(memoryStorage({ 'busTimes.saved': '{"version":1,"stops":"x"}' })).stops).toEqual([]);
  });

  it('survives storage that throws on every access', () => {
    const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
    expect(loadSaved(broken).stops).toEqual([]);
    expect(() => saveStop(broken, entry)).not.toThrow();
  });

  it('save, update and remove round-trip', () => {
    const s = memoryStorage();
    const saved = saveStop(s, entry);
    expect(saved.id).toBeTruthy();
    expect(loadSaved(s).stops).toHaveLength(1);

    updateStop(s, saved.id, { name: 'איתי – חוג', lines: ['5'] });
    expect(loadSaved(s).stops[0]).toMatchObject({ name: 'איתי – חוג', lines: ['5'], stopCode: '4237' });

    removeStop(s, saved.id);
    expect(loadSaved(s).stops).toEqual([]);
  });

  it('linesForStop unions the lines of every saved entry for that stop code', () => {
    const s = memoryStorage();
    saveStop(s, entry);
    saveStop(s, { ...entry, name: 'איתי', lines: ['5', '2'] });
    saveStop(s, { ...entry, stopCode: '999', lines: ['77'] });
    expect([...linesForStop(loadSaved(s), '4237')].sort()).toEqual(['2', '480', '5']);
  });
});
