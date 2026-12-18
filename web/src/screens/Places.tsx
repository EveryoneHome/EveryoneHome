import { useEffect, useRef, useState } from 'react';
import { getLang, t } from '../i18n';
import { searchAddress, type Found } from '../lib/geocode';
import { Button, Card, Chip, Field, FieldGroup, Icon, placeIcons } from '../components/ui';
import { MapView } from '../map/MapView';
import type { Theme, TileInfo } from '../map/style';
import { hasCoords, type Circle, type CircleView, type Place } from '../lib/state';
import { confirmDialog, Panel } from './Panel';

export function PlacesScreen({ circle, view, info, theme, onClose }: { circle: Circle; view: CircleView; info: TileInfo; theme: Theme; onClose: () => void }) {
  const [draft, setDraft] = useState<(Omit<Place, 'id'> & { id?: string }) | null>(null);
  const canEdit = view.me?.role !== 'viewer';
  const [focus, setFocus] = useState<{ lat: number; lon: number; n: number } | null>(null);
  const [picked, setPicked] = useState('');
  const mapBox = useRef<HTMLDivElement>(null);
  const moveTo = (lat: number, lon: number) => {
    setDraft((d) => d && { ...d, lat, lon });
    setFocus((f) => ({ lat, lon, n: (f?.n ?? 0) + 1 }));
  };
  const here = () => navigator.geolocation?.getCurrentPosition((p) => moveTo(p.coords.latitude, p.coords.longitude));
  const center: { lat: number; lon: number } | undefined = [view.me?.loc, ...view.people.map((p) => p.loc)].find(hasCoords) ?? view.places[0];
  return (
    <Panel title={t('places')} onClose={onClose}>
      <p className="muted small">{t('placesIntro')}</p>
      {!draft && (
        <>
          <ul className="list">
            {view.places.map((p) => (
              <li key={p.id} className="list-row">
                <Icon name={p.icon ?? 'pin'} />
                <span className="grow">
                  <span className="person-name">{p.name}</span>
                  <span className="tiny" style={{ display: 'block' }}>
                    {t('placeRadius', { n: p.r })}
                  </span>
                </span>
                {canEdit && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setDraft(p);
                      setFocus((f) => ({ lat: p.lat, lon: p.lon, n: (f?.n ?? 0) + 1 }));
                    }}
                  >
                    ✎
                    <span className="sr-only">{p.name}</span>
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {view.places.length === 0 && <p className="small">{t('noPlaces')}</p>}
          {canEdit && (
            <Button
              onClick={() => {
                const lat = center?.lat ?? 45.4642;
                const lon = center?.lon ?? 9.19;
                setDraft({ name: '', lat, lon, r: 150, icon: view.places.length ? 'pin' : 'home' });
                setFocus((f) => ({ lat, lon, n: (f?.n ?? 0) + 1 }));
              }}
            >
              <Icon name="plus" /> {t('addPlace')}
            </Button>
          )}
        </>
      )}
      {draft && (
        <form
          className="stack-lg"
          onSubmit={async (e) => {
            e.preventDefault();
            await circle.savePlace({ ...draft, name: draft.name.trim() });
            setDraft(null);
            setPicked('');
          }}
        >
          <Field label={t('placeName')}>
            <input className="input" required maxLength={40} value={draft.name} placeholder={t('placeNamePlaceholder')} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </Field>
          {info.geocoder && <AddressSearch base={info.geocoder} near={center ?? undefined} onPick={(f) => {
            moveTo(f.lat, f.lon);
            if (!draft.name.trim()) setDraft((d) => d && { ...d, lat: f.lat, lon: f.lon, name: f.label.split(',')[0].slice(0, 40) });
            setPicked(f.label);
            mapBox.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }} />}
          {picked && (
            <p className="small picked" role="status">
              <Icon name="pin" size={18} /> {t('placePicked', { address: picked })}
            </p>
          )}
          <div ref={mapBox} style={{ position: 'relative', height: 280, borderRadius: 16, overflow: 'hidden' }}>
            <MapView info={info} theme={theme} people={[]} places={[]} draft={draft} focus={focus} onMapClick={(lat, lon) => setDraft({ ...draft, lat, lon })} />
          </div>
          <p className="tiny">{t('placeTapMap')}</p>
          <Button type="button" variant="secondary" onClick={here}>
            <Icon name="pin" /> {t('placeHere')}
          </Button>
          <Field label={t('placeRadius', { n: draft.r })}>
            <input type="range" min={50} max={1000} step={25} value={draft.r} onChange={(e) => setDraft({ ...draft, r: Number(e.target.value) })} />
          </Field>
          <FieldGroup label={t('placeIcon')}>
            <div className="wrap">
              {placeIcons.map((i) => (
                <Chip key={i} type="button" selected={draft.icon === i} onClick={() => setDraft({ ...draft, icon: i })}>
                  <Icon name={i} label={i} />
                </Chip>
              ))}
            </div>
          </FieldGroup>
          <div className="row">
            <Button type="button" variant="secondary" className="grow" onClick={() => { setDraft(null); setPicked(''); }}>
              {t('cancel')}
            </Button>
            <Button type="submit" className="grow">
              {t('save')}
            </Button>
          </div>
          {draft.id && (
            <Button
              type="button"
              variant="danger"
              onClick={async () => {
                if (!confirmDialog(t('deletePlaceConfirm', { name: draft.name }))) return;
                await circle.api.deletePlace(draft.id!);
                setDraft(null);
              }}
            >
              <Icon name="trash" /> {t('delete')}
            </Button>
          )}
        </form>
      )}
      <Card tone="teal">
        <p className="small row" style={{ gap: 6 }}>
          <Icon name="lock" size={18} /> {t('serverCantRead')}
        </p>
      </Card>
    </Panel>
  );
}

/** Find a place by its address. Asked straight from this device to the
 * address service, never through the circle's server. */
function AddressSearch({ base, near, onPick }: { base: string; near?: { lat: number; lon: number }; onPick: (f: Found) => void }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Found[] | null>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const ctl = useRef<AbortController | null>(null);
  useEffect(() => () => ctl.current?.abort(), []);
  const run = async () => {
    const text = q.trim();
    if (text.length < 3) return;
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    setState('busy');
    try {
      setFound(await searchAddress(base, text, near, getLang(), c.signal));
      setState('idle');
    } catch (e) {
      if (!c.signal.aborted) setState('error');
    }
  };
  let host = '';
  try {
    host = new URL(base).host;
  } catch {
    /* shown without a host */
  }
  return (
    <div className="stack">
      <Field label={t('placeAddress')}>
        <div className="row">
          <input
            className="input grow"
            type="search"
            enterKeyHint="search"
            autoComplete="street-address"
            value={q}
            placeholder={t('placeAddressPlaceholder')}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void run();
              }
            }}
          />
          <Button type="button" variant="secondary" disabled={state === 'busy' || q.trim().length < 3} onClick={() => void run()}>
            {t('placeAddressFind')}
          </Button>
        </div>
      </Field>
      {state === 'error' && <p className="small" role="alert">{t('placeAddressError')}</p>}
      {found && found.length === 0 && state === 'idle' && <p className="small">{t('placeAddressNone')}</p>}
      {found && found.length > 0 && (
        <ul className="list" aria-label={t('placeAddressResults')}>
          {found.map((f, i) => (
            <li key={i}>
              <button
                type="button"
                className="list-row address-hit"
                onClick={() => {
                  onPick(f);
                  setFound(null);
                  setQ(f.label);
                }}
              >
                <Icon name="pin" />
                <span className="grow">{f.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="tiny">{t('placeAddressPrivacy', { host })}</p>
    </div>
  );
}
