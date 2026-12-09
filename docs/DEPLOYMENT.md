# Deployment

One Node service serves the API and the built client. It needs PostgreSQL and a
public HTTPS origin.

```
Browser ── HTTPS ──> Node (Hono) ── TLS (verified) ──> PostgreSQL
                        │
                        ├── HTTPS ──> Resend
                        └── in-process email worker (or a second process)
```

---

## 1. Database

### Supabase (or any PostgreSQL 14+)

1. Create a project.
2. **Project settings → Database → Connection string → URI.** Prefer the
   **session pooler** host when the platform is IPv4-only.
3. Put the password in and keep TLS on. The server validates the certificate by
   default; `?sslmode=require` is compatible.

```ini
DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
DATABASE_POOL_MAX=10
DATABASE_STATEMENT_TIMEOUT_MS=8000
```

Use the direct (non-pooler) connection string only if your host supports IPv6.
Never point the app at the `anon` key: it uses the database URL, not the REST
API.

### TLS

- Remote hosts: certificates are verified (`rejectUnauthorized: true`).
- Managed providers with a public CA need nothing extra.
- A provider with a private CA: `DATABASE_SSL_CA` = PEM contents, or a path to a
  PEM file.
- `DATABASE_SSL=disable` exists only for a trusted private network (for example a
  sidecar on the same host). Do not use it against a public endpoint.

### Migrations

Migrations are forward-only, applied once each inside a transaction and
recorded in `_aagaaz_migrations`.

```bash
npm run db:migrate        # or let the server apply them on boot
```

Order:

1. `0001_init.sql` — original schema (roster, registrations, tickets, attendance).
2. `0002_name_email_registration.sql` — name/email registration, identity index,
   revocation, voided attendance, `registration_requests`, `email_jobs`,
   `app_settings`, `activity_log`, webhook columns.
3. `0003_registration_identity_name_key.sql` — repairs databases migrated from
   an earlier draft of `0002` (adds `name_normalized`, replaces the email-only
   unique index with the identity index). A no-op on a fresh database.
4. `0004_organizer_accounts.sql` — adds `is_active`, `updated_at` and
   `password_updated_at` to `organizers` for console account management.
   Existing accounts stay active.

Once a file has been applied anywhere, treat it as immutable: the runner
records it by filename and will skip it, so a later schema change belongs in a
new numbered file.

`0002` back-fills legacy registration rows from `student_roster` where possible,
keeps their tickets and codes, and leaves the roster in place but unused. It is
safe to run on a database that already has both.

Paste either file into the Supabase SQL editor if you prefer to inspect before
running; they are plain PostgreSQL.

### Pooling

- The pool is bounded by `DATABASE_POOL_MAX` (default 10, hard ceiling 20).
- Every statement has a server-enforced timeout.
- Registration holds a connection only for its transaction; the email call
  happens outside it.
- With several app instances, keep `instances × DATABASE_POOL_MAX` below the
  database connection limit.

---

## 2. Host

Any Node 20 host. Build once, run the bundle.

### Render

1. New → Web Service → connect the repository.
2. Build: `npm install && npm run build`
3. Start: `npm start`
4. Health check path: `/api/health`
5. Add the environment variables below.

Free instances sleep; open the site ~10 minutes before doors.

### Fly.io / Railway / VPS

```bash
npm ci
npm run build
HOST=0.0.0.0 PORT=8080 NODE_ENV=production npm start
```

### Docker

```dockerfile
FROM node:20-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["npm", "start"]
```

Migrations are read from `db/migrations/` at boot, so copy the repository, not
just `dist`.

---

