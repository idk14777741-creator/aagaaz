import 'dotenv/config';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  return /^(1|true|yes|on)$/i.test(value.trim());
}

function trimUrl(value: string | undefined): string {
  return (value ?? '').trim().replace(/\/+$/, '');
}

const isProduction = (process.env.NODE_ENV ?? 'development') === 'production';

/**
 * Ticket tokens are encrypted with a key derived from TICKET_SECRET.
 * In development a stable secret is kept on disk so restarts do not
 * invalidate existing passes. Production must supply its own secret.
 */
function resolveTicketSecret(): string {
  const provided = process.env.TICKET_SECRET?.trim();
  if (provided && provided.length >= 16) return provided;
  if (isProduction) {
    throw new Error(
      'TICKET_SECRET is required in production (32+ random bytes). ' +
        'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64url\'))"',
    );
  }
  const dir = path.join(process.cwd(), '.data');
  const file = path.join(dir, '.dev-ticket-secret');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing.length >= 16) return existing;
  } catch {
    /* first run */
  }
  const generated = createHash('sha256')
    .update(`dev-${Date.now()}-${Math.random()}`)
    .digest('base64url');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, generated, { mode: 0o600 });
  return generated;
}

const themes = (process.env.THEMES ?? 'sakura,midnight')
  .split(',')
  .map((t) => t.trim().toLowerCase())
  .filter((t): t is 'sakura' | 'midnight' => t === 'sakura' || t === 'midnight');

function numberFromEnv(value: string | undefined, fallback: number): number {
  const parsed = Number((value ?? '').trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * How many reverse proxies sit in front of the app. Zero means forwarded
 * headers are ignored entirely and the socket address is used. Set it to the
 * exact hop count of your platform (1 for a single nginx/Caddy/Cloudflare
 * proxy) — never trust an arbitrary X-Forwarded-For.
 */
function trustedProxyHops(): number {
  const raw = Number((process.env.TRUST_PROXY_HOPS ?? '0').trim());
  if (!Number.isFinite(raw) || raw < 0) return 0;
  return Math.min(10, Math.floor(raw));
}

/**
 * Postgres TLS. Remote connections validate the server certificate by
 * default. Supply DATABASE_SSL_CA (PEM contents or a path) for providers with
 * a private CA; never disable verification in production.
 */
function postgresSsl(): false | { rejectUnauthorized: true; ca?: string } {
  const mode = (process.env.DATABASE_SSL ?? '').trim().toLowerCase();
  if (mode === 'disable' || mode === 'false' || mode === 'off') return false;
  const caValue = (process.env.DATABASE_SSL_CA ?? '').trim();
  const ca = caValue
    ? fs.existsSync(caValue)
      ? fs.readFileSync(caValue, 'utf8')
      : caValue.replace(/\\n/g, '\n')
    : undefined;
  return ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true };
}

export const env = {
  isProduction,
  port: numberFromEnv(process.env.PORT, 3001),
  publicBaseUrl: trimUrl(process.env.PUBLIC_BASE_URL),
  databaseUrl: (process.env.DATABASE_URL ?? '').trim(),
  databaseSsl: postgresSsl(),
  /** Upper bound on pooled connections; keep well under the provider limit. */
  databasePoolMax: Math.min(20, numberFromEnv(process.env.DATABASE_POOL_MAX, 10)),
  /** Per-statement timeout. A slow query must never hold a request forever. */
  databaseStatementTimeoutMs: numberFromEnv(process.env.DATABASE_STATEMENT_TIMEOUT_MS, 8_000),
  pgliteDir: process.env.PGLITE_DIR?.trim() || path.join(process.cwd(), '.data', 'pglite'),
  allowEphemeralDb: bool(process.env.ALLOW_EPHEMERAL_DB, false),
  registrationOpen: bool(process.env.REGISTRATION_OPEN, true),
  themesEnabled: themes.length > 0 ? themes : (['sakura', 'midnight'] as const).slice(),
  resendApiKey: (process.env.RESEND_API_KEY ?? '').trim(),
  emailFrom: (process.env.EMAIL_FROM ?? '').trim() || 'AAGAAZ <onboarding@resend.dev>',
  emailReplyTo: (process.env.EMAIL_REPLY_TO ?? '').trim(),
  emailWebhookSecret: (process.env.RESEND_WEBHOOK_SECRET ?? '').trim(),
  organizerEmail: (process.env.ORGANIZER_EMAIL ?? '').trim().toLowerCase(),
  organizerPassword: process.env.ORGANIZER_PASSWORD ?? '',
  organizerRole: (process.env.ORGANIZER_ROLE ?? 'owner').trim() === 'staff' ? 'staff' : 'owner',
  migrationsDir:
    process.env.MIGRATIONS_DIR?.trim() || path.join(process.cwd(), 'db', 'migrations'),
  ticketSecret: resolveTicketSecret(),
  sessionCookie: 'aagaaz_session',
  sessionHours: Math.min(72, numberFromEnv(process.env.SESSION_HOURS, 12)),
  trustProxyHops: trustedProxyHops(),
  /** Registration burst protection: generous, because a college NAT shares one IP. */
  registerRateLimit: numberFromEnv(process.env.REGISTER_RATE_LIMIT, 120),
  recoverRateLimit: numberFromEnv(process.env.RECOVER_RATE_LIMIT, 6),
  emailWorkerEnabled: bool(process.env.EMAIL_WORKER, true),
};
