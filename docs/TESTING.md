# Testing

Everything here is reproducible from the repository. Nothing depends on a
temporary external harness.

```bash
npm run typecheck     # client + server TypeScript
npm test              # 47 functional tests (throwaway PGlite DBs in /tmp)
npm run build         # typecheck + client build + server bundle
npm run test:ui       # 28 browser checks + screenshots on a throwaway server
npm run test:load     # registration/check-in bursts on a throwaway server
```

Measured on: macOS (Apple silicon), Node 20.18.1, npm 10.8.2, Chrome 158,
production build (`NODE_ENV=production`, bundled `dist-server/server.js`),
embedded PGlite.

---

## Functional suite (47 tests)

`tests/api.test.ts` — real HTTP through `app.request()`, real SQL, real cookies:

- public config carries no roster and exposes a planning target
- public health leaks no infrastructure detail
- registration collects only name, email and theme
- invalid email, missing name and unknown theme are rejected
- same idempotency key replays the same ticket
- repeated submission without the key sends the pass instead of a second ticket
- a different person may share an email address
- ten simultaneous submissions with one key make exactly one ticket
- concurrent distinct registrations all succeed with unique passes
- recovery is generic and never returns a token
- admin endpoints require a session and reject cross-origin writes
- attendee search and pagination cover the whole dataset
- CSV export spans the dataset and neutralises formulas
- ticket revocation blocks admission and can be reversed
- simultaneous scans admit exactly one person and keep the first record
- dashboard metrics reflect real records and no capacity cap
- registration can be paused and resumed, and the ticket still opens

`tests/queue.test.ts` — provider stubbed at `fetch`:

- registration writes exactly one job and one ticket
- a successful send updates the job and the registration
- failure retries with backoff and exhausts without minting a ticket
- a resend reuses the job and never creates a second ticket
- two workers never send the same job twice
- a job stuck in processing is recovered after a worker crash
- queue health separates retrying from permanently failed jobs
- an owner can send a real test message and see the provider result
  (accepted with a message id; a provider failure is reported, not hidden)
- recovery queues the existing pass, not a new one

`tests/organizers.test.ts`:

- the owner list never contains a password hash
- a password shorter than 12 characters is rejected
- the owner creates a staff account with its own password; duplicates refused
- staff sign in, and get `403` on account list, create, reset and email test
- deactivation revokes the staff session and blocks sign-in
- reactivation lets the same account sign in again
- a password reset changes only that account, ends its sessions, and leaves the
  owner's session intact; the old password stops working
- an owner cannot deactivate their own account
- creation, deactivation, reactivation and reset appear in the audit log with no
  password text

`tests/webhook.test.ts`:

- a correctly signed `email.delivered` event sets `delivered_at`
- a forged signature is refused and changes nothing
- an unsigned request is refused

`tests/content.test.ts`:

- the confirmed name, date, `10:30 AM`, venue and dress code are exact
- the invitation programme is the four-item preview with no invented times
- the confidential event item is absent from every shared event string

`tests/migration.test.ts`:

- `0002` back-fills a legacy roster registration, keeps its ticket, allows a
  registration without a roster row, and is safe to run twice
- `0003` repairs a database left on the interim draft of `0002` (no
  `name_normalized`, email-only unique index): it back-fills the name key,
  swaps the index for the identity index, accepts the registration insert,
  allows a shared inbox and still refuses a duplicate person, and is safe to
  run twice

`tests/qr.test.ts`:

- the invitation QR decodes to the ticket URL
- it survives a low-resolution camera-sized render
- the printed pass code is not mistaken for a token

The guard **tests/helpers.ts** creates a fresh PGlite directory per file under
`/tmp`, sets development environment variables before importing the server, and
removes the directory afterwards. It never reads `.env` or the project database.

---

## Browser verification (28 checks)

```bash
npm run test:ui
```

`tests/ui.mjs` starts the production build itself on `127.0.0.1:3105` with a
throwaway PGlite directory, seeds the two hero passes plus 30 attendees through
the public API, and drives headless Chrome at 1440×900, 390×844 and 844×390. It
overrides `DATABASE_URL` and `RESEND_API_KEY` with empty values, so it never
touches the project database and never sends an email. It regenerates the
screenshots in `audit/screenshots/` (`17-…` to `35-…`), writes
`audit/verification/upgrade-ui.json`, and exits non-zero if any check fails.
`CHROME_PATH` selects a different browser binary; the build is created
automatically when missing. Results below are from the committed script.

