import type { Queryable, Db } from '../db';
import type { EmailQueueHealth, EmailJobStatus } from '../../shared/types';
import { env } from '../env';
import { logActivity } from './activity';
import { isEmailConfigured, sendRegistrationEmail } from './mail';
import { decryptToken } from './tokens';

/**
 * Durable email queue.
 *
 * Registration writes the job in the same transaction as the ticket, so a
 * committed registration always has a job and a job always has exactly one
 * ticket. Workers claim rows with `for update skip locked`, which means two
 * processes can never send the same job at once — even during a burst.
 */

const STALE_AFTER_MINUTES = 5;

export interface WorkerState {
  running: boolean;
  lastRunAt: string | null;
  lastError: string | null;
}

const state: WorkerState = { running: false, lastRunAt: null, lastError: null };

export function getWorkerState(): WorkerState {
  return { ...state };
}

/**
 * Queue (or re-queue) the invitation for a registration. Idempotent: the
 * unique registration_id means a resend reuses the same job row and can never
 * mint a second ticket.
 */
export async function enqueueInvitation(
  db: Queryable,
  input: { registrationId: string; email: string; reason?: string },
): Promise<void> {
  await db.query(
    `insert into email_jobs (registration_id, recipient, status, next_attempt_at, last_reason, last_error)
     values ($1, $2, $3, now(), $4, $5)
     on conflict (registration_id) do update
       set recipient = excluded.recipient,
           status = case when email_jobs.status = 'sent' then 'sent' else 'pending' end,
           attempts = case when email_jobs.status = 'sent' then email_jobs.attempts else 0 end,
           next_attempt_at = case when email_jobs.status = 'sent' then email_jobs.next_attempt_at else now() end,
           last_reason = excluded.last_reason,
           last_error = case when email_jobs.status = 'sent' then email_jobs.last_error else null end,
           locked_at = null,
           completed_at = case when email_jobs.status = 'sent' then email_jobs.completed_at else null end,
           updated_at = now()`,
    [
      input.registrationId,
      input.email.toLowerCase(),
      'pending',
      input.reason ?? 'registration',
      isEmailConfigured() ? null : 'Email provider is not configured yet.',
    ],
  );
}

/** Force a resend. Never touches the ticket. */
export async function resetJobForResend(db: Queryable, registrationId: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `update email_jobs
        set status = 'pending', attempts = 0, next_attempt_at = now(), last_error = null,
            locked_at = null, locked_by = null, completed_at = null,
            last_reason = 'resend', updated_at = now()
      where registration_id = $1 and status <> 'processing'`,
    [registrationId],
  );
  return rowCount > 0;
}

export async function resetAllFailedJobs(db: Queryable): Promise<number> {
  const { rowCount } = await db.query(
    `update email_jobs
        set status = 'pending', attempts = 0, next_attempt_at = now(), last_error = null,
            locked_at = null, locked_by = null, completed_at = null,
            last_reason = 'retry_all', updated_at = now()
      where status in ('failed', 'pending')`,
  );
  return rowCount;
}

export async function queueHealth(db: Queryable): Promise<EmailQueueHealth> {
  const { rows } = await db.query<{ status: EmailJobStatus; count: number }>(
    'select status, count(*)::int as count from email_jobs group by status',
  );
  const counts: Record<EmailJobStatus, number> = {
    pending: 0,
    processing: 0,
    sent: 0,
    failed: 0,
  };
  for (const row of rows) counts[row.status] = row.count;
  const extra = await db.query<{ retrying: number; delivered: number; oldest: string | null }>(
    `select count(*) filter (where status = 'pending' and attempts > 0)::int as retrying,
            count(*) filter (where delivered_at is not null)::int as delivered,
            min(created_at) filter (where status in ('pending', 'processing')) as oldest
       from email_jobs`,
  );
  const retrying = extra.rows[0]?.retrying ?? 0;
  const originalPending = counts.pending;
  // "Pending" is split into never-attempted and retrying so the console can
  // show the five real states: queued, sending, accepted, retrying, failed.
  const neverAttempted = Math.max(0, originalPending - retrying);
  return {
    ...counts,
    pending: neverAttempted,
    retrying,
    delivered: extra.rows[0]?.delivered ?? 0,
    retryable: counts.failed + originalPending,
    oldestPendingAt: extra.rows[0]?.oldest ?? null,
  };
}

interface ClaimedJob {
  id: string;
  registration_id: string;
  recipient: string;
  attempts: number;
  max_attempts: number;
  last_reason: string | null;
}

/**
 * One worker pass. Exported so the automated tests can drive the queue
 * deterministically instead of waiting for a timer.
 */
