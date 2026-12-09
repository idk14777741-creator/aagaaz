import { serve } from '@hono/node-server';
import { env } from './env';
import { closeDb, getDb } from './db';
import type { Db } from './db';
import { applyMigrations } from './migrate';
import { createApp } from './app';
import { hashPassword } from './lib/password';
import { emailConfigStatus, isEmailConfigured } from './lib/mail';
import { startEmailWorker } from './lib/queue';
import { readSettings } from './lib/settings';

async function ensureOrganizer(db: Db): Promise<void> {
  const { rows } = await db.query<{ count: number }>('select count(*)::int as count from organizers');
  const existing = rows[0]?.count ?? 0;
  if (existing > 0) return;
  if (!env.organizerEmail || !env.organizerPassword) {
    console.warn(
      '[aagaaz] No organizer account exists. Set ORGANIZER_EMAIL and ORGANIZER_PASSWORD in .env, ' +
        'or add one later with: npm run organizer:add -- email password',
    );
    return;
  }
  if (env.organizerPassword.length < 12) {
    console.warn(
      '[aagaaz] ORGANIZER_PASSWORD is shorter than 12 characters. No owner account was created. ' +
        'Set a longer password, or use: npm run organizer:add -- email "a 12+ character password" owner',
    );
    return;
  }
  const hash = await hashPassword(env.organizerPassword);
  await db.query(
    `insert into organizers (email, password_hash, role) values ($1, $2, $3)
     on conflict (email) do nothing`,
    [env.organizerEmail, hash, env.organizerRole],
  );
  console.log(
    `[aagaaz] Organizer account created for ${env.organizerEmail}. ` +
      'Remove ORGANIZER_PASSWORD from the environment now that the account exists.',
  );
}

async function startupReport(db: Db) {
  const registrations = await db.query<{ count: number }>(
    "select count(*)::int as count from registrations where status = 'active'",
  );
  const organizers = await db.query<{ count: number }>('select count(*)::int as count from organizers');
  const queued = await db.query<{ count: number }>(
    "select count(*)::int as count from email_jobs where status = 'pending'",
  );
  const settings = await readSettings(db);
  console.log(`[aagaaz] database      ${db.label}${db.durable ? '' : ' (non-durable)'}`);
  console.log(`[aagaaz] registrations ${registrations.rows[0]?.count ?? 0}`);
  console.log(`[aagaaz] organizers    ${organizers.rows[0]?.count ?? 0} accounts`);
  console.log(`[aagaaz] registration  ${settings.registrationOpen ? 'open' : 'paused'}`);
  const email = emailConfigStatus();
  console.log(
    `[aagaaz] email         ${isEmailConfigured() ? `configured (Resend, from ${email.sender})` : 'not configured — passes are still issued'}`,
  );
  if (email.configured && email.usingTestSender) {
    console.warn(
      '[aagaaz] EMAIL_FROM is still the Resend test sender (onboarding@resend.dev). ' +
        'It can only deliver to the Resend account owner. Verify a domain and use it as EMAIL_FROM.',
    );
  }
  if (!email.configured && (env.resendApiKey || env.emailFrom)) {
    console.warn(
      `[aagaaz] Email is partially configured. Missing or invalid: ${email.missing.join(', ') || 'unknown'}.`,
    );
  }
  if (email.configured && !email.webhookConfigured) {
    console.warn(
      '[aagaaz] RESEND_WEBHOOK_SECRET is not set. Provider acceptance is recorded, but delivery and bounce events are not.',
    );
  }
  console.log(`[aagaaz] email queue   ${queued.rows[0]?.count ?? 0} pending`);
  if (!env.publicBaseUrl) {
    console.warn(
      '[aagaaz] PUBLIC_BASE_URL is not set. QR codes and email links fall back to the request origin; ' +
        'set it before the event so passes are never printed with a local address.',
    );
  }
  if (db.driver === 'embedded') {
    console.warn(
      `[aagaaz] Using the embedded development database at ${env.pgliteDir}. ` +
        'Set DATABASE_URL for a durable Postgres/Supabase database before the event.',
    );
  }
}

async function main() {
  const db = getDb();
  const applied = await applyMigrations(db);
  if (applied.length > 0) console.log(`[aagaaz] migrations applied: ${applied.join(', ')}`);
  await ensureOrganizer(db);
  await startupReport(db);

  const worker = startEmailWorker();
  const hostname = process.env.HOST ?? (env.isProduction ? '0.0.0.0' : '127.0.0.1');
  const app = createApp();

  const server = serve({ fetch: app.fetch, port: env.port, hostname }, (info) => {
    console.log(`[aagaaz] listening on http://${hostname}:${info.port}`);
  });

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`[aagaaz] ${signal} received, closing.`);
    server.close();
    await worker.stop();
    await closeDb().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('[aagaaz] failed to start:', error instanceof Error ? error.message : error);
  process.exit(1);
});
