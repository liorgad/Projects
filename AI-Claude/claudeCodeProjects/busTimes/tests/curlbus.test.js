import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fetchStopVisits } from '../server/sources/curlbus.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const fetchReturning = (data) => vi.fn(async () => ({ ok: true, status: 200, json: async () => data }));

describe('curlbus', () => {
  it('maps visits into our own shape', async () => {
    const f = fetchReturning(fixture('curlbus-57373.json'));
    const r = await fetchStopVisits('57373', { fetch: f });
    expect(r.visits).toHaveLength(2);
    expect(r.visits[0]).toMatchObject({
      tripId: '43238781_021126', line: '2', destination: 'סחנין עיריה', vehicleRef: '8126784', source: 'live',
    });
    expect(r.visits[0].etaIso).toBe('2026-11-02T20:43:00+02:00');
    expect(r.visits[0].seenIso).toBe('2026-11-02T20:40:06+02:00');
    expect(typeof r.visits[0].lat).toBe('number');
    expect(typeof r.visits[0].lon).toBe('number');
    expect(r.stop.code).toBe('57373');
  });

  it('returns an empty visit list (not an error) when no buses are coming', async () => {
    const f = fetchReturning(fixture('curlbus-2800-empty.json'));
    const r = await fetchStopVisits('2800', { fetch: f });
    expect(r.visits).toEqual([]);
    expect(r.stop).toEqual({ code: '2800', name: 'הרוזמרין', lat: 31.733509, lon: 35.19457 });
  });

  it('asks for JSON', async () => {
    const f = fetchReturning(fixture('curlbus-2800-empty.json'));
    await fetchStopVisits('2800', { fetch: f });
    expect(f.mock.calls[0][0]).toBe('https://curlbus.app/2800');
    expect(f.mock.calls[0][1].headers.Accept).toBe('application/json');
  });

  it('propagates upstream failure tagged as curlbus', async () => {
    const f = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }));
    await expect(fetchStopVisits('21022', { fetch: f })).rejects.toMatchObject({ source: 'curlbus' });
  });
});
