/**
 * Database Migration Verification
 *
 * Proves the single-source-of-truth schema architecture:
 *  - a fresh database reaches the authoritative schema via checked-in migrations,
 *  - migrations are idempotent (tracked, never re-applied),
 *  - an untracked but populated database is refused, never stamped,
 *  - no duplicated schema DDL remains in test setup or push scripts,
 *  - the running test database is migration-identical to a fresh one.
 */

import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import * as schema from './schema';
import { migrateDatabase, MIGRATIONS_FOLDER, MIGRATIONS_SCHEMA, MIGRATIONS_TABLE } from './migrate';
import { db as sharedDb, type OrbitGuardDb } from './index';

type Row = Record<string, unknown>;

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

async function queryRows(client: PGlite, statement: string, params: unknown[] = []): Promise<Row[]> {
  const result = (await client.query(statement, params)) as unknown;
  if (Array.isArray(result)) return result as Row[];
  if (result && typeof result === 'object' && Array.isArray((result as { rows?: unknown }).rows)) {
    return (result as { rows: Row[] }).rows;
  }
  return [];
}

async function dbQueryRows(database: OrbitGuardDb, statement: string): Promise<Row[]> {
  const result = (await database.execute(sql.raw(statement))) as unknown;
  if (Array.isArray(result)) return result as Row[];
  if (result && typeof result === 'object' && Array.isArray((result as { rows?: unknown }).rows)) {
    return (result as { rows: Row[] }).rows;
  }
  return [];
}

async function columnNames(client: PGlite, table: string): Promise<string[]> {
  const rows = await queryRows(
    client,
    `SELECT column_name AS name
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1
      ORDER BY ordinal_position`,
    [table]
  );
  return rows.map((row) => String(row['name']));
}

async function indexNames(client: PGlite): Promise<string[]> {
  const rows = await queryRows(
    client,
    `SELECT indexname AS name FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname`
  );
  return rows.map((row) => String(row['name']));
}

async function foreignKeys(client: PGlite, table: string): Promise<string[]> {
  const rows = await queryRows(
    client,
    `SELECT ccu.table_name AS table
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON tc.constraint_name = kcu.constraint_name
       JOIN information_schema.constraint_column_usage ccu
         ON ccu.constraint_name = tc.constraint_name
      WHERE tc.constraint_type = 'FOREIGN KEY'
        AND tc.table_schema = 'public'
        AND tc.table_name = $1
      ORDER BY ccu.table_name`,
    [table]
  );
  return rows.map((row) => String(row['table']));
}

async function tableNames(client: PGlite): Promise<string[]> {
  const rows = await queryRows(
    client,
    `SELECT table_name AS name
       FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name`
  );
  return rows.map((row) => String(row['name']));
}

async function structuralFingerprint(client: PGlite): Promise<string> {
  const tables = await tableNames(client);
  const fingerprint: Record<string, unknown> = {};
  for (const table of tables) {
    fingerprint[table] = {
      columns: await columnNames(client, table),
      foreignKeys: await foreignKeys(client, table),
    };
  }
  return JSON.stringify({ tables: fingerprint, indexes: await indexNames(client) });
}

async function structuralFingerprintFromDb(database: OrbitGuardDb): Promise<string> {
  const tables = (await dbQueryRows(
    database,
    `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`
  )).map((row) => String(row['name']));

  const fingerprint: Record<string, unknown> = {};
  for (const table of tables) {
    const columns = (await dbQueryRows(
      database,
      `SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}' ORDER BY ordinal_position`
    )).map((row) => String(row['name']));
    const foreignKeys = (await dbQueryRows(
      database,
      `SELECT ccu.table_name AS table
         FROM information_schema.table_constraints tc
         JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name
         JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name
        WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public' AND tc.table_name = '${table}'
        ORDER BY ccu.table_name`
    )).map((row) => String(row['table']));
    fingerprint[table] = { columns, foreignKeys };
  }

  const indexes = (await dbQueryRows(
    database,
    `SELECT indexname AS name FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname`
  )).map((row) => String(row['name']));

  return JSON.stringify({ tables: fingerprint, indexes });
}

async function freshMigratedDatabase(): Promise<{ client: PGlite; database: OrbitGuardDb }> {
  const client = new PGlite();
  const database = drizzlePglite(client, { schema }) as unknown as OrbitGuardDb;
  const result = await migrateDatabase(database);
  expect(result.appliedCount).toBe(1);
  expect(result.stamped).toEqual([]);
  expect(result.totalApplied).toBe(1);
  return { client, database };
}

