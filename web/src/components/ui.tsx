// EveryoneHome's design system: warm, calm, readable. Teal on cream, soft
// shadows, big touch targets (at least 44 px), never a blinking red dot.
import QRCode from 'qrcode';
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { t } from '../i18n';

export function Avatar({ name, color, emoji, size = 44, paused = false, ring = true }: { name: string; color: string; emoji?: string; size?: number; paused?: boolean; ring?: boolean }) {
  return (
    <span
      className={`avatar${paused ? ' avatar-paused' : ''}${ring ? '' : ' avatar-flat'}`}
      style={{ ['--c' as string]: color, ['--s' as string]: `${size}px` }}
      aria-hidden="true"
    >
      {emoji || (name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'quiet';

export function Button({ variant = 'primary', big, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; big?: boolean }) {
  return (
    <button className={`btn btn-${variant}${big ? ' btn-big' : ''} ${className}`} {...rest}>
      {children}
    </button>
  );
}

export function Chip({ selected, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { selected?: boolean }) {
  return (
    <button className={`chip${selected ? ' chip-on' : ''}`} aria-pressed={selected} {...rest}>
      {children}
    </button>
  );
}

export function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {help && <span className="field-help">{help}</span>}
    </label>
  );
}

/** Like Field, for a set of buttons: a <label> around buttons would click the first one. */
export function FieldGroup({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="field" role="group" aria-labelledby={id}>
      <span className="field-label" id={id}>{label}</span>
      {children}
      {help && <span className="field-help">{help}</span>}
    </div>
  );
}

export function Card({ children, tone = 'plain', className = '' }: { children: ReactNode; tone?: 'plain' | 'teal' | 'sos'; className?: string }) {
  return <div className={`card card-${tone} ${className}`}>{children}</div>;
}

/** The people panel over the map. It folds down to one line (tap the handle
 * or the line, or drag the handle) so the map gets the whole screen. */
export function Sheet({ children, label, open = true, onToggle, summary }: { children: ReactNode; label: string; open?: boolean; onToggle?: () => void; summary?: ReactNode }) {
  const startY = useRef<number | null>(null);
  const dragged = useRef(false);
  if (!onToggle) {
    return (
      <section className="sheet" aria-label={label}>
        <span className="sheet-handle" aria-hidden="true" />
        {children}
      </section>
    );
  }
  return (
    <section className={`sheet${open ? '' : ' sheet-closed'}`} aria-label={label}>
      <button
        type="button"
        className="sheet-toggle"
        aria-expanded={open}
        aria-label={open ? t('sheetHide') : t('sheetShow')}
        onPointerDown={(e) => {
          startY.current = e.clientY;
          dragged.current = false;
        }}
        onPointerUp={(e) => {
          if (startY.current === null) return;
          const dy = e.clientY - startY.current;
          startY.current = null;
          if (Math.abs(dy) < 24) return;
          dragged.current = true;
          if (dy > 0 === open) onToggle();
        }}
        onClick={() => {
          if (dragged.current) {
            dragged.current = false;
            return;
          }
          onToggle();
        }}
      >
        <span className="sheet-handle" aria-hidden="true" />
      </button>
      {open ? (
        children
      ) : (
        <button type="button" className="sheet-summary" onClick={onToggle} aria-hidden="true" tabIndex={-1}>
          {summary}
        </button>
      )}
    </section>
  );
}

export function QR({ text, size = 200, label }: { text: string; size?: number; label: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#2B2A27', light: '#FFFFFF' } }).then(setSvg, () => setSvg(''));
  }, [text]);
  return (
    <div className="qr" style={{ width: size, height: size }} role="img" aria-label={label}>
      <span dangerouslySetInnerHTML={{ __html: svg }} />
    </div>
  );
}

/** Press and hold: the SOS can't be sent by a pocket or a slip. */
export function HoldButton({ seconds = 3, onDone, children, className = '' }: { seconds?: number; onDone: () => void; children: ReactNode; className?: string }) {
  const [progress, setProgress] = useState(0);
  const timer = useRef<number | null>(null);
  const start = useRef(0);
  const stop = () => {
    if (timer.current) cancelAnimationFrame(timer.current);
    timer.current = null;
    setProgress(0);
  };
  const tick = () => {
    const p = Math.min(1, (performance.now() - start.current) / (seconds * 1000));
    setProgress(p);
    if (p >= 1) {
      stop();
      onDone();
      return;
    }
    timer.current = requestAnimationFrame(tick);
  };
  const begin = () => {
    start.current = performance.now();
    timer.current = requestAnimationFrame(tick);
  };
  return (
    <button
      className={`hold ${className}`}
      style={{ ['--p' as string]: progress }}
      onPointerDown={begin}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !timer.current) begin();
      }}
      onKeyUp={stop}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="hold-fill" aria-hidden="true" />
      <span className="hold-label">{children}</span>
    </button>
  );
}

