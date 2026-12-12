#!/usr/bin/env node
/**
 * Browser verification for the built app.
 *
 * Starts its own server on a throwaway PGlite directory (never the project
 * database or `.env` email settings), seeds registrations through the public
 * API, then drives Chrome through the crossing, the identity act, both
 * invitation artworks, the organiser console and the one-page phone deck.
 *
 *   npm run test:ui
 *
 * Requires the production build (built automatically when missing) and a local
 * Chrome/Chromium — set CHROME_PATH if it lives somewhere unusual. Exits
 * non-zero when any check fails and writes
 * `audit/verification/upgrade-ui.json` plus the screenshots in
 * `audit/screenshots/`.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.UI_PORT ?? 3105);
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = path.join(ROOT, 'audit', 'screenshots');
const REPORT = path.join(ROOT, 'audit', 'verification', 'upgrade-ui.json');
const JSQR = path.join(ROOT, 'node_modules', 'jsqr', 'dist', 'jsQR.js');
const ORGANIZER = { email: 'owner@aagaaz.test', password: 'ui-check-pass-2026' };
const SEEDED_EXTRA = 30;

const CHROME =
  process.env.CHROME_PATH ??
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : process.platform === 'win32'
      ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
      : '/usr/bin/google-chrome');

const report = { checks: [], console: [], target: BASE, producedAt: null };
const check = (name, ok, detail) => {
  report.checks.push({ name, ok, detail });
  const shown = detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${shown}`);
};

function ensureBuild() {
  const server = path.join(ROOT, 'dist-server', 'server.js');
  const page = path.join(ROOT, 'dist', 'index.html');
  if (fs.existsSync(server) && fs.existsSync(page)) return;
  console.log('[ui] build output missing — running npm run build');
  const built = spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' });
  if (built.status !== 0) throw new Error('npm run build failed; fix the build before running the UI checks.');
}

function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aagaaz-ui-'));
  const child = spawn(process.execPath, [path.join(ROOT, 'dist-server', 'server.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(PORT),
      // Never the configured database: an empty DATABASE_URL wins over .env
      // because dotenv only fills variables that are absent.
      DATABASE_URL: '',
      PGLITE_DIR: dir,
      ALLOW_EPHEMERAL_DB: 'true',
      TICKET_SECRET: 'ui-check-ticket-secret-0123456789abcdef',
      PUBLIC_BASE_URL: BASE,
      ORGANIZER_EMAIL: ORGANIZER.email,
      ORGANIZER_PASSWORD: ORGANIZER.password,
      ORGANIZER_ROLE: 'owner',
      // No real email may leave this machine.
      RESEND_API_KEY: '',
      RESEND_WEBHOOK_SECRET: '',
      EMAIL_WORKER: 'false',
      REGISTER_RATE_LIMIT: '100000',
      RECOVER_RATE_LIMIT: '100000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = [];
  child.stdout.on('data', (chunk) => log.push(String(chunk)));
  child.stderr.on('data', (chunk) => log.push(String(chunk)));
  return { child, dir, log };
}

async function waitForServer(state) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (state.child.exitCode !== null) break;
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`server did not become healthy at ${BASE}\n${state.log.join('')}`);
}

async function api(pathname, init = {}) {
  const response = await fetch(BASE + pathname, {
    ...init,
    headers: { 'content-type': 'application/json', origin: BASE, ...(init.headers ?? {}) },
  });
  const text = await response.text();
  try {
    return { status: response.status, body: JSON.parse(text) };
  } catch {
    return { status: response.status, body: text };
  }
}

function register(name, theme, suffix) {
  const stamp = `${Date.now()}-${suffix}`;
  return api('/api/register', {
    method: 'POST',
    body: JSON.stringify({
      fullName: name,
      theme,
      idempotencyKey: `ui-${stamp}`,
    }),
  });
}

/** Seeds the two hero passes plus enough rows for a second attendees page. */
async function seed() {
  const sakura = await register('Ananya Krishnamurthy Vaidyanathan', 'sakura', 'hero-sakura');
  const midnight = await register('Rohan 山田 de la Cruz', 'midnight', 'hero-midnight');
  if (!sakura.body?.ticket || !midnight.body?.ticket) {
    throw new Error(`registration failed: ${JSON.stringify({ sakura, midnight })}`);
  }
  for (let index = 0; index < SEEDED_EXTRA; index += 1) {
    const theme = index % 2 === 0 ? 'sakura' : 'midnight';
    const created = await register(`Attendee ${String(index + 1).padStart(2, '0')}`, theme, `seed-${index}`);
    if (created.status !== 200) throw new Error(`seed ${index} failed: ${JSON.stringify(created)}`);
  }
  return { sakura: sakura.body.ticket, midnight: midnight.body.ticket, total: SEEDED_EXTRA + 2 };
}

