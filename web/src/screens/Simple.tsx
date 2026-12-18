import { useState } from 'react';
import { t } from '../i18n';
import { Avatar, Button, HoldButton, Icon } from '../components/ui';
import { MapView } from '../map/MapView';
import type { Theme, TileInfo } from '../map/style';
import type { Circle, CircleView } from '../lib/state';
import { simpleStatusOf } from '../lib/status';

/** Large text, three big buttons: "I'm okay", call someone, ask for help.
 * The map stays out of the way until asked for. */
export function SimpleScreen({ circle, view, info, theme, onSettings, onSos }: { circle: Circle; view: CircleView; info: TileInfo; theme: Theme; onSettings: () => void; onSos: () => void }) {
  const [map, setMap] = useState(false);
  const [sent, setSent] = useState(false);
  const others = view.people.filter((p) => !p.me && p.role !== 'viewer');
  const callable = view.people.find((p) => !p.me && p.profile.phone && p.role === 'admin') ?? view.people.find((p) => !p.me && p.profile.phone);
  return (
    <div className="app simple">
      <div className="app-body simple-body">
        <header className="simple-head">
          <h1>{t('simpleHello', { name: view.me?.profile.name ?? '' })}</h1>
          <button className="icon-btn" style={{ width: 56, height: 56 }} aria-label={t('settings')} onClick={onSettings}>
            <Icon name="settings" size={28} />
          </button>
        </header>
        <div className="simple-scroll">
          <ul className="simple-people" aria-label={t('circleMembers')}>
            {others.map((p) => (
              <li key={p.id}>
                <Avatar name={p.profile.name} color={p.profile.color} emoji={p.profile.emoji} size={56} ring={false} />
                <span>{simpleStatusOf(p, view.places)}</span>
              </li>
            ))}
          </ul>
          <button className="simple-map-toggle" aria-expanded={map} onClick={() => setMap(!map)}>
            <Icon name="map" size={24} /> {map ? t('simpleHideMap') : t('simpleShowMap')}
          </button>
          {map && (
            <div className="simple-map">
              <MapView info={info} theme={theme} people={view.people} places={view.places} large sos={view.sos.map((s) => s.memberId)} />
            </div>
          )}
        </div>
        <section className="simple-actions">
          <Button
            big
            onClick={async () => {
              await circle.okay();
              setSent(true);
              setTimeout(() => setSent(false), 6000);
            }}
          >
            <Icon name="check" size={28} /> {sent ? t('simpleOkaySent') : t('meImOkay')}
          </Button>
          {callable && (
            <a className="btn btn-secondary btn-big simple-call" href={`tel:${callable.profile.phone}`}>
              <Icon name="phone" size={28} /> {t('simpleCall', { name: callable.profile.name })}
            </a>
          )}
          {view.mySos ? (
            <Button big variant="danger" onClick={onSos}>
              {t('sosSent')}
            </Button>
          ) : (
            <HoldButton className="hold-wide" onDone={() => circle.sos(true).then(onSos)}>
              {t('simpleHelp')}
            </HoldButton>
          )}
          <p className="simple-hint" aria-hidden="true">{view.mySos ? '' : t('simpleHoldHint')}</p>
        </section>
      </div>
    </div>
  );
}
