import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { stream } from 'hono/streaming';
import { z } from 'zod';
import type {
  AdminOverview,
  AttendeePage,
  AttendeeQuery,
  CheckInResult,
  EmailStatus,
  OrganizerAccount,
  ThemeId,
  VerifyResult,
} from '../../shared/types';
import { getDb } from '../db';
import { env } from '../env';
import {
  adminOverview,
  adminStats,
  attendeeById,
  checkInByToken,
  forEachAttendee,
  listAttendees,
  resolveTicketToken,
  setTicketRevoked,
  ticketTokenForRegistration,
  verifyTicket,
  voidCheckIn,
} from '../repo';
import {
  type AdminEnv,
  authenticate,
  createSession,
  destroySession,
  isSameOrigin,
  requireOrganizer,
  requireOwner,
  currentOrganizer,
  revokeOrganizerSessions,
} from '../lib/auth';
import { clientKey, rateLimit } from '../lib/rate-limit';
import { clientIp } from '../lib/http';
import { toCsv } from '../lib/csv';
import { emailConfigStatus, isEmailConfigured, sendTestEmail } from '../lib/mail';
import { hashPassword } from '../lib/password';
import { getWorkerState, processQueueOnce, queueHealth, resetAllFailedJobs, resetJobForResend } from '../lib/queue';
import { readSettings, writeSetting } from '../lib/settings';
import { listAudit, logActivity } from '../lib/activity';

export const adminRoutes = new Hono<AdminEnv>();

function fail(c: Context, status: number, code: string, message: string) {
  return c.json({ error: { code, message } }, status as ContentfulStatusCode);
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.trim()) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toISOString();
  }
  return '';
}

adminRoutes.post('/login', async (c) => {
  if (!isSameOrigin(c)) return fail(c, 403, 'origin_rejected', 'Request rejected.');

  const body = await c.req.json().catch(() => null);
  const schema = z.object({
    email: z.string().trim().email('Enter the organiser email.').max(160),
    password: z.string().min(1, 'Enter the password.').max(200),
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 422, 'invalid_input', parsed.error.issues[0]?.message ?? 'Check your details.');
  }

  const limit = rateLimit(clientKey(clientIp(c), 'login'), 8, 10 * 60_000);
  if (!limit.allowed) {
    return fail(c, 429, 'rate_limited', `Too many sign-in attempts. Try again in ${limit.retryAfterSeconds}s.`);
  }

  const organizer = await authenticate(parsed.data.email, parsed.data.password);
  if (!organizer) {
    await logActivity(getDb(), {
      kind: 'security.login_failed',
      message: 'Failed organiser sign-in attempt.',
      metadata: { email: parsed.data.email.slice(0, 80) },
    });
    return fail(c, 401, 'invalid_credentials', 'That email and password do not match an organiser account.');
  }
  await createSession(c, organizer);
  await logActivity(getDb(), {
    kind: 'security.login',
    actorEmail: organizer.email,
    actorRole: organizer.role,
    message: `${organizer.email} signed in to the organiser console.`,
  });
  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true, organizer: { id: organizer.id, email: organizer.email, role: organizer.role } });
});

adminRoutes.get('/me', async (c) => {
  const organizer = await currentOrganizer(c);
  if (!organizer) return fail(c, 401, 'unauthorized', 'Not signed in.');
  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true, organizer, emailConfigured: isEmailConfigured() });
});

adminRoutes.post('/logout', async (c) => {
  if (!isSameOrigin(c)) return fail(c, 403, 'origin_rejected', 'Request rejected.');
  await destroySession(c);
  return c.json({ ok: true });
});

// Origin is checked before authentication so a cross-site write is rejected
// as a forgery, never reported as a missing session.
adminRoutes.use('*', async (c, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method) && !isSameOrigin(c)) {
    return fail(c, 403, 'origin_rejected', 'Request rejected.');
  }
  await next();
});
adminRoutes.use('*', requireOrganizer);

adminRoutes.get('/config', async (c) => {
  const db = getDb();
  const settings = await readSettings(db);
  return c.json({
    ok: true,
    emailConfigured: isEmailConfigured(),
    email: emailConfigStatus(),
    registrationOpen: settings.registrationOpen,
    planningTarget: settings.planningTarget,
    themesEnabled: env.themesEnabled,
    database: { driver: db.driver, durable: db.durable, label: db.label },
    queue: await queueHealth(db),
    worker: getWorkerState(),
    publicUrlConfigured: Boolean(env.publicBaseUrl),
  });
});

/* ── Organiser accounts (owner only) ─────────────────────────── */

