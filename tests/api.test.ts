import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, configure, makeClient, signIn, unique } from './helpers';

// Environment must be set before the server modules are evaluated.
const tempDir = configure();

const { createApp } = await import('../server/app');
const { getDb, closeDb } = await import('../server/db');
const { applyMigrations } = await import('../server/migrate');
const { hashPassword } = await import('../server/lib/password');

const app = createApp();
const call = makeClient(app);

const unicodeName = 'Ana María 山田 Ñuñez-Okafor';
let issuedToken = '';
let issuedId = '';

before(async () => {
  const db = getDb();
  await applyMigrations(db);
  await db.query(
    `insert into organizers (email, password_hash, role) values ($1, $2, 'owner')
     on conflict (email) do nothing`,
    ['owner@aagaaz.test', await hashPassword('test-organizer-pass')],
  );
});

after(async () => {
  await closeDb();
  cleanup(tempDir);
});

test('public config carries no roster and exposes a planning target', async () => {
  const response = await call<Record<string, unknown>>('/api/config');
  assert.equal(response.status, 200);
  assert.equal('roster' in response.body, false);
  assert.equal(response.body.planningTarget, 85);
  assert.equal(response.body.registrationOpen, true);
  assert.equal(response.body.event.name, 'AAGAAZ 2K26');
  assert.equal(response.body.event.time, '10:30 AM');
  // The hidden event item must never leak through a public payload.
  assert.equal(/mr\.?\s*(and|&)\s*miss|miss\s+fresher/i.test(JSON.stringify(response.body)), false);
  assert.deepEqual(Object.keys(response.body.themeAvailability as object).sort(), [
    'midnight',
    'sakura',
  ]);
});

test('public health leaks no infrastructure detail', async () => {
  const response = await call<Record<string, unknown>>('/api/health');
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.checks, { database: 'ok' });
  assert.equal('driver' in response.body, false);
});

