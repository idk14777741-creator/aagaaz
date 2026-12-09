import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AdminOverview, TimelinePoint } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { formatDateTime, formatTime, themeLabel } from '../lib/format';
import { prefersReducedMotion } from '../lib/motion';

/* ── small helpers ──────────────────────────────────────────── */

function useAnimatedNumber(value: number | null): number {
  const [shown, setShown] = useState(value ?? 0);
  const previous = useRef(value ?? 0);

  useEffect(() => {
    if (value === null) return;
    if (prefersReducedMotion()) {
      previous.current = value;
      setShown(value);
      return;
    }
    const from = previous.current;
    const delta = value - from;
    previous.current = value;
    if (delta === 0) return;
    let frame = 0;
    const started = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - started) / 650);
      const eased = 1 - Math.pow(1 - progress, 3);
      setShown(Math.round(from + delta * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return shown;
}

function daysUntil(dateISO: string): number {
  const today = new Date();
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const eventDay = Date.UTC(
    Number(dateISO.slice(0, 4)),
    Number(dateISO.slice(5, 7)) - 1,
    Number(dateISO.slice(8, 10)),
  );
  return Math.round((eventDay - start) / 86_400_000) || 0;
}

function relative(iso: string | null): string {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff)) return '—';
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return formatDateTime(iso);
}

/* ── chart ──────────────────────────────────────────────────── */

