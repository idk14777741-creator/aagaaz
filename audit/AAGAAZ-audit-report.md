# AAGAAZ — technical & experience audit preparation

**Prepared:** 6 December 2026
**Revised:** 6 December 2026 — the defects in §5.1 are fixed in this build; the archive and shots 06/07 were rebuilt (§3.6, §8).
**Project:** AAGAAZ · 始まり — The Beginning
**Event:** 14 December 2026 · Engineering Seminar Hall, Sapkal Knowledge Hub, Nashik
**Scope:** evidence collection only. No feature, schema, visual or API changes.

---

## 0. Snapshot

| | |
| --- | --- |
| Stack | React 18 + Vite 5 + TypeScript, GSAP, canvas invitation renderer; Hono on Node 20; PostgreSQL (PGlite locally); Resend; `qrcode`, `html5-qrcode`, `jspdf` |
| Source size | 59 project files under `src/ server/ shared/ db/ scripts/ docs/ public/`; ~10.7k lines of TS/TSX/CSS/SQL/MJS/Markdown |
| Runtime used for checks | Node **20.18.1**, npm **10.8.2**, Google Chrome **158.0.8127.108** (macOS, headless) |
| Build under test | `npm run build` → `dist/` + `dist-server/server.js` (70.8 kB) |
| Archive | `AAGAAZ-source-2026-12-06.zip` (rebuilt from the fixed build, §8) |
| Evidence | `screenshots/` (16 PNGs), `aagaaz-walkthrough.mp4` (pre-fix screen recording), `verification/` (raw JSON incl. `animation-fixes.json`, build log) |

There is no Git repository in the working folder, so the archive is the snapshot.

---

## 1. How this evidence was produced

1. **Build and types** were run unchanged from the project scripts.
2. A **throwaway production instance** was started from `dist-server/server.js` with a fresh PGlite database in `/tmp`, production mode, a test `TICKET_SECRET`, and a seeded **synthetic** roster (six names, one deliberately invalid CSV row). No local `.data` database and no real student data were read or written.
3. A **43-check HTTP harness** exercised the public API, roster import, registration, recovery, tickets, check-in, attendee management, CSV export, routing and rate limits.
4. A **real Chrome session** (Playwright Core) drove the built app at **1440×900** and **390×844 @2×** and captured the screenshots.
5. The organiser console was opened with a real session cookie obtained from the API. The login form itself was not typed into.
6. The screen recording found in the Desktop recents was inspected frame-by-frame and re-encoded (see §4.3).
7. After the owner reported a flicker while the crossing assembles and a broken identity scene after choosing a side, both were reproduced frame-by-frame, fixed and re-verified against the **production build** (§3.6).

The harnesses were throwaway scripts outside the project (`/tmp`) and are **not** part of the repository. Raw output is copied into `verification/` so the numbers can be checked.

