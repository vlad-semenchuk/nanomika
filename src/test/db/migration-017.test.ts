import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { runMigrations } from '../../db/migrations/index.js';

function tables(db: Database.Database): string[] {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
    (r) => r.name,
  );
}

function columns(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info('${table}')`).all() as { name: string }[]).map((r) => r.name);
}

describe('migration 017 drop-approvals', () => {
  it('fresh install has no approval tables, user_dms or cli_scope', () => {
    const db = new Database(':memory:');
    runMigrations(db);
    const t = tables(db);
    for (const name of ['pending_approvals', 'pending_sender_approvals', 'pending_channel_approvals', 'user_dms']) {
      expect(t).not.toContain(name);
    }
    expect(columns(db, 'container_configs')).not.toContain('cli_scope');
    expect(columns(db, 'messaging_groups')).not.toContain('denied_at');
    expect(t).toContain('agent_group_members');
    expect(t).toContain('pending_questions');
  });

  it('upgrades a DB that has the old tables, cli_scope and request_approval rows', () => {
    const db = new Database(':memory:');
    runMigrations(db);
    db.exec(`
      CREATE TABLE pending_approvals (approval_id TEXT PRIMARY KEY);
      CREATE TABLE pending_sender_approvals (id TEXT PRIMARY KEY);
      CREATE TABLE pending_channel_approvals (messaging_group_id TEXT PRIMARY KEY);
      CREATE TABLE user_dms (user_id TEXT);
      ALTER TABLE container_configs ADD COLUMN cli_scope TEXT NOT NULL DEFAULT 'group';
      ALTER TABLE messaging_groups ADD COLUMN denied_at TEXT;
      INSERT INTO messaging_groups (id, channel_type, platform_id, name, is_group, unknown_sender_policy, created_at)
        VALUES ('mg-1', 'x', 'p', NULL, 0, 'request_approval', 'now');
      DELETE FROM schema_version WHERE name = 'drop-approvals';
    `);

    runMigrations(db);

    const t = tables(db);
    for (const name of ['pending_approvals', 'pending_sender_approvals', 'pending_channel_approvals', 'user_dms']) {
      expect(t).not.toContain(name);
    }
    expect(columns(db, 'container_configs')).not.toContain('cli_scope');
    expect(columns(db, 'messaging_groups')).not.toContain('denied_at');
    const row = db.prepare("SELECT unknown_sender_policy AS p FROM messaging_groups WHERE id = 'mg-1'").get() as {
      p: string;
    };
    expect(row.p).toBe('strict');
  });
});
