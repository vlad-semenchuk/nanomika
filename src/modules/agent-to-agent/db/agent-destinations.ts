/**
 * Per-agent destination map + ACL.
 *
 * Each row means: agent `agent_id` is allowed to send messages to
 * target (`target_type`, `target_id`), and refers to it locally as `local_name`.
 *
 * Names are local to each source agent — they exist only inside that agent's
 * namespace. The host uses this table both for routing (resolve name → ID)
 * and for permission checks (row exists ⇒ authorized).
 */
/**
 * ⚠️  DESTINATION PROJECTION INVARIANT — READ BEFORE ADDING NEW CALL SITES.
 *
 * `agent_destinations` in the central DB is the source of truth, but the
 * agent-runner container reads its destinations from a per-session
 * projection in `inbound.db`. That projection is written by
 * `writeDestinations(agentId, sessionId)` in session-manager.ts.
 *
 * `spawnContainer` calls `writeDestinations` on every container wake, so a
 * fresh container always sees the latest destinations. BUT: a container
 * that is ALREADY running when you mutate the central table will keep
 * serving the stale projection until its next wake — the central write
 * does not propagate automatically.
 *
 * **Therefore: every time you call `createDestination` / `deleteDestination` /
 * `deleteAllDestinationsTouching` from code that runs while an agent's
 * container may be alive, you MUST also call `writeDestinations(agentId,
 * sessionId)` for each affected session.** Forgetting this manifests as
 * "dropped: unknown destination" errors at send_message time.
 *
 * Affected call sites today (keep this list honest if you add more):
 *   - src/delivery.ts::handleSystemAction case 'create_agent'
 *   - src/db/messaging-groups.ts::createMessagingGroupAgent
 *   - src/cli/resources/destinations.ts::add / remove (admin-time `ncl destinations`
 *     — iterates over `getSessionsByAgent(agentId)`)
 */
import type { AgentDestination } from '../../../types.js';
import { getDb } from '../../../db/connection.js';

/**
 * ⚠️  Caller responsibility: after this returns, call
 * `writeDestinations(row.agent_id, <sessionId>)` for each active
 * session of that agent so the change propagates to the running
 * container's inbound.db. See the top-of-file invariant.
 */
export function createDestination(row: AgentDestination): void {
  getDb()
    .prepare(
      `INSERT INTO agent_destinations (agent_id, local_name, target_type, target_id, created_at)
       VALUES (@agent_id, @local_name, @target_type, @target_id, @created_at)`,
    )
    .run(row);
}

export function getDestinations(agentId: string): AgentDestination[] {
  return getDb().prepare('SELECT * FROM agent_destinations WHERE agent_id = ?').all(agentId) as AgentDestination[];
}

export function getDestinationByName(agentId: string, localName: string): AgentDestination | undefined {
  return getDb()
    .prepare('SELECT * FROM agent_destinations WHERE agent_id = ? AND local_name = ?')
    .get(agentId, localName) as AgentDestination | undefined;
}

/** Reverse lookup: what does this agent call the given target? */
export function getDestinationByTarget(
  agentId: string,
  targetType: 'channel' | 'agent',
  targetId: string,
): AgentDestination | undefined {
  return getDb()
    .prepare('SELECT * FROM agent_destinations WHERE agent_id = ? AND target_type = ? AND target_id = ?')
    .get(agentId, targetType, targetId) as AgentDestination | undefined;
}

/** Permission check: can this agent send to this target? */
export function hasDestination(agentId: string, targetType: 'channel' | 'agent', targetId: string): boolean {
  const row = getDb()
    .prepare('SELECT 1 FROM agent_destinations WHERE agent_id = ? AND target_type = ? AND target_id = ? LIMIT 1')
    .get(agentId, targetType, targetId);
  return !!row;
}

/**
 * ⚠️  Caller responsibility: after this returns, call
 * `writeDestinations(agentId, <sessionId>)` for each active session
 * so the deletion propagates to the running container's inbound.db.
 */
export function deleteDestination(agentId: string, localName: string): void {
  getDb().prepare('DELETE FROM agent_destinations WHERE agent_id = ? AND local_name = ?').run(agentId, localName);
}

/**
 * Delete every destination row where this agent is either the owner
 * or the target. Used when tearing down a dev agent after a swap request
 * completes/rolls-back — drops the bidirectional destinations in one call.
 *
 * ⚠️  Caller responsibility: not only does `agentId`'s own session
 * projection need a refresh, but ALSO every OTHER agent that had
 * `agentId` as a destination target. Use `getDestinationReferencers`
 * below to find them BEFORE calling this (the rows are gone afterwards).
 */
export function deleteAllDestinationsTouching(agentId: string): void {
  getDb()
    .prepare('DELETE FROM agent_destinations WHERE agent_id = ? OR (target_type = ? AND target_id = ?)')
    .run(agentId, 'agent', agentId);
}

/**
 * Return the list of agent_ids that currently have a destination
 * row pointing at `targetAgentId`. Call this BEFORE
 * `deleteAllDestinationsTouching` if you need to know whose session
 * projections to refresh after the delete — the rows are gone once the
 * delete runs.
 */
export function getDestinationReferencers(targetAgentId: string): string[] {
  const rows = getDb()
    .prepare(
      "SELECT DISTINCT agent_id FROM agent_destinations WHERE target_type = 'agent' AND target_id = ? AND agent_id != ?",
    )
    .all(targetAgentId, targetAgentId) as Array<{ agent_id: string }>;
  return rows.map((r) => r.agent_id);
}

/** Normalize a human-readable name into a lowercase, dash-separated identifier. */
export function normalizeName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'unnamed'
  );
}
