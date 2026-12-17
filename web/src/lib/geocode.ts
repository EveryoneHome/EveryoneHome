// Address search for places. The app asks a Photon-compatible service
// directly (https://photon.komoot.io by default, or the operator's own), so
// the circle's server never sees what is searched. No referrer, no cookies.

export interface Found {
  label: string;
  lat: number;
  lon: number;
}

type Feature = {
  geometry?: { coordinates?: [number, number] };
  properties?: Record<string, string | undefined>;
};

/** One readable line from Photon's properties: "Via Roma 12, Milano, Italia". */
export function labelOf(p: Record<string, string | undefined>): string {
  const street = p.street ? [p.street, p.housenumber].filter(Boolean).join(' ') : '';
  const first = p.name && p.name !== p.street ? p.name : street;
  const parts = [first, first === street ? '' : street, p.city ?? p.town ?? p.village, p.country];
  return [...new Set(parts.filter((x): x is string => !!x))].join(', ');
}

const langs = ['en', 'de', 'fr', 'it'];

export async function searchAddress(base: string, q: string, near?: { lat: number; lon: number }, lang = 'en', signal?: AbortSignal): Promise<Found[]> {
  const u = new URL(base);
  u.searchParams.set('q', q);
  u.searchParams.set('limit', '5');
  if (langs.includes(lang)) u.searchParams.set('lang', lang);
  if (near) {
    u.searchParams.set('lat', near.lat.toFixed(2));
    u.searchParams.set('lon', near.lon.toFixed(2));
  }
  const r = await fetch(u, { signal, referrerPolicy: 'no-referrer', credentials: 'omit' });
  if (!r.ok) throw new Error(`geocoder ${r.status}`);
  const j = (await r.json()) as { features?: Feature[] };
  return (j.features ?? [])
    .filter((f) => f.geometry?.coordinates?.length === 2)
    .map((f) => ({ label: labelOf(f.properties ?? {}), lat: f.geometry!.coordinates![1], lon: f.geometry!.coordinates![0] }))
    .filter((f) => f.label);
}
