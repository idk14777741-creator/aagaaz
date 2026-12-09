# Organiser accounts

Every organiser has a **separate email, password, database row and session**.
There is no shared password across accounts.

| Role | Can do |
| --- | --- |
| **Owner** | Everything staff can do, plus registration pause/resume, the planning target, ticket revocation/restoration, organiser accounts and the email test action. |
| **Staff** | Attendee lookup, manual check-in, scanning and corrections. No account management. |

The server enforces this. Hiding a button is not the protection; every owner-only
route runs `requireOwner` after the session check.

---

## Create an account (console)

1. Sign in as an owner.
2. Open **Organisers**.
3. Enter the new organiser's email, choose `staff` or `owner`, and an initial
   password of **at least 12 characters**.
4. Create the account.
5. Give the password to that person **in person or through a secure channel**.
   The platform never emails a plaintext password.
6. They sign in at `/admin` with their own email and password.

The list shows role, active state, last sign-in and when the password was last
set. It never shows a password or a password hash.

## Deactivate and reactivate

**Organisers → Deactivate** stops sign-in immediately and deletes every session
for that account. Reactivating allows sign-in again; the old password still
applies unless it was reset.

Safety rules:

- An owner cannot deactivate their own account.
- The last active owner cannot be deactivated. The console can never lock the
  whole system out.
- A password reset revokes every session for that account, including the current
  one when an owner resets their own password.

## Reset a password

**Organisers → Reset password**, enter a new password of at least 12 characters,
and save. Tell the organiser through a secure channel. Their existing sessions
stop working at once.

Changing one organiser's password does not affect any other account.

## CLI bootstrap and recovery

Use the CLI when no owner exists yet, or when the console is unreachable:

```bash
# First owner
npm run organizer:add -- owner@college.edu "a 12+ character password" owner

# Additional organiser
npm run organizer:add -- staff@college.edu "a 12+ character password" staff
```

The command hashes the password (scrypt) and creates or reactivates the account.
It prints only the email and role. Do not paste real passwords into shell
history on a shared machine; prefer the environment form:

```bash
EMAIL=owner@college.edu PASSWORD='…' ROLE=owner npm run organizer:add
```

Remove `ORGANIZER_EMAIL` and `ORGANIZER_PASSWORD` from the host environment once
the first owner exists. On a later boot they are ignored, but they should not
stay in configuration.

## Passwords

- Minimum 12 characters for every account created or reset from the console or
  the CLI.
- Stored as scrypt hashes with a random salt. There is no recovery of the
  original password — only a reset.
- Never written to logs, URLs, audit metadata or API responses.
- Sessions are HTTP-only cookies (`SameSite=Lax`, `Secure` over HTTPS) and expire
  after `SESSION_HOURS` (default 12, maximum 72).

## Audit trail

Creating, deactivating, reactivating and resetting an account writes an entry to
the activity log with the acting owner's email and the target email. Passwords
are never part of the entry.

## What is not supported

- Self sign-up.
- A single shared organiser password.
- Emailing a password automatically.
- Changing an account's role from the console. Create the account with the right
  role; use the CLI if a role must be changed.
