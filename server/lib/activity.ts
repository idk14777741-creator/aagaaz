import type { Queryable } from '../db';
import type { ActivityEntry, AuditEntry } from '../../shared/types';

/**
 * The activity feed and the administrative audit log are the same append-only
 * table: every row is a real event with a timestamp and, when an organiser did
 * it, the exact account. Nothing here is fabricated for display.
 */

export interface LogInput {
  kind: string;
  message: string;
  registrationId?: string | null;
  actorEmail?: string | null;
  actorRole?: string | null;
  metadata?: Record<string, unknown> | null;
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export async function logActivity(db: Queryable, input: LogInput): Promise<void> {
  try {
    await db.query(
      `insert into activity_log (kind, registration_id, actor_email, actor_role, message, metadata)
       values ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        input.kind,
        input.registrationId ?? null,
        input.actorEmail ?? null,
        input.actorRole ?? null,
        input.message.slice(0, 400),
        input.metadata ? JSON.stringify(input.metadata) : null,
      ],
    );
  } catch (error) {
    // Logging must never break the operation it describes.
    console.error('[aagaaz] activity log failed:', error instanceof Error ? error.message : error);
  }
}

export async function listActivity(db: Queryable, limit = 40): Promise<ActivityEntry[]> {
  const { rows } = await db.query<{
    id: string;
    kind: string;
    message: string;
    actor_email: string | null;
    created_at: unknown;
  }>(
    `select id::text, kind, message, actor_email, created_at
       from activity_log order by created_at desc, id desc limit $1`,
    [Math.min(200, Math.max(1, limit))],
  );
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    message: row.message,
    actor: row.actor_email,
    createdAt: iso(row.created_at),
  }));
}

export async function listAudit(
  db: Queryable,
  options: { limit?: number; offset?: number } = {},
): Promise<AuditEntry[]> {
  const limit = Math.min(200, Math.max(1, options.limit ?? 50));
  const offset = Math.max(0, options.offset ?? 0);
  const { rows } = await db.query<{
    id: string;
    kind: string;
    message: string;
    actor_email: string | null;
    actor_role: string | null;
    registration_id: string | null;
    metadata: Record<string, unknown> | null;
    created_at: unknown;
  }>(
    `select id::text, kind, message, actor_email, actor_role, registration_id::text, metadata, created_at
       from activity_log order by created_at desc, id desc limit $1 offset $2`,
    [limit, offset],
  );
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    message: row.message,
    actor: row.actor_email,
    actorRole: row.actor_role,
    registrationId: row.registration_id,
    metadata: row.metadata,
    createdAt: iso(row.created_at),
  }));
}
