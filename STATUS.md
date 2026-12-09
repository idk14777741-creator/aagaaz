# AAGAAZ — build status

_Last updated: 8 December 2026_

What exists, what was actually executed, and what still needs the real
environment. Long-form detail: [`README.md`](README.md),
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md), [`docs/TESTING.md`](docs/TESTING.md),
[`docs/EVENT-NIGHT.md`](docs/EVENT-NIGHT.md).

---

## 1. Done and verified on this build

| Area | Evidence |
| --- | --- |
| Name + email registration, no roster, no OTP | API tests + live browser walkthrough |
| No capacity limit; editable planning target; pause/resume | Tests (`dashboard metrics reflect real records and no capacity cap`, `registration can be paused and resumed`) |
| Idempotent registration under retries and double-clicks | Tests: same key replays; 10 simultaneous same-key submissions → 1 ticket; 30-way burst → 30 tickets |
| Duplicate-email policy is name-scoped and reversible | Tests: same email + different name creates a separate pass; revoked pass frees the identity |
| Atomic ticket creation and unique-conflict handling | Transaction + unique active identity; concurrent tests |
| Email queue with retry, backoff, exhaustion, reclaim, resend | 7 queue tests with a stubbed provider |
| Durable closed migration with legacy back-fill | Migration test applies `0002` over `0001`, keeps a legacy ticket, re-runs safely |
| Redesigned Sakura and Midnight invitations | Rendered, inspected, both artwork QRs decoded to the exact pass URLs |
| Crossing pointer fix | Browser measurements: 46.01%, 53.99%, 50.00% dead zone, 50.00% reset, 27.9 px gate travel |
| Mobile deck | No horizontal overflow at 390 and 844 px; off-screen controls not focusable; `02 / 02` switch works |
| Command centre | Browser: KPIs from real records; pagination `25 of 32 shown` |
| CSV export with formula neutralisation | API test |
| Revocation, restoration, correction, audit | API tests + browser |
| Multi-device atomic check-in | Test: simultaneous scans → exactly one `new`; load test: 20 scans → 1 admitted, 19 duplicates |
| Security: no email in public ticket, CSRF, private health, TLS defaults | Tests + code review |
| Build health | `typecheck`, `test` (47/47), `build` all exit 0 |
| Organiser accounts | 10 tests: create with individual password, staff `403` on owner routes, deactivation/reset revoke sessions, last-owner and self-deactivation guards, audit entries without passwords |
| Email test action and queue states | Owner-only test send reports provider acceptance or the real error; queue shows queued, sending, accepted, retrying, permanently failed, delivery confirmed |
| Webhook signatures | 3 tests: valid signature sets `delivered_at`; forged and unsigned requests get `401` |
| Exported invitation QR | Downloaded PNG and PDF both decode to the exact pass URL; both themes inspected, programme and 10:30 AM fit |
| Performance | Load test 10/25/50/100 concurrent: 185/185 tickets, 0 duplicates, 0 errors |

Screenshots: `audit/screenshots/17-…` to `32-…`.
Results: `audit/verification/load-test.json`, `audit/verification/upgrade-ui.json`.
Both are reproducible: `npm run test:ui` starts its own throwaway server and
regenerates the UI checks, screenshots and report.

---

## 2. Implemented, needs the real environment

| Item | Needs |
| --- | --- |
| Real Resend delivery to a real inbox | API key, verified domain, public HTTPS callback. Every local test uses a stubbed provider |
| Organiser accounts on the real database | Deploy, run migration `0004`, create accounts in the console |
| PostgreSQL / Supabase, TLS, pooling at volume | `DATABASE_URL`; re-run `npm run test:load` against it |
| Camera QR scanning | A phone, HTTPS, camera permission |
| Physical touch, iOS Safari, Firefox | Real devices |
| Backup + restore drill | Provider access |
| Production deployment | Host and domain |

None of these is claimed as tested above.

---

## 3. Deliberately not built

- PDF attachment in email — the email links to the pass; PNG/PDF are generated
  in the browser.
- Offline scanner synchronisation — the runbook describes the paper fallback
  instead, because no offline-safe sync exists.
- Student accounts, payments, schedule times (none were confirmed).
- Redis or any extra paid infrastructure: the database queue covers the load
  with fewer moving parts.
