/**
 * Access control.
 *
 * Privilege is user-level, not agent-level. A user holds zero or more roles
 * (owner | admin) via `user_roles`, and is optionally "known" in specific
 * agents via `agent_members`. Admins are implicitly members of
 * the agents they administer.
 */
import { isMember } from './db/agent-members.js';
import { isAdminOfAgent, isGlobalAdmin, isOwner } from './db/user-roles.js';
import { getUser } from './db/users.js';

export type AccessDecision =
  | { allowed: true; reason: 'owner' | 'global_admin' | 'admin_of_group' | 'member' }
  | { allowed: false; reason: 'unknown_user' | 'not_member' };

/** Can this user interact with this agent? */
export function canAccessAgent(userId: string, agentId: string): AccessDecision {
  if (!getUser(userId)) return { allowed: false, reason: 'unknown_user' };
  if (isOwner(userId)) return { allowed: true, reason: 'owner' };
  if (isGlobalAdmin(userId)) return { allowed: true, reason: 'global_admin' };
  if (isAdminOfAgent(userId, agentId)) return { allowed: true, reason: 'admin_of_group' };
  if (isMember(userId, agentId)) return { allowed: true, reason: 'member' };
  return { allowed: false, reason: 'not_member' };
}
