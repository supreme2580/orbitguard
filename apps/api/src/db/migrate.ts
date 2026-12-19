/**
 * Database Migration Runner
 *
 * The authoritative application schema lives in `src/db/schema.ts`. Versioned
 * SQL migrations are generated from it with `drizzle-kit generate` (db:generate)
 * and live in `apps/api/drizzle/` (checked in). This runner applies them with
 * Drizzle's own migrator, which tracks applied versions in the
 * `__drizzle_migrations` table and never re-applies completed migrations.
 *
 * The PostgreSQL migration history starts with the Neon port. A database that
 * already contains application tables but no `__drizzle_migrations` bookkeeping
 * is NOT blindly stamped: Drizzle's migrator attempts the checked-in DDL and
 * fails loudly, which is the safe refusal behaviour for an unknown schema.
 */

import { migrate as migrateNeon } from 'drizzle-orm/neon-serverless/migrator';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import type { NeonDatabase } from 'drizzle-orm/neon-serverless/driver';
import type { PgliteDatabase } from 'drizzle-orm/pglite/driver';
import { sql } from 'drizzle-orm';
import { existsSync } from 'fs';
import { resolve } from 'path';
import type * as schema from './schema';
import { getDatabaseKind, type OrbitGuardDb } from './index';

export const MIGRATIONS_TABLE = '__drizzle_migrations';
export const MIGRATIONS_SCHEMA = 'drizzle';

/**
 * Locate the checked-in generated migrations (apps/api/drizzle) across both
 * execution layouts:
 *  - source (tsx/vitest): __dirname = apps/api/src/db        → ../../drizzle
 *  - compiled (node):     __dirname = apps/api/dist/src/db   → ../../../drizzle
 * A cwd-relative candidate covers runners whose cwd is apps/api. The first
 * candidate containing meta/_journal.json wins; if none exist we return the
 * source-layout path so the migrator's own clear error surfaces.
 */
function resolveMigrationsFolder(): string {
  const candidates = [
    resolve(__dirname, '../../drizzle'),
    resolve(__dirname, '../../../drizzle'),
    resolve(process.cwd(), 'drizzle'),
  ];
  for (const candidate of candidates) {
    if (existsSync(resolve(candidate, 'meta', '_journal.json'))) return candidate;
  }
  return candidates[0]!;
}

/** Checked-in generated migrations (apps/api/drizzle). */
export const MIGRATIONS_FOLDER = resolveMigrationsFolder();

export interface MigrationResult {
  /** Reserved for future verified-adoption support; always empty for Postgres. */
  stamped: string[];
  /** Number of migrations newly applied by the runner. */
  appliedCount: number;
  /** Total migrations tracked as applied after this run. */
  totalApplied: number;
}

type Row = Record<string, unknown>;

async function queryRows(database: OrbitGuardDb, statement: string): Promise<Row[]> {
  const result = (await database.execute(sql.raw(statement))) as unknown;
  if (Array.isArray(result)) return result as Row[];
  if (result && typeof result === 'object' && Array.isArray((result as { rows?: unknown }).rows)) {
    return (result as { rows: Row[] }).rows;
  }
  return [];
}

async function tableExists(database: OrbitGuardDb, schema: string, table: string): Promise<boolean> {
  const rows = await queryRows(
    database,
    `SELECT 1 AS present FROM information_schema.tables WHERE table_schema = '${schema}' AND table_name = '${table}' LIMIT 1`
  );
  return rows.length > 0;
}

async function countTrackedMigrations(database: OrbitGuardDb): Promise<number> {
  if (!(await tableExists(database, MIGRATIONS_SCHEMA, MIGRATIONS_TABLE))) return 0;
  const rows = await queryRows(
    database,
    `SELECT COUNT(*)::int AS count FROM "${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}"`
  );
  return Number(rows[0]?.count ?? 0);
}

async function listAppTables(database: OrbitGuardDb): Promise<string[]> {
  const rows = await queryRows(
    database,
    `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '${MIGRATIONS_TABLE}' ORDER BY table_name`
  );
  return rows.map((row) => String(row['name']));
}

/**
 * Apply all pending checked-in migrations to `db`. Safe to call repeatedly:
 * applied migrations are tracked and never re-executed. An untracked but
 * populated database is refused by the underlying DDL rather than stamped.
 */
export async function migrateDatabase(
  db: OrbitGuardDb,
  options: { migrationsFolder?: string } = {}
): Promise<MigrationResult> {
  const migrationsFolder = options.migrationsFolder ?? MIGRATIONS_FOLDER;

  const before = await countTrackedMigrations(db);
  if (before === 0 && (await listAppTables(db)).length > 0) {
    throw new Error(
      'Migration refused: the database contains application tables but no ' +
      '__drizzle_migrations bookkeeping. Refusing to guess; restore a fresh ' +
      'database or reconcile the schema manually.'
    );
  }

  if (getDatabaseKind() === 'neon') {
    await migrateNeon(db as unknown as NeonDatabase<typeof schema>, { migrationsFolder });
  } else {
    await migratePglite(db as unknown as PgliteDatabase<typeof schema>, { migrationsFolder });
  }

  const after = await countTrackedMigrations(db);
  return {
    stamped: [],
    appliedCount: after - before,
    totalApplied: after,
  };
}

/** Exposed for migration tests: migration count and application table names. */
export const migrationInternals = {
  countTrackedMigrations,
  listAppTables,
  tableExists,
};
