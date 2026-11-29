import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { runMigrations } from '../../db/migrations/index.js';

function tables(db: Database.Database): string[] {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
    (r) => r.name,
  );
}

describe('migration 018 drop-pending-questions', () => {
  it('fresh install has no pending_questions table', () => {
    const db = new Database(':memory:');
    runMigrations(db);
    expect(tables(db)).not.toContain('pending_questions');
  });

  it('drops the table from a DB that still has it', () => {
    const db = new Database(':memory:');
    runMigrations(db);
    db.exec(`
      CREATE TABLE pending_questions (question_id TEXT PRIMARY KEY);
      DELETE FROM schema_version WHERE name = 'drop-pending-questions';
    `);

    runMigrations(db);

    expect(tables(db)).not.toContain('pending_questions');
  });
});
