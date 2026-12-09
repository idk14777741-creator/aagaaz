import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { env } from './env';

export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  /** Multi-statement SQL without parameters (used for migrations). */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  driver: 'postgres' | 'embedded';
  durable: boolean;
  label: string;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

class PostgresDb implements Db {
  driver = 'postgres' as const;
  durable = true;
  label: string;
  private pool: pg.Pool;

  constructor(connectionString: string) {
    const host = (() => {
      try {
        return new URL(connectionString).hostname;
      } catch {
        return '';
      }
    })();
    const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    this.pool = new pg.Pool({
      connectionString,
      max: env.databasePoolMax,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      // A single pathological query must never pin a pooled connection.
      statement_timeout: env.databaseStatementTimeoutMs,
      query_timeout: env.databaseStatementTimeoutMs,
      application_name: 'aagaaz',
      // Remote certificates are verified. `DATABASE_SSL=disable` exists only
      // for a trusted private network; production should keep verification on
      // and supply the provider CA in DATABASE_SSL_CA.
      ssl: isLocalHost ? false : env.databaseSsl,
    });
    this.pool.on('error', (error) => {
      console.error('[aagaaz] postgres pool error:', error.message);
    });
    this.label = `postgres:${host || 'remote'}`;
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
    const result = await this.pool.query(sql, params as never[]);
    return { rows: result.rows as T[], rowCount: result.rowCount ?? result.rows.length };
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      await client.query(`set local statement_timeout = ${env.databaseStatementTimeoutMs}`);
      const tx: Queryable = {
        query: async <R>(sql: string, params: unknown[] = []) => {
          const result = await client.query(sql, params as never[]);
          return { rows: result.rows as R[], rowCount: result.rowCount ?? result.rows.length };
        },
        exec: async (sql: string) => {
          await client.query(sql);
        },
      };
      const output = await fn(tx);
      await client.query('commit');
      return output;
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

class PgliteDb implements Db {
  driver = 'embedded' as const;
  durable = false;
  label: string;
  private client: PGlite;

  constructor(directory: string) {
    this.client = new PGlite(directory);
    this.label = `embedded:${path.basename(directory)}`;
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
    const result = await this.client.query<T>(sql, params as never[]);
    const rows = (result.rows ?? []) as T[];
    const affected = (result as { affectedRows?: number }).affectedRows;
    return { rows, rowCount: typeof affected === 'number' ? affected : rows.length };
  }

  async exec(sql: string): Promise<void> {
    await this.client.exec(sql);
  }

  async transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    return (await this.client.transaction(async (tx) => {
      const scoped: Queryable = {
        query: async <R>(sql: string, params: unknown[] = []) => {
          const result = await tx.query<R>(sql, params as never[]);
          const rows = (result.rows ?? []) as R[];
          const affected = (result as { affectedRows?: number }).affectedRows;
          return { rows, rowCount: typeof affected === 'number' ? affected : rows.length };
        },
        exec: async (sql: string) => {
          await tx.exec(sql);
        },
      };
      return fn(scoped);
    })) as T;
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}

let instance: Db | null = null;

export function getDb(): Db {
  if (instance) return instance;
  if (env.databaseUrl) {
    instance = new PostgresDb(env.databaseUrl);
    return instance;
  }
  if (env.isProduction && !env.allowEphemeralDb) {
    throw new Error(
      'No DATABASE_URL configured. Set a Postgres/Supabase connection string, ' +
        'or set ALLOW_EPHEMERAL_DB=true to accept a non-durable local database.',
    );
  }
  fs.mkdirSync(env.pgliteDir, { recursive: true });
  instance = new PgliteDb(env.pgliteDir);
  return instance;
}

export async function closeDb(): Promise<void> {
  if (instance) {
    await instance.close();
    instance = null;
  }
}

/** True for the unique-constraint race we recover from under concurrency. */
export function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  if (code === '23505' || code === '23514') return true;
  const message = error instanceof Error ? error.message : String(error);
  return /duplicate key|unique constraint|already exists/i.test(message);
}
