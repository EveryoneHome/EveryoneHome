import { spawnSync } from 'node:child_process';
import { expect, test, type Browser, type Page } from '@playwright/test';

// Two real people, two browsers: Anna starts a circle, Luca joins with the
// invite link and shares from his browser. Everything they see of each other
// went through the server encrypted.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==', 'base64');

// The server prints setup links on stderr; ask it for a fresh one.
function newSetupCode(): string {
  const r = spawnSync('../bin/everyonehome', ['admin', 'setup-code'], { env: { ...process.env, EH_DATA_DIR: '../tmp-e2e' }, encoding: 'utf8' });
  const m = `${r.stdout}${r.stderr}`.match(/setup code: ([^,\s]+)/);
  if (!m) throw new Error(`no setup code: ${r.stderr}`);
  return m[1];
}

async function person(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ geolocation: { latitude: 44.4949, longitude: 11.3426 }, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  // Tiles arrive slowly, like on a real phone: the map is still loading.
  await page.route('**/no-tiles/**', async (r) => {
    await new Promise((ok) => setTimeout(ok, 300));
    await r.fulfill({ body: PNG, contentType: 'image/png' }).catch(() => undefined);
  });
  // A stand-in for the address search (Photon's answer format).
  await page.route('**/no-geo/api**', (r) =>
    r.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ features: [{ geometry: { type: 'Point', coordinates: [11.3561, 44.4971] }, properties: { name: 'Liceo Galvani', street: 'Via Castiglione', housenumber: '38', city: 'Bologna', country: 'Italia' } }] }),
    }),
  );
  return page;
}

