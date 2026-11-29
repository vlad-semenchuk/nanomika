/**
 * Opening session DB files, shared by inbound.ts and outbound.ts.
 *
 * These are NOT the central app DB: they are the cross-mount SQLite files
 * shared between host and container. Callers own the connection lifecycle
 * (open-write-close per op). See session/manager.ts header for invariants.
 */
import Database from 'better-sqlite3';
import fs from 'fs';

import { INBOUND_SCHEMA, OUTBOUND_SCHEMA } from '../schema.js';

/**
 * Open a session DB file. The session folder is writable by the container,
 * so refuse a symlinked DB file and remove symlinked side files (journal,
 * WAL), which SQLite would otherwise follow and write through.
 */
export function openSessionDb(dbPath: string, options?: Database.Options): Database.Database {
  for (const suffix of ['-journal', '-wal', '-shm']) {
    try {
      if (fs.lstatSync(dbPath + suffix).isSymbolicLink()) fs.unlinkSync(dbPath + suffix);
    } catch {
      // missing
    }
  }
  let isLink = false;
  try {
    isLink = fs.lstatSync(dbPath).isSymbolicLink();
  } catch {
    // missing: SQLite creates it
  }
  if (isLink) throw new Error(`Refusing to open symlinked session DB: ${dbPath}`);
  return new Database(dbPath, options);
}

/** Apply the inbound or outbound schema to a DB file. Idempotent. */
export function ensureSchema(dbPath: string, schema: 'inbound' | 'outbound'): void {
  const db = openSessionDb(dbPath);
  db.pragma('journal_mode = DELETE');
  db.exec(schema === 'inbound' ? INBOUND_SCHEMA : OUTBOUND_SCHEMA);
  db.close();
}