function ActivityChart({ points }: { points: TimelinePoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 720;
  const height = 168;
  const pad = { top: 12, right: 6, bottom: 20, left: 6 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const peak = Math.max(4, ...points.map((point) => Math.max(point.registrations, point.checkIns)));
  const step = points.length > 1 ? innerW / (points.length - 1) : innerW;

  const path = (key: 'registrations' | 'checkIns') =>
    points
      .map((point, index) => {
        const x = pad.left + index * step;
        const y = pad.top + innerH - (point[key] / peak) * innerH;
        return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  const area = `${path('registrations')} L${pad.left + innerW},${pad.top + innerH} L${pad.left},${
    pad.top + innerH
  } Z`;

  const active = hover !== null ? points[hover] : null;

  return (
    <div className="chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Registrations and check-ins over the last 24 hours"
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="reg-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#c0503f" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#c0503f" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((line) => (
          <line
            key={line}
            x1={pad.left}
            x2={pad.left + innerW}
            y1={pad.top + innerH * (1 - line)}
            y2={pad.top + innerH * (1 - line)}
            stroke="rgba(243,236,225,0.08)"
            strokeWidth="1"
          />
        ))}
        <path d={area} fill="url(#reg-area)" />
        <path d={path('registrations')} fill="none" stroke="#c0503f" strokeWidth="2" />
        <path
          d={path('checkIns')}
          fill="none"
          stroke="#7fae8a"
          strokeWidth="1.6"
          strokeDasharray="4 4"
        />
        {points.map((point, index) => (
          <g key={point.at}>
            <rect
              x={pad.left + index * step - step / 2}
              y={pad.top}
              width={step}
              height={innerH}
              fill="transparent"
              onMouseEnter={() => setHover(index)}
            />
            {index % 4 === 0 && (
              <text
                x={pad.left + index * step}
                y={height - 4}
                textAnchor="middle"
                fill="rgba(243,236,225,0.38)"
                fontSize="9"
                fontFamily="Inter, sans-serif"
              >
                {formatTime(point.at).replace(':00', '')}
              </text>
            )}
          </g>
        ))}
        {active && (
          <line
            x1={pad.left + (hover ?? 0) * step}
            x2={pad.left + (hover ?? 0) * step}
            y1={pad.top}
            y2={pad.top + innerH}
            stroke="rgba(243,236,225,0.24)"
          />
        )}
      </svg>
      <div className="chart__legend">
        <span>
          <i data-tone="reg" /> Registrations
        </span>
        <span>
          <i data-tone="check" /> Check-ins
        </span>
        <span className="chart__peak">
          {active
            ? `${formatTime(active.at)} · ${active.registrations} in · ${active.checkIns} checked in`
            : `Peak ${peak} / hour`}
        </span>
      </div>
    </div>
  );
}

/* ── dashboard ──────────────────────────────────────────────── */

export function Dashboard({ organizer }: { organizer: string }) {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [target, setTarget] = useState('');
  const [testTo, setTestTo] = useState('');

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const overview = await api<AdminOverview>('/api/admin/overview');
      setData(overview);
      setTarget((current) => current || String(overview.counts.planningTarget));
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    let timer = 0;
    const start = () => {
      window.clearInterval(timer);
      timer = window.setInterval(() => {
        if (document.visibilityState === 'visible') void load(true);
      }, 12_000);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void load(true);
        start();
      } else {
        window.clearInterval(timer);
      }
    };
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [load]);

  const act = async (name: string, run: () => Promise<void>) => {
    setBusy(name);
    setNote(null);
    try {
      await run();
    } catch (caught) {
      setNote(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  };

  const registrations = useAnimatedNumber(data?.counts.registrations ?? null);
  const checkedIn = useAnimatedNumber(data?.counts.checkedIn ?? null);
  const pending = useAnimatedNumber(data?.counts.pending ?? null);

  if (loading && !data) {
    return (
      <div className="admin__body">
        <div className="admin__head">
          <h1>Command centre</h1>
        </div>
        <div className="panel">
          <div className="panel__body hint-row">
            <span className="spinner" /> Reading the live database…
          </div>
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="admin__body">
        <div className="admin__head">
          <h1>Command centre</h1>
        </div>
        <div className="notice notice--error" role="alert">
          <div>
            <span className="notice__title">Could not load</span>
            {error}
            <div style={{ marginTop: 10 }}>
              <button type="button" className="btn btn--sm" onClick={() => void load()}>
                Try again
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const { counts, event, emailQueue, system } = data;
  const total = Math.max(1, counts.registrations);
  const sakuraPct = Math.round((counts.byTheme.sakura / total) * 100);
  const midnightPct = Math.round((counts.byTheme.midnight / total) * 100);
  const days = daysUntil(event.dateISO);
  const emailTotal = Math.max(
    1,
    counts.email.pending + counts.email.sent + counts.email.failed + counts.email.disabled,
  );
  const acceptedPct = Math.round((counts.email.sent / emailTotal) * 100);

  return (
    <div className="admin__body">
      <div className="command__head">
        <div>
          <span className="kicker">
            {event.name} · {event.dateLabel} · {event.venue.hall}
          </span>
          <h1>Event command centre</h1>
          <p className="command__sub">
            Live from the database · signed in as {organizer}
          </p>
        </div>
        <div className="command__countdown" aria-label={`${days} days to the event`}>
          <b>{Math.abs(days)}</b>
          <span>{days > 0 ? 'days to doors' : days === 0 ? 'today' : 'days since'}</span>
        </div>
      </div>

      {note && (
        <div className="notice" role="status">
          <div>{note}</div>
        </div>
      )}

      <div className="quick">
        <Link className="quick__item" to="/admin/scanner">
          <span className="quick__label">Open scanner</span>
          <span className="quick__hint">Camera · manual code</span>
        </Link>
        <Link className="quick__item" to="/admin/attendees">
          <span className="quick__label">Attendees</span>
          <span className="quick__hint">{counts.registrations} registered</span>
        </Link>
        <a className="quick__item" href="/api/admin/export.csv">
          <span className="quick__label">Export CSV</span>
          <span className="quick__hint">Complete dataset</span>
        </a>
        <button
          type="button"
          className="quick__item"
          onClick={() =>
            void act('retry', async () => {
              const result = await api<{ queued: number }>('/api/admin/email/retry', {
                method: 'POST',
                json: {},
              });
              setNote(`${result.queued} invitation${result.queued === 1 ? '' : 's'} queued again.`);
              await load(true);
            })
          }
          disabled={busy !== null || !system.emailConfigured}
        >
          <span className="quick__label">
            {busy === 'retry' ? 'Queueing…' : 'Retry failed emails'}
          </span>
          <span className="quick__hint">{emailQueue.retryable} retryable</span>
        </button>
        <button
          type="button"
          className="quick__item"
          onClick={() =>
            void act('pause', async () => {
              const next = !counts.registrationOpen;
              await api('/api/admin/registration', { method: 'POST', json: { open: next } });
              setNote(next ? 'Registration resumed.' : 'Registration paused.');
              await load(true);
            })
          }
          disabled={busy !== null}
        >
          <span className="quick__label">
            {busy === 'pause' ? 'Saving…' : counts.registrationOpen ? 'Pause registration' : 'Resume registration'}
          </span>
          <span className="quick__hint" data-tone={counts.registrationOpen ? 'ok' : 'warn'}>
            {counts.registrationOpen ? 'Open' : 'Paused'}
          </span>
        </button>
      </div>

      <div className="stat-grid stat-grid--wide">
        <div className="stat stat--hero">
          <span className="stat__label">Registrations</span>
          <span className="stat__value">{registrations}</span>
          <span className="stat__note">
            {counts.revoked > 0 ? `${counts.revoked} revoked · ` : ''}no limit applied
          </span>
        </div>
        <div className="stat">
          <span className="stat__label">Checked in</span>
          <span className="stat__value">{checkedIn}</span>
          <span className="stat__note">{counts.attendanceRate}% of registered</span>
        </div>
        <div className="stat">
          <span className="stat__label">Still to arrive</span>
          <span className="stat__value">{pending}</span>
          <span className="stat__note">Registered, not yet at the door</span>
        </div>
        <div className="stat">
          <span className="stat__label">Email accepted</span>
          <span className="stat__value">{acceptedPct}%</span>
          <span className="stat__note">
            Provider accepted {counts.email.sent} · {emailQueue.delivered} delivery confirmed ·{' '}
            {counts.email.failed} failed
          </span>
        </div>
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="panel__title">Last 24 hours</span>
          <span className="mono">Updated {relative(data.generatedAt)}</span>
        </div>
        <div className="panel__body">
          <ActivityChart points={data.timeline} />
        </div>
      </div>

      <div className="split">
        <div className="panel">
          <div className="panel__head">
            <span className="panel__title">Worlds</span>
            <span className="mono">{counts.registrations} total</span>
          </div>
          <div className="panel__body">
            {counts.registrations === 0 ? (
              <div className="empty">
                <strong>No registrations yet</strong>
                <span>Percentages appear as soon as the first pass is issued.</span>
              </div>
            ) : (
              <div className="bar-chart">
                <div className="bar-chart__row">
                  <span>Sakura · Kyoto</span>
                  <div className="bar-chart__track">
                    <div className="bar-chart__fill" style={{ width: `${sakuraPct}%` }} />
                  </div>
                  <span className="bar-chart__value">
                    {counts.byTheme.sakura} · {sakuraPct}%
                  </span>
                </div>
                <div className="bar-chart__row">
                  <span>Midnight · Tokyo</span>
                  <div className="bar-chart__track">
                    <div
                      className="bar-chart__fill"
                      data-tone="muted"
                      style={{ width: `${midnightPct}%` }}
                    />
                  </div>
                  <span className="bar-chart__value">
                    {counts.byTheme.midnight} · {midnightPct}%
                  </span>
                </div>
              </div>
            )}

            <div style={{ marginTop: 26 }}>
              <div className="panel__title" style={{ marginBottom: 8 }}>
                Attendance inside
              </div>
              <div className="bar-chart__track" style={{ height: 10 }} data-tone="ok">
                <div className="bar-chart__fill" style={{ width: `${counts.attendanceRate}%` }} />
              </div>
              <div className="hint-row" style={{ marginTop: 10, justifyContent: 'space-between' }}>
                <span>{counts.checkedIn} inside</span>
                <span>{counts.pending} expected</span>
              </div>
            </div>

            <div className="target">
              <label className="field__label" htmlFor="planning-target">
                Planning target
              </label>
              <div className="target__row">
                <input
                  id="planning-target"
                  className="input"
                  inputMode="numeric"
                  value={target}
                  onChange={(event) => setTarget(event.target.value.replace(/[^0-9]/g, ''))}
                />
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() =>
                    void act('target', async () => {
                      await api('/api/admin/settings/planning-target', {
                        method: 'POST',
                        json: { target: Number(target) || 1 },
                      });
                      setNote('Planning target saved. It does not limit registration.');
                      await load(true);
                    })
                  }
                  disabled={busy !== null}
                >
                  Save
                </button>
              </div>
              <span className="field__hint">
                A number to plan against — never a cap. Registration stays open past it.
              </span>
            </div>
          </div>
        </div>

        <div className="panel">
          <div className="panel__head">
            <span className="panel__title">Email health</span>
            <span className="mono">{system.emailConfigured ? 'Resend' : 'Not configured'}</span>
          </div>
          <div className="panel__body">
            <div className="rows">
              {(
                [
                  ['sent', 'Accepted by provider'],
                  ['pending', 'Queued'],
                  ['processing', 'Sending'],
                  ['retrying', 'Retrying'],
                  ['failed', 'Permanently failed'],
                  ['delivered', 'Delivery confirmed'],
                ] as const
              ).map(([key, label]) => (
                <div className="row-line" key={key}>
                  <span>{label}</span>
                  <span className="mono">{emailQueue[key]}</span>
                </div>
              ))}
            </div>
            <div className="hint-row" style={{ marginTop: 16, justifyContent: 'space-between' }}>
              <span>
                Oldest queued {emailQueue.oldestPendingAt ? relative(emailQueue.oldestPendingAt) : '—'}
              </span>
              <button
                type="button"
                className="link"
                onClick={() =>
                  void act('queue', async () => {
                    const result = await api<{ queued: number }>('/api/admin/email/retry', {
                      method: 'POST',
                      json: {},
                    });
                    setNote(`${result.queued} job${result.queued === 1 ? '' : 's'} re-queued.`);
                    await load(true);
                  })
                }
                disabled={busy !== null || !system.emailConfigured || emailQueue.retryable === 0}
              >
                Retry queued →
              </button>
            </div>

            <form
              className="hint-row"
              style={{ marginTop: 16, gap: 8 }}
              onSubmit={(event) => {
                event.preventDefault();
                void act('test-email', async () => {
                  try {
                    const result = await api<{ accepted: boolean; providerMessageId: string | null }>(
                      '/api/admin/email/test',
                      { method: 'POST', json: { to: testTo } },
                    );
                    setNote(
                      `Test message accepted by the provider (${result.providerMessageId}). Delivery is confirmed only by a webhook event.`,
                    );
                  } catch (caught) {
                    setNote(`Test failed: ${errorMessage(caught)}`);
                  }
                  await load(true);
                });
              }}
            >
              <input
                className="field__input"
                type="email"
                placeholder="Send a test email to…"
                value={testTo}
                onChange={(event) => setTestTo(event.target.value)}
                aria-label="Test email recipient"
                style={{ maxWidth: 240 }}
                required
              />
              <button
                type="submit"
                className="btn btn--sm"
                disabled={busy !== null || !system.emailConfigured || !testTo.trim()}
              >
                {busy === 'test-email' ? 'Sending…' : 'Send test'}
              </button>
            </form>

            <div className="system">
              <div className="system__row">
                <span>Sender</span>
                <b data-tone={system.emailUsingTestSender ? 'warn' : 'ok'}>
                  {system.emailSender ?? 'missing'}
                </b>
              </div>
              <div className="system__row">
                <span>Delivery webhook</span>
                <b data-tone={system.emailWebhookConfigured ? 'ok' : 'warn'}>
                  {system.emailWebhookConfigured ? 'configured' : 'not configured'}
                </b>
              </div>
              <div className="system__row">
                <span>Database</span>
                <b data-tone={system.database.durable ? 'ok' : 'warn'}>
                  {system.database.driver}
                  {system.database.durable ? '' : ' · non-durable'}
                </b>
              </div>
              <div className="system__row">
                <span>Public URL</span>
                <b data-tone={system.publicUrlConfigured ? 'ok' : 'warn'}>
                  {system.publicUrlConfigured ? 'configured' : 'missing'}
                </b>
              </div>
              <div className="system__row">
                <span>Ticket secret</span>
                <b data-tone={system.ticketSecretConfigured ? 'ok' : 'warn'}>
                  {system.ticketSecretConfigured ? 'configured' : 'missing'}
                </b>
              </div>
              <div className="system__row">
                <span>Email worker</span>
                <b data-tone={system.worker.running ? 'ok' : 'warn'}>
                  {system.worker.running ? 'running' : 'stopped'}
                </b>
              </div>
              {system.worker.lastError && (
                <div className="system__error">{system.worker.lastError}</div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="split">
        <div className="panel">
          <div className="panel__head">
            <span className="panel__title">Latest registrations</span>
            <Link className="link" to="/admin/attendees">
              All attendees →
            </Link>
          </div>
          <div className="panel__body panel__body--flush">
            {data.recentRegistrations.length === 0 ? (
              <div className="empty">
                <strong>No registrations yet</strong>
                <span>Passes appear here the moment a student registers.</span>
              </div>
            ) : (
              <div className="rows" style={{ padding: '4px 16px 8px' }}>
                {data.recentRegistrations.map((row) => (
                  <div className="row-line" key={row.id}>
                    <span>
                      {row.name}
                      <span style={{ color: 'var(--ivory-38)', marginLeft: 10, fontSize: 10.5 }}>
                        {themeLabel(row.theme)}
                      </span>
                    </span>
                    <span>{relative(row.registeredAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel__head">
            <span className="panel__title">Recent check-ins</span>
            <Link className="link" to="/admin/scanner">
              Scanner →
            </Link>
          </div>
          <div className="panel__body panel__body--flush">
            {data.recentCheckIns.length === 0 ? (
              <div className="empty">
                <strong>Doors are quiet</strong>
                <span>Check-ins appear the moment a pass is scanned.</span>
              </div>
            ) : (
              <div className="rows" style={{ padding: '4px 16px 8px' }}>
                {data.recentCheckIns.map((row) => (
                  <div className="row-line" key={`${row.id}-${row.checkedInAt}`}>
                    <span>
                      {row.name}
                      <span style={{ color: 'var(--ivory-38)', marginLeft: 10, fontSize: 10.5 }}>
                        {themeLabel(row.theme)} · {row.method}
                      </span>
                    </span>
                    <span>{relative(row.checkedInAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="panel__title">Activity</span>
          <span className="mono">Real events only</span>
        </div>
        <div className="panel__body panel__body--flush">
          {data.activity.length === 0 ? (
            <div className="empty">
              <strong>Nothing has happened yet</strong>
              <span>The feed records registrations, email results, check-ins and admin actions.</span>
            </div>
          ) : (
            <ol className="activity">
              {data.activity.map((entry) => (
                <li className="activity__item" key={entry.id}>
                  <span className="activity__dot" data-kind={entry.kind.split('.')[0]} aria-hidden="true" />
                  <div>
                    <p className="activity__message">{entry.message}</p>
                    <span className="activity__meta">
                      {relative(entry.createdAt)}
                      {entry.actor ? ` · ${entry.actor}` : ''}
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
