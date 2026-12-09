import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { cleanup, configure } from './helpers';

const secretBytes = Buffer.from('aagaaz-webhook-test-secret-32bytes!');
const WEBHOOK_SECRET = `whsec_${secretBytes.toString('base64')}`;

const tempDir = configure({ RESEND_WEBHOOK_SECRET: WEBHOOK_SECRET });

const { createApp } = await import('../server/app');
const { getDb, closeDb } = await import('../server/db');
const { applyMigrations } = await import('../server/migrate');

const app = createApp();
const db = getDb();

function sign(id: string, timestamp: string, body: string): string {
  const digest = createHmac('sha256', secretBytes)
    .update(`${id}.${timestamp}.${body}`)
    .digest('base64');
  return `v1,${digest}`;
}

before(async () => {
  await applyMigrations(db);
  const registration = await db.query<{ id: string }>(
    `insert into registrations (full_name, name_normalized, email, email_normalized, selected_theme)
     values ('Webhook Person', 'webhookperson', 'webhook@example.com', 'webhook@example.com', 'sakura')
     returning id`,
  );
  await db.query(
    `insert into email_jobs (registration_id, recipient, status, provider_message_id)
     values ($1, 'webhook@example.com', 'sent', 'msg-webhook-1')`,
    [registration.rows[0].id],
  );
});

after(async () => {
  await closeDb();
  cleanup(tempDir);
});

test('a signed delivery webhook confirms delivery, not just acceptance', async () => {
  const body = JSON.stringify({
    type: 'email.delivered',
    data: { email_id: 'msg-webhook-1' },
  });
  const id = 'msg_test_1';
  const timestamp = String(Math.floor(Date.now() / 1000));
  const response = await app.request('/api/email/webhook', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'svix-id': id,
      'svix-timestamp': timestamp,
      'svix-signature': sign(id, timestamp, body),
    },
    body,
  });
  assert.equal(response.status, 200);
  const job = await db.query<{ delivered_at: string | null }>(
    "select delivered_at from email_jobs where provider_message_id = 'msg-webhook-1'",
  );
  assert.ok(job.rows[0]?.delivered_at);
});

test('a forged signature is refused and changes nothing', async () => {
  const body = JSON.stringify({
    type: 'email.bounced',
    data: { email_id: 'msg-webhook-1' },
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const response = await app.request('/api/email/webhook', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'svix-id': 'msg_test_2',
      'svix-timestamp': timestamp,
      'svix-signature': sign('different-id', timestamp, body),
    },
    body,
  });
  assert.equal(response.status, 401);
  const job = await db.query<{ status: string; bounced_at: string | null }>(
    "select status, bounced_at from email_jobs where provider_message_id = 'msg-webhook-1'",
  );
  assert.equal(job.rows[0]?.status, 'sent');
  assert.equal(job.rows[0]?.bounced_at, null);
});

test('an unsigned request is refused even with a valid payload', async () => {
  const response = await app.request('/api/email/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'email.delivered', data: { email_id: 'msg-webhook-1' } }),
  });
  assert.equal(response.status, 401);
});