const MIN_PASSWORD_LENGTH = 12;

interface OrganizerListRow {
  id: string;
  email: string;
  role: 'owner' | 'staff';
  is_active: boolean;
  created_at: string;
  last_login_at: string | null;
  password_updated_at: string | null;
}

function mapOrganizer(row: OrganizerListRow): OrganizerAccount {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    isActive: row.is_active,
    createdAt: toIso(row.created_at),
    lastLoginAt: row.last_login_at ? toIso(row.last_login_at) : null,
    passwordUpdatedAt: row.password_updated_at ? toIso(row.password_updated_at) : null,
  };
}

const ORGANIZER_SELECT = `select id, email, role, is_active, created_at, last_login_at, password_updated_at
  from organizers`;

adminRoutes.get('/organizers', requireOwner, async (c) => {
  const { rows } = await getDb().query<OrganizerListRow>(`${ORGANIZER_SELECT} order by created_at asc`);
  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true, organizers: rows.map(mapOrganizer) });
});

adminRoutes.post('/organizers', requireOwner, async (c) => {
  const actor = c.get('organizer');
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      email: z.string().trim().email('Enter a valid email address.').max(160),
      role: z.enum(['owner', 'staff']),
      password: z
        .string()
        .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`)
        .max(200),
    })
    .safeParse(body);
  if (!parsed.success) {
    return fail(c, 422, 'invalid_input', parsed.error.issues[0]?.message ?? 'Check the account details.');
  }
  const email = parsed.data.email.toLowerCase();
  const db = getDb();
  const existing = await db.query<{ id: string }>('select id from organizers where email = $1', [email]);
  if (existing.rows[0]) {
    return fail(c, 409, 'email_taken', 'An organiser with that email already exists.');
  }
  const hash = await hashPassword(parsed.data.password);
  const { rows } = await db.query<OrganizerListRow>(
    `insert into organizers (email, password_hash, role, is_active, password_updated_at)
     values ($1, $2, $3, true, now())
     returning id, email, role, is_active, created_at, last_login_at, password_updated_at`,
    [email, hash, parsed.data.role],
  );
  await logActivity(db, {
    kind: 'organizer.created',
    actorEmail: actor.email,
    actorRole: actor.role,
    message: `Organiser account ${email} created with the ${parsed.data.role} role.`,
  });
  return c.json({ ok: true, organizer: mapOrganizer(rows[0]) }, 201);
});

adminRoutes.post('/organizers/:id/active', requireOwner, async (c) => {
  const actor = c.get('organizer');
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ active: z.boolean() }).safeParse(body);
  if (!parsed.success) return fail(c, 422, 'invalid_input', 'Provide active: true or false.');

  const db = getDb();
  const target = (
    await db.query<OrganizerListRow>(`${ORGANIZER_SELECT} where id = $1`, [c.req.param('id')])
  ).rows[0];
  if (!target) return fail(c, 404, 'not_found', 'No such organiser.');

  if (!parsed.data.active) {
    if (target.id === actor.id) {
      return fail(c, 422, 'cannot_deactivate_self', 'You cannot deactivate your own account.');
    }
    if (target.role === 'owner') {
      const owners = await db.query<{ count: number }>(
        "select count(*)::int as count from organizers where role = 'owner' and is_active = true",
      );
      if ((owners.rows[0]?.count ?? 0) <= 1) {
        return fail(c, 409, 'last_owner', 'The event needs at least one active owner.');
      }
    }
  }

  await db.query('update organizers set is_active = $2, updated_at = now() where id = $1', [
    target.id,
    parsed.data.active,
  ]);
  if (!parsed.data.active) await revokeOrganizerSessions(target.id);

  await logActivity(db, {
    kind: parsed.data.active ? 'organizer.reactivated' : 'organizer.deactivated',
    actorEmail: actor.email,
    actorRole: actor.role,
    message: parsed.data.active
      ? `Organiser ${target.email} reactivated; all previous sessions were revoked.`
      : `Organiser ${target.email} deactivated; all sessions were revoked.`,
  });

  return c.json({
    ok: true,
    organizer: { ...mapOrganizer(target), isActive: parsed.data.active },
  });
});

adminRoutes.post('/organizers/:id/password', requireOwner, async (c) => {
  const actor = c.get('organizer');
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      password: z
        .string()
        .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`)
        .max(200),
    })
    .safeParse(body);
  if (!parsed.success) {
    return fail(c, 422, 'invalid_input', parsed.error.issues[0]?.message ?? 'Check the password.');
  }
  const db = getDb();
  const target = (
    await db.query<OrganizerListRow>(`${ORGANIZER_SELECT} where id = $1`, [c.req.param('id')])
  ).rows[0];
  if (!target) return fail(c, 404, 'not_found', 'No such organiser.');

  const hash = await hashPassword(parsed.data.password);
  await db.query(
    `update organizers set password_hash = $2, password_updated_at = now(), updated_at = now()
      where id = $1`,
    [target.id, hash],
  );
  // A password reset ends every session for that account, including the
  // owner's own session when they reset their own password.
  await revokeOrganizerSessions(target.id);
  const signedOut = target.id === actor.id;
  if (signedOut) await destroySession(c);

  await logActivity(db, {
    kind: 'organizer.password_reset',
    actorEmail: actor.email,
    actorRole: actor.role,
    message: `Password reset for ${target.email}; all sessions revoked.`,
  });
  return c.json({ ok: true, signedOut });
});

