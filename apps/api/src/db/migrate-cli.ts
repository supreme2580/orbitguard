/**
 * Database Migration CLI
 *
 * Applies the checked-in Drizzle migrations in `apps/api/drizzle/` to the
 * configured database (DATABASE_URL). Local development defaults to a PGlite
 * file; Vercel/serverless requires a Neon Postgres connection string.
 *
 * Run with: pnpm db:migrate
 *
 * Safe to run repeatedly: applied migrations are tracked in
 * `__drizzle_migrations` and never re-executed.
 */

import '../scripts/load-env';

import { config } from '../config';
import { db, closeDatabase } from './index';
import { migrateDatabase } from './migrate';

const databaseUrl = config.databaseUrl;
const isPostgresUrl = /^postgres(ql)?:\/\//i.test(databaseUrl);

async function main(): Promise<void> {
  try {
    const result = await migrateDatabase(db);
    console.log('🗄️  Migrations complete');
    if (result.stamped.length > 0) {
      console.log(`   adopted (verified, not re-executed): ${result.stamped.join(', ')}`);
    }
    console.log(`   applied now: ${result.appliedCount}`);
    console.log(`   total tracked: ${result.totalApplied}`);
    console.log(`   database: ${isPostgresUrl ? 'Postgres (Neon)' : databaseUrl}`);
  } finally {
    await closeDatabase();
  }
}

main().catch((error) => {
  console.error('❌ Migration failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
