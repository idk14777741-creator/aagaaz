/**
 * Create or reset an organizer account.
 *
 *   npm run organizer:add -- organizer@college.edu "a long password" owner
 *   EMAIL=... PASSWORD=... ROLE=staff npm run organizer:add
 */
import { applyMigrations } from './migrate';
import { closeDb, getDb } from './db';
import { hashPassword } from './lib/password';

const [emailArg, passwordArg, roleArg] = process.argv.slice(2);
const email = (process.env.EMAIL ?? emailArg ?? '').trim().toLowerCase();
const password = process.env.PASSWORD ?? passwordArg ?? '';
const role = (process.env.ROLE ?? roleArg ?? 'staff').trim() === 'owner' ? 'owner' : 'staff';

if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
  console.error('Usage: npm run organizer:add -- <email> <password> [owner|staff]');
  process.exit(1);
}
if (password.length < 12) {
  console.error('Use a password of at least 12 characters.');
  process.exit(1);
}

const db = getDb();
try {
  await applyMigrations(db);
  const hash = await hashPassword(password);
  await db.query(
    `insert into organizers (email, password_hash, role, is_active, password_updated_at)
     values ($1, $2, $3, true, now())
     on conflict (email) do update
       set password_hash = excluded.password_hash,
           role = excluded.role,
           is_active = true,
           password_updated_at = now(),
           updated_at = now()`,
    [email, hash, role],
  );
  console.log(`Organizer ${email} saved with role "${role}".`);
} finally {
  await closeDb();
}
