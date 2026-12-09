import { useEffect, useState } from 'react';
import type { Attendee, AttendeePage, AttendeeSort, CheckInResult } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { formatDateTime, themeLabel } from '../lib/format';

const EMAIL_LABEL: Record<string, string> = {
  sent: 'Sent',
  failed: 'Failed',
  pending: 'Queued',
  disabled: 'Not configured',
};

type ActionKind = 'checkin' | 'correct' | 'revoke' | 'restore' | 'resend';

export function Attendees() {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [theme, setTheme] = useState('all');
  const [status, setStatus] = useState('all');
  const [email, setEmail] = useState('all');
  const [sort, setSort] = useState<AttendeeSort>('registered_desc');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AttendeePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Attendee | null>(null);
  const [reason, setReason] = useState('');
  const [action, setAction] = useState<ActionKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNote, setActionNote] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebounced(q);
      setPage(1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    setPage(1);
  }, [theme, status, email, sort]);

  const query = new URLSearchParams({
    q: debounced,
    theme,
    status,
    email,
    sort,
    page: String(page),
    pageSize: '25',
  }).toString();

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    api<AttendeePage>(`/api/admin/attendees?${query}`, { signal: controller.signal })
      .then((next) => {
        setData(next);
        setError(null);
      })
      .catch((caught) => {
        if (caught instanceof DOMException && caught.name === 'AbortError') return;
        setError(errorMessage(caught));
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [query, reloadKey]);

  const refresh = () => setReloadKey((key) => key + 1);

  const open = (row: Attendee) => {
    setSelected(row);
    setReason('');
    setAction(null);
    setActionError(null);
    setActionNote(null);
  };

  const run = async (kind: ActionKind) => {
    if (!selected) return;
    setBusy(true);
    setActionError(null);
    setActionNote(null);
    try {
      if (kind === 'checkin') {
        const result = await api<CheckInResult>(`/api/admin/attendees/${selected.id}/checkin`, {
          method: 'POST',
        });
        if (result.outcome === 'new') setActionNote('Checked in manually.');
        else if (result.outcome === 'revoked') setActionError(result.message);
        else setActionNote(`Already checked in — ${formatDateTime(result.checkedInAt)}.`);
        if (result.attendee) setSelected(result.attendee);
      } else if (kind === 'correct') {
        await api(`/api/admin/attendees/${selected.id}/checkin/correct`, {
          method: 'POST',
          json: { reason: reason.trim() || 'Corrected by organiser' },
        });
        setActionNote('Check-in voided. The entry stays in the audit log.');
        setSelected(null);
      } else if (kind === 'revoke' || kind === 'restore') {
        await api(`/api/admin/attendees/${selected.id}/ticket`, {
          method: 'POST',
          json: {
            revoke: kind === 'revoke',
            reason: reason.trim() || (kind === 'restore' ? 'Restored by organiser' : 'Revoked by organiser'),
          },
        });
        setActionNote(kind === 'revoke' ? 'Ticket revoked.' : 'Ticket restored.');
        setSelected(null);
      } else {
        const result = await api<{ queued: number }>('/api/admin/email/retry', {
          method: 'POST',
          json: { registrationId: selected.id, force: true },
        });
        setActionNote(
          result.queued > 0 ? 'Invitation queued again.' : 'The invitation is already being sent.',
        );
      }
      refresh();
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const rows = data?.rows ?? [];

  return (
    <div className="admin__body">
      <div className="admin__head">
        <div>
          <span className="kicker">
            {data ? `${data.total} registrations · page ${data.page} of ${data.pages}` : 'Loading'}
          </span>
          <h1>Attendees</h1>
        </div>
        <div className="admin__head-actions">
          <button type="button" className="btn btn--sm" onClick={refresh}>
            Refresh
          </button>
          <a className="btn btn--sm" href={`/api/admin/export.csv?${query}`}>
            Export current view
          </a>
          <a className="btn btn--sm" href="/api/admin/export.csv">
            Export all
          </a>
        </div>
      </div>

      <div className="panel">
        <div className="toolbar">
          <input
            className="input input--search"
            type="search"
            placeholder="Search name, email or pass code"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            aria-label="Search attendees"
          />
          <select className="select" value={theme} onChange={(event) => setTheme(event.target.value)} aria-label="Filter by world">
            <option value="all">All worlds</option>
            <option value="sakura">Sakura · Kyoto</option>
            <option value="midnight">Midnight · Tokyo</option>
          </select>
          <select className="select" value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filter by check-in">
            <option value="all">Any status</option>
            <option value="pending">Not checked in</option>
            <option value="checked_in">Checked in</option>
            <option value="revoked">Revoked tickets</option>
          </select>
          <select className="select" value={email} onChange={(event) => setEmail(event.target.value)} aria-label="Filter by email status">
            <option value="all">Any email</option>
            <option value="sent">Email sent</option>
            <option value="failed">Email failed</option>
            <option value="pending">Email queued</option>
            <option value="disabled">Not configured</option>
          </select>
          <select className="select" value={sort} onChange={(event) => setSort(event.target.value as AttendeeSort)} aria-label="Sort">
            <option value="registered_desc">Newest first</option>
            <option value="registered_asc">Oldest first</option>
            <option value="name">Name A–Z</option>
            <option value="checked_desc">Recently checked in</option>
            <option value="theme">World</option>
          </select>
        </div>

        {error && (
          <div className="panel__body">
            <div className="notice notice--error" role="alert">
              <div>
                <span className="notice__title">Could not load attendees</span>
                {error}
              </div>
            </div>
          </div>
        )}

        {!error && rows.length === 0 && !loading ? (
          <div className="empty">
            <strong>{data && data.total === 0 ? 'No registrations match' : 'Nothing here yet'}</strong>
            <span>
              {debounced || theme !== 'all' || status !== 'all' || email !== 'all'
                ? 'Try clearing the filters.'
                : 'Attendees appear as soon as students register.'}
            </span>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Email</th>
                  <th>World</th>
                  <th>Registered</th>
                  <th>Check-in</th>
                  <th>Pass</th>
                  <th>Email</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => open(row)}
                    className="data__row"
                    tabIndex={0}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') open(row);
                    }}
                  >
                    <td>
                      <span className="t-name">{row.name}</span>
                    </td>
                    <td className="t-email">{row.email}</td>
                    <td>{themeLabel(row.theme)}</td>
                    <td>{formatDateTime(row.registeredAt)}</td>
                    <td>
                      {row.checkedInAt ? (
                        <span className="tag tag--used">{formatDateTime(row.checkedInAt)}</span>
                      ) : (
                        <span className="tag tag--pending">Pending</span>
                      )}
                    </td>
                    <td>
                      {row.ticketStatus === 'void' ? (
                        <span className="tag tag--void">Revoked</span>
                      ) : (
                        <span className="t-roll">{row.ticketCode}</span>
                      )}
                    </td>
                    <td>
                      <span className={`tag tag--${row.emailStatus}`}>
                        {EMAIL_LABEL[row.emailStatus] ?? row.emailStatus}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="pager">
          <span className="mono">
            {loading ? 'Searching…' : `${rows.length} of ${data?.total ?? 0} shown`}
          </span>
          <div className="pager__controls">
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => setPage((value) => Math.max(1, value - 1))}
              disabled={loading || page <= 1}
            >
              ← Previous
            </button>
            <span className="mono">
              {data?.page ?? 1} / {data?.pages ?? 1}
            </span>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => setPage((value) => Math.min(data?.pages ?? 1, value + 1))}
              disabled={loading || page >= (data?.pages ?? 1)}
            >
              Next →
            </button>
          </div>
        </div>
      </div>

      {selected && (
        <div
          className="dialog"
          role="presentation"
          onClick={(event) => event.target === event.currentTarget && setSelected(null)}
        >
          <div className="dialog__panel" role="dialog" aria-modal="true" aria-labelledby="attendee-title">
            <button type="button" className="dialog__close" onClick={() => setSelected(null)} aria-label="Close">
              ×
            </button>
            <div className="dialog__head">
              <span className="kicker">Pass record</span>
              <h2 id="attendee-title">{selected.name}</h2>
              <div className="hint-row">
                <span className={`tag tag--${selected.emailStatus}`}>
                  {EMAIL_LABEL[selected.emailStatus] ?? selected.emailStatus}
                </span>
                {selected.ticketStatus === 'void' ? (
                  <span className="tag tag--void">Ticket revoked</span>
                ) : selected.checkedInAt ? (
                  <span className="tag tag--used">Checked in</span>
                ) : (
                  <span className="tag tag--pending">Not checked in</span>
                )}
              </div>
            </div>

            <div className="detail">
              <dl className="detail__grid">
                <dt>Email</dt>
                <dd>{selected.email}</dd>
                <dt>World</dt>
                <dd>{themeLabel(selected.theme)}</dd>
                <dt>Registered</dt>
                <dd>{formatDateTime(selected.registeredAt)}</dd>
                <dt>Pass code</dt>
                <dd className="mono" style={{ fontSize: 12 }}>
                  {selected.ticketCode}
                </dd>
                <dt>Check-in</dt>
                <dd>
                  {selected.checkedInAt
                    ? `${formatDateTime(selected.checkedInAt)}${
                        selected.checkInMethod ? ` · ${selected.checkInMethod}` : ''
                      }`
                    : 'Not yet'}
                </dd>
                {selected.emailError && (
                  <>
                    <dt>Mail error</dt>
                    <dd style={{ color: 'var(--danger)', fontSize: 11 }}>{selected.emailError}</dd>
                  </>
                )}
              </dl>

              {actionError && (
                <div className="notice notice--error" role="alert">
                  <div>{actionError}</div>
                </div>
              )}
              {actionNote && (
                <div className="notice" role="status">
                  <div>{actionNote}</div>
                </div>
              )}

              <div className="admin__head-actions">
                <button
                  type="button"
                  className="btn btn--sm btn--solid"
                  onClick={() => void run('checkin')}
                  disabled={busy || Boolean(selected.checkedInAt) || selected.ticketStatus === 'void'}
                >
                  {busy && action === 'checkin' ? <span className="spinner" /> : null}
                  {selected.checkedInAt ? 'Already inside' : 'Check in manually'}
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => void run('resend')}
                  disabled={busy}
                >
                  Resend email
                </button>
              </div>

              <div className="detail__actions">
                {selected.checkedInAt && (
                  <div className="detail__correct">
                    <label className="field__label" htmlFor="correct-reason">
                      Correct an accidental check-in
                    </label>
                    <div className="hint-row">
                      <input
                        id="correct-reason"
                        className="input"
                        placeholder="Reason (kept in the audit log)"
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn--sm"
                        onClick={() => void run('correct')}
                        disabled={busy}
                      >
                        Void entry
                      </button>
                    </div>
                  </div>
                )}
                <div className="detail__correct">
                  <label className="field__label" htmlFor="revoke-reason">
                    Ticket
                  </label>
                  <div className="hint-row">
                    <input
                      id="revoke-reason"
                      className="input"
                      placeholder="Reason for revoking (kept in the audit log)"
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                    />
                    {selected.ticketStatus === 'void' ? (
                      <button type="button" className="btn btn--sm" onClick={() => void run('restore')} disabled={busy}>
                        Restore ticket
                      </button>
                    ) : (
                      <button type="button" className="btn btn--sm" onClick={() => void run('revoke')} disabled={busy}>
                        Revoke ticket
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