export async function processQueueOnce(db: Db, workerId = 'worker'): Promise<{
  claimed: number;
  sent: number;
  failed: number;
  retried: number;
}> {
  // Recover jobs whose worker died mid-send.
  await db.query(
    `update email_jobs
        set status = 'pending', locked_at = null, locked_by = null,
            last_error = 'Recovered after an interrupted worker.',
            next_attempt_at = now(), updated_at = now()
      where status = 'processing'
        and locked_at < now() - ($1::int * interval '1 minute')`,
    [STALE_AFTER_MINUTES],
  );

  const { rows: claimed } = await db.query<ClaimedJob>(
    `with due as (
       select id from email_jobs
        where status = 'pending' and next_attempt_at <= now()
        order by next_attempt_at asc
        limit 8
        for update skip locked
     )
     update email_jobs j
        set status = 'processing', locked_at = now(), locked_by = $1,
            attempts = j.attempts + 1, updated_at = now()
       from due
      where j.id = due.id
      returning j.id, j.registration_id, j.recipient, j.attempts, j.max_attempts, j.last_reason`,
    [workerId],
  );

  let sent = 0;
  let failed = 0;
  let retried = 0;

  for (const job of claimed) {
    const context = await db.query<{
      full_name: string;
      selected_theme: 'sakura' | 'midnight';
      token_enc: string;
      ticket_code: string;
    }>(
      `select r.full_name, r.selected_theme, t.token_enc, t.ticket_code
         from registrations r join tickets t on t.registration_id = r.id
        where r.id = $1`,
      [job.registration_id],
    );
    const row = context.rows[0];

    if (!row) {
      await db.query(
        `update email_jobs set status = 'failed', last_error = 'Registration or ticket missing.',
                completed_at = now(), updated_at = now() where id = $1`,
        [job.id],
      );
      failed += 1;
      continue;
    }

    if (!env.publicBaseUrl) {
      await db.query(
        `update email_jobs set status = 'pending', locked_at = null, next_attempt_at = now() + interval '10 minutes',
                last_error = 'PUBLIC_BASE_URL is not configured; the pass link cannot be built.',
                updated_at = now() where id = $1`,
        [job.id],
      );
      retried += 1;
      state.lastError = 'PUBLIC_BASE_URL is not configured.';
      continue;
    }

    const token = decryptToken(row.token_enc);
    const outcome = await sendRegistrationEmail({
      name: row.full_name,
      email: job.recipient,
      theme: row.selected_theme,
      ticketCode: row.ticket_code,
      passUrl: `${env.publicBaseUrl}/t/${token}`,
    });

    if (outcome.status === 'sent') {
      sent += 1;
      await db.query(
        `update email_jobs set status = 'sent', provider_message_id = $2, last_error = null,
                completed_at = now(), locked_at = null, updated_at = now() where id = $1`,
        [job.id, outcome.id],
      );
      await db.query(
        `update registrations set email_status = 'sent', email_sent_at = now(), email_error = null
          where id = $1`,
        [job.registration_id],
      );
      await logActivity(db, {
        kind: 'email.sent',
        registrationId: job.registration_id,
        message: `Invitation accepted by the provider for ${job.recipient}.`,
        metadata: { providerMessageId: outcome.id, reason: job.last_reason },
      });
      continue;
    }

    if (outcome.status === 'disabled') {
      await db.query(
        `update email_jobs set status = 'pending', locked_at = null, next_attempt_at = now() + interval '30 minutes',
                last_error = 'Email provider is not configured.', updated_at = now() where id = $1`,
        [job.id],
      );
      await db.query(
        `update registrations set email_status = 'disabled', email_error = 'Email provider is not configured.'
          where id = $1`,
        [job.registration_id],
      );
      retried += 1;
      continue;
    }

    const exhausted = job.attempts >= job.max_attempts;
    if (exhausted) {
      failed += 1;
      await db.query(
        `update email_jobs set status = 'failed', last_error = $2, locked_at = null,
                completed_at = now(), updated_at = now() where id = $1`,
        [job.id, outcome.error.slice(0, 500)],
      );
      await db.query(
        `update registrations set email_status = 'failed', email_error = $2 where id = $1`,
        [job.registration_id, outcome.error.slice(0, 500)],
      );
      await logActivity(db, {
        kind: 'email.failed',
        registrationId: job.registration_id,
        message: `Invitation delivery failed permanently after ${job.attempts} attempts.`,
        metadata: { error: outcome.error.slice(0, 300) },
      });
    } else {
      retried += 1;
      await db.query(
        `update email_jobs
            set status = 'pending', locked_at = null, last_error = $2,
                next_attempt_at = now() + (power(2, $3::int) * interval '1 minute'),
                updated_at = now()
          where id = $1`,
        [job.id, outcome.error.slice(0, 500), job.attempts],
      );
      await db.query(
        `update registrations set email_status = 'pending', email_error = $2 where id = $1`,
        [job.registration_id, outcome.error.slice(0, 500)],
      );
    }
  }

  return { claimed: claimed.length, sent, failed, retried };
}

/**
 * Background worker. It is deliberately a plain timer over the database — no
 * Redis, no extra service to operate — because the queue is small and the
 * database already has the durability and locking we need.
 */
export function startEmailWorker(): { stop: () => Promise<void> } {
  if (!env.emailWorkerEnabled) {
    return { stop: async () => undefined };
  }
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  let inFlight: Promise<void> | null = null;
  let db: Db | null = null;

  const run = async () => {
    if (stopped) return;
    try {
      const { getDb } = await import('../db');
      db = db ?? getDb();
      const outcome = await processQueueOnce(db, `worker-${process.pid}`);
      state.lastRunAt = new Date().toISOString();
      if (outcome.claimed > 0) {
        console.log(
          `[aagaaz] email queue: ${outcome.sent} sent, ${outcome.retried} retrying, ${outcome.failed} failed`,
        );
      }
      if (outcome.claimed > 0) state.lastError = null;
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error);
      console.error('[aagaaz] email worker error:', state.lastError);
    }
  };

  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      inFlight = run().finally(() => {
        inFlight = null;
        schedule();
      });
    }, 3_000);
    timer.unref?.();
  };

  state.running = true;
  void run();
  schedule();

  return {
    stop: async () => {
      stopped = true;
      state.running = false;
      if (timer) clearTimeout(timer);
      if (inFlight) await inFlight.catch(() => undefined);
    },
  };
}
