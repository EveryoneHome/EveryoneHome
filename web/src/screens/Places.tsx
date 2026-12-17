import { useState } from 'react';
import { t } from '../i18n';
import { Button, Card, Chip, Field, FieldGroup, Icon, placeIcons } from '../components/ui';
import { MapView } from '../map/MapView';
import type { Theme, TileInfo } from '../map/style';
import type { Circle, CircleView, Place } from '../lib/state';
import { confirmDialog, Panel } from './Panel';

export function PlacesScreen({ circle, view, info, theme, onClose }: { circle: Circle; view: CircleView; info: TileInfo; theme: Theme; onClose: () => void }) {
  const [draft, setDraft] = useState<(Omit<Place, 'id'> & { id?: string }) | null>(null);
  const canEdit = view.me?.role !== 'viewer';
  const here = () =>
    navigator.geolocation?.getCurrentPosition((p) => setDraft((d) => d && { ...d, lat: p.coords.latitude, lon: p.coords.longitude }));
  const center = view.me?.loc ?? view.people.find((p) => p.loc)?.loc ?? view.places[0];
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
                  <Button variant="ghost" onClick={() => setDraft(p)}>
                    ✎
                    <span className="sr-only">{p.name}</span>
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {view.places.length === 0 && <p className="small">{t('noPlaces')}</p>}
          {canEdit && (
            <Button onClick={() => setDraft({ name: '', lat: center?.lat ?? 45.4642, lon: center?.lon ?? 9.19, r: 150, icon: view.places.length ? 'pin' : 'home' })}>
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
          }}
        >
          <Field label={t('placeName')}>
            <input className="input" required maxLength={40} value={draft.name} placeholder={t('placeNamePlaceholder')} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </Field>
          <div style={{ position: 'relative', height: 280, borderRadius: 16, overflow: 'hidden' }}>
            <MapView info={info} theme={theme} people={[]} places={[]} draft={draft} onMapClick={(lat, lon) => setDraft({ ...draft, lat, lon })} />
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
            <Button type="button" variant="secondary" className="grow" onClick={() => setDraft(null)}>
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
