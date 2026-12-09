import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Test bootstrap. Call `configure()` at the top of a test file, before any
 * dynamic import of server modules, so `server/env.ts` reads the test values.
 * Every run gets its own throwaway PGlite directory under the system temp
 * folder — the project's real database and `.env` are never touched.
 */
export function configure(overrides: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aagaaz-test-'));
  const values: Record<string, string> = {
    NODE_ENV: 'test',
    PGLITE_DIR: dir,
    ALLOW_EPHEMERAL_DB: 'true',
    TICKET_SECRET: 'test-ticket-secret-0123456789abcdef',
    PUBLIC_BASE_URL: 'http://aagaaz.test',
    ORGANIZER_EMAIL: 'owner@aagaaz.test',
    ORGANIZER_PASSWORD: 'test-organizer-pass',
    ORGANIZER_ROLE: 'owner',
    REGISTER_RATE_LIMIT: '100000',
    RECOVER_RATE_LIMIT: '100000',
    EMAIL_WORKER: 'false',
    ...overrides,
  };
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
  return dir;
}

export function cleanup(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* temp folder */
  }
}

export interface ApiResponse<T = unknown> {
  status: number;
  body: T;
  headers: Headers;
}

/** Minimal cookie-aware client over Hono's `app.request`. */
export function makeClient(app: { request: (input: string, init?: RequestInit) => Promise<Response> }) {
  let cookie = '';
  return async function call<T = unknown>(
    path: string,
    init: { method?: string; json?: unknown; headers?: Record<string, string> } = {},
  ): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = {
      origin: 'http://aagaaz.test',
      ...(cookie ? { cookie } : {}),
      ...(init.headers ?? {}),
    };
    if (init.json !== undefined) headers['content-type'] = 'application/json';
    const response = await app.request(path, {
      method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
      headers,
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const text = await response.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* CSV and text responses stay as text */
    }
    return { status: response.status, body: body as T, headers: response.headers };
  };
}

export async function signIn(call: ReturnType<typeof makeClient>): Promise<void> {
  const response = await call('/api/admin/login', {
    json: { email: 'owner@aagaaz.test', password: 'test-organizer-pass' },
  });
  if (response.status !== 200) {
    throw new Error(`admin login failed: ${response.status} ${JSON.stringify(response.body)}`);
  }
}

let counter = 0;
export function unique(prefix: string): string {
  counter += 1;
  return `${prefix}-${process.pid}-${counter}-${Math.random().toString(36).slice(2, 7)}`;
}
