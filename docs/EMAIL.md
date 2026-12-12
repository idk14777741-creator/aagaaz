# Email setup and troubleshooting

Email is a durable database queue in front of Resend. Registration and ticket
creation never wait for it and never depend on it.

## What the states mean

| Console label | Database | Meaning |
| --- | --- | --- |
| Queued | `pending`, no attempts | Waiting for the worker. |
| Sending | `processing` | Claimed by one worker with `for update skip locked`. |
| Accepted by provider | `sent` | Resend accepted the request and returned a message id. **Not proof of delivery.** |
| Retrying | `pending`, attempts > 0 | Failed once; waiting for the backoff. |
| Permanently failed | `failed` | Attempts exhausted. Resend needs a manual resend. |
| Delivery confirmed | `delivered_at` set | A signed webhook reported `email.delivered`. |

The webhook also records `email.bounced` and `email.complained` and marks the job
failed. Only webhook events claim delivery.

## 1. Resend account and domain

1. Create a Resend account.
2. Add the sending domain.
3. Add the DNS records Resend gives you:
   - **SPF** — its `TXT` record, or merge `include:amazonses.com` into the
     existing SPF record. One SPF record per name.
   - **DKIM** — keep every selector record exactly as shown.
   - **DMARC** — start with
     `v=DMARC1; p=none; rua=mailto:dmarc@yourdomain.com`, review reports, then
     move to `p=quarantine`.
4. Verify the domain in Resend.
5. Create an API key with send permission.

`onboarding@resend.dev` is Resend's test sender. It can only deliver to the
Resend account owner. It is not suitable for attendees, and the console marks it
as a warning.

## 2. Environment

```ini
RESEND_API_KEY=re_…
EMAIL_FROM=AAGAAZ <gate@yourdomain.com>
EMAIL_REPLY_TO=owner@yourdomain.com      # optional
RESEND_WEBHOOK_SECRET=whsec_…            # recommended
PUBLIC_BASE_URL=https://your-domain      # needed for the pass link
EMAIL_WORKER=true
```

Never put the key or sender credentials in client code or an archive. Keep them
in the host's secret manager. The console shows the sender address and whether
the key, sender and webhook are configured — never the key itself.

## 3. Webhook

1. Resend → Webhooks → add `https://your-domain/api/email/webhook`.
2. Subscribe to `email.delivered`, `email.bounced` and `email.complained`.
3. Copy the signing secret into `RESEND_WEBHOOK_SECRET`.
4. Send one real pass and check that **Delivery confirmed** increases.

Without a secret the endpoint answers `404`. With a secret it verifies the Svix
signature (`svix-id`, `svix-timestamp`, `svix-signature`) and rejects a wrong or
stale signature (`401`). The tests cover a valid signature, a forged one and an
unsigned request.

## 4. Test before the event

Registration no longer collects email, so the console no longer shows email
health, resend or a test form. These steps apply to the owner-only API only:

1. Sign in as an owner and keep the session cookie.
2. `POST /api/admin/email/test` with `{"to":"you@example.com"}`.
3. The endpoint reports the provider's actual answer:
   - `accepted` with a message id means Resend took the request.
   - a failure shows the provider status and message.
4. Confirm the message arrives in the inbox.

The test action is owner-only, rate-limited (5 per 10 minutes) and never creates
a ticket or pass link.

## 5. Troubleshooting

| Symptom | Likely cause | Action |
| --- | --- | --- |
| Console says not configured | `RESEND_API_KEY` or `EMAIL_FROM` empty | Set both, restart the service. |
| Sender warning | Still `onboarding@resend.dev` | Verify a domain and change `EMAIL_FROM`. |
| Jobs stay **Queued** | Worker disabled, or worker cannot reach the database | Check `EMAIL_WORKER`, `/api/admin/health`, server log. |
| Jobs **Retry** then fail | Wrong key, unverified domain, provider outage | Read the recorded provider error, fix, then **Retry failed**. |
| Test accepted but no inbox mail | Spam, DMARC/DKIM problem, or delivery not yet confirmed | Check Resend logs and the webhook; do not claim delivery. |
| Pass link is `localhost` | `PUBLIC_BASE_URL` missing | Set the public HTTPS origin and retry. Do not reprint passes with a local URL. |
| Delivery confirmed never rises | Webhook secret missing or wrong | Set the secret, resend the webhook from Resend. |

Resend free tiers have daily caps. One email per attendee; check the provider
dashboard on the day.

## Guarantees

- A provider failure never loses a registration or a ticket.
- A resend reuses the same job and the same ticket.
- Two workers cannot send one job at once.
- A job stuck in `processing` after a crash is reclaimed after five minutes.
- Error text is stored without secrets or bearer tokens.
- `sent` is never presented as `delivered`.
