import type { Db, Queryable } from './db';
import { isUniqueViolation } from './db';
import type {
  AdminOverview,
  AdminStats,
  Attendee,
  AttendeePage,
  AttendeeQuery,
  CheckInResult,
  EmailStatus,
  TicketState,
  TicketView,
  TimelinePoint,
  VerifyResult,
} from '../shared/types';
import type { ThemeId } from '../shared/event-config';
import { EVENT, THEMES } from '../shared/event-config';
import { createHash } from 'node:crypto';
import {
  createTicketCode,
  createToken,
  decryptToken,
  encryptToken,
  extractToken,
  hashToken,
} from './lib/tokens';
import { normalizeEmail, normalizeName, normalizeNameKey, toDisplayName } from './lib/normalize';
import { logActivity, listActivity } from './lib/activity';
import { enqueueInvitation, queueHealth, getWorkerState } from './lib/queue';
import { readSettings } from './lib/settings';
import { emailConfigStatus, isEmailConfigured } from './lib/mail';
import { env } from './env';

type Theme = ThemeId;

export class AppError extends Error {
  status: number;
  code: string;
  field?: string;
  constructor(status: number, code: string, message: string, field?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

/* ── Tickets ────────────────────────────────────────────────── */

interface TicketRow {
  ticket_id: string;
  ticket_code: string;
  ticket_status: 'issued' | 'void';
  revoked_at: string | null;
  issued: string;
  registration_id: string;
  registered_at: string;
  selected_theme: Theme;
  full_name: string;
  checked_in_at: string | null;
}

const TICKET_SELECT = `
  select t.id as ticket_id,
         t.ticket_code,
         t.status as ticket_status,
         t.revoked_at,
         t.created_at as issued,
         r.id as registration_id,
         r.registered_at,
         r.selected_theme,
         r.full_name,
         a.checked_in_at
  from tickets t
  join registrations r on r.id = t.registration_id
  left join attendance a on a.ticket_id = t.id and a.voided_at is null
`;

export function toTicketView(row: TicketRow): TicketView {
  const state: TicketState =
    row.ticket_status === 'void' ? 'revoked' : row.checked_in_at ? 'checked_in' : 'valid';
  return {
    ok: true,
    state,
    code: row.ticket_code,
    name: toDisplayName(row.full_name),
    theme: row.selected_theme,
    registeredAt: row.registered_at,
    checkedInAt: row.checked_in_at,
    // The organiser's address is never part of a public ticket response.
    checkedInBy: row.checked_in_at ? 'Organiser' : null,
    issued: row.issued,
    revokedAt: row.revoked_at,
  };
}

export async function findTicketByToken(db: Queryable, token: string): Promise<TicketRow | null> {
  const { rows } = await db.query<TicketRow>(`${TICKET_SELECT} where t.token_hash = $1`, [
    hashToken(token),
  ]);
  return rows[0] ?? null;
}

export async function readTicket(db: Queryable, token: string): Promise<TicketView | null> {
  const row = await findTicketByToken(db, token);
  return row ? toTicketView(row) : null;
}

/* ── Registration ───────────────────────────────────────────── */

export interface RegisterInput {
  fullName: string;
  email: string;
  theme: ThemeId;
  idempotencyKey: string;
  userAgent?: string;
}

export interface RegisterOutcome {
  kind: 'issued' | 'replay' | 'duplicate';
  registrationId: string;
  token?: string;
  code?: string;
  name: string;
  theme: Theme;
  registeredAt: string;
  email: string;
  queued: boolean;
}

function fingerprint(input: RegisterInput): string {
  return createHash('sha256')
    .update(`${normalizeNameKey(input.fullName)}|${normalizeEmail(input.email)}|${input.theme}`)
    .digest('hex');
}

async function loadExisting(
  db: Queryable,
  where: { id?: string; email?: string; nameKey?: string },
): Promise<RegisterOutcome | null> {
  const params: unknown[] = [];
  let clause = '';
  if (where.id) {
    params.push(where.id);
    clause = 'r.id = $1';
  } else {
    params.push(where.email, where.nameKey);
    clause = "r.email_normalized = $1 and r.name_normalized = $2 and r.status = 'active'";
  }
  const { rows } = await db.query<{
    id: string;
    full_name: string;
    email: string;
    selected_theme: Theme;
    registered_at: string;
    token_enc: string | null;
    ticket_code: string | null;
    email_status: EmailStatus;
  }>(
    `select r.id, r.full_name, r.email, r.selected_theme, r.registered_at,
            t.token_enc, t.ticket_code, r.email_status
       from registrations r
       left join tickets t on t.registration_id = r.id
      where ${clause}
      limit 1`,
    params,
  );
  const row = rows[0];
  if (!row) return null;
  return {
    kind: 'replay',
    registrationId: row.id,
    token: row.token_enc ? decryptToken(row.token_enc) : undefined,
    code: row.ticket_code ?? undefined,
    name: toDisplayName(row.full_name),
    theme: row.selected_theme,
    registeredAt: row.registered_at,
    email: row.email,
    queued: row.email_status === 'pending' || row.email_status === 'sent',
  };
}

/**
 * The only path that creates a registration.
 *
 * A ticket is written in the same transaction as the registration, so a
 * committed registration always has exactly one ticket. The idempotency key
 * replays the ticket the creating browser already saw; the same person at the
 * same address submitting again without that key gets the pass by email
 * instead of a second ticket.
 */
export async function registerStudent(db: Db, input: RegisterInput): Promise<RegisterOutcome> {
  const fullName = toDisplayName(input.fullName);
  const email = normalizeEmail(input.email);
  const nameKey = normalizeNameKey(input.fullName);
  const print = fingerprint(input);

  const replay = await db.query<{ registration_id: string; fingerprint: string }>(
    'select registration_id, fingerprint from registration_requests where idempotency_key = $1',
    [input.idempotencyKey],
  );
  const existingRequest = replay.rows[0];
  if (existingRequest) {
    if (existingRequest.fingerprint !== print) {
      throw new AppError(
        409,
        'idempotency_conflict',
        'This request key was already used for different details. Reload the page and try again.',
      );
    }
    const found = await loadExisting(db, { id: existingRequest.registration_id });
    if (found) return found;
  }

  const duplicate = await loadExisting(db, { email, nameKey });
  if (duplicate) {
    await enqueueInvitation(db, {
      registrationId: duplicate.registrationId,
      email,
      reason: 'duplicate_registration',
    });
    await logActivity(db, {
      kind: 'registration.duplicate',
      registrationId: duplicate.registrationId,
      message: `Repeated registration attempt for an existing pass; invitation re-queued to ${email}.`,
    });
    return { ...duplicate, kind: 'duplicate', token: undefined, code: undefined, queued: true };
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await db.transaction(async (tx) => {
        const registration = await tx.query<{ id: string; registered_at: string }>(
          `insert into registrations (full_name, name_normalized, email, email_normalized, selected_theme, user_agent, email_status)
           values ($1, $2, $3, $4, $5, $6, $7)
           returning id, registered_at`,
          [
            normalizeName(input.fullName),
            nameKey,
            email,
            email,
            input.theme,
            input.userAgent?.slice(0, 180) ?? null,
            isEmailConfigured() ? 'pending' : 'disabled',
          ],
        );
        const registrationId = registration.rows[0].id;
        const token = createToken();
        const code = createTicketCode();
        await tx.query(
          `insert into tickets (registration_id, ticket_code, token_hash, token_enc)
           values ($1, $2, $3, $4)`,
          [registrationId, code, hashToken(token), encryptToken(token)],
        );
        await tx.query(
          'insert into registration_requests (idempotency_key, registration_id, fingerprint) values ($1, $2, $3)',
          [input.idempotencyKey, registrationId, print],
        );
        await enqueueInvitation(tx, { registrationId, email, reason: 'registration' });
        await logActivity(tx, {
          kind: 'registration.created',
          registrationId,
          message: `${fullName} registered for ${THEMES[input.theme].name}.`,
          metadata: { theme: input.theme },
        });
        return {
          kind: 'issued' as const,
          registrationId,
          token,
          code,
          name: fullName,
          theme: input.theme,
          registeredAt: registration.rows[0].registered_at,
          email,
          queued: isEmailConfigured(),
        };
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Lost a race: a concurrent request created this registration. Replay the
      // idempotent request if it is ours, otherwise treat it as a duplicate.
      const request = await db.query<{ registration_id: string }>(
        'select registration_id from registration_requests where idempotency_key = $1',
        [input.idempotencyKey],
      );
      if (request.rows[0]) {
        const found = await loadExisting(db, { id: request.rows[0].registration_id });
        if (found) return found;
      }
      const found = await loadExisting(db, { email, nameKey });
      if (found) {
        await enqueueInvitation(db, {
          registrationId: found.registrationId,
          email,
          reason: 'duplicate_registration',
        });
        return { ...found, kind: 'duplicate', token: undefined, code: undefined, queued: true };
      }
      if (attempt === 2) break;
    }
  }
  throw new AppError(
    503,
    'registration_busy',
    'The gate is busy right now. Your details were not saved — please try again.',
  );
}

/**
 * Recovery never reveals whether an address exists and never returns a token:
 * it simply queues the existing pass to the address on the registration.
 */
export async function requestRecovery(db: Queryable, rawEmail: string): Promise<void> {
  const email = normalizeEmail(rawEmail);
  const { rows } = await db.query<{ id: string }>(
    "select id from registrations where email_normalized = $1 and status = 'active'",
    [email],
  );
  for (const row of rows) {
    await enqueueInvitation(db, { registrationId: row.id, email, reason: 'recovery' });
    await logActivity(db, {
      kind: 'recovery.requested',
      registrationId: row.id,
      message: 'Invitation re-queued on request.',
    });
  }
}

/* ── Attendees ──────────────────────────────────────────────── */

interface AttendeeRow {
  id: string;
  full_name: string;
  email: string;
  selected_theme: Theme;
  registered_at: string;
  status: 'active' | 'cancelled';
  email_status: EmailStatus;
  email_error: string | null;
  ticket_id: string | null;
  ticket_code: string | null;
  ticket_status: 'issued' | 'void' | null;
  ticket_revoked_at: string | null;
  checked_in_at: string | null;
  checked_in_by: string | null;
  check_in_method: 'scan' | 'manual' | null;
}

const ATTENDEE_SELECT = `
  select r.id,
         r.full_name,
         r.email,
         r.selected_theme,
         r.registered_at,
         r.status,
         r.email_status,
         coalesce(r.email_error, j.last_error) as email_error,
         t.id as ticket_id,
         t.ticket_code,
         t.status as ticket_status,
         t.revoked_at as ticket_revoked_at,
         a.checked_in_at,
         o.email as checked_in_by,
         a.method as check_in_method
  from registrations r
  left join tickets t on t.registration_id = r.id
  left join attendance a on a.ticket_id = t.id and a.voided_at is null
  left join organizers o on o.id = a.checked_in_by
  left join email_jobs j on j.registration_id = r.id
`;

function mapAttendee(row: AttendeeRow): Attendee {
  return {
    id: row.id,
    name: toDisplayName(row.full_name),
    email: row.email,
    theme: row.selected_theme,
    registeredAt: row.registered_at,
    status: row.status,
    emailStatus: row.email_status,
    emailError: row.email_error,
    ticketId: row.ticket_id,
    ticketCode: row.ticket_code ?? '—',
    ticketStatus: row.ticket_status ?? 'issued',
    ticketRevokedAt: row.ticket_revoked_at,
    checkedInAt: row.checked_in_at,
    checkedInBy: row.checked_in_by,
    checkInMethod: row.check_in_method,
  };
}

const SORTS: Record<string, string> = {
  name: 'lower(r.full_name) asc',
  registered_desc: 'r.registered_at desc',
  registered_asc: 'r.registered_at asc',
  checked_desc: 'a.checked_in_at desc nulls last, r.registered_at desc',
  theme: 'r.selected_theme asc, lower(r.full_name) asc',
};

function buildAttendeeWhere(query: AttendeeQuery): { clause: string; params: unknown[] } {
  const where: string[] = [];
  const params: unknown[] = [];

  if (query.q && query.q.trim()) {
    params.push(`%${query.q.trim().toLowerCase()}%`);
    where.push(
      `(lower(r.full_name) like $${params.length} or lower(r.email) like $${params.length} or lower(coalesce(t.ticket_code, '')) like $${params.length})`,
    );
  }
  if (query.theme && query.theme !== 'all') {
    params.push(query.theme);
    where.push(`r.selected_theme = $${params.length}`);
  }
  if (query.status === 'pending') where.push('a.checked_in_at is null');
  if (query.status === 'checked_in') where.push('a.checked_in_at is not null');
  if (query.status === 'revoked') where.push("t.status = 'void'");
  if (query.status === 'cancelled') where.push("r.status = 'cancelled'");
  if (query.status === 'all' || !query.status) where.push("r.status <> 'cancelled'");
  if (query.email && query.email !== 'all') {
    params.push(query.email);
    where.push(`r.email_status = $${params.length}`);
  }

  return { clause: where.length ? `where ${where.join(' and ')}` : '', params };
}

export async function listAttendees(db: Queryable, query: AttendeeQuery): Promise<AttendeePage> {
  const { clause, params } = buildAttendeeWhere(query);
  const order = SORTS[query.sort ?? 'registered_desc'] ?? SORTS.registered_desc;
  const pageSize = Math.min(100, Math.max(1, Math.floor(query.pageSize ?? 25)));
  const page = Math.max(1, Math.floor(query.page ?? 1));
  const offset = (page - 1) * pageSize;

  const rows = await db.query<AttendeeRow>(
    `${ATTENDEE_SELECT} ${clause} order by ${order} limit $${params.length + 1} offset $${params.length + 2}`,
    [...params, pageSize, offset],
  );
  const count = await db.query<{ count: number }>(
    `select count(*)::int as count
       from registrations r
       left join tickets t on t.registration_id = r.id
       left join attendance a on a.ticket_id = t.id and a.voided_at is null
       ${clause}`,
    params,
  );
  const total = count.rows[0]?.count ?? 0;
  return {
    total,
    page,
    pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize)),
    rows: rows.rows.map(mapAttendee),
  };
}

/** Batched read for a streaming CSV export of the entire filtered set. */
export async function forEachAttendee(
  db: Queryable,
  query: AttendeeQuery,
  batchSize: number,
  visit: (row: Attendee) => void | Promise<void>,
): Promise<number> {
  const { clause, params } = buildAttendeeWhere(query);
  const order = SORTS[query.sort ?? 'registered_asc'] ?? SORTS.registered_asc;
  const size = Math.min(500, Math.max(25, batchSize));
  let offset = 0;
  let seen = 0;
  for (;;) {
    const { rows } = await db.query<AttendeeRow>(
      `${ATTENDEE_SELECT} ${clause} order by ${order}, r.id limit $${params.length + 1} offset $${params.length + 2}`,
      [...params, size, offset],
    );
    if (rows.length === 0) break;
    for (const row of rows) await visit(mapAttendee(row));
    seen += rows.length;
    offset += rows.length;
    if (rows.length < size) break;
  }
  return seen;
}

export async function attendeeById(db: Queryable, id: string): Promise<Attendee | null> {
  const { rows } = await db.query<AttendeeRow>(`${ATTENDEE_SELECT} where r.id = $1`, [id]);
  return rows[0] ? mapAttendee(rows[0]) : null;
}

export async function attendeeByTicket(db: Queryable, token: string): Promise<Attendee | null> {
  const row = await findTicketByToken(db, token);
  if (!row) return null;
  return attendeeById(db, row.registration_id);
}

export async function ticketTokenForRegistration(
  db: Queryable,
  registrationId: string,
): Promise<string | null> {
  const { rows } = await db.query<{ token_enc: string }>(
    'select token_enc from tickets where registration_id = $1',
    [registrationId],
  );
  return rows[0] ? decryptToken(rows[0].token_enc) : null;
}

/**
 * Accepts a QR payload, a pass link, a raw token or the printed code.
 */
export async function resolveTicketToken(db: Queryable, input: string): Promise<string | null> {
  const token = extractToken(input);
  if (token) return token;
  const code = input.trim().toUpperCase();
  if (!/^AAG-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) return null;
  const { rows } = await db.query<{ token_enc: string }>(
    'select token_enc from tickets where ticket_code = $1',
    [code],
  );
  return rows[0] ? decryptToken(rows[0].token_enc) : null;
}

/* ── Check-in ───────────────────────────────────────────────── */

function invalidResult(message: string): CheckInResult {
  return {
    outcome: 'invalid',
    state: 'invalid',
    attendee: null,
    checkedInAt: null,
    checkedInBy: null,
    message,
  };
}

/**
 * Atomic check-in across every device.
 *
 * The ticket row is locked, then the attendance insert is protected by the
 * partial unique index (`ticket_id where voided_at is null`). Two scanners on
 * different phones can never both record an entry: the loser's insert affects
 * zero rows and is reported as a duplicate, with the original timestamp.
 */
export async function checkInByToken(
  db: Db,
  token: string,
  organizer: { id: string; email: string; role: 'owner' | 'staff' },
  method: 'scan' | 'manual',
): Promise<CheckInResult> {
  const hash = hashToken(token);

  return db.transaction(async (tx) => {
    const { rows } = await tx.query<TicketRow>(
      `${TICKET_SELECT} where t.token_hash = $1 for update of t`,
      [hash],
    );
    const row = rows[0];
    if (!row) return invalidResult('This code is not a valid AAGAAZ pass.');
    if (row.ticket_status === 'void') {
      return {
        outcome: 'revoked',
        state: 'revoked',
        attendee: await attendeeById(tx, row.registration_id),
        checkedInAt: null,
        checkedInBy: null,
        message: 'This pass has been revoked by the organisers.',
      };
    }

    const inserted = await tx.query<{ id: string }>(
      `insert into attendance (ticket_id, checked_in_by, method)
       select id, $2, $3 from tickets where id = $1 and status = 'issued'
       on conflict (ticket_id) where voided_at is null do nothing
       returning id`,
      [row.ticket_id, organizer.id, method],
    );
    const isNew = inserted.rows.length > 0;
    const current = await tx.query<{ checked_in_at: string }>(
      'select checked_in_at from attendance where ticket_id = $1 and voided_at is null',
      [row.ticket_id],
    );
    const attendee = await attendeeById(tx, row.registration_id);

    if (isNew) {
      await logActivity(tx, {
        kind: method === 'manual' ? 'checkin.manual' : 'checkin.scan',
        registrationId: row.registration_id,
        actorEmail: organizer.email,
        actorRole: organizer.role,
        message: `${row.full_name} checked in at the gate.`,
        metadata: { method },
      });
    }

    return {
      outcome: isNew ? 'new' : 'duplicate',
      state: 'checked_in',
      attendee,
      checkedInAt: current.rows[0]?.checked_in_at ?? row.checked_in_at,
      checkedInBy: 'Organiser',
      message: isNew ? 'Entry recorded.' : 'This pass has already been used at the gate.',
    };
  });
}

export async function verifyTicket(
  db: Queryable,
  token: string,
): Promise<VerifyResult> {
  const view = await readTicket(db, token);
  if (!view) {
    return {
      state: 'invalid',
      attendee: null,
      checkedInAt: null,
      checkedInBy: null,
      message: 'No pass matches this code.',
    };
  }
  const attendee = await attendeeByTicket(db, token);
  return {
    state: view.state,
    attendee,
    checkedInAt: view.checkedInAt,
    checkedInBy: view.checkedInBy,
    message:
      view.state === 'revoked'
        ? 'This pass has been revoked by the organisers.'
        : view.state === 'checked_in'
          ? 'This pass has already been used at the gate.'
          : 'Valid pass. Ready to check in.',
  };
}

/** Undo an accidental check-in. History is kept: the entry is voided. */
export async function voidCheckIn(
  db: Db,
  registrationId: string,
  organizer: { id: string; email: string; role: 'owner' | 'staff' },
  reason: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<{ id: string; checked_in_at: string }>(
      `update attendance a
          set voided_at = now(), voided_by = $2, void_reason = $3
         from tickets t
        where a.ticket_id = t.id
          and t.registration_id = $1
          and a.voided_at is null
        returning a.id, a.checked_in_at`,
      [registrationId, organizer.id, reason.slice(0, 300)],
    );
    if (rows.length === 0) return false;
    await logActivity(tx, {
      kind: 'checkin.corrected',
      registrationId,
      actorEmail: organizer.email,
      actorRole: organizer.role,
      message: 'Check-in corrected by an organiser.',
      metadata: { reason: reason.slice(0, 300), originalEntry: rows[0].checked_in_at },
    });
    return true;
  });
}