test('two people in a circle look out for each other', async ({ browser }) => {
  test.setTimeout(120000);
  const code = newSetupCode();
  const anna = await person(browser);
  await anna.goto(`/setup#${code}`);
  await anna.getByLabel('Name of the circle').fill('Us two');
  await anna.getByLabel('Your name').fill('Anna');
  await anna.getByRole('button', { name: 'Create the circle' }).click();
  await anna.getByRole('button', { name: 'I wrote it down' }).click();
  await expect(anna.getByText('Us two')).toBeVisible();

  await anna.getByRole('button', { name: 'Circle' }).click();
  await anna.getByRole('button', { name: 'Invite with a QR code' }).click();
  await anna.getByRole('button', { name: 'Copy the link instead' }).click();
  const link = await anna.getByTestId('invite-url').inputValue();
  await anna.getByRole('button', { name: 'Back' }).click();
  await anna.getByRole('button', { name: 'Map' }).click();

  // Luca opens the link in his own browser.
  const luca = await person(browser);
  await luca.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await expect(luca.getByRole('heading', { name: 'You’re invited to Us two' })).toBeVisible();
  await luca.getByLabel('Your name in the circle').fill('Luca');
  await luca.getByRole('button', { name: 'Join' }).click();
  await expect(luca.getByText('Us two')).toBeVisible();
  await expect(luca.getByRole('region', { name: 'People' }).getByText('Anna')).toBeVisible();

  // He shares from the browser; Anna sees him.
  await luca.getByRole('button', { name: 'Me', exact: true }).click();
  await luca.getByLabel('Share from this browser').check();
  await expect(anna.getByRole('region', { name: 'People' }).getByText('Luca')).toBeVisible();
  // New people start with arrivals only: no dot on the map until they choose it.
  await expect(anna.getByRole('region', { name: 'People' }).getByText('Out and about')).toBeVisible();
  await expect(anna.locator('.pin[aria-label="Luca"]')).toHaveCount(0);
  await expect(anna.getByText('Nobody shows on the map yet')).toBeVisible();
  await luca.getByLabel(/Show me on the map/).check();
  await expect(anna.locator('.pin[aria-label="Luca"]')).toHaveCount(1);
  // And off again takes him off the map right away.
  await luca.getByLabel(/Show me on the map/).uncheck();
  await expect(anna.locator('.pin[aria-label="Luca"]')).toHaveCount(0);
  await luca.getByLabel(/Show me on the map/).check();
  await expect(anna.locator('.pin[aria-label="Luca"]')).toHaveCount(1);

  // A quick "I'm okay".
  await luca.getByRole('button', { name: 'I’m okay' }).click();
  await expect(anna.getByRole('status').getByText('Luca is okay')).toBeVisible();

  // Anna asks how he is; Luca gets a gentle note.
  await anna.getByRole('region', { name: 'People' }).getByRole('button', { name: /Luca/ }).click();
  await anna.getByRole('button', { name: 'Ask how they are' }).click();
  await expect(luca.getByText('Anna would like to know how you are')).toBeVisible();
  // He answers from the note itself.
  await luca.getByRole('status').getByRole('button', { name: 'I’m okay' }).click();
  // The note goes away once the answer is out, and Anna gets it.
  await expect(luca.getByText('Anna would like to know how you are')).toHaveCount(0);
  await expect(anna.getByRole('status').getByText('Luca is okay').last()).toBeVisible();

  // He pauses; Anna sees that, not a stale position.
  await luca.getByRole('button', { name: '1 hour' }).click();
  await expect(luca.getByText('Sharing is paused')).toBeVisible();
  await expect(anna.getByText(/Paused/).first()).toBeVisible();
  await expect(anna.locator('.pin[aria-label="Luca"]')).toHaveCount(0);
  await luca.getByRole('button', { name: 'Share again' }).click();
  await expect(anna.locator('.pin[aria-label="Luca"]')).toHaveCount(1);

  // SOS: hold the button, Anna is told at once; then he's okay.
  await luca.getByRole('button', { name: 'Map' }).click();
  await luca.locator('.sos-fab').click();
  await luca.getByRole('button', { name: 'Hold to ask for help', exact: true }).hover();
  await luca.mouse.down();
  await luca.waitForTimeout(3300);
  await luca.mouse.up();
  await expect(luca.getByText('Your circle knows, and can see where you are.')).toBeVisible();
  await expect(anna.getByText('Luca needs help').first()).toBeVisible();
  await luca.getByRole('button', { name: 'I’m okay now' }).click();
  await expect(anna.getByText('Luca is okay now')).toBeVisible();
  // His help request stops shouting once he is okay, and calm notes fade.
  await expect(anna.getByText('Luca needs help')).toHaveCount(0);
  await expect(anna.getByText('Luca is okay now')).toBeHidden({ timeout: 12000 });

  // Simple mode for Anna: big, plain, the essentials.
  await anna.getByRole('button', { name: 'Circle' }).click();
  await anna.getByRole('button', { name: 'Settings' }).click();
  // A picture instead of her initial; Luca sees it next to her name.
  const picture = anna.getByRole('group', { name: 'Your picture' });
  await picture.getByText('Your picture').click(); // clicking the label picks nothing
  await expect(picture.getByRole('button', { pressed: true })).toHaveAccessibleName('Your initial');
  await picture.getByRole('button', { name: '🦊' }).click();
  await anna.getByRole('group', { name: 'Colour' }).getByRole('button', { name: 'Sage' }).click();
  await anna.getByRole('button', { name: 'Save' }).first().click();
  await expect(luca.getByText('🦊').first()).toBeVisible();
  // Side by side, their safety codes match: same key, nobody swapped it.
  await expect(anna.getByTestId('safety-code')).toHaveText(/^\d{5}( \d{5}){3}$/);
  const annaCode = await anna.getByTestId('safety-code').textContent();
  await luca.getByRole('button', { name: 'Circle' }).click({ timeout: 5000 });
  await luca.getByRole('button', { name: 'Settings' }).click({ timeout: 5000 });
  await expect(luca.getByTestId('safety-code')).toHaveText(annaCode!);
  await anna.getByLabel('Simple mode').check();
  await expect(anna.getByText('Hi Anna')).toBeVisible();
  await expect(anna.getByText(/Luca is/)).toBeVisible();
  await anna.getByRole('button', { name: 'Show the map' }).click();
  await expect(anna.locator('.pin[aria-label="Luca"]')).toBeVisible();
  await anna.screenshot({ path: 'test-results/simple.png' });
});

