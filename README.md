# AAGAAZ — THE BEGINNING

A complete fresher-party platform for **AAGAAZ · 始まり**: a cinematic
Japanese-inspired entry, name-and-email registration, a collectible invitation
drawn as artwork, one unique QR pass per student, a multi-device door scanner,
and an organiser command centre backed by real data.

**14 December 2026 · Engineering Seminar Hall, Sapkal Knowledge Hub, Nashik**
Dress code: **Girls — Western | Boys — Blazer**

Start time: **10:30 AM**. No end time is printed, because none is confirmed.

---

## What this version does

| Area | Behaviour |
| --- | --- |
| **Entry** | QR portal → Gateway → The Crossing → Identity → personal pass. Both worlds, Sakura/Kyoto and Midnight Run/Tokyo, meet at the torii seam. |
| **Registration** | Exactly **full name + email address** + the world chosen at the crossing. No roll number, no roster, no OTP, no email verification. |
| **Pass** | Issued immediately, downloadable without the email provider, and independently recoverable by email. |
| **Capacity** | **No application-level registration cap.** The 85-person estimate survives only as an editable *planning target* on the dashboard. Organisers can pause and resume registration. |
| **Email** | A durable database queue with retries, backoff, stale-job recovery and delivery status. Registration never waits for the provider. |
| **Invitations** | Two art-directed posters (Sakura, Midnight Run), personalised, with a high-contrast QR and pass code; PNG, print PDF and a share JPEG. |
| **Door** | Atomic check-in across any number of organiser devices: exactly one `new`, every other device gets `already checked in`. Corrections are audited, never destructive. |
| **Console** | Countdown, real totals, registration trend, world split, attendance, email health, activity feed, server-side attendee search/pagination, streamed CSV. Owners also manage individual organiser accounts. |
| **Ops** | Health endpoint, structured logs without secrets, migrations, backup/restore procedure, secret-rotation notes. |

---

## Verified state

Everything below was executed on this build. Nothing in this table is a claim
about untested infrastructure.

| Check | Result |
| --- | --- |
| `npm run typecheck` | Pass (client + server TypeScript) |
| `npm run build` | Pass (Vite client + bundled `dist-server/server.js`) |
| `npm test` | **47 tests pass** — API, organiser accounts, email queue and webhook, migration back-fill, QR decoding |
| `npm run test:ui` | **28/28 browser checks pass** in Chrome 158 at 1440×900, 390×844 and 844×390 |
| Invitation QR | Decoded from the *rendered artwork* for both worlds to the exact `/t/<token>` URL |
| Load test | 10 / 25 / 50 / 100 simultaneous registrations: 185/185 tickets, **0 duplicates, 0 errors**; 20 simultaneous scans of one pass → **1 admitted, 19 duplicates** |
| Exported invitation QR | The downloaded **PNG and PDF** were both decoded back to the exact `/t/<token>` URL |
| Migration | `0002` back-fills legacy roster registrations and keeps their tickets; `0004` adds organiser lifecycle fields; re-running is a no-op |
| Result files | `audit/verification/load-test.json`, `audit/verification/upgrade-ui.json`, screenshots in `audit/screenshots/` |

### Not tested here — verify before the event

| Item | Why | What to do |
| --- | --- | --- |
| Real email delivery | No Resend key or verified domain was supplied | Configure Resend + DNS, send one pass to a real inbox, confirm the link opens |
| Real PostgreSQL / Supabase | No credentials; tests use embedded PGlite | Point `DATABASE_URL` at the real database, run `npm run db:migrate`, repeat `npm run test:load` against it |
| Camera scanning | Needs a physical camera in a secure context | Scan one real pass on the door phone over HTTPS |
| Physical touch, Safari, Firefox | This host only had desktop Chrome | Try the swipe deck and downloads on a real phone |
| Backup restore | No provider access | Run the restore drill in `docs/DEPLOYMENT.md` against a scratch database |
| Provider delivery webhooks | Requires a Resend webhook endpoint | Set `RESEND_WEBHOOK_SECRET`, send a test, confirm `delivered`/`bounced` |

The load numbers were measured on the embedded single-connection PGlite
database, so they show the application's own queueing and duplicate protection,
not Postgres throughput. See [`docs/TESTING.md`](docs/TESTING.md) for the table
and the caveats.

---

## The experience

