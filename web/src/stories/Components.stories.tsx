import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Avatar, Button, Card, Chip, Field, HoldButton, Icon, QR, Toasts } from '../components/ui';

const meta: Meta = { title: 'Design system/Components' };
export default meta;

export const Buttons: StoryObj = {
  render: () => (
    <div style={{ display: 'grid', gap: 12, maxWidth: 360 }}>
      <Button big>
        <Icon name="qr" /> Invite with a QR code
      </Button>
      <Button variant="secondary">
        <Icon name="scan" /> I have a code to scan
      </Button>
      <Button variant="ghost">Not now</Button>
      <Button disabled>Disabled</Button>
    </div>
  ),
};

export const Avatars: StoryObj = {
  render: () => (
    <div style={{ display: 'flex', gap: 12 }}>
      <Avatar name="Giulia" color="#D9A7B5" />
      <Avatar name="Marco" color="#A9C3D6" />
      <Avatar name="Nonna Rosa" color="#E8B48C" emoji="🌻" />
      <Avatar name="Luca" color="#B7C9A0" paused />
      <Avatar name="Sara" color="#C7B6DE" size={72} />
    </div>
  ),
};

export const Chips: StoryObj = {
  render: function Render() {
    const [sel, setSel] = useState(1);
    return (
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {['1 hour', 'Until tonight', 'Until I turn it back on'].map((l, i) => (
          <Chip key={l} selected={sel === i} onClick={() => setSel(i)}>
            {l}
          </Chip>
        ))}
      </div>
    );
  },
};

export const Cards: StoryObj = {
  render: () => (
    <div style={{ display: 'grid', gap: 12, maxWidth: 420 }}>
      <Card>
        <strong>Plain card</strong>
        <p className="tiny">Encrypted on your devices. Your server sees only locked data and times, never where anyone is.</p>
      </Card>
      <Card tone="teal">
        <strong>Teal card</strong>
        <p className="tiny">For gentle confirmations.</p>
      </Card>
      <Card tone="sos">
        <strong>SOS card</strong>
        <p className="tiny">Used only when someone asks for help.</p>
      </Card>
    </div>
  ),
};

export const Fields: StoryObj = {
  render: () => (
    <div style={{ maxWidth: 360 }}>
      <Field label="Your name" help="This is how your circle sees you.">
        <input className="input" defaultValue="Marco" />
      </Field>
    </div>
  ),
};

export const QRCode: StoryObj = {
  render: () => <QR text="https://home.example/join#t=demo" label="Invite QR code" />,
};

export const Hold: StoryObj = {
  render: () => (
    <div style={{ maxWidth: 240 }}>
      <HoldButton className="sos-hold" onDone={() => alert('Help request sent')}>
        Hold for 3 seconds
      </HoldButton>
    </div>
  ),
};

export const ToastStack: StoryObj = {
  render: () => (
    <Toasts
      items={[
        { id: 1, text: 'Giulia arrived at School', tone: 'calm' },
        { id: 2, text: 'Marco asked for help', tone: 'sos' },
      ]}
      onClose={() => {}}
    />
  ),
};