async function seedRecords(database: OrbitGuardDb): Promise<void> {
  await database.insert(schema.missions).values({
    id: 'm1',
    name: 'Migration mission',
    goal: 'Migration goal',
    status: 'COMPLETED',
    totalBudgetUnits: 100000,
    maxPerRequestUnits: 100000,
    spentUnits: 10000,
    reservedUnits: 0,
    maxPurchases: 10,
    allowSettledListings: false,
    expiresAt: '2026-12-16T00:00:00.000Z',
    createdAt: '2026-12-16T00:00:00.000Z',
    approvedAt: '2026-12-16T00:00:00.000Z',
    startedAt: '2026-12-16T00:00:00.000Z',
    completedAt: '2026-12-16T00:00:04.000Z',
    policyVersion: 1,
    reportId: 'rep1',
    paymentWallet: 'demo',
    paymentWalletAddress: null,
  });

  await database.insert(schema.paymentAttempts).values({
    id: 'p1',
    missionId: 'm1',
    requestId: 'r1',
    providerOrigin: 'https://demo.rail402.dev',
    serviceKey: 'weather',
    httpMethod: 'GET',
    route: '/weather',
    resourceUrl: 'https://demo.rail402.dev/weather',
    amountUnits: 10000,
    assetContract: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
    network: 'stellar:testnet',
    scheme: 'exact',
    payToPublicAddress: 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP',
    status: 'SETTLED',
    denialCode: null,
    paymentResponseHeader: null,
    transactionHash: 'a'.repeat(64),
    chainVerified: true,
    chainLedger: 1,
    providerResponseDigest: null,
    responsePayload: null,
    createdAt: '2026-12-16T00:00:01.000Z',
    updatedAt: '2026-12-16T00:00:02.000Z',
  });

  await database.insert(schema.reports).values({
    id: 'rep1',
    missionId: 'm1',
    title: 'Migration report',
    summary: 'summary',
    bodyMarkdown: '# Migration\n\nbody',
    sources: '[]',
    createdAt: '2026-12-16T00:00:03.000Z',
  });

  await database.insert(schema.agentRuns).values({
    id: 'run1',
    missionId: 'm1',
    status: 'COMPLETED',
    startedAt: '2026-12-16T00:00:00.000Z',
    endedAt: '2026-12-16T00:00:04.000Z',
    errorCode: null,
  });

  await database.insert(schema.runEvents).values({
    id: 'e1',
    missionId: 'm1',
    runId: 'run1',
    paymentAttemptId: 'p1',
    eventType: 'PAYMENT_SETTLED',
    status: 'SETTLED',
    message: 'migration event',
    metadata: null,
    createdAt: '2026-12-16T00:00:02.000Z',
  });
}

function firstRow(rows: Row[], label: string): Row {
  const row = rows[0];
  if (!row) throw new Error(`missing row: ${label}`);
  return row;
}

async function assertSeededDataSurvives(client: PGlite): Promise<void> {
  const mission = firstRow(await queryRows(client, `SELECT * FROM missions WHERE id = 'm1'`), 'mission');
  expect(mission['name']).toBe('Migration mission');
  expect(mission['status']).toBe('COMPLETED');
  expect(Number(mission['total_budget_units'])).toBe(100000);

  const attempt = firstRow(await queryRows(client, `SELECT * FROM payment_attempts WHERE id = 'p1'`), 'attempt');
  expect(attempt['status']).toBe('SETTLED');
  expect(attempt['transaction_hash']).toBe('a'.repeat(64));
  expect(Number(attempt['amount_units'])).toBe(10000);

  const report = firstRow(await queryRows(client, `SELECT * FROM reports WHERE id = 'rep1'`), 'report');
  expect(report['title']).toBe('Migration report');
  expect(String(report['body_markdown'])).toContain('# Migration');

  const run = firstRow(await queryRows(client, `SELECT * FROM agent_runs WHERE id = 'run1'`), 'run');
  expect(run['status']).toBe('COMPLETED');

  const event = firstRow(await queryRows(client, `SELECT * FROM run_events WHERE id = 'e1'`), 'event');
  expect(event['event_type']).toBe('PAYMENT_SETTLED');
}

describe('database migrations (single source of truth)', () => {
  it('fresh database: creates every application table with the authoritative structure', async () => {
    const { client } = await freshMigratedDatabase();

    const tables = await tableNames(client);
    expect(tables.filter((table) => table !== MIGRATIONS_TABLE).sort()).toEqual(EXPECTED_TABLES);

    // Pass-2 columns exist.
    expect(await columnNames(client, 'missions')).toContain('payment_wallet');
    expect(await columnNames(client, 'missions')).toContain('payment_wallet_address');
    expect(await columnNames(client, 'payment_attempts')).toContain('response_payload');

    // Named indexes from the Drizzle schema exist.
    const indexes = await indexNames(client);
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
    expect(await foreignKeys(client, 'payment_attempts')).toContain('missions');
    expect(await foreignKeys(client, 'run_events')).toEqual(
      expect.arrayContaining(['missions', 'agent_runs', 'payment_attempts'])
    );
    await client.close();
  });

  it('applying migrations twice does not duplicate or corrupt anything', async () => {
    const { client, database } = await freshMigratedDatabase();

    // Seed data, then re-run the full migration process.
    await seedRecords(database);
    const fingerprintBefore = await structuralFingerprint(client);

    const second = await migrateDatabase(database);
    expect(second.appliedCount).toBe(0);
    expect(second.stamped).toEqual([]);
    expect(second.totalApplied).toBe(1);
    expect(await structuralFingerprint(client)).toBe(fingerprintBefore);

    const tracked = await queryRows(
      client,
      `SELECT COUNT(*)::int AS count FROM "${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}"`
    );
    expect(Number(tracked[0]?.count)).toBe(1);

    await assertSeededDataSurvives(client);
    await client.close();
  });

  it('refuses an untracked populated database instead of stamping it', async () => {
    const client = new PGlite();
    await client.query(`CREATE TABLE missions (id TEXT PRIMARY KEY, name TEXT NOT NULL)`);

    const database = drizzlePglite(client, { schema }) as unknown as OrbitGuardDb;
    await expect(migrateDatabase(database)).rejects.toThrow(/Migration refused/i);

    const tracked = await queryRows(
      client,
      `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2`,
      [MIGRATIONS_SCHEMA, MIGRATIONS_TABLE]
    );
    expect(tracked).toHaveLength(0);
    await client.close();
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

  it('the running test database is migration-identical to a freshly migrated database', async () => {
    // This file runs under src/test/setup.ts, which migrated the shared
    // in-memory database through the exact same mechanism as the application.
    const fresh = await freshMigratedDatabase();
    expect(await structuralFingerprintFromDb(sharedDb)).toBe(
      await structuralFingerprintFromDb(fresh.database)
    );
    await fresh.client.close();
  });
});