/** Owner-only: send one test message and report the real provider result. */
adminRoutes.post('/email/test', requireOwner, async (c) => {
  const actor = c.get('organizer');
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({ to: z.string().trim().email('Enter the address to test.').max(160) })
    .safeParse(body);
  if (!parsed.success) {
    return fail(c, 422, 'invalid_input', parsed.error.issues[0]?.message ?? 'Check the address.');
  }
  if (!isEmailConfigured()) {
    return fail(
      c,
      409,
      'email_not_configured',
      'Email is not configured. Set RESEND_API_KEY and EMAIL_FROM, then restart.',
    );
  }

  const limit = rateLimit(clientKey(clientIp(c), 'email-test'), 5, 10 * 60_000);
  if (!limit.allowed) {
    return fail(c, 429, 'rate_limited', `Too many test messages. Try again in ${limit.retryAfterSeconds}s.`);
  }

  const result = await sendTestEmail(parsed.data.to);
  const db = getDb();
  if (result.status === 'sent') {
    await logActivity(db, {
      kind: 'email.test_accepted',
      actorEmail: actor.email,
      actorRole: actor.role,
      message: `Test email accepted by the provider for ${parsed.data.to}.`,
      metadata: { providerMessageId: result.id },
    });
    return c.json({
      ok: true,
      accepted: true,
      providerMessageId: result.id,
      note: 'The provider accepted the message. Delivery is confirmed only by a webhook event.',
    });
  }

  const error =
    result.status === 'failed' ? result.error : 'Email provider is not configured.';
  await logActivity(db, {
    kind: 'email.test_failed',
    actorEmail: actor.email,
    actorRole: actor.role,
    message: `Test email to ${parsed.data.to} was rejected by the provider.`,
    metadata: { error: error.slice(0, 300) },
  });
  return c.json(
    {
      ok: false,
      accepted: false,
      providerError: error,
      error: {
        code: 'email_test_failed',
        message: `The provider rejected the test message: ${error}`,
      },
    },
    502,
  );
});

adminRoutes.get('/stats', async (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json(await adminStats(getDb()));
});

adminRoutes.get('/overview', async (c) => {
  const overview: AdminOverview = await adminOverview(getDb());
  c.header('Cache-Control', 'no-store');
  return c.json(overview);
});

adminRoutes.get('/activity', async (c) => {
  const limit = Number(c.req.query('limit') ?? 40);
  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true, entries: await listAudit(getDb(), { limit: Number.isFinite(limit) ? limit : 40 }) });
});

/** Manual pause/resume — an operational switch, never a capacity number. */
adminRoutes.post('/registration', async (c) => {
  const organizer = c.get('organizer');
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ open: z.boolean() }).safeParse(body);
  if (!parsed.success) return fail(c, 422, 'invalid_input', 'Provide open: true or false.');
  await writeSetting(getDb(), 'registration_open', parsed.data.open);
  await logActivity(getDb(), {
    kind: 'settings.registration',
    actorEmail: organizer.email,
    actorRole: organizer.role,
    message: parsed.data.open ? 'Registration resumed.' : 'Registration paused.',
  });
  return c.json({ ok: true, registrationOpen: parsed.data.open });
});

adminRoutes.post('/settings/planning-target', requireOwner, async (c) => {
  const organizer = c.get('organizer');
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ target: z.number().int().min(1).max(100_000) }).safeParse(body);
  if (!parsed.success) return fail(c, 422, 'invalid_input', 'Enter a planning target of at least 1.');
  await writeSetting(getDb(), 'planning_target', parsed.data.target);
  await logActivity(getDb(), {
    kind: 'settings.planning_target',
    actorEmail: organizer.email,
    actorRole: organizer.role,
    message: `Planning target set to ${parsed.data.target}. This does not limit registration.`,
  });
  return c.json({ ok: true, planningTarget: parsed.data.target });
});

