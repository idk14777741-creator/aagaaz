# Event night runbook · 14 December 2026

## Before the doors

- [ ] `npm run typecheck`, `npm test`, `npm run build` pass on the deployed commit.
- [ ] The site loads over **HTTPS**; `/api/health` returns `{"ok":true}`.
- [ ] `/api/admin/health` (signed in) shows database ok, email configured, queue
      processing, public URL and ticket configuration set.
- [ ] Database is the real Postgres — the startup log must not say “embedded”.
- [ ] Every organiser signs in with **their own email and password**. Do not
      share one account. Sessions last 12 hours.
- [ ] As owner, open **Organisers** and confirm each door volunteer has an active
      `staff` account. Deactivate anyone who has left.
- [ ] Send one test email to a real inbox and confirm it arrives.
- [ ] Open the site once to wake a sleeping free-tier host.
- [ ] Scan one real pass end to end: `Entry recorded`. Then correct it from
      Attendees so the student is not pre-checked-in.
- [ ] Export the attendee CSV to each organiser phone (Attendees → Export CSV).
- [ ] Decide the door layout: one scanner per queue, one manual-entry device.
- [ ] Confirm the planning target in the console is only a planning number.

## Registration policy on the night

- Students need only their **name and email**. There is no roster to check.
- If someone registered twice with the same name and email, the system replayed
  the first pass and queued it again — nothing was duplicated.
- If two different people share a mailbox, both get their own pass. That is
  intentional.
- To stop registration (not because of a number, only for an operational
  reason): **Console → Pause registration**. Resume the same way. The 85-person
  planning target never blocks anyone.

## At the door

**Scanning.** Console → Scanner → *Start camera*. Allow camera access.

| Screen | Meaning |
| --- | --- |
| **ENTRY RECORDED** (green) | First scan. Admit. |
| **ALREADY CHECKED IN** (amber) | Used before; time and organiser are shown. Do not admit again. |
| **INVALID PASS** (red) | Not a pass from this event. Find the student by name. |
| **REVOKED** (red) | The pass was voided by an organiser. Do not admit; escalate. |

Several organisers can scan at the same time. If two devices scan the same pass
simultaneously, exactly one gets `Entry recorded`; the other gets `already
checked in`. Only one admission is counted.

**Fallbacks, in order**

1. Type the printed code `AAG-XXXX-XXXX` under the QR.
2. Paste the pass link (`…/t/…`).
3. Find the student in **Attendees** and use *Check in manually*.

**Wrongly checked in?** Attendees → open the record → **Correct check-in**. This
voids the active attendance row and records who corrected it. Do not try to
delete history; the audit trail is intentional.

**Shared or leaked pass?** Attendees → **Revoke**. Scanning is refused from then
on. **Restore** reverses it if it was a mistake.

**If the network drops.** The scanner and the check-in write both need the
server. Nothing is recorded offline — do not run a parallel paper list as if it
were synchronised. Keep one person with the exported CSV and record arrivals on
paper, then re-enter them with *Check in manually* when the connection returns,
in the order they arrived.

**If a student cannot find their pass.** Use **Find my invitation** with the
email they registered with. The response is always generic; if a registration
exists, the existing pass is queued to that address. It never displays the link
in the browser and never issues a second ticket.

**If email is down.** Registration and passes still work. Students can download
from the pass page immediately; the queue retries later. Do not create a second
registration to “resend”.

## Email on the night

- Watch **Console → email health**: queued, sending, accepted by provider,
  retrying, permanently failed, delivery confirmed. "Accepted" is not
  "delivered"; only the webhook confirms delivery.
- **Retry failed** re-queues the failed jobs. It never mints a ticket.
- A large pending count with a configured provider usually means the key or the
  domain is wrong; check `/api/admin/health`, fix, then retry.

## After the event

- [ ] Export the attendee CSV (attendance, method, timestamps).
- [ ] Pause registration if the site stays online.
- [ ] Keep the database and `TICKET_SECRET`: passes stay verifiable.
- [ ] Take a backup and run the restore drill on it.
- [ ] Note any manual entries or corrections made on paper.

## Quick reference

| | |
| --- | --- |
| Public site | `https://your-domain/` |
| Poster entry | `https://your-domain/?via=qr` |
| A pass | `https://your-domain/t/<token>` |
| Console | `https://your-domain/admin` |
| Health | `https://your-domain/api/health` |
| Add an organiser | Console → Organisers, or `npm run organizer:add -- email "12+ character password" staff` |
| Test email | Console → Email health → Send test |
| Pause registration | Console → Pause, or `REGISTRATION_OPEN=false` |
| Retry email | Console → Retry failed |