const gateShift = (transform) => {
  const match = /matrix\(([^)]+)\)/.exec(transform);
  if (!match) return 999;
  return Math.abs(Number.parseFloat(match[1].split(',')[4]));
};

async function capture({ browser, seeded, page }) {
  /* ── crossing, desktop ── */
  await page.goto(`${BASE}/?step=crossing`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.crossing');
  await page.waitForTimeout(2200);
  await page.screenshot({ path: path.join(SHOTS, '19-crossing-desktop.png') });

  await page.mouse.move(2, 450);
  await page.waitForTimeout(1100);
  const left = await page.evaluate(() => ({
    cut: getComputedStyle(document.querySelector('.crossing')).getPropertyValue('--cut').trim(),
    gate: getComputedStyle(document.querySelector('.crossing__gate')).transform,
  }));
  await page.mouse.move(1438, 450);
  await page.waitForTimeout(1100);
  const right = await page.evaluate(() => ({
    cut: getComputedStyle(document.querySelector('.crossing')).getPropertyValue('--cut').trim(),
    gate: getComputedStyle(document.querySelector('.crossing__gate')).transform,
  }));
  const cut = (raw) => Number.parseFloat(raw);
  check('seam clamped left ≥ 46%', cut(left.cut) >= 45.9, left);
  check('seam clamped right ≤ 54%', cut(right.cut) <= 54.1, right);
  const travel = Math.abs(gateShift(left.gate) - gateShift(right.gate));
  check('gate travel stays within 2 × 14px', travel <= 30, {
    left: gateShift(left.gate),
    right: gateShift(right.gate),
    travel,
  });

  // A few pixels off centre must stay in the dead zone.
  await page.mouse.move(760, 450);
  await page.waitForTimeout(900);
  const nearCentre = await page.evaluate(() =>
    getComputedStyle(document.querySelector('.crossing')).getPropertyValue('--cut').trim(),
  );
  check('dead zone holds the centre', Math.abs(cut(nearCentre) - 50) < 0.6, nearCentre);

  // Leaving through the fixed chrome still resets the seam.
  await page.mouse.move(720, 890);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(1000);
  const reset = await page.evaluate(() =>
    getComputedStyle(document.querySelector('.crossing')).getPropertyValue('--cut').trim(),
  );
  check('pointer leave resets to centre', Math.abs(cut(reset) - 50) < 0.4, reset);

  await page.locator('.crossing__side[data-side="sakura"]').click();
  await page.waitForTimeout(1800);
  check(
    'selection reaches identity',
    page.url().includes('step=identity') && page.url().includes('world=sakura'),
    page.url(),
  );
  await page.screenshot({ path: path.join(SHOTS, '20-identity-sakura-1440.png') });

  /* ── invitations ── */
  const invitation = async (token, theme, file, box) => {
    await page.goto(`${BASE}/t/${token}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.invite__canvas');
    for (let attempt = 0; attempt < 80; attempt += 1) {
      if ((await page.locator('.invite__overlay').count()) === 0) break;
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(400);
    const art = page.locator('.invite');
    await art.screenshot({ path: path.join(SHOTS, file) });

    await page.addScriptTag({ path: JSQR });
    const decoded = await page.evaluate((area) => {
      const canvas = document.querySelector('.invite__canvas');
      const scale = canvas.width / 1080;
      const temp = document.createElement('canvas');
      temp.width = Math.round(area.size * scale);
      temp.height = Math.round(area.size * scale);
      const context = temp.getContext('2d');
      context.drawImage(
        canvas,
        area.x * scale,
        area.y * scale,
        area.size * scale,
        area.size * scale,
        0,
        0,
        temp.width,
        temp.height,
      );
      const data = context.getImageData(0, 0, temp.width, temp.height).data;
      const result = window.jsQR(data, temp.width, temp.height);
      return { text: result?.data ?? null, width: temp.width, canvas: { w: canvas.width, h: canvas.height } };
    }, box);
    check(`${theme} artwork QR decodes to the pass URL`, decoded.text === `${BASE}/t/${token}`, decoded);
    return art.boundingBox();
  };

  const sakuraArt = await invitation(seeded.sakura.token, 'sakura', '17-invitation-sakura.png', {
    x: 750,
    y: 1058,
    size: 258,
  });
  await invitation(seeded.midnight.token, 'midnight', '18-invitation-midnight.png', {
    x: 750,
    y: 1090,
    size: 246,
  });
  check(
    'sakura artwork aspect ratio is A-series',
    Math.abs(sakuraArt.width / sakuraArt.height - 1080 / 1528) < 0.01,
    sakuraArt,
  );

  /* ── organiser console ── */
  await page.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#admin-email');
  await page.fill('#admin-email', ORGANIZER.email);
  await page.fill('#admin-password', ORGANIZER.password);
  await page.click('button[type="submit"]');
  await page.waitForSelector('.command__head', { timeout: 20_000 });
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(SHOTS, '21-command-centre.png'), fullPage: true });

  const kpis = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.stat__value')).map((node) => node.textContent?.trim()),
  );
  check('command centre renders KPIs from real records', Number(kpis[0]) >= seeded.total, kpis);

  /* ── organiser accounts ── */
  const organisersTab = page.locator('.admin__nav a', { hasText: 'Organisers' });
  check('owner sees the Organisers tab', (await organisersTab.count()) === 1);
  await organisersTab.click();
  await page.waitForSelector('#org-email');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(SHOTS, '34-organisers.png'), fullPage: true });

  const ownerRow = page.locator('.rows > div').filter({ hasText: ORGANIZER.email });
  check('organisers page lists the signed-in owner', (await ownerRow.count()) === 1);
  check(
    'owner cannot deactivate their own account',
    await ownerRow.getByRole('button', { name: 'Deactivate' }).isDisabled(),
  );

  const staffEmail = 'ui.staff@example.com';
  const staffPassword = 'ui-staff-password-2026';
  await page.fill('#org-email', staffEmail);
  await page.selectOption('#org-role', 'staff');
  await page.fill('#org-password', staffPassword);
  await page.getByRole('button', { name: 'Create account' }).click();
  const staffRow = page.locator('.rows > div').filter({ hasText: staffEmail });
  await staffRow.waitFor({ timeout: 10_000 });
  check('creating a staff account adds it to the list', (await staffRow.innerText()).includes('staff'));

  await staffRow.getByRole('button', { name: 'Deactivate' }).click();
  await page.waitForTimeout(900);
  check('staff account shows as deactivated', (await staffRow.innerText()).includes('deactivated'));

  await staffRow.getByRole('button', { name: 'Reactivate' }).click();
  await page.waitForTimeout(900);
  check('staff account can be reactivated', (await staffRow.innerText()).includes('active'));

  await staffRow.getByRole('button', { name: 'Reset password' }).click();
  await page.fill(`input[aria-label="New password for ${staffEmail}"]`, 'ui-staff-password-new-2026');
  await staffRow.getByRole('button', { name: 'Set password' }).click();
  await page.waitForTimeout(1000);
  const organiserPage = await page.locator('.admin__body').innerText();
  check(
    'password reset is reported and no password is shown',
    organiserPage.includes(`Password reset for ${staffEmail}`) &&
      !organiserPage.includes('ui-staff-password-new-2026'),
  );

  // A staff account signs in but has no account-management surface.
  const staffContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const staffPage = await staffContext.newPage();
  await staffPage.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
  await staffPage.fill('#admin-email', staffEmail);
  await staffPage.fill('#admin-password', 'ui-staff-password-new-2026');
  await staffPage.click('button[type="submit"]');
  await staffPage.waitForSelector('.command__head', { timeout: 20_000 });
  check(
    'staff does not see the Organisers tab',
    (await staffPage.locator('.admin__nav a', { hasText: 'Organisers' }).count()) === 0,
  );
  await staffContext.close();

  /* ── the console no longer shows attendee email ── */
  await page.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.command__head');
  await page.waitForTimeout(500);
  const consoleText = await page.locator('.admin__body').innerText();
  check(
    'console has no email health panel or test-email form',
    (await page.locator('.panel', { hasText: 'Email health' }).count()) === 0 &&
      (await page.locator('input[aria-label="Test email recipient"]').count()) === 0 &&
      !consoleText.includes('Retry failed emails') &&
      !consoleText.includes('Email accepted'),
  );
  await page.screenshot({ path: path.join(SHOTS, '35-console-no-email.png'), fullPage: true });

  await page.goto(`${BASE}/admin/attendees`, { waitUntil: 'networkidle' });
  await page.waitForSelector('table.data tbody tr');
  await page.screenshot({ path: path.join(SHOTS, '22-attendees.png'), fullPage: true });
  const table = await page.evaluate(() => ({
    pager: document.querySelector('.pager')?.textContent?.replace(/\s+/g, ' ').trim(),
    rows: document.querySelectorAll('table.data tbody tr').length,
  }));
  check(
    'attendees page paginates the full dataset',
    table.rows === 25 && table.pager?.includes(`of ${seeded.total}`),
    table,
  );
  const headers = await page.evaluate(() =>
    Array.from(document.querySelectorAll('table.data thead th')).map((node) =>
      node.textContent?.trim(),
    ),
  );
  check('attendee table has no email columns', !headers.includes('Email'), headers);
  check(
    'attendee toolbar has no email filter',
    (await page.locator('select[aria-label="Filter by email status"]').count()) === 0,
  );

  /* ── phone deck ── */
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const deck = await phone.newPage();
  deck.on('console', (message) => {
    if (message.type() === 'error') report.console.push(message.text());
  });
  deck.on('pageerror', (error) => report.console.push(String(error)));

  await deck.goto(`${BASE}/?step=crossing`, { waitUntil: 'networkidle' });
  await deck.waitForSelector('.deck__slide');
  await deck.waitForTimeout(1600);
  await deck.screenshot({ path: path.join(SHOTS, '23-crossing-mobile.png') });

  const mobileState = await deck.evaluate(() => {
    const slides = Array.from(document.querySelectorAll('.deck__slide'));
    const hidden = slides.filter((slide) => slide.getAttribute('aria-hidden') === 'true');
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      slides: slides.length,
      focusableOffscreen: hidden
        .flatMap((slide) => Array.from(slide.querySelectorAll('button, a[href], input')))
        .filter((node) => node.tabIndex >= 0).length,
      indicator: document.querySelector('.deck__count')?.textContent?.replace(/\s+/g, ' ').trim(),
    };
  });
  check('phone has no horizontal overflow', mobileState.overflow <= 0, mobileState.overflow);
  check(
    'off-screen slide controls are not focusable',
    mobileState.focusableOffscreen === 0,
    mobileState,
  );

  await deck.locator('.deck__switch').click();
  await deck.waitForTimeout(900);
  const switched = await deck.evaluate(() => ({
    indicator: document.querySelector('.deck__count')?.textContent?.replace(/\s+/g, ' ').trim(),
    scroll: document.querySelector('.deck')?.scrollLeft,
  }));
  check('switch control moves to the second world', switched.indicator?.startsWith('02'), switched);
  await deck.screenshot({ path: path.join(SHOTS, '24-crossing-mobile-second-world.png') });

  await deck.locator('.deck__slide[data-side="midnight"] .deck__enter').click();
  await deck.waitForTimeout(1800);
  check(
    'mobile selection reaches identity',
    deck.url().includes('step=identity') && deck.url().includes('world=midnight'),
    deck.url(),
  );
  await deck.screenshot({ path: path.join(SHOTS, '25-identity-mobile.png') });

  const landscape = await browser.newContext({
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const wide = await landscape.newPage();
  await wide.goto(`${BASE}/?step=crossing`, { waitUntil: 'networkidle' });
  await wide.waitForSelector('.deck__slide');
  await wide.waitForTimeout(1400);
  const landscapeState = await wide.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
  }));
  check('landscape phone has no horizontal overflow', landscapeState.overflow <= 0, landscapeState);
  await wide.screenshot({ path: path.join(SHOTS, '26-crossing-landscape.png') });

  /* ── remaining product surfaces (screenshots) ── */
  await page.goto(`${BASE}/?step=identity&world=sakura`, { waitUntil: 'networkidle' });
  await page.waitForSelector('form');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(SHOTS, '27-registration-desktop.png') });

  /* ── name-only registration, end to end ── */
  const formShape = await page.evaluate(() => ({
    names: Array.from(document.querySelectorAll('form input')).map((node) => node.getAttribute('name')),
    emailInputs: document.querySelectorAll('form input[type="email"], form input[name="email"]').length,
  }));
  check(
    'registration asks for a name only',
    formShape.names.length === 1 && formShape.names[0] === 'fullName' && formShape.emailInputs === 0,
    formShape,
  );
  await page.fill('input[name="fullName"]', 'End To End Visitor');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/t\//, { timeout: 20_000 });
  await page.waitForSelector('.pass__name');
  check(
    'name-only registration reaches a pass with that name',
    (await page.locator('.pass__name').innerText()).trim() === 'End To End Visitor',
    await page.locator('.pass__name').innerText(),
  );
  await page.waitForSelector('.invite__canvas');
  const downloadPromise = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Download PNG' }).click();
  const download = await downloadPromise;
  check(
    'the invitation downloads as a PNG',
    download.suggestedFilename().toLowerCase().endsWith('.png'),
    download.suggestedFilename(),
  );

  await page.goto(`${BASE}/t/${seeded.sakura.token}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.invite__canvas');
  await page.waitForTimeout(2600);
  await page.screenshot({ path: path.join(SHOTS, '29-pass-page.png'), fullPage: true });

  await page.goto(`${BASE}/admin/scanner`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(SHOTS, '30-scanner.png') });

  const phoneForm = await phone.newPage();
  await phoneForm.goto(`${BASE}/?step=identity&world=midnight`, { waitUntil: 'networkidle' });
  await phoneForm.waitForSelector('form');
  await phoneForm.waitForTimeout(1200);
  await phoneForm.screenshot({ path: path.join(SHOTS, '28-registration-mobile.png'), fullPage: true });

  await phoneForm.goto(`${BASE}/t/${seeded.sakura.token}`, { waitUntil: 'networkidle' });
  await phoneForm.waitForSelector('.invite__canvas');
  await phoneForm.waitForTimeout(2400);
  await phoneForm.screenshot({ path: path.join(SHOTS, '32-pass-mobile.png') });

  await phoneForm.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
  await phoneForm.waitForSelector('#admin-email');
  await phoneForm.fill('#admin-email', ORGANIZER.email);
  await phoneForm.fill('#admin-password', ORGANIZER.password);
  await phoneForm.click('button[type="submit"]');
  await phoneForm.waitForSelector('.command__head', { timeout: 20_000 });
  await phoneForm.waitForTimeout(900);
  await phoneForm.screenshot({ path: path.join(SHOTS, '31-command-centre-mobile.png'), fullPage: true });

  report.console = report.console.filter(
    (line) => !/favicon|fonts\.googleapis|401 \(Unauthorized\)/i.test(line),
  );
  check('no console errors', report.console.length === 0, report.console.slice(0, 5));
}

async function main() {
  if (!fs.existsSync(CHROME)) {
    throw new Error(`Chrome not found at ${CHROME}. Install Chrome or set CHROME_PATH.`);
  }
  ensureBuild();
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });

  const state = startServer();
  let browser;
  let failed = 0;
  try {
    await waitForServer(state);
    const seeded = await seed();
    browser = await chromium.launch({ executablePath: CHROME, headless: true });

    const desktop = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      // The QR check injects jsQR into the page, which the CSP would block.
      bypassCSP: true,
    });
    const page = await desktop.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') report.console.push(message.text());
    });
    page.on('pageerror', (error) => report.console.push(String(error)));

    await capture({ browser, seeded, page });
  } catch (error) {
    check('verification run completed', false, error instanceof Error ? error.message : String(error));
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    state.child.kill('SIGTERM');
    await new Promise((resolve) => {
      if (state.child.exitCode !== null) return resolve();
      state.child.once('exit', resolve);
      setTimeout(resolve, 5_000);
    });
    fs.rmSync(state.dir, { recursive: true, force: true });
    report.producedAt = new Date().toISOString();
    fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  }

  failed = report.checks.filter((entry) => !entry.ok).length;
  const passed = report.checks.length - failed;
  console.log(`\n[ui] ${passed}/${report.checks.length} checks passed — ${path.relative(ROOT, REPORT)}`);
  if (failed > 0) {
    console.log(JSON.stringify(report.checks.filter((entry) => !entry.ok), null, 2));
    process.exitCode = 1;
  }
}

await main().catch((error) => {
  console.error('[ui] failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
