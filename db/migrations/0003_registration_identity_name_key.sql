-- ═══════════════════════════════════════════════════════════════════
-- AAGAAZ — repair the registration identity key
--
-- 0002 was applied to some databases from an earlier draft that gave
-- registrations a unique email index and no name_normalized column. The
-- runner records a migration by filename, so rewriting 0002 afterwards left
-- those databases without the column the registration query selects, and the
-- gate answered every submission with a 500.
--
-- Migration files are immutable once applied: this file carries the change
-- forward, and is a no-op on a database that already has the final 0002.
-- ═══════════════════════════════════════════════════════════════════

alter table registrations add column if not exists name_normalized text;

-- Same key the server computes (lowercase, letters and digits only), for
-- legacy rows that predate the column.
update registrations r
   set name_normalized = regexp_replace(
         lower(regexp_replace(btrim(r.full_name), '\s+', ' ', 'g')),
         '[^a-z0-9]',
         '',
         'g'
       )
 where r.name_normalized is null
   and r.full_name is not null;

-- One pass per email address was the interim rule; the policy is one active
-- pass per person (normalised name at an address), so a shared inbox can hold
-- more than one.
drop index if exists registrations_email_active_idx;

create unique index if not exists registrations_identity_active_idx
  on registrations (email_normalized, name_normalized)
  where email_normalized is not null and name_normalized is not null and status = 'active';

create index if not exists registrations_email_idx
  on registrations (email_normalized);