test('registration collects only name, email and theme', async () => {
  const key = unique('key');
  const response = await call<Record<string, any>>('/api/register', {
    json: { fullName: unicodeName, email: 'ana@example.com', theme: 'sakura', idempotencyKey: key },
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.student.name, unicodeName);
  assert.equal(response.body.delivery, 'screen');
  assert.ok(response.body.ticket.token.length > 20);
  issuedToken = response.body.ticket.token;
  issuedId = response.body.ticket.code;

  const view = await call<Record<string, any>>(`/api/t/${issuedToken}`);
  assert.equal(view.status, 200);
  assert.equal(view.body.state, 'valid');
  assert.equal(view.body.checkedInBy, null);
  assert.equal(view.body.name, unicodeName);
  assert.notEqual(view.body.checkedInBy, 'owner@aagaaz.test');
});

test('invalid email, missing name and unknown theme are rejected', async () => {
  const badEmail = await call<Record<string, any>>('/api/register', {
    json: { fullName: 'Bad Email', email: 'not-an-email', theme: 'sakura', idempotencyKey: unique('k') },
  });
  assert.equal(badEmail.status, 422);
  assert.equal(badEmail.body.error.field, 'email');

  const noName = await call<Record<string, any>>('/api/register', {
    json: { fullName: 'A', email: 'no-name@example.com', theme: 'sakura', idempotencyKey: unique('k') },
  });
  assert.equal(noName.status, 422);

  const theme = await call<Record<string, any>>('/api/register', {
    json: { fullName: 'Wrong World', email: 'world@example.com', theme: 'beach', idempotencyKey: unique('k') },
  });
  assert.equal(theme.status, 422);
});

test('same idempotency key replays the same ticket', async () => {
  const key = unique('replay');
  const first = await call<Record<string, any>>('/api/register', {
    json: { fullName: 'Replay Person', email: 'replay@example.com', theme: 'midnight', idempotencyKey: key },
  });
  const second = await call<Record<string, any>>('/api/register', {
    json: { fullName: 'Replay Person', email: 'replay@example.com', theme: 'midnight', idempotencyKey: key },
  });
  assert.equal(first.body.ticket.token, second.body.ticket.token);
  assert.equal(second.body.alreadyRegistered, true);

  const conflict = await call<Record<string, any>>('/api/register', {
    json: { fullName: 'Different Person', email: 'other@example.com', theme: 'sakura', idempotencyKey: key },
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, 'idempotency_conflict');
});

test('repeated submission without the key sends the pass instead of a second ticket', async () => {
  const first = await call<Record<string, any>>('/api/register', {
    json: { fullName: 'No Key', email: 'no-key@example.com', theme: 'sakura', idempotencyKey: unique('a') },
  });
  const again = await call<Record<string, any>>('/api/register', {
    json: { fullName: 'No Key', email: 'no-key@example.com', theme: 'sakura', idempotencyKey: unique('b') },
  });
  assert.equal(again.status, 200);
  assert.equal(again.body.ticket, null);
  assert.equal(again.body.delivery, 'email');
  assert.ok(first.body.ticket.token);
  assert.equal(JSON.stringify(again.body).includes(first.body.ticket.token), false);
});

test('a different person may share an email address', async () => {
  const one = await call<Record<string, any>>('/api/register', {
    json: { fullName: 'Shared One', email: 'shared@example.com', theme: 'sakura', idempotencyKey: unique('s') },
  });
  const two = await call<Record<string, any>>('/api/register', {
    json: { fullName: 'Shared Two', email: 'shared@example.com', theme: 'midnight', idempotencyKey: unique('s') },
  });
  assert.equal(one.status, 200);
  assert.equal(two.status, 200);
  assert.notEqual(one.body.ticket.token, two.body.ticket.token);
});

test('ten simultaneous submissions with one key make exactly one ticket', async () => {
  const key = unique('burst');
  const responses = await Promise.all(
    Array.from({ length: 10 }, () =>
      call<Record<string, any>>('/api/register', {
        json: { fullName: 'Double Click', email: 'double@example.com', theme: 'sakura', idempotencyKey: key },
      }),
    ),
  );
  const tokens = new Set(responses.map((response) => response.body.ticket?.token).filter(Boolean));
  assert.equal(responses.every((response) => response.status === 200), true);
  assert.equal(tokens.size, 1);
});

test('concurrent distinct registrations all succeed with unique passes', async () => {
  const responses = await Promise.all(
    Array.from({ length: 20 }, (_, index) =>
      call<Record<string, any>>('/api/register', {
        json: {
          fullName: `Burst Student ${index}`,
          email: `burst${index}@example.com`,
          theme: index % 2 ? 'midnight' : 'sakura',
          idempotencyKey: unique('burst'),
        },
      }),
    ),
  );
  assert.equal(responses.every((response) => response.status === 200), true);
  const tickets = new Set(responses.map((response) => response.body.ticket?.token));
  assert.equal(tickets.size, 20);
});

test('recovery is generic and never returns a token', async () => {
  const known = await call<Record<string, any>>('/api/recovery', {
    json: { email: 'ana@example.com' },
  });
  const unknown = await call<Record<string, any>>('/api/recovery', {
    json: { email: 'nobody-at-all@example.com' },
  });
  assert.equal(known.status, 200);
  assert.equal(known.body.message, unknown.body.message);
  assert.equal(JSON.stringify(known.body).includes('token'), false);
  assert.equal(JSON.stringify(known.body).includes('ana'), false);
});

test('admin endpoints require a session and reject cross-origin writes', async () => {
  const anonymous = await app.request('/api/admin/overview');
  assert.equal(anonymous.status, 401);

  await signIn(call);
  const me = await call<Record<string, any>>('/api/admin/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.organizer.role, 'owner');

  const attacker = await app.request('/api/admin/registration', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
    body: JSON.stringify({ open: false }),
  });
  assert.equal(attacker.status, 403);
});

test('attendee search and pagination cover the whole dataset', async () => {
  const page = await call<Record<string, any>>('/api/admin/attendees?page=1&pageSize=2');
  assert.equal(page.status, 200);
  assert.equal(page.body.rows.length, 2);
  assert.equal(page.body.pageSize, 2);
  assert.ok(page.body.total > 2);

  const second = await call<Record<string, any>>('/api/admin/attendees?page=2&pageSize=2');
  assert.notEqual(second.body.rows[0].id, page.body.rows[0].id);

  const search = await call<Record<string, any>>(
    `/api/admin/attendees?q=${encodeURIComponent('ana@example.com')}`,
  );
  assert.equal(search.body.total, 1);
});

test('CSV export spans the dataset and neutralises formulas', async () => {
  await call('/api/register', {
    json: {
      fullName: '=SUM(1,1) Mallory',
      email: 'formula@example.com',
      theme: 'midnight',
      idempotencyKey: unique('f'),
    },
  });
  const anonymous = await app.request('/api/admin/export.csv');
  assert.equal(anonymous.status, 401);

  const csv = await fetchCsv();
  assert.ok(csv.startsWith('Name,Email,World'));
  assert.ok(csv.includes("'=SUM(1,1) Mallory"));
  assert.ok(csv.split('\r\n').filter(Boolean).length > 20);
});

async function fetchCsv(): Promise<string> {
  const login = await app.request('/api/admin/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://aagaaz.test' },
    body: JSON.stringify({ email: 'owner@aagaaz.test', password: 'test-organizer-pass' }),
  });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const response = await app.request('/api/admin/export.csv', { headers: { cookie } });
  assert.equal(response.status, 200);
  return response.text();
}