## 3. Environment

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | yes | `production` |
| `PUBLIC_BASE_URL` | yes | `https://aagaaz.example.com` — QR links and email links |
| `DATABASE_URL` | yes | PostgreSQL/Supabase URI |
| `TICKET_SECRET` | yes | 32+ random bytes. **Keep it stable**; see rotation below |
| `ORGANIZER_EMAIL` / `ORGANIZER_PASSWORD` | first boot | Creates the owner once, then remove from the environment. Password must be 12+ characters |
| `DATABASE_POOL_MAX` | optional | Default 10 |
| `DATABASE_STATEMENT_TIMEOUT_MS` | optional | Default 8000 |
| `DATABASE_SSL` / `DATABASE_SSL_CA` | optional | Only for a private CA or trusted network |
| `TRUST_PROXY_HOPS` | recommended | Exact proxy count in front of the app (usually `1`) |
| `SESSION_HOURS` | optional | Default 12 |
| `REGISTER_RATE_LIMIT` | optional | Default 120 per IP per window |
| `RECOVER_RATE_LIMIT` | optional | Default 6 |
| `RESEND_API_KEY` / `EMAIL_FROM` / `EMAIL_REPLY_TO` | for email | See below |
| `RESEND_WEBHOOK_SECRET` | for delivery webhooks | See below |
| `EMAIL_WORKER` | optional | `false` when running the worker as its own process |
| `REGISTRATION_OPEN`, `THEMES` | optional | Boot defaults; the console changes registration live |
| `ALLOW_EPHEMERAL_DB` | never in production | Leave unset so a throwaway database is refused |

`TRUST_PROXY_HOPS` matters: rate limits key on the client IP. With `0` the app
ignores `X-Forwarded-For` and uses the socket address (correct when directly
exposed). Behind one Cloudflare/nginx/Caddy hop, set `1`. Setting it wrong is a
rate-limit bug; trusting arbitrary headers is a bypass.

Generate secrets:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

---

## 4. Email

1. Create a Resend account and add your domain.
2. Add the DNS records Resend shows:
   - **SPF** — the `TXT` record it provides (or merge `include:amazonses.com`
     into your existing SPF).
   - **DKIM** — the selector records it provides; keep them untouched.
   - **DMARC** — start with `v=DMARC1; p=none; rua=mailto:dmarc@yourdomain.com`,
     then move to `quarantine` once reports are clean.
3. Verify the domain, create an API key.
4. Set `RESEND_API_KEY`, `EMAIL_FROM="AAGAAZ <gate@yourdomain.com>"`.
5. Webhooks (optional but recommended): Resend → Webhooks → add
   `https://your-domain/api/email/webhook` for `email.delivered`,
   `email.bounced` and `email.complained`, and set `RESEND_WEBHOOK_SECRET` to the
   signing secret. The endpoint verifies the Svix signature and refuses
   unsigned or stale requests.
6. Sign in as an owner and use **Command centre → Send test email** with a real
   inbox. Provider acceptance is reported honestly; delivery needs the webhook.

Without a key, registration still issues passes and the console shows email as
**not configured**, never as sent. The queue keeps every job pending; after
configuration, **Attendees → Retry failed / Resend** delivers the backlog using
the existing passes.

Provider acceptance (`sent`) is not confirmation of delivery. Only webhook events
set `delivered` / `bounced`.

### Worker

By default the worker runs inside the web process (`EMAIL_WORKER=true`). For more
throughput, run one dedicated worker:

```bash
EMAIL_WORKER=false npm start                       # web only
EMAIL_WORKER=true EMAIL_WORKER=... node dist-server/server.js   # a second instance
```

Jobs are claimed with `for update skip locked`, so any number of workers can run
safely. A job left `processing` after a crash is reclaimed after its lease
expires.

Free tiers have daily caps. 85–200 students is one email each; check the provider
dashboard on the day.

---

## 5. Security checklist

- [ ] HTTPS everywhere; cookies are `Secure` automatically.
- [ ] `ORGANIZER_EMAIL` / `ORGANIZER_PASSWORD` removed after the owner exists.
- [ ] `TICKET_SECRET` set, stored in the host's secret manager, never in git.
- [ ] `.env` is untracked and excluded from every archive.
- [ ] `TRUST_PROXY_HOPS` matches the actual proxy chain.
- [ ] `DATABASE_SSL` not disabled against a public endpoint.
- [ ] CORS is not opened: the app is same-origin; admin writes reject foreign
      `Origin` before authentication.
- [ ] Only owner accounts can change settings; staff can scan and manage passes.
- [ ] Old credentials that ever appeared in a shared archive are rotated.

---

## 6. Backups and restore

A backup is only verified when it has been restored.

### Automated backups