| Scene | Route | Notes |
| --- | --- | --- |
| **QR portal** | `/?via=qr` | Only for arrivals from the printed poster; direct visitors skip it. |
| **Gateway** | `/` | Torii gate, AAGAAZ / THE BEGINNING / 14.12.2026 / 始まり. |
| **The Crossing** | `/?step=crossing` | Split composition on desktop; swipe deck with `01 / 02` on phones. |
| **Identity** | `/?step=identity&world=sakura` | Name + email, inline validation, delivery notice, idempotency key held in the session. |
| **The pass** | `/t/<token>` | Invitation artwork, PNG/PDF/share exports, live status, personal QR. |
| **Console** | `/admin` | Command centre, attendees, scanner. |

### The Crossing, specifically

- The seam is clamped to **46–54%** of the stage; a **±3% dead zone** around the
  centre stops jitter.
- The torii drifts only ±14 px and tilts by at most ~1°, so it reads as an
  architectural anchor rather than a draggable object.
- Pointer input is ignored while a selection animation runs, resets smoothly
  when the pointer leaves the composition (including into the fixed chrome),
  and is disabled for touch and reduced-motion users.
- One `requestAnimationFrame` loop, cancelled on unmount with every listener.
- On phones each world is a full-height slide in a snap deck: no accidental
  selection while swiping, off-screen slides are `aria-hidden` with
  `tabIndex=-1`, the `01 / 02` indicator and an explicit switch control remain,
  browser back works, and there is no horizontal overflow in portrait or
  landscape.

---

## Registration model

### What is collected

Full name, email address, and the world selected at the crossing. Nothing else.
The server normalises names and emails (case, whitespace, Unicode width) and
validates both.

### No capacity limit

There is no `85` anywhere in the registration path. `app_settings.planning_target`
defaults to 85 for planning display only; the dashboard never presents it as a
maximum and registration never checks it. `app_settings.registration_open`
(paused/resumed from the console) is the only operational stop.

Hosting, database and email providers still have finite resources; the point is
that the *application* no longer imposes an arbitrary ceiling.

### Idempotency and duplicates

- Every submission carries an idempotency key. The same key replays the same
  ticket — a double-click, retry or reload cannot mint a second pass.
- A unique active identity on `(email_normalized, name_normalized)` means the
  same person with the same email is idempotent even with a new key. A repeated
  registration returns `ticket: null`, `alreadyRegistered: true` and
  **queues the existing pass** to that address.
- Different people may share a mailbox: the same email with a different name
  creates a separate pass. This is deliberate — possession of an email address
  is not proof of identity, and an email-only uniqueness rule would become an
  irreversible identity policy (and a lookup oracle).
- The policy is reversible: void the wrong pass from the console; the identity
  index only covers `status = 'active'`.
- There is no public endpoint that reports whether an email is registered.
  Recovery always returns a generic message, queues the existing pass if one
  exists, and never returns a token.

### Stress behaviour

Registration is one transaction: insert the request idempotency record, the
registration, and the ticket together, then enqueue the email job. The database
connection is released before any provider call. Unique-conflict handling turns
races into replays instead of 500s. The email worker claims jobs with
`for update skip locked`, so parallel workers never double-send.

---

## Email

`email_jobs` is the queue: one row per registration, with recipient, status
(`pending` / `processing` / `sent` / `failed`), attempts, last attempt, next
retry, last error and completion time. The console shows the real states as
**queued**, **sending**, **accepted by provider**, **retrying** and
**permanently failed**, plus a separate **delivery confirmed** count from the
webhook. "Accepted" is never labelled "delivered".

An owner can send one test message to an address they type in the console. It
reports the provider's actual answer and never queues a pass or mints a ticket.
API: `POST /api/admin/email/test` (owner session required).

- Registration completes whether or not email is configured.
- Failures retry with exponential backoff to a bounded attempt count.
- Jobs stuck in `processing` after a worker crash are reclaimed.
- Resending resets the existing job; it can never create a second ticket.
- Provider acceptance and confirmed delivery are separate: `sent` means the
  provider accepted it, and the Resend webhook (when configured) records
  `delivered` / `bounced`.
- The email is a lightweight branded message linking to the pass, not a
  multi-megabyte attachment.

SPF, DKIM, DMARC and webhook setup: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

---

## Invitations

`src/lib/invitation/render.ts` draws a fixed 1080×1528 poster from scratch —
never a screenshot of the page.

- **Sakura** — bleached Kyoto photograph, vertical Japanese, vermilion seal,
  Bodoni name, cream ticket stub with the QR.
- **Midnight Run** — night mountain road, condensed uppercase name, red rule
  details, deep negative space, QR on a light plate.
- Names auto-fit down through eight sizes across two lines; long, multi-word and
  Unicode names were rendered and inspected. The lower block uses fixed anchors,
  so a two-line name can never collide with the venue or dress code.
