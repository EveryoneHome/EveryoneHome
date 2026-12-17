export interface LatLon {
  lat: number;
  lon: number;
}

export function distance(a: LatLon, b: LatLon): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export interface PlaceArea extends LatLon {
  id: string;
  r: number;
}

/** The place a position is in, if any (the smallest one when they overlap). */
export function placeAt(p: LatLon & { acc?: number }, places: PlaceArea[]): PlaceArea | null {
  let best: PlaceArea | null = null;
  for (const pl of places) {
    // A little slack for GPS accuracy, never more than the place itself.
    const slack = Math.min(pl.r, Math.max(0, (p.acc ?? 0) / 2));
    if (distance(p, pl) <= pl.r + slack && (!best || pl.r < best.r)) best = pl;
  }
  return best;
}

/**
 * Geofence keeps the current place with hysteresis, so someone standing at
 * the edge of a place doesn't arrive and leave every minute.
 */
export class Geofence {
  current: string | null = null;
  since = 0;
  constructor(public places: PlaceArea[]) {}

  update(p: LatLon & { acc?: number; t: number }): { type: 'arrive' | 'leave'; place: string } | null {
    const inside = placeAt(p, this.places);
    if (this.current) {
      const cur = this.places.find((x) => x.id === this.current);
      // Leave only once clearly outside: radius plus 30% (at least 40 m).
      if (cur && distance(p, cur) <= cur.r + Math.max(40, cur.r * 0.3)) return null;
      const left = this.current;
      // Forget the old place first: if this fix is already in another place,
      // the next one says so ("left school", then "arrived at the gym").
      this.current = null;
      this.since = p.t;
      if (cur) return { type: 'leave', place: left };
      // The place was removed: nothing to say about it, but maybe about this one.
    }
    if (inside && (p.acc ?? 0) <= Math.max(100, inside.r)) {
      this.current = inside.id;
      this.since = p.t;
      return { type: 'arrive', place: inside.id };
    }
    return null;
  }

  /** Everything one fix means: a leave, an arrival, or both (one place straight into the next). */
  changes(p: LatLon & { acc?: number; t: number }): { type: 'arrive' | 'leave'; place: string }[] {
    const first = this.update(p);
    if (!first) return [];
    const then = first.type === 'leave' ? this.update(p) : null;
    return then ? [first, then] : [first];
  }
}
