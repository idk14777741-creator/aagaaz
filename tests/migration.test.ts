import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

/**
 * Verifies the roster-free migration against the *legacy* schema, including
 * the data back-fill. A regression here would strand existing tickets.
 */
test('0002 back-fills legacy registrations and keeps their tickets', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aagaaz-migration-'));
  const db = new PGlite(dir);
  try {
    const init = fs.readFileSync(path.join(process.cwd(), 'db/migrations/0001_init.sql'), 'utf8');
    const migration = fs.readFileSync(
      path.join(process.cwd(), 'db/migrations/0002_name_email_registration.sql'),
      'utf8',
    );
    await db.exec(init);

    await db.query(
      `insert into student_roster (full_name, roll_number, email)
       values ('LEGACY STUDENT', 'cs23b999', 'legacy@college.edu')`,
    );
    const roster = await db.query<{ id: string }>(
      "select id from student_roster where roll_number = 'cs23b999'",
    );
    const registration = await db.query<{ id: string }>(
      `insert into registrations (student_id, selected_theme)
       values ($1, 'midnight') returning id`,
      [roster.rows[0].id],
    );
    await db.query(
      `insert into tickets (registration_id, ticket_code, token_hash, token_enc)
       values ($1, 'AAG-LEGA-CY01', 'hash-legacy', 'v1.iv.data.tag')`,
      [registration.rows[0].id],
    );

    await db.exec(migration);

    const migrated = await db.query<{
      full_name: string;
      name_normalized: string;
      email: string;
      email_normalized: string;
      status: string;
      student_id: string | null;
    }>('select full_name, name_normalized, email, email_normalized, status, student_id from registrations');
    assert.equal(migrated.rows.length, 1);
    assert.equal(migrated.rows[0].full_name, 'LEGACY STUDENT');
    assert.equal(migrated.rows[0].name_normalized, 'legacy student');
    assert.equal(migrated.rows[0].email, 'legacy@college.edu');
    assert.equal(migrated.rows[0].email_normalized, 'legacy@college.edu');
    assert.equal(migrated.rows[0].status, 'active');
    assert.equal(migrated.rows[0].student_id, roster.rows[0].id);

    const ticket = await db.query<{ ticket_code: string }>('select ticket_code from tickets');
    assert.equal(ticket.rows[0].ticket_code, 'AAG-LEGA-CY01');

    // A registration without a roster row is now legal.
    await db.query(
      `insert into registrations (full_name, name_normalized, email, email_normalized, selected_theme)
       values ('New Student', 'new student', 'new@example.com', 'new@example.com', 'sakura')`,
    );
    const count = await db.query<{ count: number }>(
      'select count(*)::int as count from registrations',
    );
    assert.equal(count.rows[0].count, 2);

    // Re-running the file must be safe.
    await db.exec(migration);
    const after = await db.query<{ count: number }>('select count(*)::int as count from tickets');
    assert.equal(after.rows[0].count, 1);
  } finally {
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * A database migrated from the interim draft of 0002 has the email-only
 * unique index and no name_normalized column, and the runner skips 0002 by
 * filename — so the gate answered every registration with a 500
 * (`column r.name_normalized does not exist`). 0003 has to repair that state
 * in place, including for rows the draft already held.
 */
test('0003 repairs a database left on the interim 0002 draft', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aagaaz-migration-'));
  const db = new PGlite(dir);
  try {
    const read = (name: string) =>
      fs.readFileSync(path.join(process.cwd(), 'db/migrations', name), 'utf8');
    await db.exec(read('0001_init.sql'));
    await db.exec(read('0002_name_email_registration.sql'));

    // Rewind the identity bits to what the draft produced. The draft kept a
    // unique index on the email alone and never added the name key.
    await db.exec(`
      drop index registrations_identity_active_idx;
      drop index registrations_email_idx;
      alter table registrations drop column name_normalized;
      create unique index registrations_email_active_idx
        on registrations (email_normalized)
        where email_normalized is not null and status = 'active';
    `);

    // A pass issued while the draft was live has a name but no name key.
    await db.query(
      `insert into registrations (full_name, email, email_normalized, selected_theme)
       values ('Legacy Draft Person', 'legacy@example.com', 'legacy@example.com', 'sakura')`,
    );

    // The statement the registration path issues, which failed before 0003.
    await assert.rejects(
      db.query(
        `insert into registrations (full_name, name_normalized, email, email_normalized, selected_theme)
         values ('Before Repair', 'beforerepair', 'before@example.com', 'before@example.com', 'sakura')`,
      ),
    );

    await db.exec(read('0003_registration_identity_name_key.sql'));

    const repaired = await db.query<{ name_normalized: string }>(
      "select name_normalized from registrations where email_normalized = 'legacy@example.com'",
    );
    assert.equal(repaired.rows[0]?.name_normalized, 'legacydraftperson');

    const indexes = await db.query<{ indexname: string }>(
      "select indexname from pg_indexes where tablename = 'registrations'",
    );
    const names = indexes.rows.map((row) => row.indexname);
    assert.ok(names.includes('registrations_identity_active_idx'));
    assert.ok(names.includes('registrations_email_idx'));
    assert.ok(!names.includes('registrations_email_active_idx'));

    const issued = await db.query<{ id: string }>(
      `insert into registrations (full_name, name_normalized, email, email_normalized, selected_theme, user_agent, email_status)
       values ('Ada Lovelace', 'adalovelace', 'ada@example.com', 'ada@example.com', 'midnight', 'test', 'disabled')
       returning id`,
    );
    assert.ok(issued.rows[0]?.id);

    // A shared inbox may hold two people's passes…
    await db.query(
      `insert into registrations (full_name, name_normalized, email, email_normalized, selected_theme)
       values ('Grace Hopper', 'gracehopper', 'ada@example.com', 'ada@example.com', 'sakura')`,
    );

    // …but the same person at the same address is one active pass.
    await assert.rejects(
      db.query(
        `insert into registrations (full_name, name_normalized, email, email_normalized, selected_theme)
         values ('Ada Lovelace', 'adalovelace', 'ada@example.com', 'ada@example.com', 'sakura')`,
      ),
      (error: { code?: string }) => error.code === '23505',
    );

    // Re-running the repair must not disturb what it already fixed.
    await db.exec(read('0003_registration_identity_name_key.sql'));
    const total = await db.query<{ count: number }>(
      'select count(*)::int as count from registrations',
    );
    assert.equal(total.rows[0].count, 3);
  } finally {
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
