import '@fontsource-variable/inter';
import '@fontsource-variable/bricolage-grotesque';
import '../src/styles.css';
import type { Preview } from '@storybook/react-vite';

const preview: Preview = {
  globalTypes: {
    theme: {
      description: 'Light or dark',
      toolbar: { title: 'Theme', items: ['light', 'dark'], dynamicTitle: true },
    },
  },
  initialGlobals: { theme: 'light' },
  decorators: [
    (Story, ctx) => {
      document.documentElement.dataset.theme = ctx.globals.theme;
      return (
        <div style={{ padding: 24, background: 'var(--cream)', minHeight: '100vh' }}>
          <Story />
        </div>
      );
    },
  ],
};
export default preview;
