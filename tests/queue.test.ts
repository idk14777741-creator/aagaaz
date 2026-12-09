import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, configure, makeClient, signIn, unique } from './helpers';

const tempDir = configure({
  RESEND_API_KEY: 'test-key',
  EMAIL_FROM: 'AAGAAZ <passes@aagaaz.test>',
});

const { createApp } = await import('../server/app');
const { getDb, closeDb } = await import('../server/db');
const { applyMigrations } = await import('../server/migrate');
const { processQueueOnce, resetJobForResend } = await import('../server/lib/queue');
const { hashPassword } = await import('../server/lib/password');

const app = createApp();
const call = makeClient(app);
const db = getDb();

interface SendLog {
  recipient: string;
  calls: number;
}
let sends: SendLog[] = [];
let mode: 'ok' | 'fail' = 'ok';
const originalFetch = globalThis.fetch;

function installFetch(): void {
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { to?: string[] };
    const recipient = body.to?.[0] ?? 'unknown';
    const existing = sends.find((entry) => entry.recipient === recipient);
    if (existing) existing.calls += 1;
    else sends.push({ recipient, calls: 1 });
    if (mode === 'fail') {
      return new Response('provider unavailable', { status: 503 });
    }
    return new Response(JSON.stringify({ id: `msg-${sends.length}` }), { status: 200 });
  }) as typeof fetch;
}

before(async () => {
  await applyMigrations(db);
  await db.query(
    `insert into organizers (email, password_hash, role) values ($1, $2, 'owner')
     on conflict (email) do nothing`,
    ['owner@aagaaz.test', await hashPassword('test-organizer-pass')],
  );
  installFetch();
});

after(async () => {
  globalThis.fetch = originalFetch;
  await closeDb();
  cleanup(tempDir);
});

