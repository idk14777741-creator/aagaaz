import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from './env';
import type { Db } from './db';

/**
 * Minimal forward-only migration runner. Files in db/migrations are the
 * canonical schema — the same files can be pasted into the Supabase SQL
 * editor. Each file is applied once inside a transaction.
 */
export async function applyMigrations(db: Db): Promise<string[]> {
  await db.exec(`
    create table if not exists _aagaaz_migrations (
      id text primary key,
      applied_at timestamptz not null default now()
    )
  `);

  const entries = await fs.readdir(env.migrationsDir).catch(() => [] as string[]);
  const files = entries.filter((name) => name.endsWith('.sql')).sort();
  if (files.length === 0) {
    throw new Error(`No migrations found in ${env.migrationsDir}`);
  }

  const applied = await db.query<{ id: string }>('select id from _aagaaz_migrations');
  const done = new Set(applied.rows.map((row) => row.id));
  const fresh: string[] = [];

  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await fs.readFile(path.join(env.migrationsDir, file), 'utf8');
    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query('insert into _aagaaz_migrations (id) values ($1)', [file]);
    });
    fresh.push(file);
  }

  return fresh;
}
