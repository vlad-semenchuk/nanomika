import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const TEST_DIR = '/tmp/nanomika-test-bootstrap';

vi.mock('../config.js', async () => {
  const actual = await vi.importActual('../config.js');
  return {
    ...actual,
    DATA_DIR: '/tmp/nanomika-test-bootstrap/data',
    SESSIONS_DIR: '/tmp/nanomika-test-bootstrap/data/sessions',
    AGENTS_DIR: '/tmp/nanomika-test-bootstrap/agents',
  };
});

import { bootstrapFirstAgent } from '../bootstrap.js';
import { closeDb, getDb, initTestDb } from '../db/connection.js';
import { createAgent, getAllAgents } from '../db/agents.js';
import { runMigrations } from '../db/migrations/index.js';
import { getMessagingGroupAgents, getMessagingGroupByPlatform } from '../db/messaging-groups.js';
import { getUser } from '../modules/permissions/db/users.js';
import type { UserRole } from '../types.js';

function count(table: string): number {
  return (getDb().prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;
}

describe('bootstrapFirstAgent', () => {
  beforeEach(() => {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
    fs.mkdirSync(TEST_DIR, { recursive: true });
    runMigrations(initTestDb());
  });

  afterEach(() => {
    closeDb();
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  });

  it('creates the CLI owner, agent, folder, messaging group and wiring on an empty DB', () => {
    expect(bootstrapFirstAgent('Andy')).toBe(true);

    const agents = getAllAgents();
    expect(agents).toHaveLength(1);
    expect(agents[0].name).toBe('Andy');
    expect(agents[0].folder).toBe('main');

    expect(getUser('cli:local')?.kind).toBe('cli');
    const owners = getDb()
      .prepare("SELECT * FROM user_roles WHERE role = 'owner' AND agent_id IS NULL")
      .all() as UserRole[];
    expect(owners).toHaveLength(1);
    expect(owners[0].user_id).toBe('cli:local');
    expect(owners[0].agent_id).toBeNull();

    const mg = getMessagingGroupByPlatform('cli', 'local');
    expect(mg).toBeDefined();
    expect(mg!.unknown_sender_policy).toBe('public');

    const wirings = getMessagingGroupAgents(mg!.id);
    expect(wirings).toHaveLength(1);
    expect(wirings[0].agent_id).toBe(agents[0].id);
    expect(wirings[0].engage_mode).toBe('pattern');
    expect(wirings[0].engage_pattern).toBe('.');
    expect(wirings[0].session_mode).toBe('shared');

    expect(count('agent_destinations')).toBe(1);
    expect(count('container_configs')).toBe(1);

    const local = fs.readFileSync(path.join(TEST_DIR, 'agents', 'main', 'CLAUDE.local.md'), 'utf-8');
    expect(local).toContain('You are Andy');
  });

  it('is idempotent: a second call changes nothing', () => {
    bootstrapFirstAgent('Andy');
    const before = ['users', 'user_roles', 'agents', 'messaging_groups', 'messaging_group_agents'].map(count);

    expect(bootstrapFirstAgent('Andy')).toBe(false);

    const after = ['users', 'user_roles', 'agents', 'messaging_groups', 'messaging_group_agents'].map(count);
    expect(after).toEqual(before);
  });

  it('does nothing when any agent already exists', () => {
    createAgent({
      id: 'ag-existing',
      name: 'Existing',
      folder: 'existing',
      created_at: new Date().toISOString(),
    });

    expect(bootstrapFirstAgent('Andy')).toBe(false);

    expect(getAllAgents()).toHaveLength(1);
    expect(count('users')).toBe(0);
    expect(count('user_roles')).toBe(0);
    expect(count('messaging_groups')).toBe(0);
    expect(fs.existsSync(path.join(TEST_DIR, 'agents', 'main'))).toBe(false);
  });

  it('does not create a file through a dangling CLAUDE.local.md symlink', () => {
    const outside = path.join(TEST_DIR, 'outside.txt');
    fs.mkdirSync(path.join(TEST_DIR, 'agents', 'main'), { recursive: true });
    fs.symlinkSync(outside, path.join(TEST_DIR, 'agents', 'main', 'CLAUDE.local.md'));
    bootstrapFirstAgent('Andy');
    expect(fs.existsSync(outside)).toBe(false);
  });

  it('leaves no half-made agent when the agent folder cannot be created', () => {
    fs.writeFileSync(path.join(TEST_DIR, 'agents'), 'not a directory');
    expect(() => bootstrapFirstAgent('Andy')).toThrow();
    expect(count('agents')).toBe(0);

    fs.rmSync(path.join(TEST_DIR, 'agents'));
    expect(bootstrapFirstAgent('Andy')).toBe(true);
    expect(count('messaging_group_agents')).toBe(1);
  });
});
