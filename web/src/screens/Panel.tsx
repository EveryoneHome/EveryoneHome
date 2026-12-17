import { useEffect, useRef, type ReactNode } from 'react';
import { t } from '../i18n';
import { Icon } from '../components/ui';

/** A full-screen panel over the tabs, with a back button and Escape to close. */
export function Panel({ title, onClose, children, tone }: { title: string; onClose: () => void; children: ReactNode; tone?: 'sos' }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('h1')?.focus();
    const f = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [onClose]);
  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className="app" style={{ zIndex: 20, background: tone === 'sos' ? 'var(--sos-soft)' : 'var(--cream)' }}>
      <div className="app-body">
        <div className="scroll">
          <div className="scroll-inner">
            <div className="row">
              <button className="icon-btn" aria-label={t('back')} onClick={onClose}>
                <Icon name="back" />
              </button>
              <h1 tabIndex={-1} className="grow" style={{ fontSize: 24 }}>
                {title}
              </h1>
            </div>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

export function confirmDialog(text: string): boolean {
  return window.confirm(text);
}
