import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { EVENT, THEME_ORDER, THEMES } from '../../shared/event-config';
import type { PublicConfig, RecoveryResult, RegistrationResult } from '../../shared/types';
import { env } from '../env';
import { getDb } from '../db';
import { readTicket, registerStudent, requestRecovery } from '../repo';
import { isEmailConfigured } from '../lib/mail';
import { clientKey, rateLimit } from '../lib/rate-limit';
import { clientIp } from '../lib/http';
import { readSettings } from '../lib/settings';
import { normalizeEmail } from '../lib/normalize';
import { extractToken } from '../lib/tokens';
import { verifyWebhookSignature } from '../lib/mail';

export const publicRoutes = new Hono();

function fail(c: Context, status: number, code: string, message: string, field?: string) {
  return c.json({ error: { code, message, ...(field ? { field } : {}) } }, status as ContentfulStatusCode);
}

function baseUrl(c: Context): string {
  if (env.publicBaseUrl) return env.publicBaseUrl;
  const origin = c.req.header('origin');
  if (origin) return origin.replace(/\/$/, '');
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0].trim() ?? 'http';
  return `${proto}://${c.req.header('host') ?? 'localhost'}`;
}

function throttle(c: Context, scope: string, limit: number, windowMs: number) {
  const result = rateLimit(clientKey(clientIp(c), scope), limit, windowMs);
  if (!result.allowed) {
    return fail(
      c,
      429,
      'rate_limited',
      `Too many attempts. Please wait ${result.retryAfterSeconds} seconds and try again.`,
    );
  }
  return null;
}

/**
 * Public liveness. Deliberately shallow: no driver name, host, queue depth or
 * configuration detail leaks here. The organiser console has the full view.
 */
publicRoutes.get('/health', async (c) => {
  let database = 'ok';
  try {
    await getDb().query('select 1');
  } catch {
    database = 'unavailable';
  }
  return c.json(
    { ok: database === 'ok', checks: { database }, time: new Date().toISOString() },
    database === 'ok' ? 200 : 503,
  );
});

publicRoutes.get('/config', async (c) => {
  const db = getDb();
  const settings = await readSettings(db);
  const availability = {
    sakura: env.themesEnabled.includes('sakura'),
    midnight: env.themesEnabled.includes('midnight'),
  };
  const themes = THEME_ORDER.filter((id) => availability[id]).map((id) => ({
    id,
    index: THEMES[id].index,
    name: THEMES[id].name,
    place: THEMES[id].place,
    line: THEMES[id].line,
  }));
  const payload: PublicConfig = {
    event: {
      name: EVENT.name,
      tagline: EVENT.tagline,
      jp: EVENT.jp,
      romaji: EVENT.romaji,
      dateISO: EVENT.dateISO,
      dateLabel: EVENT.dateLabel,
      dateShort: EVENT.dateShort,
      time: EVENT.time,
      venue: {
        hall: EVENT.venue.hall,
        place: EVENT.venue.place,
        city: EVENT.venue.city,
        line: EVENT.venue.line,
      },
      dressCode: EVENT.dressCode.map((item) => ({ label: item.label, value: item.value })),
      hosts: EVENT.hosts,
      meaning: EVENT.meaning,
    },
    themes,
    themeAvailability: availability,
    registrationOpen: settings.registrationOpen,
    planningTarget: settings.planningTarget,
    email: { configured: isEmailConfigured() },
    database: { driver: db.driver, durable: db.durable },
  };
  c.header('Cache-Control', 'no-store');
  return c.json(payload);
});

const registerSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, 'Enter your full name.')
    .max(80, 'That name is too long.')
    .refine((value) => value.replace(/[^\p{L}\p{M}]/gu, '').length >= 2, 'Enter your full name.'),
  email: z
    .string()
    .trim()
    .min(5, 'Enter your email address.')
    .max(160, 'That email address is too long.')
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, 'That email address does not look right.'),
  theme: z.enum(['sakura', 'midnight'], { message: 'Choose a world.' }),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
});