test('ticket revocation blocks admission and can be reversed', async () => {
  const created = await call<Record<string, any>>('/api/register', {
    json: { fullName: 'Revoked Person', email: 'revoked@example.com', theme: 'sakura', idempotencyKey: unique('r') },
  });
  const id = created.body.ticket.token;
  const attendee = await call<Record<string, any>>(
    `/api/admin/attendees?q=${encodeURIComponent('revoked@example.com')}`,
  );
  const row = attendee.body.rows[0];

  const revoke = await call<Record<string, any>>(`/api/admin/attendees/${row.id}/ticket`, {
    json: { revoke: true, reason: 'Test revocation' },
  });
  assert.equal(revoke.status, 200);
  assert.equal(revoke.body.attendee.ticketStatus, 'void');

  const scan = await call<Record<string, any>>('/api/admin/tickets/checkin', {
    json: { code: id },
  });
  assert.equal(scan.body.outcome, 'revoked');

  const restore = await call<Record<string, any>>(`/api/admin/attendees/${row.id}/ticket`, {
    json: { revoke: false },
  });
  assert.equal(restore.body.attendee.ticketStatus, 'issued');
});

test('simultaneous scans admit exactly one person and keep the first record', async () => {
  const created = await call<Record<string, any>>('/api/register', {
    json: { fullName: 'Scanned Person', email: 'scanned@example.com', theme: 'midnight', idempotencyKey: unique('sc') },
  });
  const token = created.body.ticket.token;
  const scans = await Promise.all(
    Array.from({ length: 8 }, () =>
      call<Record<string, any>>('/api/admin/tickets/checkin', { json: { code: token } }),
    ),
  );
  const admitted = scans.filter((response) => response.body.outcome === 'new');
  const duplicates = scans.filter((response) => response.body.outcome === 'duplicate');
  assert.equal(admitted.length, 1);
  assert.equal(duplicates.length, 7);
  assert.ok(duplicates.every((response) => response.body.checkedInAt));

  const attendee = await call<Record<string, any>>(
    `/api/admin/attendees?q=${encodeURIComponent('scanned@example.com')}`,
  );
  const id = attendee.body.rows[0].id;

  const correct = await call<Record<string, any>>(`/api/admin/attendees/${id}/checkin/correct`, {
    json: { reason: 'Scanned by mistake' },
  });
  assert.equal(correct.status, 200);
  assert.equal(correct.body.attendee.checkedInAt, null);

  const again = await call<Record<string, any>>('/api/admin/tickets/checkin', { json: { code: token } });
  assert.equal(again.body.outcome, 'new');
});

test('dashboard metrics reflect real records and no capacity cap', async () => {
  const overview = await call<Record<string, any>>('/api/admin/overview');
  assert.equal(overview.status, 200);
  assert.ok(overview.body.counts.registrations >= 25);
  assert.equal(overview.body.timeline.length, 24);
  assert.equal(typeof overview.body.emailQueue.pending, 'number');
  assert.ok(overview.body.activity.length > 0);

  await call('/api/admin/settings/planning-target', { json: { target: 1 } });
  const past = await call<Record<string, any>>('/api/register', {
    json: {
      fullName: 'Past Target',
      email: 'past-target@example.com',
      theme: 'sakura',
      idempotencyKey: unique('pt'),
    },
  });
  assert.equal(past.status, 200);
  assert.ok(past.body.ticket.token);
});

test('registration can be paused and resumed, and the ticket still opens', async () => {
  const pause = await call<Record<string, any>>('/api/admin/registration', { json: { open: false } });
  assert.equal(pause.body.registrationOpen, false);
  const blocked = await call<Record<string, any>>('/api/register', {
    json: { fullName: 'Paused Person', email: 'paused@example.com', theme: 'sakura', idempotencyKey: unique('p') },
  });
  assert.equal(blocked.status, 403);

  const view = await call<Record<string, any>>(`/api/t/${issuedToken}`);
  assert.equal(view.status, 200);

  const resume = await call<Record<string, any>>('/api/admin/registration', { json: { open: true } });
  assert.equal(resume.body.registrationOpen, true);
});
