import type { Meta, StoryObj } from '@storybook/react-vite';
import { Icon, Logo } from '../components/ui';

const colors = ['cream', 'paper', 'sand', 'line', 'ink', 'ink-2', 'ink-3', 'teal', 'teal-dark', 'teal-soft', 'sos', 'sos-soft', 'ok'];
const icons = ['home', 'school', 'work', 'heart', 'sport', 'cart', 'pin', 'qr', 'scan', 'lock', 'eye', 'pause', 'phone', 'chat', 'battery', 'plus', 'check', 'trash', 'back', 'next', 'telegram', 'download', 'settings'];

function Foundations() {
  return (
    <div style={{ display: 'grid', gap: 32, color: 'var(--ink)', fontFamily: 'var(--font)' }}>
      <section>
        <h2 style={{ fontFamily: 'var(--font-display)' }}>Colors</h2>
        <p className="tiny">Warm, calm, never alarming. SOS red is the only loud color, and it is used only for SOS.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          {colors.map((c) => (
            <div key={c} style={{ width: 110 }}>
              <div style={{ height: 64, borderRadius: 12, background: `var(--${c})`, border: '1px solid var(--line)' }} />
              <code className="tiny">--{c}</code>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h2 style={{ fontFamily: 'var(--font-display)' }}>Type</h2>
        <p style={{ fontFamily: 'var(--font-display)', fontSize: 34, fontWeight: 700, margin: 0 }}>Everyone is home</p>
        <p style={{ fontSize: 17 }}>Inter for reading. Bricolage Grotesque for titles. Both self-hosted, no font CDN.</p>
      </section>
      <section>
        <h2 style={{ fontFamily: 'var(--font-display)' }}>Logo</h2>
        <div style={{ display: 'flex', gap: 16, alignItems: 'end' }}>
          <Logo size={96} />
          <Logo size={56} />
          <Logo size={32} />
        </div>
      </section>
      <section>
        <h2 style={{ fontFamily: 'var(--font-display)' }}>Icons</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
          {icons.map((i) => (
            <div key={i} style={{ width: 72, textAlign: 'center' }}>
              <Icon name={i} />
              <div className="tiny">{i}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

const meta: Meta<typeof Foundations> = { title: 'Design system/Foundations', component: Foundations };
export default meta;
export const All: StoryObj<typeof Foundations> = {};