/* ── Ticket management ──────────────────────────────────────── */

export async function setTicketRevoked(
  db: Db,
  registrationId: string,
  revoke: boolean,
  organizer: { id: string; email: string; role: 'owner' | 'staff' },
  reason: string,
): Promise<Attendee | null> {
  return db.transaction(async (tx) => {
    const updated = await tx.query<{ id: string; ticket_code: string }>(
      revoke
        ? `update tickets
              set status = 'void', revoked_at = now(), revoked_by = $2, revoke_reason = $3
            where registration_id = $1 and status = 'issued'
            returning id, ticket_code`
        : `update tickets
              set status = 'issued', revoked_at = null, revoked_by = null, revoke_reason = null
            where registration_id = $1 and status = 'void'
            returning id, ticket_code`,
      revoke
        ? [registrationId, organizer.id, reason.slice(0, 300)]
        : [registrationId],
    );
    if (updated.rows.length === 0) return null;
    await logActivity(tx, {
      kind: revoke ? 'ticket.revoked' : 'ticket.restored',
      registrationId,
      actorEmail: organizer.email,
      actorRole: organizer.role,
      message: revoke
        ? `Ticket ${updated.rows[0].ticket_code} revoked.`
        : `Ticket ${updated.rows[0].ticket_code} restored.`,
      metadata: { reason: reason.slice(0, 300) },
    });
    return attendeeById(tx, registrationId);
  });
}

