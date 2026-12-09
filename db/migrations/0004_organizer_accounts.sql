-- ═══════════════════════════════════════════════════════════════════
-- AAGAAZ — individual organiser account management
--
-- Every organiser already has a separate row, password hash and session.
-- This migration adds the lifecycle fields the console needs: an active
-- flag for deactivation and a timestamp for the last password reset.
-- Existing accounts stay active, so nobody is locked out by upgrading.
-- ═══════════════════════════════════════════════════════════════════

alter table organizers add column if not exists is_active boolean not null default true;
alter table organizers add column if not exists updated_at timestamptz not null default now();
alter table organizers add column if not exists password_updated_at timestamptz;

create index if not exists organizers_active_idx on organizers (is_active);

-- A deactivated account must never keep a live session. Existing sessions are
-- left untouched here, but the auth query joins on is_active, so they stop
-- working immediately and are deleted the next time the account is changed.
