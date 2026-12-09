import { applyMigrations } from './migrate';
import { closeDb, getDb } from './db';

const db = getDb();
try {
  const applied = await applyMigrations(db);
  console.log(
    applied.length > 0
      ? `Applied ${applied.length} migration(s) to ${db.label}: ${applied.join(', ')}`
      : `Database ${db.label} is up to date.`,
  );
} finally {
  await closeDb();
}
