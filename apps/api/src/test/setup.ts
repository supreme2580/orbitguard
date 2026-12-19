/**
 * Vitest Setup
 *
 * Tests run against the SAME checked-in Drizzle migrations as the application.
 * No schema DDL is maintained here: each test file gets a fresh isolated
 * in-memory PGlite PostgreSQL instance (see src/db/index.ts), which is migrated
 * once at load time through `migrateDatabase()` — the identical mechanism the
 * API server and `pnpm db:migrate` use. A test can therefore never pass because
 * a hand-duplicated schema drifted from the real one.
 *
 * Test fixtures and seed data remain in test-specific files; only data
 * cleanup (never schema) happens here.
 */

import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';

// From apps/api/src/test/setup.ts -> go up 5 levels to workspace root
const workspaceRoot = resolve(__filename, '..', '..', '..', '..', '..');
loadEnv({ path: resolve(workspaceRoot, '.env') });

import { beforeAll, beforeEach, afterEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { migrateDatabase } from '../db/migrate';

// Apply the authoritative migrations to this file's isolated in-memory database.
beforeAll(async () => {
  await migrateDatabase(db);
});

/**
 * Data cleanup only — child tables first so foreign keys stay satisfied.
 * The `__drizzle_migrations` bookkeeping table and the schema itself persist
 * across tests; only rows are cleared.
 */
const TABLES = [
  'run_events',
  'payment_attempts',
  'agent_runs',
  'reports',
  'approved_domains',
  'approved_recipients',
  'mission_services',
  'missions',
];

async function clearAllData(): Promise<void> {
  for (const table of TABLES) {
    await db.execute(sql.raw(`DELETE FROM ${table};`));
  }
}

beforeEach(async () => {
  await clearAllData();
});

afterEach(async () => {
  await clearAllData();
});
