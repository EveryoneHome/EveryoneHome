import { defineConfig } from '@playwright/test';

const port = Number(process.env.EH_E2E_PORT ?? 8098);

export default defineConfig({
  testDir: 'e2e',
  timeout: 60000,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    locale: 'en-US',
    trace: 'off',
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  webServer: {
    command: `rm -rf ../tmp-e2e && EH_DATA_DIR=../tmp-e2e EH_ADDR=127.0.0.1:${port} EH_SETUP_CODE=e2e-setup-code EH_TILES_URL=http://127.0.0.1:${port}/no-tiles/{z}/{x}/{y}.png EH_GEOCODER_URL=http://127.0.0.1:${port}/no-geo/api ../bin/everyonehome serve`,
    url: `http://127.0.0.1:${port}/healthz`,
    reuseExistingServer: false,
    timeout: 30000,
  },
});
