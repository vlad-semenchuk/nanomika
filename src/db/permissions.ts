import type { UserRole } from '../types.js';
import { getDb } from './connection.js';

/**
 * Grant a role. Owner rows must have agent_id = null (enforced here,
 * not by schema, so callers get a clean error path).
 */
export function grantRole(row: UserRole): void {
  if (row.role === 'owner' && row.agent_id !== null) {
    throw new Error('owner role must be global (agent_id = null)');
  }
  getDb()
    .prepare(
      `INSERT INTO user_roles (user_id, role, agent_id, granted_by, granted_at)
       VALUES (@user_id, @role, @agent_id, @granted_by, @granted_at)`,
    )
    .run(row);
}

export function isOwner(userId: string): boolean {
  const row = getDb()
    .prepare('SELECT 1 FROM user_roles WHERE user_id = ? AND role = ? AND agent_id IS NULL LIMIT 1')
    .get(userId, 'owner');
  return !!row;
}

export function isGlobalAdmin(userId: string): boolean {
  const row = getDb()
    .prepare('SELECT 1 FROM user_roles WHERE user_id = ? AND role = ? AND agent_id IS NULL LIMIT 1')
    .get(userId, 'admin');
  return !!row;
}

export function isAdminOfAgent(userId: string, agentId: string): boolean {
  const row = getDb()
    .prepare('SELECT 1 FROM user_roles WHERE user_id = ? AND role = ? AND agent_id = ? LIMIT 1')
    .get(userId, 'admin', agentId);
  return !!row;
}

export function hasAnyOwner(): boolean {
  const row = getDb().prepare('SELECT 1 FROM user_roles WHERE role = ? AND agent_id IS NULL LIMIT 1').get('owner');
  return !!row;
}

/**
 * Is the user "known" in this agent?
 * Owner, global admin, and scoped admin are implicitly members.
 */
export function isMember(userId: string, agentId: string): boolean {
  if (isOwner(userId) || isGlobalAdmin(userId) || isAdminOfAgent(userId, agentId)) {
    return true;
  }
  const row = getDb()
    .prepare('SELECT 1 FROM agent_members WHERE user_id = ? AND agent_id = ? LIMIT 1')
    .get(userId, agentId);
  return !!row;
}