- Content: event identity, the attendee's name, date, **10:30 AM**, venue, dress
  code, a four-item programme preview and the pass QR. No end time, performance
  times, slots or organiser notes.
- QR: error correction M, four-module quiet zone, rendered at 2× and drawn on an
  opaque plate. Both rendered artworks and the exported PNG/PDF were decoded
  back to their exact pass URLs.
- Exports: PNG at 1.6× (1728×2445), print PDF (2× JPEG at 0.92), share JPEG at
  1080 px. No raw token or localhost URL appears as visible text.

---

## Console and scanner

**Command centre** (`/admin`): event identity, countdown, totals, registration
timeline, world split, checked-in/remaining/attendance, email health with
retryable failures, sender/webhook status, a test-email action, and an activity
feed written by real events. Refreshes every 12 seconds while the tab is visible
and pauses when hidden. Loading, empty and error states are handled.

**Organisers** (`/admin/organizers`, owner only): create an account with email,
role and an initial password of at least 12 characters; deactivate or reactivate;
reset a password. Every change revokes the affected sessions and writes an audit
entry. The last active owner cannot be deactivated and an owner cannot deactivate
themselves, so the console cannot lock itself out. Passwords are scrypt hashes and
are never returned by any endpoint. Guide: [`docs/ORGANISERS.md`](docs/ORGANISERS.md).

**Attendees**: server-side search, filter, sort and pagination over the full
dataset (25 per page), revoke/restore, manual check-in, correction, per-attendee
detail, and a streamed CSV of every row with formula-injection protection.

**Scanner**: camera status and troubleshooting, camera switching, manual code
entry, strongly differentiated `valid` / `used` / `invalid` / `revoked` states,
recent scans, duplicate suppression, network indicator, sound and vibration
toggles, and large touch targets. The server, not the browser, decides
admission.

**Corrections** void the active attendance row and write an audit entry; history
is preserved. **Revocation** blocks admission immediately and can be reversed.

---

## Security

- Tokens: 32 random bytes; SHA-256 hash for lookup plus AES-256-GCM ciphertext
  for re-download. Only `<origin>/t/<token>` is in the QR.
- Ticket responses never include the organiser email, the student's email or the
  raw token in any public JSON.
- Organiser sessions: one row, password hash and session per account; scrypt
  hashes, HTTP-only `SameSite=Lax` cookies, `Secure` over HTTPS, 12-hour expiry
  (`SESSION_HOURS`), server-side authorisation on every admin route, owner-only
  settings and account management. Deactivation and password resets revoke that
  account's sessions.
- Cross-origin state changes are rejected **before** authentication, so a forged
  request gets `403`, not a session hint.
- Forwarded IPs are ignored unless `TRUST_PROXY_HOPS` matches your exact proxy
  chain. Rate limits are separate for registration (generous), recovery, login
  and resend.
- Postgres TLS validates certificates by default (`rejectUnauthorized: true`),
  with an optional `DATABASE_SSL_CA`.
- Headers: CSP without inline scripts, `nosniff`, `frame-ancestors 'none'`,
  camera-only permissions policy. No secret is present in the client bundle.
- Administrative actions, check-ins, corrections, revocations and email retries
  are recorded in `activity_log` / `audit` rows.
- Remove `ORGANIZER_EMAIL` / `ORGANIZER_PASSWORD` from the environment after the
  owner account exists.

---

## Stack

React + Vite + TypeScript, GSAP for scene motion, canvas for the invitation.
Hono on Node for the API, one deployable service serving the SPA and the API.
PostgreSQL in production; the same SQL runs on embedded PGlite locally.
Resend over HTTPS for email, `qrcode` for passes, `html5-qrcode` for the scanner,
`jspdf` for the PDF. No paid dependency was added.

---

## Quick start

```bash
npm install
cp .env.example .env
npm run dev            # client 127.0.0.1:5173, API 127.0.0.1:3001
```

The embedded database lives in `.data/pglite`; migrations run on first boot.
Create the owner account on first boot with `ORGANIZER_EMAIL` /
`ORGANIZER_PASSWORD`, or later with:

```bash
npm run organizer:add -- another@college.edu "a long password" staff
```

Then sign in at <http://127.0.0.1:5173/admin>.

### Tests

```bash
npm test              # 47 tests, throwaway PGlite databases in /tmp
npm run test:load     # starts a throwaway production server and bursts it
```

---

## Configuration

Event copy lives in [`shared/event-config.ts`](shared/event-config.ts).

