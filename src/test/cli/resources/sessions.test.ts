/**
 * `ncl sessions reset` writes a `reset` row to the session's inbound.db.
 * The host never touches outbound.db; the container clears the continuation.
 */
import fs from 'fs';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../../config.js', async () => {
  const actual = await vi.importActual('../../../config.js');
  return {
    ...actual,
    DATA_DIR: '/tmp/nanomika-test-cli-sessions',
    SESSIONS_DIR: '/tmp/nanomika-test-cli-sessions/sessions',
  };
});

const TEST_DIR = '/tmp/nanomika-test-cli-sessions';

import { initTestDb, closeDb } from '../../../db/connection.js';
import { runMigrations } from '../../../db/migrations/index.js';
import { createAgent } from '../../../db/agents.js';
import { createSession } from '../../../db/sessions.js';
import { initSessionFolder } from '../../../session/paths.js';
import { openInboundDb } from '../../../session/manager.js';
import { dispatch } from '../../../cli/dispatch.js';
import '../../../cli/resources/sessions.js';

const now = (): string => new Date().toISOString();

describe('sessions CLI reset', () => {
  beforeEach(() => {
    if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
    fs.mkdirSync(TEST_DIR, { recursive: true });
    runMigrations(initTestDb());
    createAgent({ id: 'ag-1', name: 'one', folder: 'one', created_at: now() });
    createSession({
      id: 'sess-1',
      agent_id: 'ag-1',
      messaging_group_id: null,
      thread_id: null,
      status: 'active',
      container_status: 'stopped',
      last_active: null,
      created_at: now(),
    });
    initSessionFolder('ag-1', 'sess-1');
  });

  afterEach(() => {
    closeDb();
    if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
  });

  it('writes a reset row without a wake trigger', async () => {
    const resp = await dispatch({ id: 'r1', command: 'sessions-reset', args: { id: 'sess-1' } });
    expect(resp.ok).toBe(true);
    expect((resp as { ok: true; data: string }).data).toContain('sess-1');

    const db = openInboundDb('ag-1', 'sess-1');
    try {
      const rows = db.prepare(`SELECT kind, status, trigger FROM messages_in WHERE kind = 'reset'`).all();
      expect(rows).toEqual([{ kind: 'reset', status: 'pending', trigger: 0 }]);
    } finally {
      db.close();
    }
  });

  it('rejects an unknown session id', async () => {
    const resp = await dispatch({ id: 'r2', command: 'sessions-reset', args: { id: 'nope' } });
    expect(resp.ok).toBe(false);
    expect(JSON.stringify(resp)).toContain('Session not found: nope');
  });

  it('requires --id', async () => {
    const resp = await dispatch({ id: 'r3', command: 'sessions-reset', args: {} });
    expect(resp.ok).toBe(false);
  });
});
