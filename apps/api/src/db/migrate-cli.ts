/**
 * Database Migration CLI
 *
 * Applies the checked-in Drizzle migrations in `apps/api/drizzle/` to the
 * configured SQLite database (DATABASE_URL, default file:./data/orbitguard.sqlite).
 *
 * Run with: pnpm db:migrate
 *
 * Safe to run repeatedly: applied migrations are tracked in
 * `__drizzle_migrations` and never re-executed. Pre-migration databases
 * created by the historical push.ts script are adopted only after their
 * schema is verified to match a known migration state exactly.
 */

import '../scripts/load-env';

import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { dirname, resolve } from 'path';
import { config } from '../config';
import { migrateDatabase } from './migrate';

const dbPath =
  config.databaseUrl.replace('file:', '') || resolve(__dirname, '../../data/orbitguard.sqlite');

mkdirSync(dirname(dbPath), { recursive: true });

const db: InstanceType<typeof Database> = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

try {
  const result = migrateDatabase(db);
  console.log('🗄️  Migrations complete');
  if (result.stamped.length > 0) {
    console.log(`   adopted (verified, not re-executed): ${result.stamped.join(', ')}`);
  }
  console.log(`   applied now: ${result.appliedCount}`);
  console.log(`   total tracked: ${result.totalApplied}`);
  console.log(`   database: ${dbPath}`);
} finally {
  db.close();
}
