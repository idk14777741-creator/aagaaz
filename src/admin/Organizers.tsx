import { useCallback, useEffect, useState } from 'react';
import type { AdminIdentity, OrganizerAccount } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/format';

const MIN_PASSWORD = 12;

export function Organizers({ me }: { me: AdminIdentity }) {
  const [rows, setRows] = useState<OrganizerAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'owner' | 'staff'>('staff');
  const [password, setPassword] = useState('');
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api<{ organizers: OrganizerAccount[] }>('/api/admin/organizers');
      setRows(result.organizers);
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (name: string, action: () => Promise<string>) => {
    setBusy(name);
    setNote(null);
    setError(null);
    try {
      setNote(await action());
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  };

  const create = () =>
    run('create', async () => {
      if (password.length < MIN_PASSWORD) {
        throw new Error(`Use at least ${MIN_PASSWORD} characters for the password.`);
      }
      await api('/api/admin/organizers', {
        method: 'POST',
        json: { email, role, password },
      });
      setEmail('');
      setPassword('');
      setRole('staff');
      return 'Account created. Give the password to the organiser through a secure channel — it is never emailed.';
    });

  const toggle = (row: OrganizerAccount) =>
    run(`active-${row.id}`, async () => {
      await api(`/api/admin/organizers/${row.id}/active`, {
        method: 'POST',
        json: { active: !row.isActive },
      });
      return row.isActive
        ? `${row.email} deactivated. All of their sessions were revoked.`
        : `${row.email} reactivated. They can sign in again.`;
    });

  const reset = (row: OrganizerAccount) =>
    run(`password-${row.id}`, async () => {
      if (resetPassword.length < MIN_PASSWORD) {
        throw new Error(`Use at least ${MIN_PASSWORD} characters for the password.`);
      }
      const result = await api<{ signedOut: boolean }>(
        `/api/admin/organizers/${row.id}/password`,
        { method: 'POST', json: { password: resetPassword } },
      );
      setResetFor(null);
      setResetPassword('');
      if (result.signedOut) {
        window.location.reload();
        return 'Password changed. Sign in again with the new password.';
      }
      return `Password reset for ${row.email}. All of their sessions were revoked.`;
    });

  return (
    <div className="admin__body">
      <div className="admin__head">
        <div>
          <span className="kicker">Owner only</span>
          <h1>Organisers</h1>
        </div>
        <span className="mono">{rows.length} accounts</span>
      </div>

      <div className="notice" role="note">
        <div>
          Each organiser has their own email, password and session. Passwords are hashed and can never
          be shown. Create the account here, then hand the password over in person or through a secure
          channel. Plaintext passwords are never emailed.
        </div>
      </div>

      {note && (
        <div className="notice" role="status">
          <div>{note}</div>
        </div>
      )}
      {error && (
        <div className="notice notice--error" role="alert">
          <div>
            <span className="notice__title">That did not work</span>
            {error}
          </div>
        </div>
      )}

      <div className="panel">
        <div className="panel__head">
          <span className="panel__title">Create an account</span>
          <span className="mono">Minimum {MIN_PASSWORD} characters</span>
        </div>
        <div className="panel__body">
          <form
            className="form"
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
            noValidate
          >
            <div className="field">
              <label className="field__label" htmlFor="org-email">
                Email
              </label>
              <input
                id="org-email"
                className="field__input"
                type="email"
                autoComplete="off"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>
            <div className="field">
              <label className="field__label" htmlFor="org-role">
                Role
              </label>
              <select
                id="org-role"
                className="field__input"
                value={role}
                onChange={(event) => setRole(event.target.value === 'owner' ? 'owner' : 'staff')}
              >
                <option value="staff">Staff — look up attendees and scan</option>
                <option value="owner">Owner — full control, including accounts</option>
              </select>
            </div>
            <div className="field">
              <label className="field__label" htmlFor="org-password">
                Initial password
              </label>
              <input
                id="org-password"
                className="field__input"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={MIN_PASSWORD}
                required
              />
              <span className="field__hint">
                At least {MIN_PASSWORD} characters. It is stored as a one-way hash, not in plain text.
              </span>
            </div>
            <button type="submit" className="btn btn--solid" disabled={busy !== null}>
              {busy === 'create' ? <span className="spinner" /> : null}
              {busy === 'create' ? 'Creating' : 'Create account'}
            </button>
          </form>
        </div>
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="panel__title">Accounts</span>
          <button type="button" className="link" onClick={() => void load()} disabled={loading}>
            Refresh
          </button>
        </div>
        <div className="panel__body panel__body--flush">
          {loading && rows.length === 0 ? (
            <div className="panel__body hint-row">
              <span className="spinner" /> Loading accounts…
            </div>
          ) : rows.length === 0 ? (
            <div className="empty">
              <strong>No organiser accounts</strong>
              <span>Create the first account above.</span>
            </div>
          ) : (
            <div className="rows" style={{ padding: '4px 16px 12px' }}>
              {rows.map((row) => (
                <div key={row.id} style={{ padding: '14px 0', borderBottom: '1px solid var(--ivory-06)' }}>
                  <div className="row-line" style={{ borderBottom: 'none', paddingBottom: 4 }}>
                    <span>
                      {row.email}
                      {row.id === me.id ? (
                        <span style={{ color: 'var(--ivory-38)', marginLeft: 10, fontSize: 10.5 }}>you</span>
                      ) : null}
                    </span>
                    <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <span className="tag">{row.role}</span>
                      <span className="mono" data-tone={row.isActive ? 'ok' : 'warn'}>
                        {row.isActive ? 'active' : 'deactivated'}
                      </span>
                    </span>
                  </div>
                  <div className="hint-row" style={{ justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ fontSize: 10.5, color: 'var(--ivory-38)' }}>
                      Last sign-in {row.lastLoginAt ? formatDateTime(row.lastLoginAt) : '—'}
                      {row.passwordUpdatedAt ? ` · password set ${formatDateTime(row.passwordUpdatedAt)}` : ''}
                    </span>
                    <span style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn--sm"
                        onClick={() => {
                          setResetFor(resetFor === row.id ? null : row.id);
                          setResetPassword('');
                        }}
                        disabled={busy !== null}
                      >
                        {resetFor === row.id ? 'Cancel' : 'Reset password'}
                      </button>
                      <button
                        type="button"
                        className="btn btn--sm"
                        onClick={() => void toggle(row)}
                        disabled={busy !== null || (row.id === me.id && row.isActive)}
                        title={row.id === me.id ? 'You cannot deactivate your own account' : undefined}
                      >
                        {busy === `active-${row.id}`
                          ? 'Saving…'
                          : row.isActive
                            ? 'Deactivate'
                            : 'Reactivate'}
                      </button>
                    </span>
                  </div>

                  {resetFor === row.id && (
                    <form
                      className="hint-row"
                      style={{ marginTop: 10, gap: 8 }}
                      onSubmit={(event) => {
                        event.preventDefault();
                        void reset(row);
                      }}
                    >
                      <input
                        className="field__input"
                        type="password"
                        autoComplete="new-password"
                        placeholder={`New password (${MIN_PASSWORD}+ characters)`}
                        value={resetPassword}
                        onChange={(event) => setResetPassword(event.target.value)}
                        minLength={MIN_PASSWORD}
                        required
                        aria-label={`New password for ${row.email}`}
                        style={{ maxWidth: 320 }}
                      />
                      <button
                        type="submit"
                        className="btn btn--sm btn--solid"
                        disabled={busy !== null}
                      >
                        {busy === `password-${row.id}` ? 'Saving…' : 'Set password'}
                      </button>
                    </form>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <p className="mono" style={{ color: 'var(--ivory-38)', fontSize: 10 }}>
        Deactivation and password resets revoke every session for that account. The last active owner
        cannot be deactivated, so the console cannot lock itself out. All changes are recorded in the
        audit feed.
      </p>
    </div>
  );
}
