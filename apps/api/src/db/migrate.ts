/**
 * Database Migration Runner
 *
 * The authoritative application schema lives in `src/db/schema.ts`. Versioned
 * SQL migrations are generated from it with `drizzle-kit generate` (db:generate)
 * and live in `apps/api/drizzle/` (checked in). This runner applies them with
 * Drizzle's own migrator, which tracks applied versions in the
 * `__drizzle_migrations` table and never re-applies completed migrations.
 *
 * Safe adoption of pre-migration databases
 * ----------------------------------------
 * Databases created by the historical hand-written push.ts script have real
 * application tables but no `__drizzle_migrations` bookkeeping. Blindly
 * re-running CREATE TABLE against them would fail (or worse, silently skip),
 * and blindly stamping them as applied could corrupt data. Instead, before
 * the first tracked run we verify the existing schema structurally:
 *
 *   1. Build, in memory, the schema state after each migration (0..N-1) by
 *      replaying the generated SQL.
 *   2. Compare the existing database's normalized structural fingerprint
 *      (see schema-fingerprint.ts) against each state.
 *   3. If the existing schema exactly equals the state after migration k,
 *      stamp migrations 0..k as applied and let the runner execute k+1..N-1.
 *   4. If it matches no known state, REFUSE to migrate and throw with
 *      diagnostics. We never guess.
 *
 * An empty database (no application tables) skips adoption entirely and is
 * migrated from scratch.
 */

import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { MIGRATIONS_TABLE, listAppTables, schemaFingerprint } from './schema-fingerprint';

type SqliteDb = InstanceType<typeof Database>;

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

/**
 * Byte-identical to the DDL drizzle-orm's SQLite dialect creates, so stamped
 * and runner-created bookkeeping tables are indistinguishable.
 */
const MIGRATIONS_TABLE_DDL =
  `CREATE TABLE IF NOT EXISTS "${MIGRATIONS_TABLE}" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)`;

export interface MigrationResult {
  /** Migration tags adopted (verified equal to the existing schema, not executed). */
  stamped: string[];
  /** Number of migrations newly applied by the runner. */
  appliedCount: number;
  /** Total migrations tracked as applied after this run. */
  totalApplied: number;
}

function countTrackedMigrations(db: SqliteDb): number {
  const row = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${MIGRATIONS_TABLE}'`
    )
    .get();
  if (!row) return 0;
  const result = db.prepare(`SELECT COUNT(*) AS count FROM "${MIGRATIONS_TABLE}"`).get() as {
    count: number;
  };
  return result.count;
}

/**
 * Verify an untracked but populated database against the generated migration
 * history and stamp the deepest exactly-matching state. Throws when the
 * existing schema matches no known migration state.
 */
function migrationTags(migrationsFolder: string): string[] {
  const journal = JSON.parse(
    readFileSync(resolve(migrationsFolder, 'meta', '_journal.json'), 'utf8')
  ) as { entries: Array<{ tag: string }> };
  return journal.entries.map((entry) => entry.tag);
}

function adoptExistingDatabase(
  db: InstanceType<typeof Database>,
  migrationsFolder: string,
  migrations: ReturnType<typeof readMigrationFiles>
): string[] {
  const existingFingerprint = schemaFingerprint(db);
  const appTables = listAppTables(db);

  // Replay each migration on a scratch in-memory database and fingerprint the
  // schema after every step.
  const scratch: SqliteDb = new Database(':memory:');
  scratch.pragma('foreign_keys = ON');

  let deepestMatch = -1;
  try {
    for (let k = 0; k < migrations.length; k += 1) {
      for (const statement of migrations[k]!.sql) {
        const trimmed = statement.trim();
        if (trimmed.length > 0) scratch.exec(trimmed);
      }
      if (schemaFingerprint(scratch) === existingFingerprint) {
        deepestMatch = k;
      }
    }
  } finally {
    scratch.close();
  }

  if (deepestMatch === -1) {
    throw new Error(
      `Migration refused: the existing database (${appTables.length} application tables: ` +
        `${appTables.join(', ') || 'none'}) does not match any known migration state. ` +
        `Refusing to guess. Restore from a known schema, or reconcile manually.`
    );
  }

  const stamped: string[] = [];
  const tags = migrationTags(migrationsFolder);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(MIGRATIONS_TABLE_DDL);
    const insert = db.prepare(
      `INSERT INTO "${MIGRATIONS_TABLE}" ("hash", "created_at") VALUES (?, ?)`
    );
    for (let k = 0; k <= deepestMatch; k += 1) {
      const migration = migrations[k]!;
      insert.run(migration.hash, migration.folderMillis);
      stamped.push(tags[k] ?? String(k));
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return stamped;
}

/**
 * Apply all pending checked-in migrations to `db` (a raw better-sqlite3
 * connection). Safe to call repeatedly: applied migrations are tracked and
 * never re-executed. Pre-migration databases are adopted only after their
 * schema is verified to match a known migration state exactly.
 */
export function migrateDatabase(
  db: SqliteDb,
  options: { migrationsFolder?: string } = {}
): MigrationResult {
  const migrationsFolder = options.migrationsFolder ?? MIGRATIONS_FOLDER;
  const migrations = readMigrationFiles({ migrationsFolder });

  const tracked = countTrackedMigrations(db);
  let stamped: string[] = [];
  if (tracked === 0 && listAppTables(db).length > 0) {
    // Untracked but populated database: verify, then adopt.
    stamped = adoptExistingDatabase(db, migrationsFolder, migrations);
  }

  const before = countTrackedMigrations(db);
  migrate(drizzle(db), { migrationsFolder });
  const after = countTrackedMigrations(db);

  return {
    stamped,
    appliedCount: after - before,
    totalApplied: after,
  };
}
