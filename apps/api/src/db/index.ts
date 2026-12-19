/**
 * OrbitGuard Database Connection
 * 
 * SQLite with Drizzle ORM. Uses in-memory database for tests.
 */

import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';
import { config } from '../config';
import { mkdirSync } from 'fs';
import { basename, dirname, resolve } from 'path';

type SqliteDb = InstanceType<typeof Database>;

// Determine database path based on environment
// Use in-memory database for tests to ensure isolation
const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST;

/**
 * Serverless runtimes (e.g. Vercel Lambda) mount a READ-ONLY filesystem except
 * /tmp. There the /tmp database is the SOLE way to store state: we do not try
 * the configured ./data path and do not emit a warning about it. The database
 * is EPHEMERAL — per-instance, recreated on cold start, never shared across
 * invocations. Durable state requires persistent storage or a serverless DB.
 */
const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

function openDatabaseFile(path: string): SqliteDb {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }
  return new Database(path);
}

const configuredDbPath = config.databaseUrl.replace('file:', '') || resolve(__dirname, '../../data/orbitguard.sqlite');
const dbPath = isTest
  ? ':memory:'
  : isServerless
    ? resolve('/tmp', basename(configuredDbPath))
    : configuredDbPath;

const opened = { db: openDatabaseFile(dbPath) };

// Create SQLite database with WAL mode for better concurrency.
// Explicit InstanceType annotation keeps the emitted declaration nameable
// (the underlying BetterSqlite3.Database interface is not exported by name).
export const sqlite: SqliteDb = opened.db;
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');
sqlite.pragma('busy_timeout = 5000');

// Create Drizzle instance
export const db = drizzle(sqlite, { schema });

// Export schema for migrations
export { schema };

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

// better-sqlite3 uses ONE synchronous connection. Drizzle query promises
// execute at await time, so two concurrent async hooks can interleave
// BEGIN/COMMIT on the same connection ("cannot start a transaction within a
// transaction"). Serialize every transaction process-wide: only one outer
// transaction runs at a time, which also makes budget reservations atomic
// against concurrent purchases.
let transactionQueue: Promise<unknown> = Promise.resolve();

async function withTransactionInner<T>(
  fn: (tx: typeof db) => Promise<T>,
  retries: number
): Promise<T> {
  let lastError: Error | undefined;

  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      sqlite.exec('BEGIN IMMEDIATE');

      try {
        const result = await fn(db);
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        try {
          sqlite.exec('ROLLBACK');
        } catch {
          // Preserve the original operation error.
        }
        throw error;
      }
    } catch (error) {
      lastError = error as Error;

      // Only retry transient SQLite lock errors, never application/database errors.
      const message = lastError.message.toLowerCase();
      const isTransient = message.includes('sqlite_busy') ||
        message.includes('database is locked') ||
        message.includes('database table is locked');

      if (!isTransient || attempt === retries - 1) {
        throw lastError;
      }

      await new Promise(resolve => setTimeout(resolve, Math.pow(2, attempt) * 50));
    }
  }

  throw lastError;
}

// Transaction helper for async application code.
// better-sqlite3 transactions are synchronous and cannot contain async callbacks,
// so transaction boundaries are managed explicitly around the awaited operation.
export async function withTransaction<T>(
  fn: (tx: typeof db) => Promise<T>,
  retries = 3
): Promise<T> {
  const run = transactionQueue.then(
    () => withTransactionInner(fn, retries),
    () => withTransactionInner(fn, retries)
  );
  // Keep the queue alive regardless of this transaction's outcome.
  transactionQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

// Health check
export function checkConnection(): boolean {
  try {
    sqlite.prepare('SELECT 1').get();
    return true;
  } catch {
    return false;
  }
}

// Test helper: clear all tables (for test isolation)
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
      sqlite.exec(`DELETE FROM ${table};`);
    } catch {
      // Table might not exist
    }
  }
}
