import { describe, expect, it } from 'vitest';
import { distance, Geofence, placeAt } from './geo';

const school = { id: 'school', lat: 45.478, lon: 9.227, r: 150 };
const home = { id: 'home', lat: 45.46, lon: 9.19, r: 100 };

describe('geo', () => {
  it('measures distance', () => {
    expect(Math.round(distance(home, school))).toBeGreaterThan(3000);
    expect(distance(home, home)).toBe(0);
  });
  it('finds the place', () => {
    expect(placeAt({ lat: 45.4781, lon: 9.2271 }, [home, school])?.id).toBe('school');
    expect(placeAt({ lat: 45.47, lon: 9.21 }, [home, school])).toBeNull();
  });
  it('arrives and leaves with hysteresis', () => {
    const g = new Geofence([home, school]);
    expect(g.update({ lat: 45.4781, lon: 9.2271, t: 1 })).toEqual({ type: 'arrive', place: 'school' });
    // Just outside the radius: still there.
    expect(g.update({ lat: 45.4795, lon: 9.227, t: 2 })).toBeNull();
    expect(g.update({ lat: 45.47, lon: 9.21, t: 3 })).toEqual({ type: 'leave', place: 'school' });
    expect(g.update({ lat: 45.47, lon: 9.21, t: 4 })).toBeNull();
    expect(g.update({ lat: 45.46, lon: 9.19, t: 5 })?.place).toBe('home');
  });
  it('ignores a fix too vague to tell', () => {
    const g = new Geofence([home]);
    expect(g.update({ lat: 45.46, lon: 9.19, acc: 900, t: 1 })).toBeNull();
  });
});