- **Supabase**: enable Point-in-Time Recovery (paid) or a daily backup schedule;
  otherwise run `pg_dump` from a scheduled job.
- **Self-hosted**: a nightly `pg_dump` to object storage, encrypted, with a
  14-day retention.

```bash
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges \
  --file "aagaaz-$(date +%Y%m%d-%H%M).dump"
```

### Restore drill (do this before the event)

1. Create a scratch database (never restore over production).
2. Restore:

   ```bash
   createdb aagaaz_restore
   pg_restore --no-owner --no-privileges --dbname aagaaz_restore aagaaz-YYYYMMDD.dump
   psql aagaaz_restore -c "select count(*) from registrations; select count(*) from tickets; select count(*) from attendance;"
   ```

3. Point a local server at it and open one real pass link from the backup; the
   ticket must resolve.
4. Record the counts and the date of the drill.

`TICKET_SECRET` must be backed up too, separately. A restored database without
the matching secret cannot re-issue links (existing links still verify because
the hash is stored, but re-download needs the cipher key).

### Test and production data stay separate

The committed tests use throwaway PGlite directories under `/tmp`; the load test
does the same. No test reads `.env`, the project database, or real attendee data.
Never copy production rows into fixtures.

---

## 7. Secret rotation

### `TICKET_SECRET`

Changing it invalidates the ability to re-open existing passes from the database
ciphertext. The QR hash still resolves, so already-issued links keep working;
re-download and recovery of the link do not.

Correct procedure:

1. Rotate only **before** tickets are issued, or after the event.
2. If it must change mid-flight, keep the old value available and add a
   dual-read migration that tries the previous key for decryption before
   re-encrypting — do not simply swap the variable.
3. Rotate in the secret manager, redeploy, then verify one pass page and one
   recovery email.

### Organiser passwords

Owners create, deactivate and reset accounts in **Organisers**; each change
revokes that account's sessions. The CLI remains for bootstrap and emergency
recovery:

```bash
npm run organizer:add -- email "a 12+ character password" owner
```

Remove the bootstrap variables after use. See
[`ORGANISERS.md`](ORGANISERS.md).

### Resend key / database password

Rotate in the provider, update the secret manager, redeploy, then check
`/api/admin/health` and send one test email.

---

## 8. Monitoring

- **Public** `GET /api/health` → `{ ok, checks: { database } }`; `503` when the
  database is unreachable. It reveals no host, version or credentials.
- **Organiser** `GET /api/admin/health` → database, email configuration, queue
  depth and oldest pending job, public URL and ticket configuration. Sign-in
  required.
- Server logs are one line per event: registration failures, ticket failures,
  queue failures, check-in conflicts, database errors, security events. They
  never include passwords, private tokens or full pass URLs.
- Uptime check: poll `/api/health` every minute from an external monitor.
- Watch on the day: dashboard email health (pending/failed), activity feed, and
  queue age.

---

## 9. Go-live checks

```bash
npm run typecheck
npm test
npm run build
npm start
curl -s https://your-domain/api/health
```

Then:

1. Register one test student; confirm the pass renders and both exports work.
2. Create a staff account, sign in with it, confirm it cannot open **Organisers**
   or change settings. Deactivate it and confirm the session ends.
3. Send a test email to a real inbox, then confirm one real registration mail
   arrives and its pass link opens that attendee's pass.
3. Scan that pass on the door phone; scan again and confirm `already checked in`.
4. Revoke it, confirm scanning is refused, then restore it.
5. Export the CSV and open it in a spreadsheet.
6. Optionally repeat the load test against the real database:

   ```bash
   LOAD_PORT=3199 DATABASE_URL=... npm run test:load
   ```

Never run destructive load tests against the production database during the
event.

---

## 10. After the event

- Export the attendee CSV (attendance, method, timestamps).
- Pause registration from the console, or set `REGISTRATION_OPEN=false`.
- Keep the database and `TICKET_SECRET` so passes stay verifiable.
- Take a final backup and run the restore drill on it.
- To reuse the instance for another event, archive the export first, then clear
  `registrations`, `tickets`, `attendance`, `email_jobs`, `registration_requests`
  and `activity_log` in a transaction; do not drop the schema.
