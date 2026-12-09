import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createHash, randomBytes } from 'node:crypto';
import { env } from '../env';
import { getDb } from '../db';
import { verifyPassword } from './password';
import type { AdminIdentity } from '../../shared/types';

export interface OrganizerRow {
  id: string;
  email: string;
  password_hash: string;
  role: 'owner' | 'staff';
  is_active: boolean;
}

/** Remove every session for one organiser (deactivation, password reset). */
export async function revokeOrganizerSessions(organizerId: string): Promise<number> {
  const { rowCount } = await getDb().query(
    'delete from organizer_sessions where organizer_id = $1',
    [organizerId],
  );
  return rowCount;
}

export function sessionHash(token: string): string {
  return createHash('sha256').update(`aagaaz:session:${token}`).digest('hex');
}

export type AdminEnv = { Variables: { organizer: AdminIdentity } };

function useSecureCookies(c: Context): boolean {
  if (env.publicBaseUrl.startsWith('https://')) return true;
  if (env.publicBaseUrl.startsWith('http://')) return false;
  const proto = c.req.header('x-forwarded-proto');
  if (proto) return proto.split(',')[0].trim() === 'https';
  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export async function createSession(c: Context, organizer: OrganizerRow): Promise<void> {
  const db = getDb();
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + env.sessionHours * 60 * 60 * 1000);
  await db.query(
    `insert into organizer_sessions (organizer_id, token_hash, expires_at, user_agent)
     values ($1, $2, $3, $4)`,
    [organizer.id, sessionHash(token), expiresAt.toISOString(), (c.req.header('user-agent') ?? '').slice(0, 200)],
  );
  await db.query('delete from organizer_sessions where expires_at < now()');
  setCookie(c, env.sessionCookie, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: useSecureCookies(c),
    path: '/',
    maxAge: env.sessionHours * 60 * 60,
  });
}

export async function destroySession(c: Context): Promise<void> {
  const token = getCookie(c, env.sessionCookie);
  if (token) {
    await getDb()
      .query('delete from organizer_sessions where token_hash = $1', [sessionHash(token)])
      .catch(() => undefined);
  }
  deleteCookie(c, env.sessionCookie, { path: '/' });
}

export async function currentOrganizer(c: Context): Promise<AdminIdentity | null> {
  const token = getCookie(c, env.sessionCookie);
  if (!token) return null;
  const { rows } = await getDb().query<{ id: string; email: string; role: 'owner' | 'staff' }>(
    `select o.id, o.email, o.role
       from organizer_sessions s join organizers o on o.id = s.organizer_id
      where s.token_hash = $1 and s.expires_at > now() and o.is_active = true`,
    [sessionHash(token)],
  );
  return rows[0] ?? null;
}

export const requireOrganizer: MiddlewareHandler<AdminEnv> = async (c, next) => {
  const organizer = await currentOrganizer(c);
  if (!organizer) {
    return c.json(
      { error: { code: 'unauthorized', message: 'Sign in to the organizer console.' } },
      401,
    );
  }
  c.set('organizer', organizer);
  await next();
};

export const requireOwner: MiddlewareHandler<AdminEnv> = async (c, next) => {
  const organizer = c.get('organizer');
  if (organizer.role !== 'owner') {
    return c.json(
      { error: { code: 'forbidden', message: 'Only an owner can perform this action.' } },
      403,
    );
  }
  await next();
};

/** CSRF defence for state-changing organiser requests. */
export function isSameOrigin(c: Context): boolean {
  const origin = c.req.header('origin');
  const allowed = new Set<string>();
  const host = c.req.header('host');
  if (host) allowed.add(host.toLowerCase());
  if (env.publicBaseUrl) {
    try {
      allowed.add(new URL(env.publicBaseUrl).host.toLowerCase());
    } catch {
      /* ignore malformed config */
    }
  }
  if (!origin) {
    const site = c.req.header('sec-fetch-site');
    return !site || site === 'same-origin' || site === 'none';
  }
  try {
    return allowed.has(new URL(origin).host.toLowerCase());
  } catch {
    return false;
  }
}

export async function authenticate(
  email: string,
  password: string,
): Promise<OrganizerRow | null> {
  const { rows } = await getDb().query<OrganizerRow>(
    'select id, email, password_hash, role, is_active from organizers where email = $1',
    [email.trim().toLowerCase()],
  );
  const organizer = rows[0];
  if (!organizer) {
    // Equalise timing so a missing account is not distinguishable.
    await verifyPassword(password, `scrypt$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(64).toString('base64')}`);
    return null;
  }
  const valid = await verifyPassword(password, organizer.password_hash);
  // A deactivated account answers exactly like a wrong password.
  if (!valid || !organizer.is_active) return null;
  await getDb().query('update organizers set last_login_at = now() where id = $1', [organizer.id]);
  return organizer;
}
