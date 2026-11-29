/**
 * Tests for per-session inbound DB helpers.
 *
 * Task-specific DB tests (insertTask, cancel/pause/resume, updateTask,
 * insertRecurrence) live in `src/test/scheduling/tasks.test.ts` with the
 * rest of the scheduling module.
 */
import fs from 'fs';
import path from 'path';
import { describe, it, expect, afterEach } from 'vitest';

import { ensureSchema } from '../../../db/session/connection.js';
import { getInboundSourceSessionId, openInboundDb } from '../../../db/session/inbound.js';

const TEST_DIR = '/tmp/nanomika-session-db-test';
const DB_PATH = path.join(TEST_DIR, 'inbound.db');

afterEach(() => {
  if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
});

describe('getInboundSourceSessionId', () => {
  it('returns null for rows without a source session and for unknown ids', () => {
    fs.mkdirSync(TEST_DIR, { recursive: true });
    ensureSchema(DB_PATH, 'inbound');
    const db = openInboundDb(DB_PATH);
    db.prepare(
      "INSERT INTO messages_in (id, seq, kind, timestamp, status, content) VALUES (?, ?, 'chat', datetime('now'), 'pending', '{}')",
    ).run('m-1', 2);
    expect(getInboundSourceSessionId(db, 'm-1')).toBeNull();
    expect(getInboundSourceSessionId(db, 'does-not-exist')).toBeNull();
    db.close();
  });
});

describe('session DB symlinks', () => {
  it('refuses a symlinked DB file and removes a symlinked journal', () => {
    fs.mkdirSync(TEST_DIR, { recursive: true });
    const target = path.join(TEST_DIR, 'central.db');
    fs.writeFileSync(target, '');
    fs.symlinkSync(target, DB_PATH);
    expect(() => openInboundDb(DB_PATH)).toThrow(/symlinked/);

    fs.unlinkSync(DB_PATH);
    const victim = path.join(TEST_DIR, 'victim.txt');
    fs.writeFileSync(victim, 'keep');
    fs.symlinkSync(victim, DB_PATH + '-journal');
    const db = openInboundDb(DB_PATH);
    db.exec('CREATE TABLE t (x); INSERT INTO t VALUES (1);');
    db.close();
    expect(fs.readFileSync(victim, 'utf-8')).toBe('keep');
  });
});
