import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { EVENT, THEMES, isThemeId, type ThemeId } from '../../shared/event-config';
import type { RegistrationResult } from '../../shared/types';
import { api, ApiError, errorMessage } from '../lib/api';
import { useConfig } from '../lib/config';
import { useReducedMotion } from '../lib/motion';
import { Field } from '../components/Field';
import { Atmosphere } from '../components/Atmosphere';
import { SceneChrome } from '../components/Chrome';
import { Portal } from './Portal';
import { Crossing } from './Crossing';
import { InvitationLookup } from './InvitationLookup';

type Stage = 'gateway' | 'crossing' | 'identity';

function readStage(): { stage: Stage; theme: ThemeId | null } {
  if (typeof window === 'undefined') return { stage: 'gateway', theme: null };
  const params = new URLSearchParams(window.location.search);
  const world = params.get('world');
  const theme = isThemeId(world) ? world : null;
  const step = params.get('step');
  if (step === 'identity' && theme) return { stage: 'identity', theme };
  if (step === 'crossing') return { stage: 'crossing', theme: null };
  return { stage: 'gateway', theme: null };
}

function stageUrl(stage: Stage, theme: ThemeId | null): string {
  const url = new URL(window.location.href);
  if (stage === 'gateway') {
    url.searchParams.delete('step');
    url.searchParams.delete('world');
  } else {
    url.searchParams.set('step', stage);
    if (stage === 'identity' && theme) url.searchParams.set('world', theme);
    else url.searchParams.delete('world');
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * The continuous AAGAAZ experience: gateway → crossing → identity → pass.
 * Direct visitors start at the gateway; poster visitors see the QR portal once.
 *
 * Stage changes are pushed into the address bar, so the browser's back button
 * walks the experience backwards (identity → crossing → gateway) instead of
 * leaving the site.
 */
export function Experience() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const reduced = useReducedMotion();
  const viaPoster = params.get('via') === 'qr';

  const initial = useMemo(readStage, []);
  const [portalOpen, setPortalOpen] = useState(viaPoster);
  const [stage, setStage] = useState<Stage>(initial.stage);
  const [theme, setTheme] = useState<ThemeId | null>(initial.theme);
  const [lookupOpen, setLookupOpen] = useState(false);
  const themeRef = useRef<ThemeId | null>(initial.theme);
  themeRef.current = theme;

  const go = useCallback((next: Stage, nextTheme: ThemeId | null) => {
    const resolved = nextTheme ?? (next === 'identity' ? themeRef.current : null);
    window.history.pushState({ stage: next, theme: resolved }, '', stageUrl(next, resolved));
    themeRef.current = resolved;
    setTheme(resolved);
    setStage(next);
  }, []);

  useEffect(() => {
    const onPop = () => {
      const next = readStage();
      themeRef.current = next.theme;
      setTheme(next.theme);
      setStage(next.stage);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  }, [stage, reduced]);

  const chooseWorld = useCallback(
    (id: ThemeId) => {
      go('identity', id);
    },
    [go],
  );

  const openRegistration = useCallback(() => {
    go('crossing', null);
  }, [go]);

  return (
    <div className="experience" data-world={theme ?? 'gateway'}>
      {portalOpen && <Portal onDone={() => setPortalOpen(false)} />}

      {stage === 'gateway' && (
        <Gateway
          onEnter={() => go('crossing', null)}
          onFind={() => setLookupOpen(true)}
        />
      )}

      {stage === 'crossing' && (
        <Crossing
          onSelect={chooseWorld}
          onFind={() => setLookupOpen(true)}
          onBack={() => go('gateway', null)}
        />
      )}

      {stage === 'identity' && theme && (
        <Identity
          key={theme}
          theme={theme}
          onChangeWorld={() => go('crossing', null)}
          onFind={() => setLookupOpen(true)}
          onIssued={(result) => {
            if (result.ticket) {
              navigate(`/t/${result.ticket.token}?reveal=1`);
            }
          }}
        />
      )}

      <InvitationLookup
        open={lookupOpen}
        onClose={() => setLookupOpen(false)}
        onRegister={openRegistration}
      />
    </div>
  );
}

/* ── SCENE B · The gateway ─────────────────────────────────── */

function Gateway({ onEnter, onFind }: { onEnter: () => void; onFind: () => void }) {
  return (
    <section className="act gateway" aria-labelledby="gateway-title">
      <div className="gateway__media">
        <img src="/art/torii.jpg" alt="" width={1392} height={752} decoding="async" />
      </div>
      <div className="gateway__scrim" aria-hidden="true" />
      <SceneChrome onFind={onFind} />
      <div className="gateway__vertical" aria-hidden="true">
        <span>{EVENT.jp}</span>
      </div>
      <Atmosphere world="sakura" />

      <div className="gateway__content">
        <div className="gateway__mark kicker">
          {EVENT.venue.place} · {EVENT.venue.city}
        </div>

        <h1 className="gateway__title" id="gateway-title">
          AAGAAZ
        </h1>

        <div className="gateway__sub">
          <h2>The Beginning</h2>
          <span className="gateway__jp">
            <span className="jp" lang="ja">
              {EVENT.jp}
            </span>
            <span>{EVENT.romaji} — a beginning</span>
          </span>
        </div>

        <p className="gateway__lede">
          The first page — of the year, of the people you have not met yet, of everything
          that comes after.
        </p>

        <dl className="gateway__meta">
          <div>
            <dt className="kicker">Date</dt>
            <dd>
              {EVENT.dateLabel}
              {EVENT.time ? ` · ${EVENT.time}` : ''}
            </dd>
          </div>
          <div>
            <dt className="kicker">Venue</dt>
            <dd>
              {EVENT.venue.hall}
              <br />
              <span style={{ fontSize: 11, letterSpacing: '0.06em', opacity: 0.6, textTransform: 'none' }}>
                {EVENT.venue.line}
              </span>
            </dd>
          </div>
          <div className="gateway__dress">
            <dt className="kicker">Dress code</dt>
            <dd>
              {EVENT.dressCode.map((item) => `${item.label} — ${item.value}`).join(' · ')}
            </dd>
          </div>
        </dl>

        <div className="gateway__cta">
          <button type="button" className="btn" onClick={onEnter}>
            Choose your direction <span className="btn__arrow">→</span>
          </button>
        </div>
      </div>

      <footer className="foot">
        <span className="foot__copy">{EVENT.hosts}</span>
        <span className="foot__copy">
          {EVENT.audience} · {EVENT.venue.city}, {EVENT.venue.region}
        </span>
      </footer>
    </section>
  );
}

/* ── SCENE D · Identity ────────────────────────────────────── */

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function Identity({
  theme,
  onChangeWorld,
  onFind,
  onIssued,
}: {
  theme: ThemeId;
  onChangeWorld: () => void;
  onFind: () => void;
  onIssued: (result: RegistrationResult) => void;
}) {
  const config = useConfig();
  const world = THEMES[theme];
  const reduced = useReducedMotion();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [deliveryNote, setDeliveryNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const artRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);
  const keyRef = useRef<string>('');

  if (!keyRef.current) {
    // One key per form session, kept across a reload so a retry after a network
    // timeout replays the same registration instead of issuing a second pass.
    const storageKey = `aagaaz:registration:${theme}`;
    const stored = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(storageKey) : null;
    keyRef.current = stored ?? newIdempotencyKey();
    try {
      sessionStorage.setItem(storageKey, keyRef.current);
    } catch {
      /* private mode — the in-memory key still covers double submits */
    }
  }

  // Arriving from the crossing: the chosen world settles, then the form lands.
  useEffect(() => {
    if (reduced) return;
    const art = artRef.current;
    const panel = panelRef.current;
    if (!art || !panel) return;
    const context = gsap.context(() => {
      const image = art.querySelector('img');
      const timeline = gsap.timeline({ defaults: { ease: 'power2.out' } });
      if (image) timeline.from(image, { scale: 1.16, opacity: 0.4, duration: 1.6 }, 0);
      timeline
        .from(
          Array.from(art.querySelectorAll('.identity__art-copy > *')),
          { y: 14, opacity: 0, duration: 0.9, stagger: 0.08 },
          0.25,
        )
        .from(
          Array.from(panel.children),
          { y: 24, opacity: 0, duration: 0.9, stagger: 0.07 },
          0.12,
        );
    }, art);
    return () => context.revert();
  }, [reduced, theme]);

  const open = config.registrationOpen;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting.current) return;
    setFormError(null);
    setDeliveryNote(null);
    const next: Record<string, string> = {};
    if (fullName.trim().length < 2) next.fullName = 'Enter your full name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
      next.email = 'Enter an email address you can open.';
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    submitting.current = true;
    setBusy(true);
    try {
      const result = await api<RegistrationResult>('/api/register', {
        method: 'POST',
        json: { fullName, email, theme, idempotencyKey: keyRef.current },
      });
      if (result.ticket) {
        onIssued(result);
      } else {
        setDeliveryNote(
          result.message ??
            'Your pass already exists. We have queued it to your email — check your inbox in a few minutes.',
        );
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.field) {
        setErrors({ [caught.field]: caught.message });
        if (caught.field === 'theme') setFormError(caught.message);
      } else {
        setFormError(errorMessage(caught));
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  return (
    <section className="act identity" data-world={theme} aria-labelledby="identity-title">
      <SceneChrome onFind={onFind} />

      <div className="identity__art" ref={artRef}>
        <img src={world.art.wide} alt="" decoding="async" />
        <div className="identity__art-veil" aria-hidden="true" />
        <div className="identity__art-copy">
          <span className="kicker">
            {world.index} — {world.label}
          </span>
          <span className="world__name">
            {world.name} — {world.place}
          </span>
          <span className="world__line">{world.tagline}</span>
        </div>
      </div>

      <div className="identity__panel" ref={panelRef}>
        <span className="kicker kicker--accent">Your invitation</span>
        <div className="identity__head">
          <h2 id="identity-title">Tell us who you are.</h2>
          <p>
            Two details, and your invitation is drawn: your name as it should appear, and the
            email it should reach. No roll number, no waiting for approval.
          </p>
        </div>

        <form className="form" onSubmit={submit} noValidate>
          <Field
            label="Full name"
            name="fullName"
            value={fullName}
            onChange={setFullName}
            autoComplete="name"
            maxLength={80}
            error={errors.fullName}
            hint="As it should appear on your invitation."
          />
          <Field
            label="Email"
            name="email"
            type="email"
            inputMode="email"
            value={email}
            onChange={setEmail}
            autoComplete="email"
            maxLength={160}
            error={errors.email}
            hint="Where your pass is delivered. It does not need to be a college address."
          />

          {!open && (
            <div className="notice notice--warn">
              <div>
                <span className="notice__title">Registration paused</span>
                The organisers have paused new registrations. Existing passes can still be
                opened with “Find my invitation”.
              </div>
            </div>
          )}
          {formError && (
            <div className="notice notice--error" role="alert">
              <div>
                <span className="notice__title">Not issued</span>
                {formError}
              </div>
            </div>
          )}
          {deliveryNote && (
            <div className="notice" role="status">
              <div>
                <span className="notice__title">Already registered</span>
                {deliveryNote}
                <div style={{ marginTop: 10 }}>
                  <button type="button" className="link" onClick={onFind}>
                    Open an existing pass →
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="form__actions">
            <button type="submit" className="btn btn--solid" disabled={busy || !open}>
              {busy ? <span className="spinner" /> : <span className="btn__arrow">→</span>}
              {busy ? 'Drawing it' : 'Issue my invitation'}
            </button>
            <span className="kicker" style={{ letterSpacing: '0.2em' }}>
              {EVENT.dateLabel}
            </span>
          </div>

          <p className="form__legal">
            Your name and email are used only to draw and deliver one pass. Your invitation is
            shown immediately and stays downloadable whether or not the email arrives.{' '}
            {EVENT.dressCode.map((item) => `${item.label} — ${item.value}`).join(' · ')}.
          </p>
        </form>

        <div className="identity__foot">
          <button type="button" className="link" onClick={onChangeWorld}>
            ← Change world
          </button>
          <button type="button" className="link" onClick={onFind}>
            Already have a pass? Find it
          </button>
        </div>
      </div>
    </section>
  );
}