**Caveat about the capture environment:** headless Chrome on this machine renders this compositing-heavy page at a few frames per second. GSAP timelines occasionally stalled mid-scene, which broke several *automation* steps (not the page's logic). Those cases are listed in §3.4 with the corrective check that was run. Real-device smoothness was **not** measured.

---

## 2. Implementation inventory

Status vocabulary: **Implemented** = code path complete; **Partial** = works but has a known gap; **Verified** = exercised in this audit. “Tested” never means “assumed”.

### 2.1 Experience

| Area | Relevant source | Status | Tested in this audit | Known limitations |
| --- | --- | --- | --- | --- |
| **QR entry portal** (`/?via=qr`) | `src/experience/Portal.tsx`, `Experience.tsx`, `src/styles/experience.css` | Implemented | Rendered at 1440×900 (shot 01); manual **Enter now** exits it | The 2.1 s auto-advance + 1.3 s zoom was not observed firing in the stalled headless session; needs a normal browser. The lattice is decorative, not a scannable code. |
| **Gateway** (`/`) | `Gateway` in `Experience.tsx`, `public/art/torii.jpg`, `Atmosphere.tsx` | Implemented | 1440×900 and 390×844; wordmark, date, venue, dress code read from the DOM | None observed beyond animation/perf caveats. |
| **The Crossing — desktop** | `src/experience/Crossing.tsx` (`Split`, `Torii`), `experience.css` | Implemented | Pointer seam at rest 50.000 %, Sakura-favoured 46.635 %, Midnight-favoured 54.513 %; selection reaches identity; shots 03–05; arrival and exit re-checked frame-by-frame after the fix (§3.6) | Torii silhouette is very low-contrast in the mist at rest (may be intentional). No Firefox/Safari check. |
| **The Crossing — mobile** | `Crossing.tsx` (`Deck`), `experience.css` | Implemented | 390×844: exactly 2 slides, `docWidth 390 = innerWidth`, slide width 390, HUD `01 / 02` → `02 / 02`, no horizontal page overflow; shots 10, 10b | Switched slides with a real mouse-wheel scroll; **a real finger swipe / iOS Safari / Android Chrome was not tested**. Tap-target sizes not measured. |
| **Sakura / Midnight visual systems** | `shared/event-config.ts`, `src/styles/base.css`, art in `public/art/` | Implemented | Both worlds rendered in gateway, crossing, identity, pass and invitation | Colour contrast was not audited. Typography depends on Google Fonts (network). |
| **Identity / registration scene** | `Identity` in `Experience.tsx`, `components/Field.tsx` | Implemented | Both worlds reached from the crossing and captured (06, 07, re-taken after the fix); form submitted through the UI end-to-end | The 1440×900 overflow (1027 px tall) is **fixed**: the page is 900 px with the caption and legal line inside the fold (§3.6). |
| **Reduced motion** | `src/lib/motion.ts`, guards in `Portal`, `Crossing`, `Experience`, `PassPage` | Implemented | `prefers-reduced-motion: reduce` matched; identity reached with no exit animation | Transition timing could not be measured meaningfully in headless (4.2 s to first paint, dominated by environment). |
| **Keyboard path** | `Crossing.tsx` side buttons, focus styles | Implemented | Focus ring `2px solid rgb(192, 80, 63)`; accessible name present; **Enter fired a click and reached identity** | No skip link. No screen-reader pass. |

### 2.2 Registration and data

| Area | Relevant source | Status | Tested in this audit | Known limitations |
| --- | --- | --- | --- | --- |
| **Registration + roster verification** | `server/routes/public.ts`, `server/repo.ts` (`registerStudent`), `server/lib/normalize.ts` | Implemented | 404 `roll_not_found`, 403 `email_mismatch`, 422 invalid input, valid Sakura + Midnight, duplicate returns same pass, two concurrent requests return one pass; UI submission issued `Meera Joshi` a Sakura pass | Only a synthetic six-row roster was used. No real class list. |
| **Invitation artwork** | `src/lib/invitation/render.ts`, `components/InvitationCanvas.tsx` | Implemented | Both themes rendered to a 1728×2445 preview canvas; sampled pixels confirm paint (129,027 / 41,858 non-black samples); shots 08/09 | Long-name fitting was not visually re-inspected this pass. The preview is canvas-only (not selectable text). |
| **PNG / PDF export** | `src/lib/invitation/download.ts` | Implemented | PNG **9,639,203 bytes** (`AAGAAZ-SAKURA-Aarav-Deshmukh.png`); PDF **814,834 bytes**, `%PDF-` header | PDF is a raster JPEG in an A4 page, not vector. 9.6 MB PNG is heavy for a phone. No print proof. |
| **QR ticket** | `server/lib/tokens.ts`, `render.ts` QR plate, `qrcode` | Implemented | QR payload is `<origin>/t/<token>` only; token/code/link all resolve; no PII in QR or public JSON | **Not scanned with a physical camera.** Print size/contrast untested. |
| **Ticket recovery** | `POST /api/invitation`, `experience/InvitationLookup.tsx` | Implemented | Same token returned for the right roll+email; `not_registered` and `email_mismatch` handled | The dialog UI was not exercised this audit (the recording shows it at ~20 s). |
| **Email delivery** | `server/lib/mail.ts`, `admin.ts` (`/email/retry`) | Implemented, **unconfigured** | Registration records `email.status = "disabled"`, `configured: false` | **No real email was sent.** Deliverability, domain verification, bounces and provider limits are untested. |
| **Organiser authentication** | `server/lib/auth.ts`, `routes/admin.ts`, `src/admin/Login.tsx` | Implemented | 401 unauthenticated; wrong password 401; foreign Origin 403; session cookie flags; `/me` returns owner | The login **form** was not typed into (cookie injected). No password-reset UI (CLI only). No 2FA. |
| **Attendee management** | `src/admin/Attendees.tsx`, `routes/admin.ts`, `repo.ts` | Implemented | List total, case-insensitive search, world/status filters, per-attendee detail, CSV export | Table/detail **UI** not captured this pass. List capped at 500 rows with no pagination. |
| **QR check-in** | `src/admin/Scanner.tsx`, `repo.ts` (`checkInByToken`) | Implemented | Verify → valid; check-in → `new`; repeat → `duplicate`; fake code → `invalid`; printed `AAG-XXXX-XXXX` works | **Camera path untested** (no camera, needs HTTPS). Scanner UI not exercised. |
| **Manual check-in** | `Attendees.tsx`, `POST /attendees/:id/checkin` | Implemented | First call `new`, second `duplicate`, method `manual`, organiser recorded | No undo. |
| **CSV export** | `server/lib/csv.ts`, `routes/admin.ts` | Implemented | UTF-8 BOM (`EF BB BF`), uppercase rolls, ISO timestamps, 5 data rows | No formula-injection escaping (§5.8). |
| **Roster import** | `src/admin/Roster.tsx`, `repo.ts`, `csv.ts` | Implemented | Preview 6 create / 1 rejected; import 6 created; re-import 6 unchanged; missing-header message | UI not exercised this pass; 2 MB cap; custom parser. |
| **Database** | `db/migrations/0001_init.sql`, `server/db.ts`, `migrate.ts` | Implemented | Fresh PGlite database migrated on boot; all constraints/indexes active | **No real PostgreSQL/Supabase instance was contacted.** PGlite is single-connection and non-durable. |
| **Security model** | `tokens.ts`, `auth.ts`, `server/index.ts`, migration RLS | Implemented | CSP, nosniff, frame denial, permissions policy, HTTP-only cookie, token hash + AES-GCM, origin checks, JSON 404 | See §5.8 for residual concerns. |
| **Responsive layout** | `experience.css`, `admin.css` | Partial | 1440×900 and 390×844; no sideways page overflow on either | 360/320 px, landscape, tablets and safe-area insets not tested. |
| **Accessibility** | markup across `src/`, `motion.ts` | Partial | Visible focus; Enter activation; reduced motion; aria labels on split headline, doors, QR, canvas | No axe/Lighthouse/screen-reader run; contrast unmeasured; off-screen deck slide remains focusable (§5.6). |

---

## 3. Verification results

### 3.1 Types and build — passed

```
npm run typecheck   → TYPECHECK_EXIT=0
npm run build       → BUILD_EXIT=0  (Vite 523 modules, dist-server 70.8 kB)
```

Full log: `verification/build.log`, refreshed after the fixes (§8); both still pass.

### 3.2 API suite — 43 / 43 passed

Production bundle, `NODE_ENV=production`, fresh embedded Postgres, port 3104. Raw output: `verification/api-tests.json`.

| Group | Checks | Result |
| --- | --- | --- |
| Health / config / headers | health, honest empty-roster config, CSP + nosniff + frame + camera policy, SPA HTML | 4 pass |
| Organiser auth | 401s, wrong password, cross-origin 403, login, session, cookie | 6 pass |
| Roster | preview, missing header, import, idempotent re-import, config count | 5 pass |
| Registration | unknown roll, email mismatch, 422, Sakura, duplicate, Midnight, concurrent race, long name, fifth student | 9 pass |
| Public ticket | name/world visible, no email/roll/no-store, invalid token 404 | 2 pass |
| Recovery | same pass, not registered, email mismatch | 3 pass |
| Attendees | list, search, filters, detail | 4 pass |
| Check-in | verify, printed code `new`, duplicate, invalid, manual `new`+`duplicate`, ticket reflects it | 6 pass |
| Stats / export / routing / limits | exact counts, checked-in filter, CSV BOM, SPA deep link, JSON 404, 429 throttle | 4 pass |

Notable observations from the run:

- Concurrent registration for the same student returned **one token and one code**.
- Public ticket JSON contained neither the student’s email nor roll number; it **does** contain `checkedInBy` (an organiser email) — see §5.8.
- Registration with no Resend key returned `email: { status: "disabled", configured: false }`, not a fake “sent”.
- Stats matched the writes exactly: roster 6, registrations 5, checked in 2, pending 3, not registered 1, attendance 40 %, Sakura 2 / Midnight 3.

One earlier run reported the CSV BOM check as failed. That was a **harness bug**: `Response.text()` strips a UTF-8 BOM. Reading the raw bytes showed `EF BB BF`. The harness was corrected and the clean 43/43 run is the one above.

### 3.3 Browser checks — what actually rendered

| Check | Result | Evidence |
| --- | --- | --- |
| QR portal renders | **Pass** | `01-qr-portal.png` |
| “Enter now” leaves the portal | **Pass** | `02-gateway.png` |
| Gateway content | **Pass** — AAGAAZ / 14 DECEMBER 2026 / Engineering Seminar Hall / dress code | `02-gateway.png`, DOM text |
| Crossing at rest | **Pass** — seam 50.000 % | `03-crossing-rest.png` |
| Pointer favours Sakura | **Pass** — seam 46.635 %, Sakura side lifts | `04-crossing-sakura.png` |
| Pointer favours Midnight | **Pass** — seam 54.513 %, Midnight side lifts | `05-crossing-midnight.png` |
| Sakura selection → identity | **Pass** — `data-world="sakura"`, art `/art/sakura-wide.jpg` | `06-identity-sakura.png` |
| Midnight selection → identity | **Pass** — `data-world="midnight"`, art `/art/midnight-wide.jpg` | `07-identity-midnight.png` |
| Sakura invitation | **Pass** — canvas 1728×2445, pass code, QR | `08-invitation-sakura.png`, `08b-…-full.png` |
| Midnight invitation | **Pass** | `09-invitation-midnight.png`, `09b-…-full.png` |
| PNG export | **Pass** — 9,639,203 bytes | download captured by the harness |
| PDF export | **Pass** — 814,834 bytes, `%PDF-` header | download captured by the harness |
| Mobile crossing | **Pass** — 2 slides, one per viewport, HUD 01/02 → 02/02, no page overflow | `10-mobile-crossing.png`, `10b-…-second.png` |
| Mobile selection → registration | **Pass** | `11-mobile-registration.png` |
| Registration through the real form | **Pass** — Meera Joshi, Sakura, navigated to her pass | `11b-mobile-pass.png` |
| Organiser dashboard | **Pass** — live SQL counts 6 / 6 / 2 / 4, 33.3 %, world split 3/3 | `12-organiser-dashboard.png` |
| Keyboard | **Pass** — focus ring `2px solid rgb(192, 80, 63)`, Enter produced a click and the Sakura identity appeared | `verification/keyboard-reduced-motion.json` |
| Reduced motion | **Pass (functional)** — media query matched, no exit transition, identity appeared | same file |
| Console errors during captures | **None observed** | `verification/ui-capture.json` |

**Identity layout finding (was a defect, now fixed):** at 1440×900 the identity page originally measured **1027 px tall**, with the artwork caption block starting at **y ≈ 901.86**, just below the 900 px viewport — the shots from that pass showed the artwork without its “FIRST LIGHT / SAKURA — KYOTO / Where the morning begins.” plate and the form’s legal line clipped. The scene now fits the viewport (**900 px**; caption bottom 864, legal line bottom 755.25) and shots 06/07 were re-taken from the fixed build. See §3.6 and §5.1.

### 3.4 Automation steps that failed for environmental reasons

Reported here so nobody mistakes them for product passes or product failures:

| Step | What happened | Corrective check |
| --- | --- | --- |
| Crossing capture (second pass) | Playwright’s actionability wait timed out on the gateway CTA while the ambient animation never settled; the click had already navigated, so the fallback could not find the button. | The first pass completed the crossing and recorded the seam values; shots 03–05 were produced there. Direct DOM clicks were used afterwards. |
| Keyboard | Same click timeout in the combined pass. | Isolated run: focus ring read, Enter produced a click event, identity mounted. **Passed.** |
| Reduced motion | 12.3 s recorded in the combined pass because the click step had timed out; a later context creation hit a closed browser. | Isolated run with a fresh browser: media matched, identity appeared with no transition. Timing (4.2 s) reflects headless rendering, not animation. |
| Identity string assertions | Compared uppercase copy (“FIRST LIGHT”) against mixed-case DOM text (“First light”). | DOM `data-world`, art path and screenshots confirm the scenes. |

The portal’s **auto-advance** was never observed to complete in headless; do not treat it as verified.

### 3.5 Not tested — requires real world or credentials

- Real email send, domain verification, deliverability, bounces, provider rate limits.
- Real PostgreSQL/Supabase: migrations, RLS behaviour, pooling, TLS.
- Physical camera QR scan, printed QR legibility, permission prompts, camera switching.
- Finger swipe on iOS Safari / Android Chrome; 360 px and landscape; notch/safe-area behaviour.
- Production deployment, HTTPS, host sleeping, CDN/proxy compression.
- Load, memory on low-end phones, animation frame rate on real hardware.
- Screen reader, axe/Lighthouse, contrast ratios.
- Print output of PNG/PDF.
- Portal auto-advance timing.

### 3.6 Animation and layout defects found and fixed

The owner’s recording (`aagaaz-walkthrough.mp4`) showed two things that looked wrong: a flicker while the crossing assembles, and a “glitched” identity scene after a side is chosen. Both were real; both were reproduced, measured and fixed in the build shipped in the archive. A third, related conflict surfaced while tracing them.

**A. Light painted before the worlds (crossing arrival).** The arrival timeline faded `.crossing__layer` — the two full-bleed photographs — but not the four light elements above them: `.crossing__haze` (dawn and night), `.crossing__mist`, `.crossing__seam` and `.crossing__halo`. For roughly half a second the composition painted milky glow blobs, a bright seam and the ghost of the headline over near-black, then the photographs faded in behind them. Per-frame trace before the fix: layer opacity `0.07 / 0.00` while the dawn haze was already at `1.00`. Fix: those four elements joined the same arrival timeline one step behind the layers, with the gate, headline and side copy following, so the scene assembles as one composition.

**B. The identity scene could freeze half-built.** After a side was chosen the photograph stayed at `opacity 0.40`, `scale 1.16`, and every child of `.identity__panel` at `opacity 0` — an empty right half over a dimmed plate. Cause: the entrance timeline was killed on effect cleanup with `timeline.kill()`, which leaves the inline `from` values in place; React’s development double-mount then replayed `gsap.from` toward those already-mutated values. Fix: the entrance runs inside `gsap.context(..., art)` and is reverted with `context.revert()` — the pattern `Crossing` already used — so a second mount starts from the stylesheet values.

**C. Arrival and departure tweens fought.** A click during the arrival left the arrival tween running while the exit tween wrote `opacity: 0` to the same headline and haze, so the two interpolated against each other. Fix: `select()` completes the arrival (`progress(1)`) before the departure starts.

Verification of the fixes, against the **production build** (`dist-server/server.js`, fresh PGlite, 1440×900, headless Chrome; raw data in `verification/animation-fixes.json`):

| Check | Before | After |
| --- | --- | --- |
| Dawn haze vs world opacity during arrival | haze `1.00` with layers at `0.07 / 0.00` | haze tracks the layers — `0.00` → `0.64` → `0.94` → `1.00` — and is never ahead of them (44 frames sampled) |
| Identity art opacity / scale after choosing | `0.40` / `1.16` | `1.00` / `1.00` (`matrix(1, 0, 0, 1, 0, 0)`) |
| Identity panel children after choosing | all `0.00` | all `1.00` |
| Same, after “Change world” and choosing again 220 ms into the arrival | frozen | fully settled, both worlds |
| Identity page at 1440×900 | 1027 px; caption at y ≈ 901.86, legal line clipped | 900 px; caption bottom 864, legal line bottom 755.25, no horizontal overflow |
| Console errors during the run | — | none |

Shots 06 and 07 in `screenshots/` were re-taken from this build.

Not verified: Firefox and Safari, and the shimmer of the blurred seam/haze on a real GPU. Every measurement above is headless Chrome with software rasterisation, which also renders the first frames of an arrival late; real-device smoothness was not measured, as in §3.5.

---

## 4. Visual evidence

### 4.1 Screenshots (actual rendered output, not mockups)

| File | Viewport | Shows |
| --- | --- | --- |
| `01-qr-portal.png` | 1440×900 | QR portal, lattice, scan band, “Enter now” |
| `02-gateway.png` | 1440×900 | Gateway: torii, wordmark, date, venue, dress code, CTA |
| `03-crossing-rest.png` | 1440×900 | Crossing at rest, seam centred, both worlds |
| `04-crossing-sakura.png` | 1440×900 | Seam leaning left, Sakura favoured |
| `05-crossing-midnight.png` | 1440×900 | Seam leaning right, Midnight favoured |
| `06-identity-sakura.png` | 1440×900 | Sakura identity scene, caption and legal line inside the fold (re-taken after the fix) |
| `07-identity-midnight.png` | 1440×900 | Midnight identity scene (re-taken after the fix) |
| `08-invitation-sakura.png` | 1440×900 | Sakura pass page with rendered invitation |
| `08b-invitation-sakura-full.png` | 1440×1078 | Full pass page |
| `09-invitation-midnight.png` | 1440×900 | Midnight pass page |
| `09b-invitation-midnight-full.png` | 1440×1078 | Full pass page |
| `10-mobile-crossing.png` | 390×844 @2× | Mobile deck, slide 01 — First light |
| `10b-mobile-crossing-second.png` | 390×844 @2× | Slide 02 — After hours, HUD 02/02 |
| `11-mobile-registration.png` | 390×844 @2× | Mobile registration scene |
| `11b-mobile-pass.png` | 390×844 @2× | Pass issued through the form |
| `12-organiser-dashboard.png` | 1440×900 | Live dashboard with real SQL counts |

Shots 06/07 were captured again from the fixed production build (§3.6); the other screens are scenes whose code the fixes did not touch.

The mobile files are 780×1688 pixels because they were captured at device scale factor 2.

### 4.2 What is not pictured

- Organiser attendee table, scanner, roster preview and recovery dialog (the latter appears in the recording).
- Any camera/scan state.
- Reduced-motion presentation.
- Print output.

### 4.3 Screen recording

`aagaaz-walkthrough.mp4` (delivered next to the ZIP; **not** inside it to keep the source archive lean).

- Original: 29.3 s, 3420×1902, H.264, 139.5 MB.
- Re-encoded at 1280×720, ~20 MB.
- Frames sampled at 1 s, 10 s, 20 s and 25 s show: the gateway, the identity scene, the **“Find your invitation”** dialog over the crossing, and the **organiser sign-in** screen.
- It is a real recording of the app, not a mockup. It is not a substitute for the missing checks above (no camera, no email, no deployment).
- **It was recorded before the fixes in §3.6** and shows both of them: the light painting before the worlds while the crossing assembles, and the half-built identity scene after a side is chosen. It is kept as the report of the defect, not as a picture of the current build.

---

## 5. Known issues and limitations

### 5.1 Bugs / defects found

**Fixed in the build shipped here** (cause, measurement and verification in §3.6):

1. **Identity scene overflowed a 900 px-tall viewport.** It measured `scrollHeight: 1027` at 1440×900; the artwork caption began at y ≈ 901.86, so the world name/tagline were hidden until the user scrolled, and the form’s legal line was clipped. Now 900 px with the caption and legal line inside the fold at 1440×900, 1280×800, 1440×1050 and 940×1024; the 390×844 phone layout is unchanged.
2. **The crossing painted light before the worlds.** Haze, mist, seam and halo faded in ahead of the photographs, producing the flicker in the recording (§3.6 A).
3. **The identity scene could freeze half-built** at art `0.40` and panel children `0.00` after choosing a side (§3.6 B); the arrival and departure tweens could also run against each other (§3.6 C).
4. **`.env.example` began with a stray `[TEMPLATE]` line.** Removed during packaging (§8). It was inert (dotenv ignores it) but confusing.

**Open**

5. **No runnable automated test suite is committed.** `docs/TESTING.md` describes checks and the README/STATUS refer to a “36-assertion” suite, but there is no test file or `test` script in the repository. The suite was a development-time harness. This is the biggest reproducibility gap for a reviewer.
6. **Portal auto-advance unverified.** Code schedules a GSAP timeline with a 2.1 s delay; in the stalled headless session it did not progress. The manual “Enter now” control works. Should be confirmed in a normal browser before the event.

### 5.2 Incomplete / blocked externally

- **Email** — implemented but unconfigured; every registration records `disabled`. No message has ever been delivered from this build in this audit.
- **Durable database** — only PGlite was exercised. `DATABASE_URL` and Supabase are untested.
- **Deployment** — no host, domain or HTTPS was configured. `docs/DEPLOYMENT.md` is a plan, not a verified runbook.
- **Official roster** — absent by design; a synthetic six-row roster was used. No real student data is in the archive.
- **Camera scanning** — no camera available; scanner code and manual fallback exist but the camera path is unverified.
- **PDF in email** — deliberately not implemented; the email links to the pass.

### 5.3 Visual inconsistencies

- The torii silhouette at the crossing is extremely low-contrast against the mist at rest; it reads more as a shadow than a gate on a dim display. Subjective, but relevant to the “the gate is the seam” concept.
- On the pass page, the invitation preview is tall and pushes the pass metadata below the fold on a laptop; on mobile the download buttons take two full rows.
- Mixed typographic scale in the dashboard warning notices (small all-caps labels against long sentences) is dense but legible.

### 5.4 Animation concerns

- The two defects the owner spotted — the crossing flicker and the half-built identity — are fixed and measured (§3.6). The repairs are timing and state only: no scene, copy, asset or layout design changed.
- All scene transitions depend on GSAP + `requestAnimationFrame`. If the tab is backgrounded or the compositor stalls, timelines pause mid-state; in headless this produced invisible artwork captions and non-navigating selections. A real browser should be checked on low-end Android.
- `Atmosphere` particles run continuously on the gateway, crossing and mobile slides (unless reduced motion). No frame-rate or battery measurement was made.
- The portal auto-advance is a timed animation, not a user-triggered transition; a slow first paint can eat the effect or leave the overlay up.
- GSAP cleanup is implemented (`context.revert()`, timeline kill) and no leak was observed, but no long-session test was run.
- Reduced motion removes the exit transition but keeps the static composition; correct behaviour, verified only by code path and the isolated check.
- Firefox and Safari, and the shimmer of the blurred seam/haze on a real GPU, remain unverified: every animation check was headless Chrome.

### 5.5 Mobile usability

- Real touch swipe untested. The deck uses native `overflow-x` + `scroll-snap`, which is the right foundation, but iOS momentum/snap behaviour needs a device.
- Only 390 px was checked. 320/360 px, landscape and display cutouts are untested. Safe-area insets are applied to bottom padding in four experience rules, but notch/landscape behaviour has not been verified.
- The “switch world” control is a small text button in the HUD; its touch target may be under 44 px (not measured).
- The mobile identity form is long; the submit button sits below the fold on 844 px, which is acceptable but worth confirming.
- Off-screen deck slide content is still in the DOM and focusable by keyboard/screen reader (§5.6).

### 5.6 Accessibility gaps

- No axe/Lighthouse/WAVE run; contrast was not measured. Several labels use `--ivory-38`/`--ivory-55`, which are likely below WCAG AA for small text.
- No skip link; long single-page scenes rely on scroll.
- The mobile deck’s second slide is present and its “enter” button is tabbable even when off-screen.
- Form errors use `role="alert"` and `aria-invalid`; good. Success is a navigation, not an announcement.
- The canvas invitation has an `aria-label`, but the artwork’s typographic content is not available as text (name/world are repeated in the page).
- `lang="ja"` is used on the gateway Japanese text; other Japanese glyphs are decorative and hidden.
- Reduced motion is supported and was checked.
- Focus ring is visible and strong (confirmed).

### 5.7 Performance concerns

- No compression is applied by the Node static handler; `dist/assets/index-*.js` is 342 kB and the lazy jsPDF chunk 357 kB. A host/CDN may compress these, but the app server does not.
- Invitation preview canvas is 1728×2445 (~16.9 M pixels, roughly 68 MB backing store); the exported PNG is 9.6 MB. On a low-memory phone this is a risk, and the file is large to download/share.
- No `srcset`/AVIF/WebP; art files are 90–172 kB each, so this is modest, but a phone on a weak network still pays for the poster plus the wide image on the pass page.
- Dashboard polls every 25 s while visible.
- No load test; 85 guests are unlikely to stress the API, but the door device and venue network are unknown.
- Headless cold mount took 10–15 s in software rendering; this is **not** representative of hardware-accelerated Chrome and should not be quoted as a real load time.

### 5.8 Security considerations

**Strong points**

- 32-byte bearer token; QR carries only `/t/<token>`.
- SHA-256 hash for lookup **and** AES-256-GCM ciphertext for re-download; a DB dump alone cannot recreate scannable passes.
- No PII in QR or public ticket JSON (name/world/state only).
- One pass per student enforced by transaction + unique constraints.
- scrypt password hashes; 12-hour HTTP-only `SameSite=Lax` session cookie (Secure on HTTPS).
- Origin checks on admin mutations; same-origin API only; CSP, nosniff, frame denial, camera-only permissions policy.
- Rate limits on register, invite lookup, ticket view and login.
- RLS enabled with zero policies; `anon`/`authenticated` revoked.

**Residual concerns**

1. **Organiser email leaked on the public pass.** `GET /api/t/:token` returns `checkedInBy` (the organiser’s email) to anyone holding the pass link. Consider returning a display name or “an organiser” instead.
2. **Rate limiting is per-process, in memory**, keyed on `X-Forwarded-For` without trusting/validating the proxy. It resets on restart and is ineffective across multiple instances; if the header is client-controlled at the edge, limits are bypassable.
3. **Remote PostgreSQL TLS uses `rejectUnauthorized: false`** (`server/db.ts`). This accepts any certificate for non-localhost hosts; a MITM could impersonate the database. Pin the provider CA or enable verification.
4. **CSV export has no formula-injection escaping.** Values beginning with `=`, `+`, `-`, `@` are written raw; opening the export in Excel could execute a formula. The roster is organiser-supplied, so likelihood is low, but it is a known hardening gap.
5. **No ticket void/revoke action in the console**, although `tickets.status` supports `void`. A compromised pass can only be handled at the door.
6. **Bearer links never expire** and there is no per-ticket revocation; anyone with the URL can view the pass and its check-in state.
7. **No CSRF token.** `SameSite=Lax` + Origin checks are reasonable, but not defense-in-depth.
8. **No HSTS header** at the app layer (host must provide it). No `Content-Security-Policy` on API responses (fine) and `style-src 'unsafe-inline'` is required by the design.
9. **Bootstrap password** can remain in `.env` after the first organizer is created; docs advise removing it.
10. **No audit log** beyond `attendance.checked_in_by`; admin reads/exports are not recorded.

### 5.9 Deployment requirements

- Node **≥ 20.10**, `npm ci`, `npm run build`, `npm start`.
- PostgreSQL (Supabase or any Postgres) reachable from the host; migrations run at boot from `db/migrations`.
- `TICKET_SECRET` fixed and stable (changing it invalidates every issued pass link).
- `PUBLIC_BASE_URL` set to the public HTTPS origin (QR codes and emails).
- **HTTPS is mandatory** for the camera; host must not sleep before doors.
- Single instance recommended (in-memory rate limits; PGlite is not durable).
- Required env: `NODE_ENV=production`, `DATABASE_URL`, `TICKET_SECRET`, `PUBLIC_BASE_URL`; email: `RESEND_API_KEY`, `EMAIL_FROM`; optional `EMAIL_REPLY_TO`, `REGISTRATION_OPEN`, `THEMES`, `ORGANIZER_*`.
- No Dockerfile is committed; `docs/DEPLOYMENT.md` includes one.

### 5.10 External services still needing credentials

| Service | Needed for | State |
| --- | --- | --- |
| PostgreSQL / Supabase | Durable data | Not configured; PGlite used |
| Resend + verified domain | Confirmation emails | Not configured; status `disabled` |
| HTTPS host (Render/Fly/VPS) | Public site + camera | Not deployed |
| Google Fonts | Bodoni Moda, Inter, Barlow Condensed, Noto Serif JP | Loaded from Google; offline fallback exists but changes the look |

### 5.11 Requires physical device testing

- Camera permission, QR scanning, duplicate scan, camera switch, scanner on the door phone in venue light.
- Printed QR legibility from the invitation PNG/PDF.
- iOS Safari and Android Chrome: touch swipe, momentum, `scroll-snap`, safe areas.
- Real email inbox rendering (Gmail/Outlook dark mode).
- Frame rate/battery on a low-end Android.
- Network-drop behaviour at the door (nothing records offline by design).

---

## 6. Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `NODE_ENV` | production | Enables production checks and secure cookies |
| `PORT` | optional | Default 3001 |
| `HOST` | optional | Defaults `127.0.0.1` dev / `0.0.0.0` production |
| `PUBLIC_BASE_URL` | production | Origin in QR links and emails |
| `DATABASE_URL` | production | PostgreSQL/Supabase connection string |
| `PGLITE_DIR` | dev | Embedded DB directory (default `.data/pglite`) |
| `ALLOW_EPHEMERAL_DB` | dev/prod guard | Allows embedded DB in production |
| `TICKET_SECRET` | production | AES-256 key material; must stay stable |
| `ORGANIZER_EMAIL` / `ORGANIZER_PASSWORD` / `ORGANIZER_ROLE` | first boot | Creates the initial owner |
| `REGISTRATION_OPEN` | optional | `false` closes registration |
| `THEMES` | optional | `sakura,midnight` |
| `RESEND_API_KEY` | email | Resend API key |
| `EMAIL_FROM` | email | Verified sender |
| `EMAIL_REPLY_TO` | optional | Reply-to |
| `MIGRATIONS_DIR` | optional | Override migration path |

---

## 7. Reproduce locally

```bash
unzip AAGAAZ-source-2026-12-06.zip
cd AAGAAZ
npm ci
cp .env.example .env
# set TICKET_SECRET (32+ random bytes), ORGANIZER_EMAIL, ORGANIZER_PASSWORD
npm run dev        # client 127.0.0.1:5173, API 127.0.0.1:3001
```

Then sign in at `/admin`, import a roster CSV (`Full Name, Roll Number, Email`), and register. The database starts empty on purpose; there is no seed data.

Production check with a throwaway database:

```bash
npm run build
PORT=3104 NODE_ENV=production ALLOW_EPHEMERAL_DB=true \
  PGLITE_DIR=/tmp/aagaaz-audit-db \
  TICKET_SECRET=<test-secret> PUBLIC_BASE_URL=http://127.0.0.1:3104 \
  ORGANIZER_EMAIL=owner@aagaaz.test ORGANIZER_PASSWORD=<test-password> \
  node dist-server/server.js
```

---

## 8. What changed (all repairs)

Nothing in the product’s features, copy, data model or design changed. Four edits, all repairs:

| File | Change | Why |
| --- | --- | --- |
| `src/experience/Crossing.tsx` | The arrival is one timeline that also fades the haze, mist, seam and halo; `select()` completes it (`progress(1)`) before the departure; a dead cleanup return in the click handler was removed | Stops the light painting before the worlds (§3.6 A) and the arrival/departure fight (§3.6 C) |
| `src/experience/Experience.tsx` | The identity entrance runs inside `gsap.context(..., art)` and reverts on cleanup | Stops the half-built identity after choosing a side (§3.6 B) |
| `src/styles/experience.css` | One media-query block fits the identity scene to the viewport on short wide screens (plate `100svh`, panel scrolls internally, compact rhythm) | Stops the identity scene overflowing a 900 px-tall viewport (§5.1, item 1) |
| `.env.example` | Removed a stray `[TEMPLATE]` first line | Packaging hygiene |

No theme ID, event copy, schema, migration, token logic, API route, invitation renderer, art asset or normal-height design was modified. `npm run typecheck` and `npm run build` are exit 0 after the edits (log refreshed in `verification/build.log`); the 43-check API suite was not re-run because no server or shared file changed.

The archive and shots 06/07 were regenerated from the fixed build; the recording was **not** re-recorded and still shows the defects (§4.3).

The audit harnesses are outside the project (`/tmp`) and are not shipped.

---

## 9. Suggested priorities for the next upgrade

1. ~~Fix the identity scene height at ≤ 900 px so the artwork caption and form footer are visible without scrolling.~~ Done (§3.6).
2. Commit a real automated suite (the 43-check harness is a good starting point) and correct the README’s test claim.
3. Verify email end-to-end with a verified domain, and test one real registration → inbox → pass link.
4. Move to a real Postgres/Supabase instance, run the migration and RLS checks, and fix TLS verification.
5. Test the camera scanner on the actual door phone over HTTPS.
6. Reduce the invitation PNG weight and canvas memory (e.g. 1.5× export, JPEG option for sharing).
7. Address the security residuals: organiser email in public JSON, CSV formula escaping, trusted-proxy rate limiting, ticket void action.
8. Run an accessibility/contrast pass and test a real touch swipe on iOS and Android.
