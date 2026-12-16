/**
 * OrbitGuard Database Connection
 * 
 * SQLite with Drizzle ORM. Better-sqlite3 for synchronous operations.
 */

import '../scripts/load-env';

import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';
import { config } from '../config';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Ensure data directory exists
const dbPath = config.databaseUrl.replace('file:', '');
mkdirSync(dirname(dbPath), { recursive: true });

// Create SQLite database with WAL mode for better concurrency
const sqlite = new Database(dbPath);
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

// Transaction helper with retry logic
export async function withTransaction<T>(
  fn: (tx: typeof db) => Promise<T>,
  retries = 3
): Promise<T> {
  let lastError: Error | undefined;
  
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      return await db.transaction(fn);
    } catch (error) {
      lastError = error as Error;
      if (attempt < retries - 1) {
        // Wait before retry with exponential backoff
        await new Promise(resolve => setTimeout(resolve, Math.pow(2, attempt) * 50));
      }
    }
  }
  
  throw lastError;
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