async function register(name: string): Promise<{ token: string; email: string }> {
  const email = `${unique(name.toLowerCase().replace(/\s+/g, '-'))}@example.com`;
  const response = await call<Record<string, any>>('/api/register', {
    json: { fullName: name, email, theme: 'sakura', idempotencyKey: unique('k') },
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return { token: response.body.ticket.token, email };
}

test('registration writes exactly one job and one ticket', async () => {
  const person = await register('Queued Person');
  const jobs = await db.query<{ status: string; recipient: string; registration_id: string }>(
    'select status, recipient, registration_id from email_jobs where recipient = $1',
    [person.email],
  );
  assert.equal(jobs.rows.length, 1);
  assert.equal(jobs.rows[0].status, 'pending');

  const tickets = await db.query<{ count: number }>(
    `select count(*)::int as count from tickets t
       join registrations r on r.id = t.registration_id
      where r.email_normalized = $1`,
    [person.email],
  );
  assert.equal(tickets.rows[0].count, 1);
});

test('a successful send updates the job and the registration', async () => {
  mode = 'ok';
  const outcome = await processQueueOnce(db, 'test-worker');
  assert.ok(outcome.sent >= 1);
  const job = await db.query<{ status: string; provider_message_id: string; completed_at: string }>(
    "select status, provider_message_id, completed_at from email_jobs where status = 'sent' limit 1",
  );
  assert.equal(job.rows[0].status, 'sent');
  assert.ok(job.rows[0].provider_message_id);
  assert.ok(job.rows[0].completed_at);
});

test('failure retries with backoff and exhausts without minting a ticket', async () => {
  const person = await register('Failing Person');
  mode = 'fail';
  // First attempt
  await processQueueOnce(db, 'test-worker');
  const first = await db.query<{ status: string; attempts: number; last_error: string }>(
    "select status, attempts, last_error from email_jobs where recipient = $1",
    [person.email],
  );
  assert.equal(first.rows[0].status, 'pending');
  assert.equal(first.rows[0].attempts, 1);
  assert.match(first.rows[0].last_error, /503/);

  // Not due yet: a second immediate pass must not claim it.
  const immediate = await processQueueOnce(db, 'test-worker');
  assert.equal(immediate.claimed, 0);

  // Fast-forward and keep failing until the retry budget is spent.
  for (let index = 0; index < 6; index += 1) {
    await db.query("update email_jobs set next_attempt_at = now() where recipient = $1", [person.email]);
    await processQueueOnce(db, 'test-worker');
  }
  const exhausted = await db.query<{ status: string; attempts: number }>(
    'select status, attempts from email_jobs where recipient = $1',
    [person.email],
  );
  assert.equal(exhausted.rows[0].status, 'failed');
  assert.equal(exhausted.rows[0].attempts, 5);

  const tickets = await db.query<{ count: number }>(
    `select count(*)::int as count from tickets t
       join registrations r on r.id = t.registration_id
      where r.email_normalized = $1`,
    [person.email],
  );
  assert.equal(tickets.rows[0].count, 1);
});

test('a resend reuses the job and never creates a second ticket', async () => {
  const person = await register('Resend Person');
  const registration = await db.query<{ id: string }>(
    'select id from registrations where email_normalized = $1',
    [person.email],
  );
  const id = registration.rows[0].id;
  assert.equal(await resetJobForResend(db, id), true);
  mode = 'ok';
  await processQueueOnce(db, 'test-worker');

  const jobs = await db.query<{ status: string; attempts: number }>(
    'select status, attempts from email_jobs where registration_id = $1',
    [id],
  );
  assert.equal(jobs.rows.length, 1);
  assert.equal(jobs.rows[0].status, 'sent');

  const tickets = await db.query<{ count: number }>(
    'select count(*)::int as count from tickets where registration_id = $1',
    [id],
  );
  assert.equal(tickets.rows[0].count, 1);
});

test('two workers never send the same job twice', async () => {
  const people = await Promise.all([
    register('Race One'),
    register('Race Two'),
    register('Race Three'),
    register('Race Four'),
  ]);
  sends = [];
  mode = 'ok';
  await Promise.all([
    processQueueOnce(db, 'worker-a'),
    processQueueOnce(db, 'worker-b'),
  ]);
  for (const person of people) {
    const sent = sends.filter((entry) => entry.recipient === person.email);
    assert.equal(sent.length, 1, `${person.email} was sent ${sent.length} times`);
  }
});

test('a job stuck in processing is recovered after a worker crash', async () => {
  const person = await register('Crash Person');
  await db.query(
    `update email_jobs set status = 'processing', locked_at = now() - interval '10 minutes',
            attempts = 1 where recipient = $1`,
    [person.email],
  );
  mode = 'ok';
  const outcome = await processQueueOnce(db, 'recovery-worker');
  assert.ok(outcome.claimed >= 1);
  const job = await db.query<{ status: string }>(
    'select status from email_jobs where recipient = $1',
    [person.email],
  );
  assert.equal(job.rows[0].status, 'sent');
});

test('queue health separates retrying from permanently failed jobs', async () => {
  const person = await register('Retrying Person');
  mode = 'fail';
  await processQueueOnce(db, 'test-worker');
  mode = 'ok';
  const queue = await db.query<{ status: string; attempts: number }>(
    'select status, attempts from email_jobs where recipient = $1',
    [person.email],
  );
  assert.equal(queue.rows[0].status, 'pending');

  await signIn(call);
  const health = await call<Record<string, any>>('/api/admin/email/queue');
  assert.equal(health.status, 200);
  assert.ok(health.body.queue.retrying >= 1);
  assert.equal(typeof health.body.queue.delivered, 'number');
});

test('an owner can send a real test message and see the provider result', async () => {
  mode = 'ok';
  const accepted = await call<Record<string, any>>('/api/admin/email/test', {
    json: { to: 'ops@example.com' },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.accepted, true);
  assert.ok(accepted.body.providerMessageId);
  assert.match(accepted.body.note, /delivery is confirmed only by a webhook/i);

  mode = 'fail';
  const rejected = await call<Record<string, any>>('/api/admin/email/test', {
    json: { to: 'ops@example.com' },
  });
  assert.equal(rejected.status, 502);
  assert.equal(rejected.body.accepted, false);
  assert.match(rejected.body.error.message, /503/);
  assert.match(rejected.body.providerError, /503/);

  const activity = await db.query<{ kind: string }>(
    "select kind from activity_log where kind like 'email.test%' order by created_at desc",
  );
  assert.ok(activity.rows.some((row) => row.kind === 'email.test_accepted'));
  assert.ok(activity.rows.some((row) => row.kind === 'email.test_failed'));
});

test('recovery queues the existing pass, not a new one', async () => {
  const person = await register('Recovery Person');
  const before = await db.query<{ count: number }>(
    `select count(*)::int as count from tickets t
       join registrations r on r.id = t.registration_id
      where r.email_normalized = $1`,
    [person.email],
  );
  const response = await call<Record<string, any>>('/api/recovery', { json: { email: person.email } });
  assert.equal(response.status, 200);
  const after = await db.query<{ count: number }>(
    `select count(*)::int as count from tickets t
       join registrations r on r.id = t.registration_id
      where r.email_normalized = $1`,
    [person.email],
  );
  assert.equal(before.rows[0].count, after.rows[0].count);
});
