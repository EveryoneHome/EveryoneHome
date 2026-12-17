import { t } from '../i18n';
import { Button, HoldButton } from '../components/ui';
import { isNative, toNative } from '../lib/native';
import type { Circle, CircleView } from '../lib/state';
import { Panel } from './Panel';

export function SosScreen({ circle, view, onClose }: { circle: Circle; view: CircleView; onClose: () => void }) {
  return (
    <Panel title={t('sos')} onClose={onClose} tone="sos">
      {view.sos.map((s) => {
        const p = view.people.find((x) => x.id === s.memberId);
        return (
          <div key={s.id} className="banner" role="alert">
            <strong className="grow">{t('sosFrom', { name: p?.profile.name ?? '…' })}</strong>
            {p?.profile.phone && (
              <a className="btn btn-secondary" href={`tel:${p.profile.phone}`}>
                {t('call')}
              </a>
            )}
          </div>
        );
      })}
      {!view.mySos ? (
        <div className="stack-lg center" style={{ alignItems: 'center', paddingTop: 12 }}>
          <HoldButton
            onDone={async () => {
              if (isNative()) toNative({ type: 'haptic' });
              await circle.sos(true);
            }}
          >
            {t('sosHold')}
          </HoldButton>
          <p className="muted" style={{ maxWidth: 360 }}>
            {t('sosHoldHelp')}
          </p>
        </div>
      ) : (
        <div className="stack-lg">
          <h2 role="status">{t('sosSent')}</h2>
          <Button
            big
            variant="secondary"
            onClick={async () => {
              await circle.sos(false);
              // Back to calm: don't leave "hold to ask for help" on screen.
              onClose();
            }}
          >
            {t('sosCancel')}
          </Button>
        </div>
      )}
      <p className="tiny">{t('sosDisclaimer')}</p>
    </Panel>
  );
}