/* ── Dashboard ──────────────────────────────────────────────── */

export async function adminStats(db: Queryable): Promise<AdminStats> {
  const [registrations, checked, themes, emails, revoked, cancelled, settings] =
    await Promise.all([
      db.query<{ count: number }>(
        "select count(*)::int as count from registrations where status = 'active'",
      ),
      db.query<{ count: number }>(
        `select count(*)::int as count
           from attendance a join tickets t on t.id = a.ticket_id
          where a.voided_at is null and t.status = 'issued'`,
      ),
      db.query<{ selected_theme: Theme; count: number }>(
        "select selected_theme, count(*)::int as count from registrations where status = 'active' group by 1",
      ),
      db.query<{ email_status: EmailStatus; count: number }>(
        "select email_status, count(*)::int as count from registrations where status = 'active' group by 1",
      ),
      db.query<{ count: number }>(
        "select count(*)::int as count from tickets where status = 'void'",
      ),
      db.query<{ count: number }>(
        "select count(*)::int as count from registrations where status = 'cancelled'",
      ),
      readSettings(db),
    ]);

  const total = registrations.rows[0]?.count ?? 0;
  const checkedIn = checked.rows[0]?.count ?? 0;
  const byTheme: Record<string, number> = { sakura: 0, midnight: 0 };
  for (const row of themes.rows) byTheme[row.selected_theme] = row.count;
  const email = { pending: 0, sent: 0, failed: 0, disabled: 0 } as Record<EmailStatus, number>;
  for (const row of emails.rows) email[row.email_status] = row.count;

  return {
    registrations: total,
    checkedIn,
    pending: Math.max(0, total - checkedIn),
    attendanceRate: total > 0 ? Math.round((checkedIn / total) * 1000) / 10 : 0,
    byTheme,
    email,
    revoked: revoked.rows[0]?.count ?? 0,
    cancellation: cancelled.rows[0]?.count ?? 0,
    registrationOpen: settings.registrationOpen,
    planningTarget: settings.planningTarget,
    generatedAt: new Date().toISOString(),
  };
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export async function hourlyTimeline(db: Queryable, hours = 24): Promise<TimelinePoint[]> {
  const span = Math.min(168, Math.max(1, Math.floor(hours)));
  const [registrations, checkIns] = await Promise.all([
    db.query<{ bucket: unknown; count: number }>(
      `select date_trunc('hour', registered_at) as bucket, count(*)::int as count
         from registrations
        where status = 'active' and registered_at > now() - ($1::int * interval '1 hour')
        group by 1`,
      [span],
    ),
    db.query<{ bucket: unknown; count: number }>(
      `select date_trunc('hour', checked_in_at) as bucket, count(*)::int as count
         from attendance
        where voided_at is null and checked_in_at > now() - ($1::int * interval '1 hour')
        group by 1`,
      [span],
    ),
  ]);

  const key = (value: unknown) => iso(value).slice(0, 13);
  const regMap = new Map(registrations.rows.map((row) => [key(row.bucket), row.count]));
  const checkMap = new Map(checkIns.rows.map((row) => [key(row.bucket), row.count]));

  const now = new Date();
  now.setUTCMinutes(0, 0, 0);
  const points: TimelinePoint[] = [];
  for (let index = span - 1; index >= 0; index -= 1) {
    const at = new Date(now.getTime() - index * 60 * 60 * 1000);
    const bucket = at.toISOString().slice(0, 13);
    points.push({
      at: at.toISOString(),
      registrations: regMap.get(bucket) ?? 0,
      checkIns: checkMap.get(bucket) ?? 0,
    });
  }
  return points;
}

export async function adminOverview(db: Db): Promise<AdminOverview> {
  const [counts, timeline, queue, registrations, checkIns, activity] = await Promise.all([
    adminStats(db),
    hourlyTimeline(db, 24),
    queueHealth(db),
    db.query<{
      id: string;
      full_name: string;
      selected_theme: Theme;
      registered_at: string;
      email_status: EmailStatus;
    }>(
      `select id, full_name, selected_theme, registered_at, email_status
         from registrations where status = 'active'
        order by registered_at desc limit 8`,
    ),
    db.query<{
      id: string;
      full_name: string;
      selected_theme: Theme;
      checked_in_at: string;
      method: string;
    }>(
      `select r.id, r.full_name, r.selected_theme, a.checked_in_at, a.method
         from attendance a
         join tickets t on t.id = a.ticket_id
         join registrations r on r.id = t.registration_id
        where a.voided_at is null
        order by a.checked_in_at desc limit 8`,
    ),
    listActivity(db, 30),
  ]);

  const settings = await readSettings(db);
  const email = emailConfigStatus();
  return {
    event: {
      name: EVENT.name,
      tagline: EVENT.tagline,
      dateISO: EVENT.dateISO,
      dateLabel: EVENT.dateLabel,
      venue: {
        hall: EVENT.venue.hall,
        place: EVENT.venue.place,
        city: EVENT.venue.city,
      },
      dressCode: EVENT.dressCode.map((item) => ({ label: item.label, value: item.value })),
      hosts: EVENT.hosts,
    },
    counts: { ...counts, registrationOpen: settings.registrationOpen },
    timeline,
    emailQueue: queue,
    recentRegistrations: registrations.rows.map((row) => ({
      id: row.id,
      name: toDisplayName(row.full_name),
      theme: row.selected_theme,
      registeredAt: iso(row.registered_at),
      emailStatus: row.email_status,
    })),
    recentCheckIns: checkIns.rows.map((row) => ({
      id: row.id,
      name: toDisplayName(row.full_name),
      theme: row.selected_theme,
      checkedInAt: iso(row.checked_in_at),
      method: row.method,
    })),
    activity,
    system: {
      database: { driver: db.driver, durable: db.durable, label: db.label },
      emailConfigured: isEmailConfigured(),
      emailSender: email.sender,
      emailUsingTestSender: email.usingTestSender,
      emailWebhookConfigured: email.webhookConfigured,
      publicUrlConfigured: Boolean(env.publicBaseUrl),
      ticketSecretConfigured: Boolean(env.ticketSecret),
      registrationOpen: settings.registrationOpen,
      worker: getWorkerState(),
    },
    generatedAt: new Date().toISOString(),
  };
}
