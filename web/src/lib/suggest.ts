// Suggested places, worked out on this device only. We keep a small diary of
// where *you* were (one point every 10 minutes, two weeks at most) in this
// browser or app, never on the server, and look for the spot where you spend
// your nights, or your weekday hours.
import { distance, type LatLon } from './geo';

export interface Point extends LatLon {
  t: number; // seconds
}

export interface Suggestion extends LatLon {
  kind: 'home' | 'day';
  days: number;
}

const KEY = 'eh.diary';
const KEEP = 14 * 86400;
const EVERY = 600;

export function loadDiary(): Point[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Point[];
  } catch {
    return [];
  }
}

/** Add a position, at most one every 10 minutes; forget what is older than two weeks. */
export function remember(p: LatLon, at = Date.now() / 1000, diary = loadDiary()): Point[] {
  const last = diary[diary.length - 1];
  if (last && at - last.t < EVERY) return diary;
  const next = [...diary.filter((x) => at - x.t < KEEP), { lat: round(p.lat), lon: round(p.lon), t: Math.round(at) }];
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage full: the diary is only a nicety */
  }
  return next;
}

export function forgetDiary() {
  localStorage.removeItem(KEY);
}

const round = (x: number) => Math.round(x * 1e4) / 1e4; // about 10 m

function hourOf(t: number) {
  return new Date(t * 1000).getHours();
}
function dayOf(t: number) {
  const d = new Date(t * 1000);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** The densest spot among these points (within 120 m), and on how many days. */
function densest(points: Point[], dayKey: (t: number) => string): (LatLon & { days: number }) | null {
  let best: (LatLon & { days: number }) | null = null;
  for (const p of points) {
    const near = points.filter((q) => distance(p, q) <= 120);
    const days = new Set(near.map((q) => dayKey(q.t))).size;
    if (!best || days > best.days) {
      const lat = near.reduce((s, q) => s + q.lat, 0) / near.length;
      const lon = near.reduce((s, q) => s + q.lon, 0) / near.length;
      best = { lat, lon, days };
    }
  }
  return best;
}

/** Spots worth a place: nights (22:00 to 6:00) on 3 or more nights, and
 * weekday hours (9:00 to 17:00) on 3 or more days, away from places you have. */
export function suggestPlaces(diary: Point[], places: (LatLon & { r: number })[], dismissed: LatLon[] = []): Suggestion[] {
  const free = (s: LatLon) => !places.some((p) => distance(s, p) <= p.r + 100) && !dismissed.some((d) => distance(s, d) <= 150);
  const out: Suggestion[] = [];
  // A night belongs to the evening it started on.
  const nights = diary.filter((p) => hourOf(p.t) >= 22 || hourOf(p.t) < 6);
  const home = densest(nights, (t) => dayOf(hourOf(t) < 6 ? t - 86400 : t));
  if (home && home.days >= 3 && free(home)) out.push({ ...home, kind: 'home' });
  const days = diary.filter((p) => {
    const d = new Date(p.t * 1000);
    return d.getDay() >= 1 && d.getDay() <= 5 && d.getHours() >= 9 && d.getHours() < 17;
  });
  const day = densest(days, dayOf);
  if (day && day.days >= 3 && free(day) && (!home || distance(day, home) > 300)) out.push({ ...day, kind: 'day' });
  return out;
}

const DISMISSED = 'eh.dismissed';

export function loadDismissed(): LatLon[] {
  try {
    return JSON.parse(localStorage.getItem(DISMISSED) ?? '[]') as LatLon[];
  } catch {
    return [];
  }
}

/** "Not now": don't offer this spot again. */
export function dismissSuggestion(p: LatLon) {
  try {
    localStorage.setItem(DISMISSED, JSON.stringify([...loadDismissed(), { lat: p.lat, lon: p.lon }].slice(-20)));
  } catch {
    /* fine */
  }
}
