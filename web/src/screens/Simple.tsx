import { t } from '../i18n';
import { Avatar, Button, HoldButton, Icon } from '../components/ui';
import { MapView } from '../map/MapView';
import type { Theme, TileInfo } from '../map/style';
import type { Circle, CircleView } from '../lib/state';
import { simpleStatusOf } from '../lib/status';

/** Large text, few choices: who is where, "I'm okay", help, call. */
export function SimpleScreen({ circle, view, info, theme, onSettings, onSos }: { circle: Circle; view: CircleView; info: TileInfo; theme: Theme; onSettings: () => void; onSos: () => void }) {
  const others = view.people.filter((p) => !p.me && p.role !== 'viewer');
  const callable = view.people.find((p) => !p.me && p.profile.phone && p.role === 'admin') ?? view.people.find((p) => !p.me && p.profile.phone);
  return (
    <div className="app simple">
      <div className="app-body">
        <MapView info={info} theme={theme} people={view.people} places={view.places} large sos={view.sos.map((s) => s.memberId)} />
        <div className="overlay-top">
          <div className="glass" style={{ flex: 1 }}>
            <h1 style={{ fontSize: 26 }}>{t('simpleHello', { name: view.me?.profile.name ?? '' })}</h1>
          </div>
          <button className="icon-btn glass" style={{ width: 56, height: 56 }} aria-label={t('settings')} onClick={onSettings}>
            <Icon name="settings" size={26} />
          </button>
        </div>
        <section className="sheet" style={{ gap: 14, padding: '20px 20px 28px', maxHeight: '70%' }}>
          <ul className="simple-list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {others.map((p) => (
              <li key={p.id} className="row">
                <Avatar name={p.profile.name} color={p.profile.color} emoji={p.profile.emoji} size={40} ring={false} />
                <span>{simpleStatusOf(p, view.places)}</span>
              </li>
            ))}
          </ul>
          <Button big variant="secondary" onClick={() => circle.okay()}>
            <Icon name="check" size={26} /> {t('meImOkay')}
          </Button>
          {view.mySos ? (
            <Button big onClick={onSos}>
              {t('sosSent')}
            </Button>
          ) : (
            <HoldButton className="hold-wide" onDone={() => circle.sos(true).then(onSos)}>
              {t('simpleHelp')}
            </HoldButton>
          )}
          {callable && (
            <a className="btn btn-secondary btn-big" href={`tel:${callable.profile.phone}`} style={{ borderWidth: 2, borderColor: 'var(--teal)', color: 'var(--teal)' }}>
              <Icon name="phone" size={26} /> {t('simpleCall', { name: callable.profile.name })}
            </a>
          )}
        </section>
      </div>
    </div>
  );
}
