import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import * as c from '../src/crypto';

// One person creates a circle in the browser, invites someone; a simulated
// phone joins with the invite link, shares encrypted positions, and the map
// shows them decrypted. The server only ever sees ciphertext.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==', 'base64');

test.beforeEach(async ({ page }) => {
  // No real map tiles in tests: a blank tile keeps the map quiet and offline.
  await page.route('**/no-tiles/**', (r) => r.fulfill({ body: PNG, contentType: 'image/png' }));
});

test('create a circle, invite, receive encrypted positions', async ({ page, request, baseURL }) => {
  await page.goto('/setup#e2e-setup-code');
  await page.getByLabel('Name of the circle').fill('The Rossi family');
  await page.getByLabel('Your name').fill('Marco');
  await page.getByRole('button', { name: 'Create the circle' }).click();
  await expect(page.getByTestId('recovery-code')).toHaveText(/^([0-9A-Z]{4}-){4}[0-9A-Z]{4}$/);
  await page.getByRole('button', { name: 'I wrote it down' }).click();
  await expect(page.getByText('The Rossi family')).toBeVisible();

  // Invite with a QR code, then reveal the link.
  await page.getByRole('button', { name: 'Circle' }).click();
  // A short getting-started list leads the way.
  await expect(page.getByText('Getting started')).toBeVisible();
  await page.screenshot({ path: 'test-results/getting-started.png' });
  await page.getByRole('button', { name: 'Invite your people' }).click();
  await expect(page.getByRole('img', { name: 'Invite with a QR code' })).toBeVisible();
  await page.getByRole('button', { name: 'Copy the link instead' }).click();
  const url = await page.getByTestId('invite-url').inputValue();
  const invite = c.parseInviteURL(url)!;
  expect(invite.name).toBe('The Rossi family');
  await page.getByRole('button', { name: 'Back' }).click();

  // A simulated phone joins and shares where it is.
  const dk = await c.newDeviceKey();
  const circleId = invite.circleId!;
  const join = await request.post(`${baseURL}/api/v1/join`, {
    data: { token: invite.token, profile_enc: await c.seal(invite.key, invite.epoch, 'profile', circleId, { name: 'Giulia', color: '#D9A9BC' }), device: { platform: 'android', public_key: c.b64u(dk.publicRaw) } },
  });
  expect(join.status()).toBe(201);
  const creds = await join.json();
  const auth = { Authorization: `Bearer ${creds.token}` };
  for (const lat of [45.4642, 45.4651]) {
    const loc = await c.seal(invite.key, invite.epoch, 'location', circleId, { lat, lon: 9.19, acc: 10, bat: 64, t: Math.floor(Date.now() / 1000), mode: 'moving' });
    expect((await request.put(`${baseURL}/api/v1/me/location`, { headers: auth, data: { data: loc } })).status()).toBe(200);
  }

  // The plaintext never reached the server.
  const plain = await request.put(`${baseURL}/api/v1/me/location`, { headers: auth, data: { data: '{"lat":45.4642,"lon":9.19}' } });
  expect(plain.status()).toBe(400);

  // Once someone joined, that step is ticked.
  await expect(page.getByRole('button', { name: 'Invite your people' })).toBeDisabled();
  await page.getByRole('button', { name: 'Map' }).click();
  await expect(page.getByRole('button', { name: /Giulia/ }).first()).toBeVisible();
  await expect(page.getByText('On the way')).toBeVisible();

  // An arrival alert reaches the browser as a calm note.
  const ev = await c.seal(invite.key, invite.epoch, 'event', circleId, { type: 'arrive', placeName: 'School', t: Math.floor(Date.now() / 1000) });
  await request.post(`${baseURL}/api/v1/events`, { headers: auth, data: { kind: 'alert', data: ev } });
  await expect(page.getByText('Giulia arrived at School')).toBeVisible();

  // Opening Giulia's details tells her (encrypted "seen" event).
  await page.getByRole('region', { name: 'People' }).getByRole('button', { name: /Giulia/ }).click();
  await expect(page.getByText(/battery 64%/)).toBeVisible();
  await page.screenshot({ path: 'test-results/map.png' });
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Me', exact: true }).click();
  await expect(page.getByText('Who sees you')).toBeVisible();
  await page.screenshot({ path: 'test-results/me.png' });
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Circle' }).click();
  await page.screenshot({ path: 'test-results/circle.png' });
  await expectAccessible(page);
  // Settings, places and the help screen too.
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByTestId('safety-code')).toHaveText(/\d{5}/);
  // The admin sees how the server is doing (the e2e server keeps daily backups).
  await expect(page.getByText('Daily backups')).toBeVisible();
  await expect(page.getByText(/last one .*, 1 kept/)).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: /Places/ }).first().click();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Map' }).click();
  await page.locator('.sos-fab').click();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect
    .poll(async () => {
      const evs = await (await request.get(`${baseURL}/api/v1/events`, { headers: auth })).json();
      return evs.some((e: { kind: string }) => e.kind === 'seen');
    })
    .toBe(true);
});


async function expectAccessible(page: import('@playwright/test').Page) {
  const r = await new AxeBuilder({ page }).exclude('.maplibregl-canvas').exclude('.maplibregl-ctrl').analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

test('setup and join pages are accessible', async ({ page }) => {
  await page.goto('/setup#x');
  await expectAccessible(page);
  await page.goto('/join#t=x&e=1&k=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&n=VGVzdA');
  await expect(page.getByRole('heading', { name: 'You’re invited to Test' })).toBeVisible();
  await expectAccessible(page);
  await page.goto('/pair');
  await expectAccessible(page);
});

test('the app still opens without a connection', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // now under the service worker
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('EveryoneHome').first()).toBeVisible();
  await context.setOffline(false);
});
