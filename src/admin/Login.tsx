import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../lib/api';

export function AdminLogin({ onSignedIn }: { onSignedIn: () => void | Promise<void> }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/admin/login', { method: 'POST', json: { email, password } });
      await onSignedIn();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <div className="login__bg" aria-hidden="true" />
      <div className="login__panel">
        <div className="login__head">
          <span className="kicker">AAGAAZ</span>
          <h1>Organiser console</h1>
          <p className="muted" style={{ fontSize: 12 }}>
            Restricted access. Accounts are issued by the event owner — there is no self sign-up.
          </p>
        </div>

        <form className="form" onSubmit={submit} noValidate>
          <div className="field">
            <label className="field__label" htmlFor="admin-email">
              Organiser email
            </label>
            <input
              id="admin-email"
              className="field__input"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="admin-password">
              Password
            </label>
            <input
              id="admin-password"
              className="field__input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </div>

          {error && (
            <div className="notice notice--error" role="alert">
              <div>
                <span className="notice__title">Sign-in failed</span>
                {error}
              </div>
            </div>
          )}

          <button type="submit" className="btn btn--solid" disabled={busy}>
            {busy ? <span className="spinner" /> : null}
            {busy ? 'Signing in' : 'Sign in'}
          </button>
        </form>

        <Link className="link" to="/" style={{ alignSelf: 'flex-start' }}>
          ← Back to the event
        </Link>
      </div>
    </div>
  );
}
