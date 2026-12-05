import type { DatabaseSync } from 'node:sqlite';
import { CAD_KINDS } from '../domain/schemas.js';

const CAD_KIND_CHECK = `CHECK (cad_kind IN (${CAD_KINDS.map((k) => `'${k}'`).join(',')}))`;

interface PragmaColumnRow {
  name: string;
}

interface SqliteMasterRow {
  sql: string | null;
}

export function initializeDatabase(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS pairings (
      secret_hash TEXT PRIMARY KEY, code TEXT UNIQUE, name TEXT, cads TEXT,
      expires INTEGER, polls INTEGER DEFAULT 0, owner TEXT, consumed INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY, owner TEXT, name TEXT, token_hash TEXT UNIQUE, cads TEXT,
      last_seen INTEGER, revoked INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, device_id TEXT, owner TEXT, payload TEXT, status TEXT,
      expires INTEGER, created INTEGER, result TEXT);
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, device_id TEXT NOT NULL,
      cad_kind TEXT NOT NULL ${CAD_KIND_CHECK},
      name TEXT NOT NULL, native_path TEXT, created INTEGER NOT NULL,
      updated INTEGER NOT NULL, latest_job_id TEXT);
    CREATE INDEX IF NOT EXISTS documents_owner ON documents(owner, updated DESC);
    CREATE TABLE IF NOT EXISTS meshes (
      job_id TEXT PRIMARY KEY, document_id TEXT NOT NULL, device_id TEXT NOT NULL,
      size INTEGER NOT NULL, sha256 TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, prefix TEXT UNIQUE NOT NULL,
      key_hash TEXT NOT NULL, scopes TEXT NOT NULL, created INTEGER NOT NULL, last_used INTEGER,
      revoked INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS api_keys_owner ON api_keys(owner, created DESC);
    CREATE TABLE IF NOT EXISTS allowed_roots (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, device_id TEXT NOT NULL,
      path TEXT NOT NULL, created INTEGER NOT NULL,
      UNIQUE(owner, device_id, path));
    CREATE INDEX IF NOT EXISTS allowed_roots_owner ON allowed_roots(owner, created DESC);
  `);
  migrateDatabase(db);
}

/**
 * Additive, idempotent migrations:
 * - Adds `type` and `document_id` columns to phase-1 `jobs` tables.
 * - Rebuilds `documents` whenever its CHECK constraint predates a CAD kind in `CAD_KINDS`.
 */
export function migrateDatabase(db: DatabaseSync): void {
  const columns = (db.prepare('PRAGMA table_info(jobs)').all() as unknown as PragmaColumnRow[]).map(
    (c) => c.name,
  );
  if (!columns.includes('type')) db.exec('ALTER TABLE jobs ADD COLUMN type TEXT');
  if (!columns.includes('document_id')) db.exec('ALTER TABLE jobs ADD COLUMN document_id TEXT');

  const docRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='documents'")
    .get() as unknown as SqliteMasterRow | undefined;

  if (docRow?.sql && CAD_KINDS.some((k) => !docRow.sql!.includes(`'${k}'`))) {
    db.exec(`
      PRAGMA foreign_keys=OFF;
      CREATE TABLE documents_migrated (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, device_id TEXT NOT NULL,
        cad_kind TEXT NOT NULL ${CAD_KIND_CHECK},
        name TEXT NOT NULL, native_path TEXT, created INTEGER NOT NULL,
        updated INTEGER NOT NULL, latest_job_id TEXT
      );
      INSERT INTO documents_migrated SELECT * FROM documents;
      DROP TABLE documents;
      ALTER TABLE documents_migrated RENAME TO documents;
      CREATE INDEX IF NOT EXISTS documents_owner ON documents(owner, updated DESC);
      PRAGMA foreign_keys=ON;
    `);
  }
}
