/**
 * Tests for the permissions module — canAccessAgent and role helpers.
 */
import { beforeEach, afterEach, describe, expect, it } from 'vitest';

import { closeDb, getDb, initTestDb } from '../../../db/connection.js';
import { createAgent } from '../../../db/agents.js';
import { runMigrations } from '../../../db/migrations/index.js';
import { canAccessAgent } from '../../../modules/permissions/access.js';
import { isMember } from '../../../modules/permissions/db/agent-members.js';
import { upsertUser } from '../../../modules/permissions/db/users.js';
import { grantRole, hasAnyOwner, isOwner } from '../../../modules/permissions/db/user-roles.js';

function now(): string {
  return new Date().toISOString();
}

beforeEach(() => {
  const db = initTestDb();
  runMigrations(db);
});

afterEach(() => {
  closeDb();
});

function seedAgent(id: string): void {
  createAgent({
    id,
    name: id.toUpperCase(),
    folder: id,
    created_at: now(),
  });
}

function seedUser(id: string, kind: string): void {
  upsertUser({ id, kind, display_name: null, created_at: now() });
}

describe('canAccessAgent', () => {
  beforeEach(() => {
    seedAgent('ag-1');
    seedAgent('ag-2');
  });

  it('denies unknown users', () => {
    const d = canAccessAgent('ghost', 'ag-1');
    expect(d.allowed).toBe(false);
    expect(d.allowed === false && d.reason).toBe('unknown_user');
  });

  it('allows owners globally', () => {
    seedUser('u-owner', 'telegram');
    grantRole({ user_id: 'u-owner', role: 'owner', agent_id: null, granted_by: null, granted_at: now() });
    expect(canAccessAgent('u-owner', 'ag-1').allowed).toBe(true);
    expect(canAccessAgent('u-owner', 'ag-2').allowed).toBe(true);
  });

  it('allows global admins', () => {
    seedUser('u-ga', 'telegram');
    grantRole({ user_id: 'u-ga', role: 'admin', agent_id: null, granted_by: null, granted_at: now() });
    expect(canAccessAgent('u-ga', 'ag-1').allowed).toBe(true);
    expect(canAccessAgent('u-ga', 'ag-2').allowed).toBe(true);
  });

  it('scopes admins to their agent', () => {
    seedUser('u-sa', 'telegram');
    grantRole({ user_id: 'u-sa', role: 'admin', agent_id: 'ag-1', granted_by: null, granted_at: now() });
    expect(canAccessAgent('u-sa', 'ag-1').allowed).toBe(true);
    const denied = canAccessAgent('u-sa', 'ag-2');
    expect(denied.allowed).toBe(false);
    expect(denied.allowed === false && denied.reason).toBe('not_member');
  });

  it('admin @ agent is implicitly a member', () => {
    seedUser('u-sa', 'telegram');
    grantRole({ user_id: 'u-sa', role: 'admin', agent_id: 'ag-1', granted_by: null, granted_at: now() });
    expect(isMember('u-sa', 'ag-1')).toBe(true);
  });

  it('allows members of the agent', () => {
    seedUser('u-m', 'telegram');
    getDb()
      .prepare('INSERT INTO agent_members (user_id, agent_id, added_by, added_at) VALUES (?, ?, NULL, ?)')
      .run('u-m', 'ag-1', now());
    expect(canAccessAgent('u-m', 'ag-1').allowed).toBe(true);
    expect(canAccessAgent('u-m', 'ag-2').allowed).toBe(false);
  });

  it('denies known-but-not-member users', () => {
    seedUser('u-known', 'telegram');
    const d = canAccessAgent('u-known', 'ag-1');
    expect(d.allowed).toBe(false);
    expect(d.allowed === false && d.reason).toBe('not_member');
  });
});

describe('role helpers', () => {
  it('rejects owner rows with a scope', () => {
    seedUser('u-1', 'telegram');
    expect(() =>
      grantRole({
        user_id: 'u-1',
        role: 'owner',
        agent_id: 'ag-1',
        granted_by: null,
        granted_at: now(),
      }),
    ).toThrow();
  });

  it('hasAnyOwner reflects owner grants', () => {
    seedUser('u-1', 'telegram');
    expect(hasAnyOwner()).toBe(false);
    grantRole({ user_id: 'u-1', role: 'owner', agent_id: null, granted_by: null, granted_at: now() });
    expect(hasAnyOwner()).toBe(true);
    expect(isOwner('u-1')).toBe(true);
  });
});
