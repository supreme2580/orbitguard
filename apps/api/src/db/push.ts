/**
 * Database Push Script
 * 
 * Creates all tables if they don't exist.
 * Run with: pnpm db:push
 * 
 * Note: In test environment (NODE_ENV=test), uses in-memory database
 * so this script is a no-op for tests.
 */

import '../scripts/load-env';

import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { dirname } from 'path';

// Load config manually to get database URL
const config = {
  databaseUrl: process.env.DATABASE_URL || 'file:./data/orbitguard.sqlite',
};

// Skip table creation in test environment (uses in-memory DB)
const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST;
if (isTest) {
  console.log('🧪 Test environment detected - skipping table creation (using in-memory DB)');
  process.exit(0);
}

// Ensure data directory exists
const dbPath = config.databaseUrl.replace('file:', '');
mkdirSync(dirname(dbPath), { recursive: true });

// Create SQLite database with WAL mode for better concurrency
const sqlite = new Database(dbPath);
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');
sqlite.pragma('busy_timeout = 5000');

const createTables = `
-- Missions
CREATE TABLE IF NOT EXISTS missions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  goal TEXT NOT NULL,
  status TEXT NOT NULL,
  total_budget_units INTEGER NOT NULL,
  max_per_request_units INTEGER NOT NULL,
  spent_units INTEGER NOT NULL DEFAULT 0,
  reserved_units INTEGER NOT NULL DEFAULT 0,
  max_purchases INTEGER NOT NULL DEFAULT 3,
  allow_settled_listings INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  approved_at TEXT,
  started_at TEXT,
  completed_at TEXT,
  policy_version INTEGER NOT NULL DEFAULT 1,
  report_id TEXT,
  payment_wallet TEXT NOT NULL DEFAULT 'demo',
  payment_wallet_address TEXT
);

-- Mission Services
CREATE TABLE IF NOT EXISTS mission_services (
  id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  service_key TEXT NOT NULL,
  http_method TEXT NOT NULL,
  route_template TEXT NOT NULL,
  resource_type TEXT NOT NULL DEFAULT 'http',
  tool_name TEXT,
  trust TEXT NOT NULL,
  price_units INTEGER NOT NULL,
  pay_to TEXT NOT NULL,
  seller_owner TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  max_calls INTEGER NOT NULL,
  requires_url_approval INTEGER NOT NULL DEFAULT 0
);

-- Approved Recipients
CREATE TABLE IF NOT EXISTS approved_recipients (
  id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  provider_origin TEXT NOT NULL,
  network TEXT NOT NULL,
  public_address TEXT NOT NULL,
  approved_by_owner_at TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(mission_id, provider_origin, network, public_address)
);

-- Approved Domains
CREATE TABLE IF NOT EXISTS approved_domains (
  id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  hostname TEXT NOT NULL,
  approval_type TEXT NOT NULL,
  approved_at TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

-- Payment Attempts
CREATE TABLE IF NOT EXISTS payment_attempts (
  id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL UNIQUE,
  provider_origin TEXT NOT NULL,
  service_key TEXT NOT NULL,
  http_method TEXT NOT NULL,
  route TEXT NOT NULL,
  resource_url TEXT,
  amount_units INTEGER NOT NULL,
  asset_contract TEXT NOT NULL,
  network TEXT NOT NULL,
  scheme TEXT NOT NULL,
  pay_to_public_address TEXT NOT NULL,
  status TEXT NOT NULL,
  denial_code TEXT,
  payment_response_header TEXT,
  transaction_hash TEXT,
  chain_verified INTEGER,
  chain_ledger INTEGER,
  provider_response_digest TEXT,
  response_payload TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Agent Runs
CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  agent_mode TEXT NOT NULL,
  error_code TEXT
);

-- Run Events
CREATE TABLE IF NOT EXISTS run_events (
  id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES agent_runs(id) ON DELETE SET NULL,
  payment_attempt_id TEXT REFERENCES payment_attempts(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata TEXT,
  created_at TEXT NOT NULL
);

-- Reports
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL UNIQUE REFERENCES missions(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  body_markdown TEXT NOT NULL,
  sources TEXT NOT NULL,
  agent_mode TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Indexes
CREATE INDEX IF NOT EXISTS missions_status_idx ON missions(status);
CREATE INDEX IF NOT EXISTS missions_created_at_idx ON missions(created_at);
CREATE INDEX IF NOT EXISTS mission_services_mission_idx ON mission_services(mission_id);
CREATE INDEX IF NOT EXISTS approved_recipients_mission_idx ON approved_recipients(mission_id);
CREATE INDEX IF NOT EXISTS approved_domains_mission_idx ON approved_domains(mission_id);
CREATE INDEX IF NOT EXISTS payment_attempts_mission_idx ON payment_attempts(mission_id);
CREATE INDEX IF NOT EXISTS payment_attempts_status_idx ON payment_attempts(status);
CREATE INDEX IF NOT EXISTS agent_runs_mission_idx ON agent_runs(mission_id);
CREATE INDEX IF NOT EXISTS run_events_mission_idx ON run_events(mission_id);
CREATE INDEX IF NOT EXISTS run_events_created_at_idx ON run_events(created_at);
`;

/** Idempotently add columns introduced after a database was first created. */
function ensureColumns() {
  const additions: Array<{ table: string; column: string; ddl: string }> = [
    {
      table: 'missions',
      column: 'payment_wallet',
      ddl: `ALTER TABLE missions ADD COLUMN payment_wallet TEXT NOT NULL DEFAULT 'demo'`,
    },
    {
      table: 'missions',
      column: 'payment_wallet_address',
      ddl: `ALTER TABLE missions ADD COLUMN payment_wallet_address TEXT`,
    },
    {
      table: 'payment_attempts',
      column: 'response_payload',
      ddl: `ALTER TABLE payment_attempts ADD COLUMN response_payload TEXT`,
    },
  ];

  for (const { table, column, ddl } of additions) {
    const columns = sqlite
      .prepare(`PRAGMA table_info(${table})`)
      .all() as Array<{ name: string }>;
    const exists = columns.some((c) => c.name === column);
    if (!exists) {
      sqlite.exec(ddl);
      console.log(`   + added ${table}.${column}`);
    }
  }
}

async function push() {
  console.log('📦 Creating database tables...');
  
  try {
    sqlite.exec(createTables);
    ensureColumns();
    console.log('✅ Database tables created successfully');
    
    // Verify tables exist
    const tables = sqlite.prepare(`
      SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'
    `).all();
    
    console.log('📋 Tables:', (tables as Array<{ name: string }>).map(t => t.name).join(', '));
  } catch (error) {
    console.error('❌ Failed to create tables:', error);
    process.exit(1);
  }
}

push();
