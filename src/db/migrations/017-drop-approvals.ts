import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

// The approval flows (sender approval, channel registration, approval-gated
// in-container `ncl`) and the user DM cache were removed. This drops their
// tables, `container_configs.cli_scope` and `messaging_groups.denied_at`
// (set when a channel registration was denied). The `request_approval`
// unknown-sender policy no longer has a flow, so those rows become `strict`.
// The old creating migrations for `pending_approvals` and `cli_scope` were
// removed from the registry; DBs that ran them are cleaned up here.
export const migration017: Migration = {
  version: 17,
  name: 'drop-approvals',
  up: (db: Database.Database) => {
    db.exec(`
      DROP TABLE IF EXISTS pending_sender_approvals;
      DROP TABLE IF EXISTS pending_channel_approvals;
      DROP TABLE IF EXISTS pending_approvals;
      DROP TABLE IF EXISTS user_dms;
      UPDATE messaging_groups SET unknown_sender_policy = 'strict' WHERE unknown_sender_policy = 'request_approval';
    `);

    const hasColumn = (table: string, column: string): boolean =>
      (db.prepare(`PRAGMA table_info('${table}')`).all() as Array<{ name: string }>).some((c) => c.name === column);
    if (hasColumn('container_configs', 'cli_scope')) {
      db.exec('ALTER TABLE container_configs DROP COLUMN cli_scope');
    }
    if (hasColumn('messaging_groups', 'denied_at')) {
      db.exec('ALTER TABLE messaging_groups DROP COLUMN denied_at');
    }
  },
};
