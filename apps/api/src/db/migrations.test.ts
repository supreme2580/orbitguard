/**
 * Database Migration Verification
 *
 * Proves the single-source-of-truth schema architecture:
 *  - a fresh database reaches the authoritative schema via checked-in migrations,
 *  - migrations are idempotent (tracked, never re-applied),
 *  - legacy databases created by the old hand-written push.ts script upgrade
 *    safely and WITHOUT losing records (adoption only after verified match),
 *  - an unknown schema state is refused, never guessed,
 *  - no duplicated schema DDL remains in test setup or push scripts,
 *  - the test database itself is migration-identical to a fresh one.
 */

import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { migrateDatabase, MIGRATIONS_FOLDER } from './migrate';
import { MIGRATIONS_TABLE, listAppTables, schemaFingerprint } from './schema-fingerprint';
// The shared test database, already migrated by src/test/setup.ts through the
// exact same mechanism the application uses.
import { sqlite } from '../db';

type SqliteDb = InstanceType<typeof Database>;

const LEGACY_FIXTURE = readFileSync(
  resolve(__dirname, '../test/fixtures/legacy-schema-pass1.sql'),
  'utf8'
);

const EXPECTED_TABLES = [
  'agent_runs',
  'approved_domains',
  'approved_recipients',
  'mission_services',
  'missions',
  'payment_attempts',
  'reports',
  'run_events',
];

/** The three columns the live dev database gained via legacy ALTER statements. */
const PASS2_ALTERS = [
  `ALTER TABLE missions ADD COLUMN payment_wallet TEXT NOT NULL DEFAULT 'demo'`,
  `ALTER TABLE missions ADD COLUMN payment_wallet_address TEXT`,
  `ALTER TABLE payment_attempts ADD COLUMN response_payload TEXT`,
];

function freshMigratedDatabase(): SqliteDb {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  const result = migrateDatabase(db);
  expect(result.appliedCount).toBe(3);
  expect(result.stamped).toEqual([]);
  return db;
}

function columnNames(db: SqliteDb, table: string): string[] {
  return (db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>).map(
    (c) => c.name
  );
}

function indexNames(db: SqliteDb): string[] {
  return (
    db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_autoindex%'`)
      .all() as Array<{ name: string }>
  ).map((i) => i.name);
}

/**
 * Seed representative records. `legacy` inserts against the pre-migration
 * (pass-1) shape, including the obsolete agent_mode columns; otherwise the
 * post-migration authoritative shape is used.
 */
function seedRecords(db: SqliteDb, legacy = false): void {
  db.prepare(
    `INSERT INTO missions (id, name, goal, status, total_budget_units, max_per_request_units,
       spent_units, reserved_units, max_purchases, allow_settled_listings, expires_at, created_at, policy_version)
     VALUES ('m1', 'Legacy mission', 'Legacy goal', 'COMPLETED', 100000, 100000, 10000, 0, 10, 0,
       '2026-12-16T00:00:00.000Z', '2026-12-16T00:00:00.000Z', 1)`
  ).run();
  db.prepare(
    `INSERT INTO payment_attempts (id, mission_id, request_id, provider_origin, service_key, http_method,
       route, resource_url, amount_units, asset_contract, network, scheme, pay_to_public_address, status,
       transaction_hash, chain_verified, created_at, updated_at)
     VALUES ('p1', 'm1', 'r1', 'https://demo.rail402.dev', 'weather', 'GET', '/weather',
       'https://demo.rail402.dev/weather', 10000, 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
       'stellar:testnet', 'exact', 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP', 'SETTLED',
       'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 1,
       '2026-12-16T00:00:01.000Z', '2026-12-16T00:00:02.000Z')`
  ).run();
  if (legacy) {
    db.prepare(
      `INSERT INTO reports (id, mission_id, title, summary, body_markdown, sources, agent_mode, created_at)
       VALUES ('rep1', 'm1', 'Legacy report', 'legacy summary', '# Legacy\n\nbody', '[]', 'ai_assisted',
         '2026-12-16T00:00:03.000Z')`
    ).run();
    db.prepare(
      `INSERT INTO agent_runs (id, mission_id, status, started_at, ended_at, agent_mode, error_code)
       VALUES ('run1', 'm1', 'COMPLETED', '2026-12-16T00:00:00.000Z', '2026-12-16T00:00:04.000Z',
         'ai_assisted', NULL)`
    ).run();
  } else {
    db.prepare(
      `INSERT INTO reports (id, mission_id, title, summary, body_markdown, sources, created_at)
       VALUES ('rep1', 'm1', 'Legacy report', 'legacy summary', '# Legacy\n\nbody', '[]',
         '2026-12-16T00:00:03.000Z')`
    ).run();
    db.prepare(
      `INSERT INTO agent_runs (id, mission_id, status, started_at, ended_at, error_code)
       VALUES ('run1', 'm1', 'COMPLETED', '2026-12-16T00:00:00.000Z', '2026-12-16T00:00:04.000Z', NULL)`
    ).run();
  }
  db.prepare(
    `INSERT INTO run_events (id, mission_id, run_id, payment_attempt_id, event_type, status, message, metadata, created_at)
     VALUES ('e1', 'm1', 'run1', 'p1', 'PAYMENT_SETTLED', 'SETTLED', 'legacy event', NULL,
       '2026-12-16T00:00:02.000Z')`
  ).run();
}

