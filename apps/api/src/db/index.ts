/**
 * OrbitGuard Database Connection
 *
 * PostgreSQL is the durable production store (Neon on Vercel). Local
 * development and unit tests use PGlite, an in-process PostgreSQL instance,
 * so the exact same Drizzle schema and generated migrations run everywhere.
 *
 * - Tests: always an isolated in-memory PGlite database.
 * - Serverless (Vercel/Lambda): a Neon Postgres connection string is REQUIRED.
 *   There is no /tmp SQLite fallback and no silent local-file fallback.
 * - Local development: a `pglite:<path>` URL (default ./data/orbitguard.pglite)
 *   or a Postgres connection string.
 */

import { Pool } from '@neondatabase/serverless';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-serverless';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import * as schema from './schema';
import { config } from '../config';

export { schema };

// Determine database target based on environment.
const isTest = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const configuredUrl = config.databaseUrl;
const isPostgresUrl = /^postgres(ql)?:\/\//i.test(configuredUrl);

export type DatabaseKind = 'neon' | 'pglite';

// The application is typed against the node-postgres Drizzle surface. PGlite
// implements the same Drizzle PgDatabase query/transaction API at runtime, so
// the local/test instance is cast to this type; production Neon uses it natively.
export type OrbitGuardDb = NodePgDatabase<typeof schema>;
export type OrbitGuardTransaction = Parameters<Parameters<OrbitGuardDb['transaction']>[0]>[0];

let neonPool: Pool | undefined;
let pgliteClient: PGlite | undefined;
let databaseKind: DatabaseKind;
let database: OrbitGuardDb;

if (isTest) {
  databaseKind = 'pglite';
  pgliteClient = new PGlite();
  database = drizzlePglite(pgliteClient, { schema }) as unknown as OrbitGuardDb;
} else if (isServerless) {
  if (!isPostgresUrl) {
    throw new Error(
      'DATABASE_URL must be a Postgres (Neon) connection string on Vercel. ' +
      'Ephemeral /tmp SQLite is not a supported serverless database.'
    );
  }
  databaseKind = 'neon';
  neonPool = new Pool({ connectionString: configuredUrl, max: 3 });
  database = drizzleNeon(neonPool, { schema }) as unknown as OrbitGuardDb;
} else {
  if (isPostgresUrl) {
    databaseKind = 'neon';
    neonPool = new Pool({ connectionString: configuredUrl, max: 3 });
    database = drizzleNeon(neonPool, { schema }) as unknown as OrbitGuardDb;
  } else {
    databaseKind = 'pglite';
    const dataDir = configuredUrl.replace(/^pglite:/, '') || './data/orbitguard.pglite';
    mkdirSync(dirname(dataDir), { recursive: true });
    pgliteClient = new PGlite(dataDir);
    database = drizzlePglite(pgliteClient, { schema }) as unknown as OrbitGuardDb;
  }
}

// Backwards-compatible name for code that only needs the Drizzle instance.
export const db = database;

/** Which driver the current process is using (neon | pglite). */
export function getDatabaseKind(): DatabaseKind {
  return databaseKind;
}

/** Close the underlying connection/pool. Useful for CLIs and tests. */
export async function closeDatabase(): Promise<void> {
  if (neonPool) {
    await neonPool.end();
    neonPool = undefined;
  }
  if (pgliteClient) {
    await pgliteClient.close();
    pgliteClient = undefined;
  }
}

// Helper for generating UUIDs
export function generateId(): string {
  return crypto.randomUUID();
}

// Helper for current ISO timestamp
export function nowISO(): string {
  return new Date().toISOString();
}

// ============================================================================
// Transaction helper
// ============================================================================

function isTransientDatabaseError(error: unknown): boolean {
  const candidate = error as { code?: string; message?: string };
  const code = candidate.code ?? '';
  const message = (candidate.message ?? '').toLowerCase();
  return (
    code === '40001' || // serialization_failure
    code === '40P01' || // deadlock_detected
    message.includes('serialization failure') ||
    message.includes('deadlock detected')
  );
}

/**
 * Run `fn` inside a real database transaction.
 *
 * Atomicity is enforced by PostgreSQL, not by a process-local queue: the
 * budget/attempt transitions use row locks and conditional updates so
 * concurrent Vercel instances cannot overspend a mission budget. Transient
 * serialization/deadlock errors are retried a bounded number of times.
 */
export async function withTransaction<T>(
  fn: (tx: OrbitGuardTransaction) => Promise<T>,
  retries = 3
): Promise<T> {
  let lastError: Error | undefined;

  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      return await db.transaction(async (tx) => fn(tx));
    } catch (error) {
      lastError = error as Error;
      if (!isTransientDatabaseError(error) || attempt === retries - 1) {
        throw lastError;
      }
      await new Promise((resolve) => setTimeout(resolve, Math.pow(2, attempt) * 50));
    }
  }

  throw lastError;
}

// Health check
export async function checkConnection(): Promise<boolean> {
  try {
    await db.execute(sql`SELECT 1`);
    return true;
  } catch {
    return false;
  }
}

// Test helper: clear all rows (for test isolation). Schema and migration
// bookkeeping are never touched.
export async function clearTestData(): Promise<void> {
  if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
    console.warn('clearTestData() called outside test environment');
    return;
  }

  const tables = [
    'run_events',
    'payment_attempts',
    'agent_runs',
    'reports',
    'approved_domains',
    'approved_recipients',
    'mission_services',
    'missions',
  ];

  for (const table of tables) {
    try {
      await db.execute(sql.raw(`DELETE FROM ${table};`));
    } catch {
      // Table might not exist
    }
  }
}