function parseAttendeeQuery(c: Context): AttendeeQuery {
  const theme = c.req.query('theme');
  const status = c.req.query('status');
  const email = c.req.query('email');
  const sort = c.req.query('sort');
  const page = Number(c.req.query('page') ?? 1);
  const pageSize = Number(c.req.query('pageSize') ?? 25);
  const statuses = ['all', 'pending', 'checked_in', 'revoked', 'cancelled'] as const;
  return {
    q: c.req.query('q') ?? '',
    theme: theme === 'sakura' || theme === 'midnight' ? (theme as ThemeId) : 'all',
    status: statuses.includes(status as never) ? (status as AttendeeQuery['status']) : 'all',
    email: (email as EmailStatus | 'all') ?? 'all',
    sort: (['name', 'registered_desc', 'registered_asc', 'checked_desc', 'theme'] as const).includes(
      sort as never,
    )
      ? (sort as AttendeeQuery['sort'])
      : 'registered_desc',
    page: Number.isFinite(page) ? page : 1,
    pageSize: Number.isFinite(pageSize) ? pageSize : 25,
  };
}

adminRoutes.get('/attendees', async (c) => {
  const page: AttendeePage = await listAttendees(getDb(), parseAttendeeQuery(c));
  c.header('Cache-Control', 'no-store');
  return c.json(page);
});

adminRoutes.get('/attendees/:id', async (c) => {
  const attendee = await attendeeById(getDb(), c.req.param('id'));
  if (!attendee) return fail(c, 404, 'not_found', 'No such registration.');
  return c.json({ ok: true, attendee });
});

adminRoutes.post('/attendees/:id/checkin', async (c) => {
  const organizer = c.get('organizer');
  const attendee = await attendeeById(getDb(), c.req.param('id'));
  if (!attendee) return fail(c, 404, 'not_found', 'No such registration.');
  if (attendee.ticketStatus === 'void') {
    const revoked: CheckInResult = {
      outcome: 'revoked',
      state: 'revoked',
      attendee,
      checkedInAt: null,
      checkedInBy: null,
      message: 'This pass has been revoked by the organisers.',
    };
    return c.json(revoked);
  }
  const token = await ticketTokenForRegistration(getDb(), attendee.id);
  if (!token) return fail(c, 404, 'no_ticket', 'This registration has no ticket.');
  const result = await checkInByToken(getDb(), token, organizer, 'manual');
  return c.json(result);
});

adminRoutes.post('/attendees/:id/checkin/correct', async (c) => {
  const organizer = c.get('organizer');
  const body = await c.req.json().catch(() => ({}));
  const parsed = z
    .object({ reason: z.string().trim().min(3).max(300).default('Corrected by organiser') })
    .safeParse(body);
  if (!parsed.success) return fail(c, 422, 'invalid_input', 'Give a short reason for the correction.');
  const changed = await voidCheckIn(getDb(), c.req.param('id'), organizer, parsed.data.reason);
  if (!changed) return fail(c, 409, 'not_checked_in', 'That attendee has no active check-in to correct.');
  return c.json({ ok: true, attendee: await attendeeById(getDb(), c.req.param('id')) });
});

adminRoutes.post('/attendees/:id/ticket', async (c) => {
  const organizer = c.get('organizer');
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({ revoke: z.boolean(), reason: z.string().trim().max(300).default('') })
    .safeParse(body);
  if (!parsed.success) return fail(c, 422, 'invalid_input', 'Provide revoke: true or false.');
  if (parsed.data.revoke && parsed.data.reason.length < 3) {
    return fail(c, 422, 'invalid_input', 'Give a short reason for revoking the ticket.');
  }
  const attendee = await setTicketRevoked(
    getDb(),
    c.req.param('id'),
    parsed.data.revoke,
    organizer,
    parsed.data.reason || 'No reason given',
  );
  if (!attendee) return fail(c, 409, 'no_change', 'That ticket is already in the requested state.');
  return c.json({ ok: true, attendee });
});

const codeSchema = z.object({ code: z.string().trim().min(4).max(500) });

adminRoutes.post('/tickets/verify', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = codeSchema.safeParse(body);
  if (!parsed.success) return fail(c, 422, 'invalid_input', 'Provide a ticket code or scan a QR.');
  const token = await resolveTicketToken(getDb(), parsed.data.code);
  if (!token) {
    const result: VerifyResult = {
      state: 'invalid',
      attendee: null,
      checkedInAt: null,
      checkedInBy: null,
      message: 'That is not an AAGAAZ pass.',
    };
    return c.json(result);
  }
  return c.json(await verifyTicket(getDb(), token));
});