| Variable | Purpose |
| --- | --- |
| `PUBLIC_BASE_URL` | Public origin used in QR links and emails. Required in production. |
| `PORT`, `HOST` | Listen address. Defaults `3001` / `127.0.0.1` (dev), `0.0.0.0` (production). |
| `DATABASE_URL` | PostgreSQL/Supabase connection string. Empty → embedded PGlite. |
| `DATABASE_POOL_MAX` | Pool ceiling (default 10, max 20). Keep below the provider limit. |
| `DATABASE_STATEMENT_TIMEOUT_MS` | Per-statement timeout (default 8000). |
| `DATABASE_SSL` | `disable` only on a trusted private network. Certificates are validated otherwise. |
| `DATABASE_SSL_CA` | PEM contents or a path, for a private CA. |
| `PGLITE_DIR` | Embedded database directory. |
| `ALLOW_EPHEMERAL_DB` | Production refuses a throwaway database unless `true`. |
| `TICKET_SECRET` | 32+ random bytes. Changing it invalidates every issued pass link. |
| `TRUST_PROXY_HOPS` | Exact number of trusted reverse proxies. `0` ignores `X-Forwarded-For`. |
| `SESSION_HOURS` | Organiser session lifetime (default 12, max 72). |
| `REGISTER_RATE_LIMIT` | Registrations per IP per window (default 120; a college NAT shares one IP). |
| `RECOVER_RATE_LIMIT` | Recovery requests per IP per window (default 6). |
| `EMAIL_WORKER` | `false` disables the in-process worker (run it separately). |
| `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO` | Email delivery. Unset → status “not configured”, passes still issued. |
| `RESEND_WEBHOOK_SECRET` | Verifies provider delivery/bounce webhooks. |
| `ORGANIZER_EMAIL` / `ORGANIZER_PASSWORD` / `ORGANIZER_ROLE` | First owner, created once. |
| `REGISTRATION_OPEN`, `THEMES` | Boot-time defaults; the console can pause registration and edit the planning target live. |

---

## Data model

```
registrations ──1:1── tickets ──1:0..1── attendance (active rows uniq per ticket)
      │                    └─ revoked_at / revoked_by / revoke_reason
      ├─ registration_requests (idempotency key → registration)
      ├─ email_jobs (one per registration)
      └─ app_settings, activity_log, organizers, organizer_sessions
```

Legacy `student_roster` and every legacy registration are preserved; `0002`
back-fills name/email from the roster without inventing data, and the roster
becomes optional and unused by registration.

Migrations are forward-only, applied once each inside a transaction and recorded
in `_aagaaz_migrations`:

1. [`db/migrations/0001_init.sql`](db/migrations/0001_init.sql)
2. [`db/migrations/0002_name_email_registration.sql`](db/migrations/0002_name_email_registration.sql)
3. [`db/migrations/0003_registration_identity_name_key.sql`](db/migrations/0003_registration_identity_name_key.sql)
4. [`db/migrations/0004_organizer_accounts.sql`](db/migrations/0004_organizer_accounts.sql)

---

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | API + Vite together |
| `npm run build` | Typecheck both projects, build the client, bundle the server |
| `npm start` | Run the production build |
| `npm run typecheck` | TypeScript only |
| `npm test` | Committed functional suite |
| `npm run test:load` | Registration + check-in load test on a throwaway server |
| `npm run db:migrate` | Apply migrations to the configured database |
| `npm run organizer:add -- email password [owner\|staff]` | Create or reset an organiser |

---

## Project layout

```
shared/            event copy + API types
db/migrations/     canonical PostgreSQL schema (0001 legacy, 0002 upgrade)
server/
  app.ts           app factory (used by tests and the server)
  routes/          public API, organiser API
  lib/             tokens, sessions, queue, settings, activity, CSV, mail, limits
  repo.ts          all SQL
server/index.ts    bootstrap, worker startup, graceful shutdown
src/
  experience/      portal, gateway, crossing, identity, recovery
  ticket/          pass page
  admin/           command centre, attendees, scanner
  lib/invitation/  artwork renderer and exports
  styles/          design tokens, experience, console
tests/             API, queue, migration, QR + load harness
docs/              deployment, testing, event-night runbook
audit/             verification results and screenshots
```

---

## Going live

Database, host, TLS, email DNS, worker, backups, secret rotation and the go-live
checklist: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).
Test evidence and load results: [`docs/TESTING.md`](docs/TESTING.md).
Door-night runbook: [`docs/EVENT-NIGHT.md`](docs/EVENT-NIGHT.md).
Organiser accounts: [`docs/ORGANISERS.md`](docs/ORGANISERS.md).
Email setup and troubleshooting: [`docs/EMAIL.md`](docs/EMAIL.md).
Current status matrix: [`STATUS.md`](STATUS.md).