function assertLegacyDataSurvives(db: SqliteDb): void {
  const mission = db.prepare(`SELECT * FROM missions WHERE id = 'm1'`).get() as Record<
    string,
    unknown
  >;
  expect(mission).toBeTruthy();
  expect(mission['name']).toBe('Legacy mission');
  expect(mission['status']).toBe('COMPLETED');
  expect(mission['total_budget_units']).toBe(100000);

  const attempt = db
    .prepare(`SELECT * FROM payment_attempts WHERE id = 'p1'`)
    .get() as Record<string, unknown>;
  expect(attempt['status']).toBe('SETTLED');
  expect(attempt['transaction_hash']).toBe('a'.repeat(64));
  expect(attempt['amount_units']).toBe(10000);

  const report = db.prepare(`SELECT * FROM reports WHERE id = 'rep1'`).get() as Record<
    string,
    unknown
  >;
  expect(report['title']).toBe('Legacy report');
  expect(String(report['body_markdown'])).toContain('# Legacy');

  const run = db.prepare(`SELECT * FROM agent_runs WHERE id = 'run1'`).get() as Record<
    string,
    unknown
  >;
  expect(run['status']).toBe('COMPLETED');

  const event = db.prepare(`SELECT * FROM run_events WHERE id = 'e1'`).get() as Record<
    string,
    unknown
  >;
  expect(event['event_type']).toBe('PAYMENT_SETTLED');
}