test('every phone lost: the recovery code brings the circle back', async ({ browser }) => {
  const code = newSetupCode();
  const anna = await person(browser);
  await anna.goto(`/setup#${code}`);
  await anna.getByLabel('Name of the circle').fill('The Bianchis');
  await anna.getByLabel('Your name').fill('Anna');
  await anna.getByRole('button', { name: 'Create the circle' }).click();
  const recovery = (await anna.getByTestId('recovery-code').textContent())!;
  await anna.getByRole('button', { name: 'I wrote it down' }).click();
  await expect(anna.getByText('The Bianchis')).toBeVisible();

  // Bob joins and is removed again: the circle gets a new key, and Anna's
  // device seals it with the old one (the key chain).
  await anna.getByRole('button', { name: 'Circle' }).click();
  await anna.getByRole('button', { name: 'Invite with a QR code' }).click();
  await anna.getByRole('button', { name: 'Copy the link instead' }).click();
  const invite = await anna.getByTestId('invite-url').inputValue();
  await anna.getByRole('button', { name: 'Back' }).click();
  const bob = await person(browser);
  await bob.goto(invite.replace(/^https?:\/\/[^/]+/, ''));
  await bob.getByLabel('Your name in the circle').fill('Bob');
  await bob.getByRole('button', { name: 'Join' }).click();
  await expect(bob.getByText('The Bianchis')).toBeVisible();
  await bob.context().close();
  anna.on('dialog', (d) => d.accept());
  await anna.getByRole('button', { name: '··· Bob' }).click();
  await anna.getByRole('button', { name: 'Remove from the circle' }).click();
  await expect(anna.getByText('Bob')).toHaveCount(0);
  await expect.poll(() => anna.evaluate(() => JSON.parse(localStorage.getItem('eh.session')!).epoch as number)).toBe(2);
  // A new name, sealed with the new key.
  await anna.getByRole('button', { name: 'Settings' }).click();
  await anna.getByLabel('Name of the circle').fill('The Bianchi family');
  await anna.getByLabel('Name of the circle').locator('xpath=..').getByRole('button').click();
  await anna.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(anna.getByRole('heading', { name: 'The Bianchi family' })).toBeVisible();

  const circleId = await anna.evaluate(() => JSON.parse(localStorage.getItem('eh.session')!).circleId as string);
  await anna.context().close(); // the phone is gone

  // The server owner makes a recovery link.
  const r = spawnSync('../bin/everyonehome', ['admin', 'recovery-link', circleId], { env: { ...process.env, EH_DATA_DIR: '../tmp-e2e' }, encoding: 'utf8' });
  const link = r.stderr.match(/(\/recover#\S+)/)?.[1];
  expect(link, r.stderr).toBeTruthy();

  const again = await person(browser);
  await again.goto(link!);
  await expect(again.getByRole('heading', { name: 'Get your circle back' })).toBeVisible();
  await again.getByLabel('Recovery code').fill('AAAA-BBBB-CCCC-DDDD-EEEE');
  await again.getByLabel('Your name in the circle').fill('Anna');
  await again.getByRole('button', { name: 'Open the circle' }).click();
  await expect(again.getByText('This recovery code doesn’t open the circle.', { exact: false })).toBeVisible();
  await again.getByLabel('Recovery code').fill(recovery.toLowerCase());
  await again.getByRole('button', { name: 'Open the circle' }).click();
  // The newest key came back too, vouched for by the chain.
  await expect(again.getByText('The Bianchi family').first()).toBeVisible();
  await again.getByRole('button', { name: 'Circle' }).click();
  await expect(again.getByText('Admin').first()).toBeVisible();
});

test('a place, and a calm note when someone arrives', async ({ browser }) => {
  const code = newSetupCode();
  const anna = await person(browser);
  await anna.goto(`/setup#${code}`);
  await anna.getByLabel('Name of the circle').fill('Flatmates');
  await anna.getByLabel('Your name').fill('Anna');
  await anna.getByRole('button', { name: 'Create the circle' }).click();
  await anna.getByRole('button', { name: 'I wrote it down' }).click();

  // Anna adds "Home" where she is.
  await anna.getByRole('button', { name: 'Circle' }).click();
  await anna.getByRole('button', { name: /Places/ }).click();
  await anna.getByRole('button', { name: /Add a place/ }).click();
  await anna.getByLabel('Name').fill('Home');
  await anna.getByRole('button', { name: /Use where I am/ }).click();
  await anna.getByRole('button', { name: 'Save' }).click();
  await expect(anna.getByText('Size: 150 m')).toBeVisible();

  // And the school by its address, looked up straight from the browser.
  await anna.getByRole('button', { name: /Add a place/ }).click();
  await anna.getByLabel('Address').fill('liceo galvani bologna');
  await anna.getByRole('button', { name: 'Find' }).click();
  await anna.getByRole('list', { name: 'Addresses found' }).getByRole('button', { name: /Liceo Galvani, Via Castiglione 38, Bologna/ }).click();
  await expect(anna.getByLabel('Name')).toHaveValue('Liceo Galvani');
  // The map goes there and a pin marks the spot, even while tiles still load.
  await expect
    .poll(async () => {
      const map = await anna.getByRole('dialog', { name: 'Places' }).locator('.map').boundingBox();
      const pin = await anna.locator('.draft-pin').boundingBox();
      return !!pin && !!map && Math.abs(pin.x + pin.width / 2 - (map.x + map.width / 2)) < 40 && Math.abs(pin.y + pin.height - (map.y + map.height / 2)) < 40;
    })
    .toBe(true);
  await expect(anna.getByText(/never sees it/)).toBeVisible();
  await anna.getByRole('button', { name: 'Save' }).click();
  await expect(anna.getByRole('dialog', { name: 'Places' }).locator('.person-name', { hasText: 'Liceo Galvani' })).toBeVisible();
  await anna.getByRole('dialog', { name: 'Places' }).getByRole('button', { name: 'Back' }).click();

  await anna.getByRole('button', { name: 'Invite with a QR code' }).click();
  await anna.getByRole('button', { name: 'Copy the link instead' }).click();
  const link = await anna.getByTestId('invite-url').inputValue();
  await anna.getByRole('button', { name: 'Back' }).click();
  await anna.getByRole('button', { name: 'Map' }).click();

  // Sam joins while out, about 2 km away, and shares from the browser.
  const sam = await person(browser);
  await sam.context().setGeolocation({ latitude: 44.5129, longitude: 11.3426 });
  await sam.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await sam.getByLabel('Your name in the circle').fill('Sam');
  await sam.getByRole('button', { name: 'Join' }).click();
  await sam.getByRole('button', { name: 'Me', exact: true }).click();
  await sam.getByLabel('Share from this browser').check();
  await expect(sam.getByText('Notes in this browser')).toBeVisible();
  // Sam keeps the map off: Anna sees him in the list, never as a dot.
  await expect(anna.getByRole('region', { name: 'People' }).getByText('Out and about')).toBeVisible();
  await expect(anna.locator('.pin[aria-label="Sam"]')).toHaveCount(0);

  // On the way back Sam lets everyone know, without anyone asking.
  await sam.getByRole('button', { name: 'I’m on my way home' }).click();
  await expect(anna.getByText('Sam is on the way home')).toBeVisible();
  // The note shows how long it will stay.
  await expect(anna.getByRole('status').locator('.countdown').first()).toBeAttached();

  // The people list folds away to one line, and opens again.
  const people = anna.getByRole('region', { name: 'People' });
  await people.getByRole('button', { name: 'Fold the list away' }).click();
  await expect(people.getByText('2 in your circle')).toBeVisible();
  await people.getByRole('button', { name: 'Show everyone' }).click();
  await expect(people.getByRole('button', { name: /Sam/ })).toBeVisible();

  // Anna prefers calm notes, but asks to hear when Sam gets home.
  await anna.getByRole('button', { name: 'Circle' }).click();
  await anna.getByRole('button', { name: 'Settings' }).click();
  await anna.getByLabel(/Calm notes/).check();
  await anna.getByRole('button', { name: 'Back', exact: true }).click();
  await anna.getByRole('button', { name: 'Map' }).click();
  await people.getByRole('button', { name: /Sam/ }).click();
  await anna.getByRole('button', { name: 'Let me know when Sam arrives' }).click();
  await expect(anna.getByRole('button', { name: 'I’ll let you know when Sam arrives' })).toBeVisible();

  // Sam walks home: his browser notices the arrival by itself.
  await sam.context().setGeolocation({ latitude: 44.4949, longitude: 11.3426 });
  await expect(anna.getByText('Sam arrived at Home')).toBeVisible({ timeout: 15000 });
  await expect(anna.getByRole('region', { name: 'People' }).getByText(/At Home/)).toBeVisible();
});