export function Toasts({
  items,
  onClose,
  reply,
}: {
  items: { id: number; text: string; tone: 'calm' | 'sos'; reply?: boolean; ms?: number }[];
  onClose: (id: number) => void;
  /** A one-tap answer, for notes that ask something ("how are you?"). */
  reply?: { label: string; run: (id: number) => void | Promise<void> };
}) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((x) => (
        <div key={x.id} className={`toast toast-${x.tone}`}>
          <span>{x.text}</span>
          {x.reply && reply && (
            <button className="btn btn-secondary toast-reply" onClick={() => void reply.run(x.id)}>
              {reply.label}
            </button>
          )}
          <button className="icon-btn toast-close" aria-label={t('close')} onClick={() => onClose(x.id)}>
            {x.ms ? <Countdown ms={x.ms} /> : null}
            <Icon name="close" />
          </button>
        </div>
      ))}
    </div>
  );
}

/** A thin ring that empties as a note's time runs out, around its close button. */
export function Countdown({ ms }: { ms: number }) {
  return (
    <svg className="countdown" viewBox="0 0 36 36" aria-hidden="true" style={{ ['--ms' as string]: `${ms}ms` }}>
      <circle className="countdown-track" cx="18" cy="18" r="16" />
      <circle className="countdown-left" cx="18" cy="18" r="16" pathLength={100} />
    </svg>
  );
}

const paths: Record<string, string> = {
  map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14',
  me: 'M12 12a4 4 0 1 0 0-8a4 4 0 1 0 0 8M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6',
  circle: 'M8 11a3 3 0 1 0 0-6a3 3 0 1 0 0 6M17 11a3 3 0 1 0 0-6a3 3 0 1 0 0 6M2 20c1-3.5 3.3-5 6-5s5 1.5 6 5M14 15.5c.9-.3 1.9-.5 3-.5 2.7 0 5 1.5 6 5',
  close: 'M6 6l12 12M18 6L6 18',
  home: 'M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6',
  school: 'M2 9l10-5 10 5-10 5zM6 11v5c3 2 9 2 12 0v-5',
  work: 'M4 8h16v11H4zM9 8V5h6v3',
  heart: 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.5-7 10-7 10z',
  pin: 'M12 21s-6-6-6-11a6 6 0 1 1 12 0c0 5-6 11-6 11zM12 12.5a2.5 2.5 0 1 0 0-5a2.5 2.5 0 1 0 0 5',
  sport: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3.5 9h17M3.5 15h17M12 3c-3 3-3 15 0 18M12 3c3 3 3 15 0 18',
  cart: 'M3 4h2l2.5 11h11L21 7H6.5M9 20a1 1 0 1 0 0-2a1 1 0 1 0 0 2M18 20a1 1 0 1 0 0-2a1 1 0 1 0 0 2',
  settings: 'M12 15a3 3 0 1 0 0-6a3 3 0 1 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z',
  scan: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6a3 3 0 1 0 0 6',
  pause: 'M9 5v14M15 5v14',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2',
  chat: 'M4 5h16v11H9l-5 4z',
  battery: 'M3 8h15v8H3zM21 11v2',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12l5 5 9-10',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  telegram: 'M21 4L3 11l5 2 2 6 3-4 5 4z',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
};

export const placeIcons = ['home', 'school', 'work', 'heart', 'sport', 'cart', 'pin'] as const;

export function Icon({ name, size = 22, label }: { name: string; size?: number; label?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path d={paths[name] ?? paths.pin} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="18" fill="#2F6B66" />
      <path d="M14 33 L32 18 L50 33" fill="none" stroke="#F7F3EC" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="24" cy="40" r="5" fill="#E8B48C" />
      <circle cx="32" cy="36" r="5" fill="#F7F3EC" />
      <circle cx="40" cy="40" r="5" fill="#D9A9BC" />
      <path d="M17 50 Q32 43 47 50" fill="none" stroke="#F7F3EC" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}
