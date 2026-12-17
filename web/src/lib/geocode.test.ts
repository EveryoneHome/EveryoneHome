import { describe, expect, it, vi, afterEach } from 'vitest';
import { labelOf, searchAddress } from './geocode';

afterEach(() => vi.unstubAllGlobals());

describe('address search', () => {
  it('writes a short readable line', () => {
    expect(labelOf({ name: 'Via Roma', street: 'Via Roma', housenumber: '12', city: 'Milano', country: 'Italia' })).toBe('Via Roma 12, Milano, Italia');
    expect(labelOf({ name: 'Liceo Parini', street: 'Via Goito', housenumber: '4', city: 'Milano', country: 'Italia' })).toBe('Liceo Parini, Via Goito 4, Milano, Italia');
    expect(labelOf({ name: 'Berlin', country: 'Deutschland' })).toBe('Berlin, Deutschland');
  });

  it('asks the geocoder directly, without referrer or cookies, rounding the bias', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ features: [{ geometry: { coordinates: [9.19, 45.46] }, properties: { name: 'Duomo', city: 'Milano' } }, { properties: {} }] })));
    vi.stubGlobal('fetch', fetch);
    const r = await searchAddress('https://photon.example/api', 'duomo', { lat: 45.4642123, lon: 9.1900321 }, 'it');
    expect(r).toEqual([{ label: 'Duomo, Milano', lat: 45.46, lon: 9.19 }]);
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.toString()).toBe('https://photon.example/api?q=duomo&limit=5&lang=it&lat=45.46&lon=9.19');
    expect(init).toMatchObject({ referrerPolicy: 'no-referrer', credentials: 'omit' });
  });
});