| Check | Result |
| --- | --- |
| Seam clamped at 46% when the pointer is at the far left | Pass — 46.01% |
| Seam clamped at 54% when the pointer is at the far right | Pass — 53.99% |
| Gate travel stays within 2 × 14 px | Pass — 27.9 px total |
| Dead zone holds the centre | Pass — 50.00% |
| Pointer leaving (including into the fixed chrome) resets to centre | Pass — 50.00% |
| Selection reaches the identity act with the chosen world | Pass |
| Sakura artwork QR decodes to its exact pass URL | Pass |
| Midnight artwork QR decodes to its exact pass URL | Pass |
| Sakura artwork keeps the A-series ratio | Pass |
| Command centre renders KPIs from real records | Pass — 32 registrations |
| Owner sees the Organisers tab | Pass |
| Organisers page lists the signed-in owner | Pass |
| Owner cannot deactivate their own account | Pass (button disabled) |
| Creating a staff account adds it to the list | Pass |
| Staff account shows as deactivated | Pass |
| Staff account can be reactivated | Pass |
| Password reset is reported and no password is shown | Pass |
| Staff does not see the Organisers tab | Pass (new session) |
| Email test form is present | Pass |
| Test email is disabled while email is not configured | Pass |
| Console shows the real email configuration status | Pass (sender, webhook, not configured) |
| Attendees page paginates (`25 of 32 shown`, page 1/2) | Pass |
| Phone has no horizontal overflow | Pass |
| Off-screen slide controls are not focusable | Pass (0 focusable in the `aria-hidden` slide) |
| Switch control moves to the second world | Pass (`02 / 02`, scroll 390) |
| Mobile selection reaches identity | Pass |
| Landscape phone has no horizontal overflow | Pass |
| No console errors | Pass |

The QR was decoded by rasterising the canvas region at the code's drawn position
and reading it with an independent decoder (`jsqr`). That proves the artwork the
browser draws, not just the payload.

### Exported PNG and PDF (8 December 2026)

The pass page's real download buttons were driven in headless Chrome. The saved
files were decoded independently:

| File | Size | QR decoded | Resolves to the pass URL |
| --- | --- | --- | --- |
| `Download PNG` (1728 × 2445) | 5.4 MB | Yes | Yes, exact `/t/<token>` |
| `Print PDF` (A4, 2× JPEG 0.92) | 0.7 MB | Yes (rendered at 2600 px) | Yes, exact `/t/<token>` |

Both themes were also inspected at full canvas resolution. The name, date,
`10:30 AM`, venue, dress code and four-item programme block do not overlap, and
the QR keeps its four-module quiet zone.

**Not covered by this run:** camera permission and scanning, real touch gestures,
Safari/Firefox, HTTPS deployment, reduced-motion OS setting, PDF/PNG download
round-trip on a phone.

---

## Load test

```bash
npm run build
npm run test:load
```

`tests/load.mjs` starts a production server on a throwaway PGlite directory
(never the project database), signs in as an owner, and fires progressively
larger simultaneous registration bursts with unique idempotency keys. It then
fires 20 simultaneous scans of one pass and writes
`audit/verification/load-test.json`.

### Results — 7 December 2026

| Simultaneous registrations | Succeeded | Failed | Unique tickets | Duplicate tickets | Records created | Avg | p95 | Max |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 10 | 10 | 0 | 10 | 0 | 10 | 84 ms | 135 ms | 135 ms |
| 25 | 25 | 0 | 25 | 0 | 25 | 122 ms | 212 ms | 218 ms |
| 50 | 50 | 0 | 50 | 0 | 50 | 194 ms | 354 ms | 369 ms |
| 100 | 100 | 0 | 100 | 0 | 100 | 352 ms | 636 ms | 661 ms |

- **Error rate: 0%.** No request was lost or answered with an error.
- **185 registrations → 185 tickets, 0 duplicates.** Every unique registration
  produced exactly one record and one ticket.
- **Queue growth:** 186 jobs pending (email unconfigured, worker disabled in the
  load environment). No job was lost; a separate functional test covers
  draining, retry and resend.
- **Simultaneous check-in burst:** 20 scans of one pass → **1 admitted, 19
  `already checked in`**; avg 71 ms, p95 131 ms, 132 ms total. The first record
  survived.
- **Database connections:** the embedded PGlite database accepts one connection,
  so requests serialised there. This measures application-level queueing,
  transaction boundaries and duplicate protection, **not** Postgres throughput.

### Honest reading of the numbers

- These are not production Postgres numbers. On a real Postgres instance the
  pool (default 10) allows real parallelism and lower latency at 100 concurrent.
- At 100 simultaneous requests the p95 was 636 ms on a single-connection embedded
  database. That is acceptable for a burst at a college event, but it is the
  point where the serialised database starts to show.
- Recommended production resources: the smallest Node instance with at least
  512 MB RAM, a Postgres plan with ≥ 20 connections, `DATABASE_POOL_MAX=10`, and
  the email worker allowed to lag rather than block registration.
- Re-run the same script against the real `DATABASE_URL` before the event to get
  numbers for the actual deployment. Do not run it against production data.

---

## Not covered at all

- **Real Resend delivery to a real inbox.** The integration, retry, test action
  and webhook signature path are tested with a stubbed provider; no API key or
  verified domain was supplied. Do the real send in
  [`EMAIL.md`](EMAIL.md) before trusting email.
- SPF/DKIM/DMARC results at a real DNS provider.
- Real PostgreSQL/Supabase, provider TLS, connection-limit behaviour. The load
  report is PGlite only; rerun `npm run test:load` against the real database.
- Camera scanning on a physical device, and multiple physical scanners.
- Physical touch and swipe on iOS/Android; only programmatic pointer/scroll.
- Backup restore against the real provider.
- Screen readers; reduced-motion through the OS setting.

These are listed again, with the procedure to verify each, in the README.
