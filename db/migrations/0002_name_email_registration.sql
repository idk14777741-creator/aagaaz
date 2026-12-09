-- ═══════════════════════════════════════════════════════════════════
-- AAGAAZ — registration without a roster, plus the durable email queue
--
-- Forward-only and data-preserving. Legacy registrations keep their
-- student_id and are back-filled with the name/email the roster held, so
-- every existing ticket survives. The roster table itself stays in place
-- (read-only legacy data) but nothing in the registration path reads it.
-- ═══════════════════════════════════════════════════════════════════

-- ── Registrations: identity now lives on the registration ──────────
alter table registrations add column if not exists full_name text;
alter table registrations add column if not exists name_normalized text;
alter table registrations add column if not exists email text;
alter table registrations add column if not exists email_normalized text;
alter table registrations add column if not exists status text not null default 'active';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'registrations_status_check'
  ) then
    alter table registrations
      add constraint registrations_status_check check (status in ('active', 'cancelled'));
  end if;
end
$$;

-- A registration no longer requires a roster row.
alter table registrations alter column student_id drop not null;

-- Back-fill legacy rows from the roster they were verified against.
update registrations r
   set full_name = coalesce(r.full_name, s.full_name),
       name_normalized = coalesce(r.name_normalized, lower(regexp_replace(btrim(s.full_name), '\s+', ' ', 'g'))),
       email = coalesce(r.email, s.email),
       email_normalized = coalesce(r.email_normalized, lower(btrim(s.email)))
  from student_roster s
 where s.id = r.student_id
   and (r.full_name is null or r.email is null or r.email_normalized is null or r.name_normalized is null);

-- Duplicate policy, explicit and reversible: an email address may carry more
-- than one pass (e.g. a shared family inbox), but the same person — the same
-- normalised name at the same address — holds exactly one active pass. This
-- index is the concurrency guard for simultaneous duplicate submissions.
create unique index if not exists registrations_identity_active_idx
  on registrations (email_normalized, name_normalized)
  where email_normalized is not null and name_normalized is not null and status = 'active';

create index if not exists registrations_name_lower_idx
  on registrations (lower(full_name));
create index if not exists registrations_email_idx
  on registrations (email_normalized);
create index if not exists registrations_created_idx
  on registrations (registered_at desc);

-- ── Tickets: revocation ────────────────────────────────────────────
alter table tickets add column if not exists revoked_at timestamptz;
alter table tickets add column if not exists revoked_by uuid references organizers (id) on delete set null;
alter table tickets add column if not exists revoke_reason text;

-- ── Attendance: corrections without losing history ─────────────────
alter table attendance add column if not exists voided_at timestamptz;
alter table attendance add column if not exists voided_by uuid references organizers (id) on delete set null;
alter table attendance add column if not exists void_reason text;

-- The original inline unique constraint becomes a partial index so a
-- corrected (voided) entry no longer blocks a legitimate re-check-in.
alter table attendance drop constraint if exists attendance_ticket_id_key;
create unique index if not exists attendance_active_ticket_idx
  on attendance (ticket_id)
  where voided_at is null;

-- ── Request idempotency ────────────────────────────────────────────
create table if not exists registration_requests (
  idempotency_key text primary key,
  registration_id uuid not null references registrations (id) on delete cascade,
  fingerprint text not null,
  created_at timestamptz not null default now()
);

-- ── Durable email queue ────────────────────────────────────────────
create table if not exists email_jobs (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null unique references registrations (id) on delete cascade,
  recipient text not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'sent', 'failed')),
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  provider_message_id text,
  delivered_at timestamptz,
  bounced_at timestamptz,
  last_reason text not null default 'registration',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists email_jobs_due_idx on email_jobs (status, next_attempt_at);
create index if not exists email_jobs_status_idx on email_jobs (status);

-- ── Runtime settings (pause/resume, planning target) ───────────────
create table if not exists app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- ── Administrative audit log / activity feed ───────────────────────
create table if not exists activity_log (
  id bigserial primary key,
  kind text not null,
  registration_id uuid references registrations (id) on delete set null,
  actor_email text,
  actor_role text,
  message text not null,
  metadata jsonb,
  created_at timestamptz not null default now()
);

create index if not exists activity_log_created_idx on activity_log (created_at desc);
