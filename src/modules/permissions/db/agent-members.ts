import type { AgentMember } from '../../../types.js';
import { getDb } from '../../../db/connection.js';
import { isAdminOfAgent, isGlobalAdmin, isOwner } from './user-roles.js';

export function addMember(row: AgentMember): void {
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO agent_members (user_id, agent_id, added_by, added_at)
       VALUES (@user_id, @agent_id, @added_by, @added_at)`,
    )
    .run(row);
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
