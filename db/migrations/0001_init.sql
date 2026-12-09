-- ═══════════════════════════════════════════════════════════════════
-- AAGAAZ — initial schema (PostgreSQL 14+ / Supabase)
-- Applied automatically by the app (see server/migrate.ts) and safe to
-- run by hand in the Supabase SQL editor.
-- ═══════════════════════════════════════════════════════════════════

create table if not exists student_roster (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  roll_number text not null unique,
  email text not null unique,
  program text,
  imported_at timestamptz not null default now(),
  constraint roster_roll_normalized check (roll_number = lower(btrim(roll_number))),
  constraint roster_email_normalized check (email = lower(btrim(email))),
  constraint roster_name_present check (length(btrim(full_name)) > 0)
);

create table if not exists registrations (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null unique references student_roster (id) on delete restrict,
  selected_theme text not null check (selected_theme in ('sakura', 'midnight')),
  registered_at timestamptz not null default now(),
  email_status text not null default 'pending'
    check (email_status in ('pending', 'sent', 'failed', 'disabled')),
  email_sent_at timestamptz,
  email_error text,
  user_agent text
);

create table if not exists tickets (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null unique references registrations (id) on delete cascade,
  ticket_code text not null unique,
  token_hash text not null unique,
  token_enc text not null,
  status text not null default 'issued' check (status in ('issued', 'void')),
  created_at timestamptz not null default now()
);

create table if not exists organizers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  role text not null default 'staff' check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

-- Attendance is created through this table and never updated: a unique
-- ticket_id makes simultaneous scans resolve to exactly one entry.
create table if not exists attendance (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null unique references tickets (id) on delete cascade,
  checked_in_at timestamptz not null default now(),
  checked_in_by uuid references organizers (id) on delete set null,
  method text not null default 'scan' check (method in ('scan', 'manual'))
);

create table if not exists organizer_sessions (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null references organizers (id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  user_agent text
);

create index if not exists registrations_registered_at_idx on registrations (registered_at desc);
create index if not exists registrations_theme_idx on registrations (selected_theme);
create index if not exists registrations_email_status_idx on registrations (email_status);
create index if not exists attendance_checked_in_at_idx on attendance (checked_in_at desc);
create index if not exists organizer_sessions_expires_idx on organizer_sessions (expires_at);
create index if not exists student_roster_name_idx on student_roster (lower(full_name));

-- ── Access control ────────────────────────────────────────────────
-- The browser never talks to the database: every read and write goes
-- through the API, which connects with the database owner role. RLS is
-- enabled with zero policies so that the Supabase anon / authenticated
-- keys (and any leaked publishable key) can read nothing at all.
alter table student_roster enable row level security;
alter table registrations enable row level security;
alter table tickets enable row level security;
alter table attendance enable row level security;
alter table organizers enable row level security;
alter table organizer_sessions enable row level security;

do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated', 'service_role_bypass'] loop
    if exists (select 1 from pg_roles where rolname = role_name) and role_name <> 'service_role_bypass' then
      execute format('revoke all on table student_roster from %I', role_name);
      execute format('revoke all on table registrations from %I', role_name);
      execute format('revoke all on table tickets from %I', role_name);
      execute format('revoke all on table attendance from %I', role_name);
      execute format('revoke all on table organizers from %I', role_name);
      execute format('revoke all on table organizer_sessions from %I', role_name);
    end if;
  end loop;
end
$$;