describe('database migrations (single source of truth)', () => {
  it('fresh database: creates every application table with the authoritative structure', () => {
    const db = freshMigratedDatabase();

    expect(listAppTables(db).sort()).toEqual(EXPECTED_TABLES);

    // Pass-2 columns exist.
    expect(columnNames(db, 'missions')).toContain('payment_wallet');
    expect(columnNames(db, 'missions')).toContain('payment_wallet_address');
    expect(columnNames(db, 'payment_attempts')).toContain('response_payload');

    // Obsolete deterministic-workflow columns are gone.
    expect(columnNames(db, 'agent_runs')).not.toContain('agent_mode');
    expect(columnNames(db, 'reports')).not.toContain('agent_mode');

    // Named indexes from the Drizzle schema exist.
    const indexes = indexNames(db);
    for (const name of [
      'missions_status_idx',
      'missions_created_at_idx',
      'mission_services_mission_idx',
      'approved_recipients_mission_idx',
      'approved_recipients_unique',
      'approved_domains_mission_idx',
      'payment_attempts_mission_idx',
      'payment_attempts_request_id_idx',
      'payment_attempts_status_idx',
      'agent_runs_mission_idx',
      'run_events_mission_idx',
      'run_events_created_at_idx',
      'reports_mission_idx',
    ]) {
      expect(indexes, `missing index ${name}`).toContain(name);
    }

    // Foreign keys are intact.
    const fks = db.prepare(`PRAGMA foreign_key_list("payment_attempts")`).all() as Array<{
      table: string;
    }>;
    expect(fks.map((f) => f.table)).toContain('missions');
    const runEventFks = db.prepare(`PRAGMA foreign_key_list("run_events")`).all() as Array<{
      table: string;
    }>;
    expect(runEventFks.map((f) => f.table)).toEqual(
      expect.arrayContaining(['missions', 'agent_runs', 'payment_attempts'])
    );
    db.close();
  });

  it('applying migrations twice does not duplicate or corrupt anything', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');

    const first = migrateDatabase(db);
    expect(first.appliedCount).toBe(3);
    expect(first.totalApplied).toBe(3);

    // Seed data, then re-run the full migration process.
    seedRecords(db);
    const fingerprintBefore = schemaFingerprint(db);

    const second = migrateDatabase(db);
    expect(second.appliedCount).toBe(0);
    expect(second.stamped).toEqual([]);
    expect(second.totalApplied).toBe(3);
    expect(schemaFingerprint(db)).toBe(fingerprintBefore);

    const tracked = db
      .prepare(`SELECT COUNT(*) AS count FROM "${MIGRATIONS_TABLE}"`)
      .get() as { count: number };
    expect(tracked.count).toBe(3);

    assertLegacyDataSurvives(db);
    db.close();
  });

  it('upgrades a legacy pass-1 database (old push.ts DDL) without losing data', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    db.exec(LEGACY_FIXTURE);
    seedRecords(db, true);

    const result = migrateDatabase(db);
    // The legacy schema matches the baseline exactly: adopt it, apply the rest.
    expect(result.stamped).toEqual(['0000_baseline']);
    expect(result.appliedCount).toBe(2);
    expect(result.totalApplied).toBe(3);

    assertLegacyDataSurvives(db);

    // Final schema is identical to a freshly migrated database.
    expect(schemaFingerprint(db)).toBe(schemaFingerprint(freshMigratedDatabase()));
    expect(columnNames(db, 'agent_runs')).not.toContain('agent_mode');
    expect(columnNames(db, 'reports')).not.toContain('agent_mode');
    db.close();
  });

  it('upgrades a pass-2 development database (legacy DDL + ALTERed columns)', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    db.exec(LEGACY_FIXTURE);
    for (const alter of PASS2_ALTERS) db.exec(alter);
    seedRecords(db, true);
    // Give the dev-shaped database the pass-2 column values, like the live one.
    db.exec(`UPDATE missions SET payment_wallet = 'demo' WHERE id = 'm1'`);

    const result = migrateDatabase(db);
    expect(result.stamped).toEqual([
      '0000_baseline',
      '0001_add_wallet_and_payload_columns',
    ]);
    expect(result.appliedCount).toBe(1);
    expect(result.totalApplied).toBe(3);

    assertLegacyDataSurvives(db);
    const mission = db.prepare(`SELECT payment_wallet FROM missions WHERE id = 'm1'`).get() as {
      payment_wallet: string;
    };
    expect(mission.payment_wallet).toBe('demo');
    expect(schemaFingerprint(db)).toBe(schemaFingerprint(freshMigratedDatabase()));
    db.close();
  });

  it('refuses to adopt a database whose schema matches no known migration state', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    db.exec(LEGACY_FIXTURE);
    // An unexplained drift: no migration produced this column.
    db.exec(`ALTER TABLE missions ADD COLUMN mystery_column TEXT`);

    expect(() => migrateDatabase(db)).toThrow(/does not match any known migration state/i);
    // Nothing was stamped or modified by the refused run.
    const tracked = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${MIGRATIONS_TABLE}'`
      )
      .get();
    expect(tracked).toBeUndefined();
    db.close();
  });

  it('keeps schema DDL out of test setup and removes the legacy push script', () => {
    const setupSource = readFileSync(resolve(__dirname, '../test/setup.ts'), 'utf8');
    expect(setupSource).not.toMatch(/CREATE\s+TABLE/i);
    expect(setupSource).not.toMatch(/ALTER\s+TABLE/i);
    expect(setupSource).toContain('migrateDatabase');

    expect(existsSync(resolve(__dirname, './push.ts'))).toBe(false);

    // The migration folder is checked in (not gitignored).
    expect(existsSync(resolve(MIGRATIONS_FOLDER, 'meta', '_journal.json'))).toBe(true);
  });

  it('the running test database is migration-identical to a freshly migrated database', () => {
    // This file runs under src/test/setup.ts, which migrated the shared
    // in-memory database through the exact same mechanism as the application.
    expect(schemaFingerprint(sqlite)).toBe(schemaFingerprint(freshMigratedDatabase()));
  });
});
