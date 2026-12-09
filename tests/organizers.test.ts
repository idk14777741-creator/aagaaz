import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, configure, makeClient, unique } from './helpers';

const tempDir = configure();

const { createApp } = await import('../server/app');
const { getDb, closeDb } = await import('../server/db');
const { applyMigrations } = await import('../server/migrate');
const { hashPassword } = await import('../server/lib/password');

const app = createApp();
const owner = makeClient(app);
const staffCall = makeClient(app);

const OWNER = { email: 'owner@aagaaz.test', password: 'test-organizer-pass' };
const STAFF_EMAIL = 'staff@aagaaz.test';
const STAFF_PASSWORD = 'staff-password-2026';
const STAFF_NEW_PASSWORD = 'staff-password-new-2026';
let staffId = '';

before(async () => {
  const db = getDb();
  await applyMigrations(db);
  await db.query(
    `insert into organizers (email, password_hash, role) values ($1, $2, 'owner')
     on conflict (email) do nothing`,
    [OWNER.email, await hashPassword(OWNER.password)],
  );
  const login = await owner('/api/admin/login', { json: OWNER });
  assert.equal(login.status, 200, JSON.stringify(login.body));
});

after(async () => {
  await closeDb();
  cleanup(tempDir);
});

test('the owner sees the organiser list without password hashes', async () => {
  const response = await owner<Record<string, any>>('/api/admin/organizers');
  assert.equal(response.status, 200);
  assert.equal(response.body.organizers.length, 1);
  const row = response.body.organizers[0];
  assert.equal(row.email, OWNER.email);
  assert.equal(row.role, 'owner');
  assert.equal(row.isActive, true);
  assert.equal(JSON.stringify(response.body).includes('scrypt'), false);
});

test('a password shorter than 12 characters is rejected', async () => {
  const response = await owner<Record<string, any>>('/api/admin/organizers', {
    json: { email: 'short@aagaaz.test', role: 'staff', password: 'short-pass1' },
  });
  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'invalid_input');
});

test('the owner creates a staff account with its own password', async () => {
  const response = await owner<Record<string, any>>('/api/admin/organizers', {
    json: { email: STAFF_EMAIL, role: 'staff', password: STAFF_PASSWORD },
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  assert.equal(response.body.organizer.email, STAFF_EMAIL);
  assert.equal(response.body.organizer.role, 'staff');
  assert.equal(response.body.organizer.isActive, true);
  staffId = response.body.organizer.id;

  const duplicate = await owner<Record<string, any>>('/api/admin/organizers', {
    json: { email: STAFF_EMAIL.toUpperCase(), role: 'staff', password: STAFF_PASSWORD },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'email_taken');
});

test('staff sign in with their own password and cannot manage accounts', async () => {
  const login = await staffCall<Record<string, any>>('/api/admin/login', {
    json: { email: STAFF_EMAIL, password: STAFF_PASSWORD },
  });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.equal(login.body.organizer.role, 'staff');

  const list = await staffCall<Record<string, any>>('/api/admin/organizers');
  assert.equal(list.status, 403);

  const create = await staffCall<Record<string, any>>('/api/admin/organizers', {
    json: { email: 'nope@aagaaz.test', role: 'staff', password: STAFF_PASSWORD },
  });
  assert.equal(create.status, 403);

  const reset = await staffCall<Record<string, any>>(`/api/admin/organizers/${staffId}/password`, {
    json: { password: STAFF_NEW_PASSWORD },
  });
  assert.equal(reset.status, 403);

  // The owner-only email test is also refused server-side, before config checks.
  const mail = await staffCall<Record<string, any>>('/api/admin/email/test', {
    json: { to: 'ops@example.com' },
  });
  assert.equal(mail.status, 403);
});

test('the test-email action refuses to run when email is not configured', async () => {
  const response = await owner<Record<string, any>>('/api/admin/email/test', {
    json: { to: 'ops@example.com' },
  });
  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, 'email_not_configured');
});

test('deactivation revokes the staff session and blocks sign-in', async () => {
  const response = await owner<Record<string, any>>(`/api/admin/organizers/${staffId}/active`, {
    json: { active: false },
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.organizer.isActive, false);

  const me = await staffCall<Record<string, any>>('/api/admin/me');
  assert.equal(me.status, 401);

  const login = await staffCall<Record<string, any>>('/api/admin/login', {
    json: { email: STAFF_EMAIL, password: STAFF_PASSWORD },
  });
  assert.equal(login.status, 401);
});

test('reactivation lets the same account sign in again', async () => {
  const response = await owner<Record<string, any>>(`/api/admin/organizers/${staffId}/active`, {
    json: { active: true },
  });
  assert.equal(response.status, 200);
  const login = await staffCall<Record<string, any>>('/api/admin/login', {
    json: { email: STAFF_EMAIL, password: STAFF_PASSWORD },
  });
  assert.equal(login.status, 200);
});

test('a password reset replaces only that account and revokes its sessions', async () => {
  const reset = await owner<Record<string, any>>(`/api/admin/organizers/${staffId}/password`, {
    json: { password: STAFF_NEW_PASSWORD },
  });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.signedOut, false);

  const oldSession = await staffCall<Record<string, any>>('/api/admin/me');
  assert.equal(oldSession.status, 401);

  const oldLogin = await staffCall<Record<string, any>>('/api/admin/login', {
    json: { email: STAFF_EMAIL, password: STAFF_PASSWORD },
  });
  assert.equal(oldLogin.status, 401);

  const newLogin = await staffCall<Record<string, any>>('/api/admin/login', {
    json: { email: STAFF_EMAIL, password: STAFF_NEW_PASSWORD },
  });
  assert.equal(newLogin.status, 200);

  // The owner's own password and session are untouched.
  const ownerMe = await owner<Record<string, any>>('/api/admin/me');
  assert.equal(ownerMe.status, 200);
});

test('an owner cannot deactivate their own account', async () => {
  const me = await owner<Record<string, any>>('/api/admin/me');
  const response = await owner<Record<string, any>>(
    `/api/admin/organizers/${me.body.organizer.id}/active`,
    { json: { active: false } },
  );
  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'cannot_deactivate_self');
});

test('account creation and changes are in the audit log', async () => {
  const response = await owner<Record<string, any>>('/api/admin/activity?limit=60');
  const kinds = response.body.entries.map((entry: { kind: string }) => entry.kind);
  assert.ok(kinds.includes('organizer.created'));
  assert.ok(kinds.includes('organizer.deactivated'));
  assert.ok(kinds.includes('organizer.reactivated'));
  assert.ok(kinds.includes('organizer.password_reset'));
  const text = JSON.stringify(response.body.entries);
  assert.equal(text.includes(STAFF_PASSWORD), false);
  assert.equal(text.includes(STAFF_NEW_PASSWORD), false);
});
