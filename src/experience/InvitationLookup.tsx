import { useEffect, useRef, useState } from 'react';
import type { RecoveryResult } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { Field } from '../components/Field';

interface Props {
  open: boolean;
  onClose: () => void;
  onRegister?: () => void;
}

/**
 * Recovery by email.
 *
 * The confirmation is deliberately identical for every address: the browser is
 * never told whether a registration exists, and no token or pass link is ever
 * returned here. If a pass exists, it is queued to the address.
 */
export function InvitationLookup({ open, onClose, onRegister }: Props) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSent(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSent(null);
    try {
      const result = await api<RecoveryResult>('/api/recovery', {
        method: 'POST',
        json: { email },
      });
      setSent(result.message);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dialog" role="presentation" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <div
        className="dialog__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lookup-title"
        tabIndex={-1}
        ref={panelRef}
      >
        <button type="button" className="dialog__close" onClick={onClose} aria-label="Close">
          ×
        </button>
        <div className="dialog__head">
          <span className="kicker">Returning guest</span>
          <h2 id="lookup-title">Find your invitation.</h2>
          <p className="muted" style={{ fontSize: 12.5 }}>
            Enter the email you registered with. If a pass exists for it, we will send the same
            pass again — nothing is re-issued, and no new ticket is created.
          </p>
        </div>

        <form className="form" onSubmit={submit} noValidate>
          <Field
            label="Email"
            name="email"
            type="email"
            inputMode="email"
            value={email}
            onChange={setEmail}
            autoComplete="email"
            placeholder="you@example.com"
          />
          {error && (
            <div className="notice notice--error" role="alert">
              <div>
                <span className="notice__title">Not sent</span>
                {error}
              </div>
            </div>
          )}
          {sent && (
            <div className="notice" role="status">
              <div>
                <span className="notice__title">Check your inbox</span>
                {sent}
                <div style={{ marginTop: 10 }}>
                  <button type="button" className="link" onClick={onClose}>
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}
          <button type="submit" className="btn btn--solid" disabled={busy}>
            {busy ? <span className="spinner" /> : <span className="btn__arrow">→</span>}
            {busy ? 'Sending' : 'Email my pass'}
          </button>
        </form>

        {onRegister && (
          <div className="identity__foot" style={{ maxWidth: 'none' }}>
            <button type="button" className="link" onClick={() => { onClose(); onRegister(); }}>
              No pass yet? Choose a world →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
