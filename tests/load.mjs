#!/usr/bin/env node
/**
 * Registration and check-in load test.
 *
 * Starts the built server on a throwaway PGlite database (never the real one),
 * signs in as an organiser, then runs progressively larger simultaneous
 * registration bursts plus a simultaneous check-in burst.
 *
 *   npm run build && node tests/load.mjs
 *
 * NOTE: the embedded PGlite database is single-connection. Numbers from this
 * script measure the application's own queueing and duplicate protection, not
 * Postgres throughput. Run the same script with DATABASE_URL pointed at a
 * production-like Postgres to measure that.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.LOAD_PORT ?? 3199);
const BASE = `http://127.0.0.1:${PORT}`;
const LEVELS = (process.env.LOAD_LEVELS ?? '10,25,50,100').split(',').map(Number).filter(Boolean);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aagaaz-load-'));

const server = spawn(process.execPath, ['dist-server/server.js'], {
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(PORT),
    HOST: '127.0.0.1',
    ALLOW_EPHEMERAL_DB: 'true',
    PGLITE_DIR: dir,
    TICKET_SECRET: 'load-test-secret-0123456789abcdef',
    PUBLIC_BASE_URL: BASE,
    ORGANIZER_EMAIL: 'owner@aagaaz.test',
    ORGANIZER_PASSWORD: 'load-test-password',
    ORGANIZER_ROLE: 'owner',
    REGISTER_RATE_LIMIT: '100000',
    EMAIL_WORKER: 'false',
    EMAIL_FROM: 'AAGAAZ <passes@aagaaz.test>',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let log = '';
server.stdout.on('data', (chunk) => {
  log += String(chunk);
});
server.stderr.on('data', (chunk) => {
  log += String(chunk);
});

async function waitReady(timeoutMs = 90_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`server did not become ready\n${log}`);
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

async function login() {
  const response = await fetch(`${BASE}/api/admin/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: 'owner@aagaaz.test', password: 'load-test-password' }),
  });
  const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0];
  if (!cookie) throw new Error(`login failed: ${response.status} ${await response.text()}`);
  return cookie;
}

async function register(index, tag) {
  const started = performance.now();
  const response = await fetch(`${BASE}/api/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({
      fullName: `Load ${tag} ${index}`,
      email: `load-${tag}-${index}@example.com`,
      theme: index % 2 ? 'midnight' : 'sakura',
      idempotencyKey: `load-${tag}-${index}-${Math.random().toString(36).slice(2)}`,
    }),
  });
  const ms = performance.now() - started;
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, ms, body };
}

async function stats(cookie) {
  const response = await fetch(`${BASE}/api/admin/stats`, { headers: { cookie } });
  return response.json();
}

async function run() {
  await waitReady();
  const cookie = await login();
  const results = { base: BASE, levels: [], checkInBurst: null, database: 'embedded PGlite (single connection)' };

  for (const level of LEVELS) {
    const before = await stats(cookie);
    const tag = `b${level}`;
    const batch = await Promise.all(Array.from({ length: level }, (_, index) => register(index, tag)));
    const after = await stats(cookie);

    const tokens = new Set(batch.map((result) => result.body?.ticket?.token).filter(Boolean));
    const latencies = batch.map((result) => result.ms);
    results.levels.push({
      simultaneous: level,
      successful: batch.filter((result) => result.status === 200 && result.body?.ticket?.token).length,
      failed: batch.filter((result) => result.status !== 200).length,
      uniqueTickets: tokens.size,
      duplicateTickets: batch.filter((result) => result.body?.ticket?.token).length - tokens.size,
      recordsCreated: after.registrations - before.registrations,
      avgMs: Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length),
      p95Ms: Math.round(percentile(latencies, 95)),
      maxMs: Math.round(Math.max(...latencies)),
      errorRate: Number(
        (batch.filter((result) => result.status !== 200).length / batch.length).toFixed(4),
      ),
    });
    console.log(
      `level ${String(level).padStart(3)}  ok ${String(results.levels.at(-1).successful).padStart(3)}  ` +
        `avg ${String(results.levels.at(-1).avgMs).padStart(4)}ms  p95 ${String(results.levels.at(-1).p95Ms).padStart(4)}ms  ` +
        `records +${results.levels.at(-1).recordsCreated}  duplicates ${results.levels.at(-1).duplicateTickets}`,
    );
  }

  // Simultaneous check-in burst across "scanners".
  const created = await register(0, 'gate');
  const token = created.body.ticket.token;
  const started = performance.now();
  const scans = await Promise.all(
    Array.from({ length: 20 }, async () => {
      const scanStart = performance.now();
      const response = await fetch(`${BASE}/api/admin/tickets/checkin`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: BASE, cookie },
        body: JSON.stringify({ code: token }),
      });
      return { ms: performance.now() - scanStart, body: await response.json() };
    }),
  );
  results.checkInBurst = {
    simultaneousScans: scans.length,
    admitted: scans.filter((scan) => scan.body.outcome === 'new').length,
    duplicate: scans.filter((scan) => scan.body.outcome === 'duplicate').length,
    avgMs: Math.round(scans.reduce((sum, scan) => sum + scan.ms, 0) / scans.length),
    p95Ms: Math.round(percentile(scans.map((scan) => scan.ms), 95)),
    totalMs: Math.round(performance.now() - started),
  };

  const queue = await fetch(`${BASE}/api/admin/email/queue`, { headers: { cookie } }).then((response) =>
    response.json(),
  );
  results.emailQueue = queue.queue;
  results.serverLogTail = log.trim().split('\n').slice(-8);

  const outputDir = path.join(process.cwd(), 'audit', 'verification');
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(
    path.join(outputDir, 'load-test.json'),
    `${JSON.stringify({ ...results, producedAt: new Date().toISOString() }, null, 2)}\n`,
  );
  console.log(JSON.stringify(results, null, 2));
}

run()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    server.kill('SIGTERM');
    setTimeout(() => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* temp */
      }
    }, 1_500).unref();
  });
