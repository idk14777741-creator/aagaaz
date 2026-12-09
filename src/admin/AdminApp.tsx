import { useCallback, useEffect, useState } from 'react';
import { Link, Route, Routes, useLocation } from 'react-router-dom';
import type { AdminIdentity } from '../../shared/types';
import { api } from '../lib/api';
import { Dashboard } from './Dashboard';
import { Attendees } from './Attendees';
import { Scanner } from './Scanner';
import { Organizers } from './Organizers';
import { AdminLogin } from './Login';
import { NotFound } from '../components/NotFound';

type Session =
  | { status: 'loading' }
  | { status: 'out' }
  | { status: 'in'; organizer: AdminIdentity; emailConfigured: boolean };

const TABS = [
  { to: '/admin', label: 'Command centre', end: true },
  { to: '/admin/attendees', label: 'Attendees' },
  { to: '/admin/scanner', label: 'Scanner' },
];

function Tab({ to, label, end }: { to: string; label: string; end?: boolean }) {
  const { pathname } = useLocation();
  const active = end ? pathname === to : pathname.startsWith(to);
  return (
    <Link to={to} data-active={active}>
      {label}
    </Link>
  );
}

export function AdminApp() {
  const [session, setSession] = useState<Session>({ status: 'loading' });

  const refresh = useCallback(async () => {
    try {
      const result = await api<{ organizer: AdminIdentity; emailConfigured: boolean }>(
        '/api/admin/me',
      );
      setSession({ status: 'in', organizer: result.organizer, emailConfigured: result.emailConfigured });
    } catch {
      setSession({ status: 'out' });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signOut = async () => {
    await api('/api/admin/logout', { method: 'POST' }).catch(() => undefined);
    setSession({ status: 'out' });
  };

  if (session.status === 'loading') {
    return (
      <div className="screen">
        <span className="kicker">Organiser console</span>
        <h1>Verifying your session</h1>
        <span className="spinner" aria-label="Loading" />
      </div>
    );
  }

  if (session.status === 'out') {
    return <AdminLogin onSignedIn={refresh} />;
  }

  return (
    <div className="admin">
      <header className="admin__bar">
        <Link className="admin__brand" to="/admin">
          AAGAAZ <span>Console</span>
        </Link>
        <nav className="admin__nav" aria-label="Sections">
          {TABS.map((tab) => (
            <Tab key={tab.to} {...tab} />
          ))}
          {session.organizer.role === 'owner' && (
            <Tab to="/admin/organizers" label="Organisers" />
          )}
        </nav>
        <div className="admin__account">
          <span className="tag">{session.organizer.role}</span>
          <button type="button" className="chrome__link" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </header>

      <Routes>
        <Route index element={<Dashboard organizer={session.organizer.email} />} />
        <Route path="attendees" element={<Attendees />} />
        <Route path="scanner" element={<Scanner />} />
        {session.organizer.role === 'owner' && (
          <Route path="organizers" element={<Organizers me={session.organizer} />} />
        )}
        <Route path="*" element={<NotFound />} />
      </Routes>

      <footer className="admin__foot">
        <span>AAGAAZ · organizer console</span>
        <span>{session.organizer.email}</span>
      </footer>
    </div>
  );
}