publicRoutes.post('/register', async (c) => {
  const limited = throttle(c, 'register', env.registerRateLimit, 60_000);
  if (limited) return limited;

  const db = getDb();
  const settings = await readSettings(db);
  if (!settings.registrationOpen) {
    return fail(c, 403, 'registration_closed', 'Registration is paused by the organisers. Please try again shortly.');
  }

  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const headerKey = c.req.header('idempotency-key');
  const payload = {
    ...(body ?? {}),
    idempotencyKey:
      headerKey?.trim() ||
      (typeof body?.idempotencyKey === 'string' ? body.idempotencyKey : undefined),
  };
  const parsed = registerSchema.safeParse(payload);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(c, 422, 'invalid_input', issue?.message ?? 'Check your details.', issue?.path?.[0] as string);
  }

  if (!env.themesEnabled.includes(parsed.data.theme)) {
    return fail(c, 403, 'theme_unavailable', 'That world is not open for registration.', 'theme');
  }

  const issued = await registerStudent(db, {
    fullName: parsed.data.fullName,
    email: normalizeEmail(parsed.data.email),
    theme: parsed.data.theme,
    idempotencyKey:
      parsed.data.idempotencyKey ??
      `auto-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    userAgent: c.req.header('user-agent') ?? undefined,
  });

  const passUrl = issued.token ? `${baseUrl(c)}/t/${issued.token}` : null;
  const result: RegistrationResult = {
    ok: true,
    alreadyRegistered: issued.kind !== 'issued',
    ticket:
      issued.token && issued.code && passUrl
        ? { code: issued.code, token: issued.token, url: passUrl }
        : null,
    student: { name: issued.name, theme: issued.theme, registeredAt: issued.registeredAt },
    email: {
      status: issued.kind === 'duplicate' ? 'pending' : issued.queued ? 'pending' : 'disabled',
      configured: isEmailConfigured(),
      queued: issued.queued,
    },
    delivery: issued.token ? 'screen' : 'email',
    ...(issued.kind === 'duplicate'
      ? {
          message:
            'This name and email already have an AAGAAZ pass. We have queued the existing pass to that address — it will arrive shortly. Nothing has been issued twice.',
        }
      : {}),
  };
  c.header('Cache-Control', 'no-store');
  return c.json(result);
});

const recoverySchema = z.object({
  email: z
    .string()
    .trim()
    .min(5, 'Enter the email you registered with.')
    .max(160)
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, 'That email address does not look right.'),
});

/**
 * Recovery by email. The response is identical whether or not an address is
 * registered, and never contains a token, a name or a pass link.
 */
publicRoutes.post('/recovery', async (c) => {
  const limited = throttle(c, 'recovery', env.recoverRateLimit, 10 * 60_000);
  if (limited) return limited;

  const body = await c.req.json().catch(() => null);
  const parsed = recoverySchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 422, 'invalid_input', parsed.error.issues[0]?.message ?? 'Check the address.');
  }

  try {
    await requestRecovery(getDb(), parsed.data.email);
  } catch (error) {
    console.error('[aagaaz] recovery failed:', error instanceof Error ? error.message : error);
  }

  const result: RecoveryResult = {
    ok: true,
    message:
      'If that address has an AAGAAZ pass, a link to it is on the way. Check your inbox and spam folder in a few minutes.',
  };
  c.header('Cache-Control', 'no-store');
  return c.json(result);
});

publicRoutes.get('/t/:token', async (c) => {
  const limited = throttle(c, 'ticket-view', 120, 60_000);
  if (limited) return limited;
  const token = extractToken(c.req.param('token'));
  if (!token) return fail(c, 404, 'invalid_ticket', 'That pass does not exist.');
  const view = await readTicket(getDb(), token);
  if (!view) return fail(c, 404, 'invalid_ticket', 'That pass does not exist.');
  c.header('Cache-Control', 'no-store');
  return c.json(view);
});

/**
 * Resend delivery webhook (optional). Resend signs with Svix; without a
 * configured secret the endpoint refuses every request rather than accepting
 * unauthenticated status changes.
 */
publicRoutes.post('/email/webhook', async (c) => {
  if (!env.emailWebhookSecret) {
    return fail(c, 404, 'not_found', 'No such endpoint.');
  }
  const raw = await c.req.text();
  const valid = verifyWebhookSignature(
    {
      id: c.req.header('svix-id') ?? '',
      timestamp: c.req.header('svix-timestamp') ?? '',
      signature: c.req.header('svix-signature') ?? '',
    },
    raw,
    env.emailWebhookSecret,
  );
  if (!valid) return fail(c, 401, 'invalid_signature', 'Invalid webhook signature.');

  let payload: { type?: string; data?: { email_id?: string } } = {};
  try {
    payload = JSON.parse(raw);
  } catch {
    return fail(c, 400, 'invalid_payload', 'Invalid payload.');
  }
  const messageId = payload.data?.email_id;
  if (messageId) {
    if (payload.type === 'email.delivered') {
      await getDb().query(
        'update email_jobs set delivered_at = now(), updated_at = now() where provider_message_id = $1',
        [messageId],
      );
    } else if (payload.type === 'email.bounced' || payload.type === 'email.complained') {
      await getDb().query(
        `update email_jobs set bounced_at = now(), status = 'failed',
                last_error = $2, updated_at = now() where provider_message_id = $1`,
        [messageId, payload.type === 'email.bounced' ? 'Bounced at the recipient.' : 'Marked as spam.'],
      );
    }
  }
  return c.json({ ok: true });
});
