import * as maplibregl from 'maplibre-gl';
import type { Map as MLMap, Marker, MapMouseEvent } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre 6 loads its worker from a separate module file; ship it as an asset.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
maplibregl.setWorkerUrl(workerUrl);
import { Protocol } from 'pmtiles';
import { useEffect, useRef } from 'react';
import { getLang } from '../i18n';
import { hasCoords, type Person, type Place } from '../lib/state';
import { buildStyle, type Theme, type TileInfo } from './style';

let protocolAdded = false;

export interface MapProps {
  info: TileInfo;
  theme: Theme;
  people: Person[];
  places: Place[];
  selected?: string | null;
  sos?: string[];
  onPick?: (id: string) => void;
  onMapClick?: (lat: number, lon: number) => void;
  draft?: { lat: number; lon: number; r: number } | null;
  /** Moves the map there whenever n changes (a found address, "where I am"). */
  focus?: { lat: number; lon: number; n: number } | null;
  /** Changes when the layout over the map changes (the people panel opens or
   * folds): the map draws itself again, so no part of it is left blank. */
  layout?: string | number | boolean;
  large?: boolean;
}

function initials(name: string) {
  return (name.trim()[0] ?? '?').toUpperCase();
}

function circlePolygon(lat: number, lon: number, r: number) {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    pts.push([lon + ((r / 111320) * Math.cos(a)) / Math.cos((lat * Math.PI) / 180), lat + (r / 110540) * Math.sin(a)]);
  }
  return pts;
}

export function MapView(p: MapProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const markers = useRef(new Map<string, Marker>());
  const fitted = useRef(false);
  const draftPin = useRef<Marker | null>(null);
  const props = useRef(p);
  props.current = p;

  useEffect(() => {
    if (!el.current) return;
    if (!protocolAdded) {
      maplibregl.addProtocol('pmtiles', new Protocol().tile);
      protocolAdded = true;
    }
    const m = new maplibregl.Map({
      container: el.current,
      style: buildStyle(p.info, p.theme, getLang()),
      center: [9.19, 45.46],
      zoom: 3,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    });
    m.touchZoomRotate.disableRotation();
    m.on('click', (e: MapMouseEvent) => props.current.onMapClick?.(e.lngLat.lat, e.lngLat.lng));
    m.on('load', () => {
      m.addSource('places', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      m.addLayer({ id: 'places-fill', type: 'fill', source: 'places', paint: { 'fill-color': '#2F6B66', 'fill-opacity': 0.08 } });
      m.addLayer({ id: 'places-line', type: 'line', source: 'places', paint: { 'line-color': '#2F6B66', 'line-opacity': 0.35, 'line-width': 1.5, 'line-dasharray': [2, 2] } });
      sync();
    });
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      markers.current.clear();
      draftPin.current = null;
      fitted.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.info.pmtiles, p.info.tiles_url, p.theme]);

  function sync() {
    const m = map.current;
    const cur = props.current;
    if (!m) return;
    const seen = new Set<string>();
    const size = cur.large ? 64 : 46;
    for (const person of cur.people) {
      const loc = person.loc;
      if (!hasCoords(loc)) continue;
      seen.add(person.id);
      let mk = markers.current.get(person.id);
      if (!mk) {
        const b = document.createElement('button');
        b.className = 'pin';
        b.addEventListener('click', (ev) => {
          ev.stopPropagation();
          props.current.onPick?.(person.id);
        });
        mk = new maplibregl.Marker({ element: b }).setLngLat([loc.lon, loc.lat]).addTo(m);
        markers.current.set(person.id, mk);
      }
      const marker: Marker = mk;
      const b = marker.getElement() as HTMLButtonElement;
      b.textContent = person.profile.emoji || initials(person.profile.name);
      b.setAttribute('aria-label', person.profile.name);
      b.style.setProperty('--c', person.profile.color);
      b.style.setProperty('--s', `${cur.selected === person.id ? size + 10 : size}px`);
      b.classList.toggle('pin-sos', !!cur.sos?.includes(person.id));
      b.classList.toggle('pin-me', person.me);
      b.classList.toggle('pin-stale', !!person.updatedAt && Date.now() / 1000 - person.updatedAt > 3600);
      marker.setLngLat([loc.lon, loc.lat]);
    }
    for (const [id, mk] of markers.current) {
      if (!seen.has(id)) {
        mk.remove();
        markers.current.delete(id);
      }
    }
    // The place being set gets a pin at its centre, so it's easy to see.
    if (cur.draft) {
      if (!draftPin.current) {
        const d = document.createElement('div');
        d.className = 'draft-pin';
        d.setAttribute('aria-hidden', 'true');
        draftPin.current = new maplibregl.Marker({ element: d, anchor: 'bottom' }).setLngLat([cur.draft.lon, cur.draft.lat]).addTo(m);
      }
      draftPin.current.setLngLat([cur.draft.lon, cur.draft.lat]);
    } else if (draftPin.current) {
      draftPin.current.remove();
      draftPin.current = null;
    }
    const src = m.getSource('places') as maplibregl.GeoJSONSource | undefined;
    const areas = cur.places.map((pl) => ({ lat: pl.lat, lon: pl.lon, r: pl.r }));
    if (cur.draft) areas.push(cur.draft);
    src?.setData({
      type: 'FeatureCollection',
      features: areas.map((a) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circlePolygon(a.lat, a.lon, a.r)] } })),
    });
    const pts = cur.people.filter((x) => hasCoords(x.loc)).map((x) => [x.loc!.lon!, x.loc!.lat!] as [number, number]);
    if (!fitted.current && (pts.length || cur.places.length)) {
      fitted.current = true;
      const all = pts.length ? pts : cur.places.map((pl) => [pl.lon, pl.lat] as [number, number]);
      const b = all.reduce((bb, c) => bb.extend(c), new maplibregl.LngLatBounds(all[0], all[0]));
      const wide = window.innerWidth >= 900; // the people panel sits on the left
      m.fitBounds(b, { padding: wide ? { top: 100, bottom: 60, left: 440, right: 100 } : { top: 120, bottom: 320, left: 60, right: 60 }, maxZoom: 15, duration: 0 });
    }
  }

  useEffect(sync);

  useEffect(() => {
    const m = map.current;
    const sel = p.people.find((x) => x.id === p.selected);
    if (m && sel && hasCoords(sel.loc)) m.easeTo({ center: [sel.loc.lon, sel.loc.lat], zoom: Math.max(m.getZoom(), 14), padding: { bottom: 320 } as maplibregl.PaddingOptions, duration: 600 });
  }, [p.selected, p.people]);

  useEffect(() => {
    const m = map.current;
    const f = p.focus;
    if (!m || !f) return;
    // easeTo works before tiles finish loading; waiting for 'load' could miss
    // it (it fires once) and leave the map where it was.
    m.easeTo({ center: [f.lon, f.lat], zoom: Math.max(m.getZoom(), 15), duration: 500 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.focus?.n]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    m.resize();
    m.triggerRepaint();
    const t = window.setTimeout(() => m.triggerRepaint(), 350);
    return () => window.clearTimeout(t);
  }, [p.layout]);

  // Redraw when the box changes size (rotation, panels, browser bars).
  useEffect(() => {
    const node = el.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      map.current?.resize();
      map.current?.triggerRepaint();
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  return <div ref={el} className="map" role="region" aria-label="Map" />;
}
