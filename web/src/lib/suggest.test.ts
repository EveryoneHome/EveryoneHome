import { beforeEach, describe, expect, it } from 'vitest';
import { remember, suggestPlaces, type Point } from './suggest';

const home = { lat: 44.4949, lon: 11.3426 };
const work = { lat: 44.5129, lon: 11.3626 };
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0, 0).getTime() / 1000;

function diary(): Point[] {
  const out: Point[] = [];
  // Mon 7 Dec .. Fri 11 Dec 2026: nights at home, office hours at work.
  for (let d = 7; d <= 11; d++) {
    out.push({ ...home, t: at(d, 23) }, { ...home, t: at(d + 1, 2) });
    out.push({ ...work, t: at(d, 10) }, { ...work, t: at(d, 15) });
  }
  return out;
}

// A tiny stand-in for the browser's storage (the tests run in Node).
const mem = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  key: () => null,
  length: 0,
} as Storage;

describe('suggested places', () => {
  beforeEach(() => localStorage.clear());

  it('finds where the nights are spent and the weekday spot', () => {
    const s = suggestPlaces(diary(), []);
    expect(s.map((x) => x.kind)).toEqual(['home', 'day']);
    expect(s[0].lat).toBeCloseTo(home.lat, 3);
    expect(s[1].lon).toBeCloseTo(work.lon, 3);
  });

  it('stays quiet near a place you already have, or one you said no to', () => {
    expect(suggestPlaces(diary(), [{ ...home, r: 150 }]).map((x) => x.kind)).toEqual(['day']);
    expect(suggestPlaces(diary(), [], [work]).map((x) => x.kind)).toEqual(['home']);
  });

  it('needs three nights', () => {
    expect(suggestPlaces(diary().slice(0, 8), [])).toEqual([]);
  });

  it('keeps one point every 10 minutes and two weeks at most', () => {
    let d = remember(home, 1000);
    d = remember(home, 1300, d);
    expect(d).toHaveLength(1);
    d = remember(work, 1700, d);
    expect(d).toHaveLength(2);
    d = remember(home, 1700 + 15 * 86400, d);
    expect(d).toHaveLength(1);
  });
});