adminRoutes.post('/tickets/checkin', async (c) => {
  const organizer = c.get('organizer');
  const body = await c.req.json().catch(() => null);
  const parsed = codeSchema.safeParse(body);
  if (!parsed.success) return fail(c, 422, 'invalid_input', 'Provide a ticket code or scan a QR.');
  const token = await resolveTicketToken(getDb(), parsed.data.code);
  if (!token) {
    const result: CheckInResult = {
      outcome: 'invalid',
      state: 'invalid',
      attendee: null,
      checkedInAt: null,
      checkedInBy: null,
      message: 'That is not an AAGAAZ pass.',
    };
    return c.json(result);
  }
  return c.json(await checkInByToken(getDb(), token, organizer, 'scan'));
});

/**
 * Full-dataset CSV export. Rows are read in batches and written to the
 * response incrementally, so the export is not limited by a page size and the
 * server does not hold the whole set in memory.
 */
adminRoutes.get('/export.csv', async (c) => {
  const query = { ...parseAttendeeQuery(c), page: 1, pageSize: 500 };
  const stamp = new Date().toISOString().slice(0, 10);
  c.header('Content-Type', 'text/csv; charset=utf-8');
  c.header('Content-Disposition', `attachment; filename="aagaaz-attendees-${stamp}.csv"`);
  c.header('Cache-Control', 'no-store');

  return stream(c, async (out) => {
    await out.write('\uFEFF');
    await out.write(
      toCsv([
        [
          'Name',
          'Email',
          'World',
          'Registered At',
          'Pass Code',
          'Ticket Status',
          'Check-in At',
          'Check-in Method',
          'Email Status',
          'Email Error',
        ],
      ]) + '\r\n',
    );
    let buffer: (string | number | null)[][] = [];
    await forEachAttendee(getDb(), query, 500, async (row) => {
      buffer.push([
        row.name,
        row.email,
        row.theme === 'sakura' ? 'Sakura / Kyoto' : 'Midnight Run / Tokyo',
        toIso(row.registeredAt),
        row.ticketCode,
        row.ticketStatus,
        toIso(row.checkedInAt),
        row.checkInMethod ?? '',
        row.emailStatus,
        row.emailError ?? '',
      ]);
      if (buffer.length >= 200) {
        const chunk = buffer;
        buffer = [];
        await out.write(toCsv(chunk) + '\r\n');
      }
    });
    if (buffer.length > 0) await out.write(toCsv(buffer) + '\r\n');
  });
});

/**
 * Queue the invitation for one registration (or every unsent one). The ticket
 * is untouched: a resend can never mint a second pass.
 */
adminRoutes.post('/email/retry', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const single = typeof body?.registrationId === 'string' ? body.registrationId : null;
  const db = getDb();

  if (!isEmailConfigured()) {
    return fail(
      c,
      409,
      'email_not_configured',
      'Email is not configured on this deployment. Set RESEND_API_KEY and EMAIL_FROM first.',
    );
  }

  let queued = 0;
  if (single) {
    const attendee = await attendeeById(db, single);
    if (!attendee) return fail(c, 404, 'not_found', 'No such registration.');
    const ok = await resetJobForResend(db, single);
    if (ok) queued = 1;
  } else {
    queued = await resetAllFailedJobs(db);
  }

  // Process one small batch inline so the operator sees movement immediately;
  // the worker keeps going in the background for anything left over.
  const processed = await processQueueOnce(db, 'admin-retry').catch(() => null);
  return c.json({
    ok: true,
    queued,
    processed: processed ? { sent: processed.sent, retried: processed.retried, failed: processed.failed } : null,
    queue: await queueHealth(db),
  });
});

adminRoutes.get('/email/queue', async (c) => {
  return c.json({ ok: true, queue: await queueHealth(getDb()), worker: getWorkerState() });
});

/** Operational health for the console (never public). */
adminRoutes.get('/health', async (c) => {
  const db = getDb();
  let database = 'ok';
  try {
    await db.query('select 1');
  } catch {
    database = 'unavailable';
  }
  const queue = await queueHealth(db);
  return c.json({
    ok: database === 'ok',
    checks: {
      database,
      emailConfigured: isEmailConfigured(),
      publicUrlConfigured: Boolean(env.publicBaseUrl),
      ticketSecretConfigured: Boolean(env.ticketSecret),
      queue,
      worker: getWorkerState(),
    },
    time: new Date().toISOString(),
  });
});
