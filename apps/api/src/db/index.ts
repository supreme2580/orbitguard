/**
 * OrbitGuard Database Connection
 * 
 * SQLite with Drizzle ORM. Uses in-memory database for tests.
 */

import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';
import { config } from '../config';
import { accessSync, constants, mkdirSync } from 'fs';
import { basename, dirname, resolve } from 'path';

type SqliteDb = InstanceType<typeof Database>;

// Determine database path based on environment
// Use in-memory database for tests to ensure isolation
const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST;

/**
 * Open the SQLite database, tolerating read-only filesystems.
 *
 * Serverless runtimes (e.g. Vercel Lambda) mount a READ-ONLY filesystem
 * except /tmp, so a configured path like ./data/orbitguard.sqlite crashes
 * module loading with EROFS. When the configured location is unusable we
 * fall back to /tmp and warn loudly: the database is then EPHEMERAL — it
 * lives inside one instance only, is recreated on every cold start, and is
 * not shared across invocations. Durable state requires persistent storage
 * (a VM/container host) or a serverless-compatible database.
 */
function openDatabaseFile(preferred: string): { db: SqliteDb; path: string; ephemeral: boolean } {
  const candidates =
    preferred === ':memory:'
      ? [preferred]
      : [preferred, resolve('/tmp', basename(preferred))];

  let lastError: unknown;
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    try {
      if (candidate !== ':memory:') {
        mkdirSync(dirname(candidate), { recursive: true });
        // A directory can exist yet be unwritable (or the FS read-only):
        // mkdir alone is not enough.
        accessSync(dirname(candidate), constants.W_OK);
      }
      const db = new Database(candidate);
      if (i > 0) {
        console.warn(
          `⚠️  Database path "${preferred}" is not usable on this filesystem. ` +
            `Using EPHEMERAL fallback "${candidate}": data is per-instance, recreated on ` +
            `cold start, and not shared across invocations. For durable state, host on ` +
            `persistent storage or set DATABASE_URL to a serverless-compatible database.`
        );
      }
      return { db, path: candidate, ephemeral: i > 0 };
    } catch (error) {
      lastError = error;
      // Any failure (EROFS, EACCES, SQLITE_CANTOPEN, …) moves to the next
      // candidate; the final failure rethrows the original error.
    }
  }
  throw lastError;
}

const configuredDbPath = isTest
  ? ':memory:'
  : config.databaseUrl.replace('file:', '') || resolve(__dirname, '../../data/orbitguard.sqlite');

const opened = openDatabaseFile(configuredDbPath);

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
