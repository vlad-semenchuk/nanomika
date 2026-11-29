import { getDb } from '../../../db/connection.js';
import { isAdminOfAgent, isGlobalAdmin, isOwner } from './user-roles.js';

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
