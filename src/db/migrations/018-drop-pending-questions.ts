import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

// The interactive question/card feature (`ask_user_question`, `send_card`) was
// removed. This drops its `pending_questions` table.
export const migration018: Migration = {
  version: 18,
  name: 'drop-pending-questions',
  up: (db: Database.Database) => {
    db.exec('DROP TABLE IF EXISTS pending_questions');
  },
};
