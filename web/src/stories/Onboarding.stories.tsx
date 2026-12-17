import type { Meta, StoryObj } from '@storybook/react-vite';
import { Join, NeedsHttps, Recover, Welcome } from '../screens/Onboarding';

// The screens someone sees before they are in a circle. They talk to the
// server only when a form is sent, so they render fine here.
const meta: Meta = { title: 'Screens/Onboarding', parameters: { layout: 'fullscreen' } };
export default meta;

const noop = () => undefined;

export const WelcomeScreen: StoryObj = { name: 'Welcome', render: () => <Welcome /> };

export const Invited: StoryObj = {
  name: 'Invited to a circle',
  render: () => <Join onDone={noop} url="https://home.example.org/join#t=demo&e=1&k=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&c=c_demo&n=RmFtaWdsaWEgUm9zc2k" />,
};

export const BrokenInvite: StoryObj = { name: 'Invite link incomplete', render: () => <Join onDone={noop} url="https://home.example.org/join#t=x" /> };

export const RecoverCircle: StoryObj = { name: 'Recover a circle', render: () => <Recover onDone={noop} url="https://home.example.org/recover#t=demo&c=c_demo" /> };

export const NoHttps: StoryObj = { name: 'Opened over plain http', render: () => <NeedsHttps /> };
