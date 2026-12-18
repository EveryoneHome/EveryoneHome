// EveryoneHome's map styles: warm cream and teal by day, a soft night by
// night. With a PMTiles file served by the binary (EH_PMTILES) the map is
// vector and needs nothing from the internet except label fonts (which can be
// self-hosted too); without it we tint OpenStreetMap's raster tiles.
import { layers, namedFlavor } from '@protomaps/basemaps';
import type { StyleSpecification } from 'maplibre-gl';

export type Theme = 'light' | 'dark';

export const light = {
  ...namedFlavor('light'),
  background: '#F7F3EC',
  earth: '#EFE8DC',
  water: '#D4E3E4',
  park_a: '#DEE7D2',
  park_b: '#D6E2C8',
  wood_a: '#DAE4CD',
  wood_b: '#D2DFC3',
  scrub_a: '#E3E6D3',
  scrub_b: '#DDE2CB',
  school: '#F1E4D3',
  hospital: '#F3DEDA',
  buildings: '#E7DFD1',
  pedestrian: '#F4EEE4',
  minor_a: '#FBF8F2',
  minor_b: '#FBF8F2',
  minor_service: '#F8F3EA',
  other: '#F8F3EA',
  link: '#FBF8F2',
  major: '#FFFFFF',
  highway: '#FFFFFF',
  minor_casing: '#E7E0D4',
  major_casing_early: '#E2D9CA',
  major_casing_late: '#E2D9CA',
  highway_casing_early: '#D8CFC0',
  highway_casing_late: '#D8CFC0',
  railway: '#D8CFC0',
  boundaries: '#C9C0B2',
  roads_label_minor: '#6B665D',
  roads_label_minor_halo: '#FBF8F2',
  roads_label_major: '#4A463F',
  roads_label_major_halo: '#FBF8F2',
  city_label: '#2B2A27',
  city_label_halo: '#F7F3EC',
  subplace_label: '#4A463F',
  subplace_label_halo: '#F7F3EC',
  ocean_label: '#3F5F5C',
};

export const dark = {
  ...namedFlavor('dark'),
  background: '#1C1F1E',
  earth: '#232726',
  water: '#1B3533',
  park_a: '#26332B',
  park_b: '#243028',
  wood_a: '#25322A',
  wood_b: '#233027',
  buildings: '#2C302E',
  minor_a: '#323735',
  minor_b: '#323735',
  major: '#3B4240',
  highway: '#46504D',
  roads_label_minor: '#A9B3AF',
  roads_label_major: '#C9D1CD',
  roads_label_minor_halo: '#1C1F1E',
  roads_label_major_halo: '#1C1F1E',
  city_label: '#E6EAE8',
  city_label_halo: '#1C1F1E',
  scrub_a: '#25302A',
  scrub_b: '#232D27',
  school: '#2A2D2B',
  hospital: '#2F2A2A',
  pedestrian: '#2A2F2D',
  minor_service: '#2E3331',
  other: '#2E3331',
  link: '#3B4240',
  minor_casing: '#1C1F1E',
  major_casing_early: '#1C1F1E',
  major_casing_late: '#1C1F1E',
  highway_casing_early: '#1C1F1E',
  highway_casing_late: '#1C1F1E',
  railway: '#3A403E',
  boundaries: '#4A5350',
  subplace_label: '#A9B3AF',
  subplace_label_halo: '#1C1F1E',
  ocean_label: '#7FA9A4',
};

export interface TileInfo {
  pmtiles: boolean;
  tiles_url?: string;
  glyphs_url?: string;
  /** Set on the public demo: how many hours a visitor stays. */
  demoHours?: number;
  /** Photon-compatible address search, asked directly by the app. */
  geocoder?: string;
}

export function buildStyle(info: TileInfo, theme: Theme, lang: string, base = ''): StyleSpecification {
  if (info.pmtiles) {
    return {
      version: 8,
      glyphs: info.glyphs_url ? (info.glyphs_url.startsWith('/') ? `${base || location.origin}${info.glyphs_url}` : info.glyphs_url) : 'https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf',
      sources: { base: { type: 'vector', url: `pmtiles://${base || location.origin}/tiles/map.pmtiles`, attribution: '© OpenStreetMap' } },
      layers: layers('base', theme === 'dark' ? dark : light, { lang }),
    };
  }
  const url = info.tiles_url || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  return {
    version: 8,
    sources: { base: { type: 'raster', tiles: [url], tileSize: 256, maxzoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' } },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': theme === 'dark' ? '#1C1F1E' : '#F7F3EC' } },
      {
        id: 'base',
        type: 'raster',
        source: 'base',
        paint:
          theme === 'dark'
            ? // Inverted, nearly grey and low in contrast: a quiet night, not a busy one.
              { 'raster-saturation': -0.9, 'raster-brightness-min': 0.78, 'raster-brightness-max': 0.1, 'raster-contrast': -0.18, 'raster-opacity': 1 }
            : { 'raster-saturation': -0.45, 'raster-brightness-min': 0.12, 'raster-contrast': -0.08, 'raster-hue-rotate': 8, 'raster-opacity': 0.92 },
      },
      // A wash of the brand's colour on top: deep teal at night, warm cream by day.
      { id: 'tint', type: 'background', paint: { 'background-color': theme === 'dark' ? '#123A36' : '#F3E6D2', 'background-opacity': theme === 'dark' ? 0.24 : 0.12 } },
    ],
  };
}
