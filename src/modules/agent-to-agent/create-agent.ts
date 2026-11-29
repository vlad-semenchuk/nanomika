/**
 * `create_agent` delivery-action handler.
 *
 * Spawns a new agent on demand from the parent agent, wires bidirectional
 * agent_destinations rows, projects the new destination into the parent's
 * running container, and notifies the parent.
 */
import path from 'path';

import { AGENTS_DIR } from '../../config.js';
import { createAgent, getAgent, getAgentByFolder } from '../../db/agents.js';
import { getSession } from '../../db/sessions.js';
import { wakeContainer } from '../../container-runner.js';
import { initAgentFilesystem } from '../../agent-init.js';
import { log } from '../../log.js';
import { writeSessionMessage } from '../../session-manager.js';
import type { Agent, Session } from '../../types.js';
import { createDestination, getDestinationByName, normalizeName } from './db/agent-destinations.js';
import { writeDestinations } from './write-destinations.js';

function notifyAgent(session: Session, text: string): void {
  writeSessionMessage(session.agent_id, session.id, {
    id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    kind: 'chat',
    timestamp: new Date().toISOString(),
    platformId: session.agent_id,
    channelType: 'agent',
    threadId: null,
    content: JSON.stringify({ text, sender: 'system', senderId: 'system' }),
  });
  const fresh = getSession(session.id);
  if (fresh) {
    wakeContainer(fresh).catch((err) => log.error('Failed to wake container after notification', { err }));
  }
}

export async function handleCreateAgent(content: Record<string, unknown>, session: Session): Promise<void> {
  const requestId = content.requestId as string;
  const name = content.name as string;
  const instructions = content.instructions as string | null;

  const sourceAgent = getAgent(session.agent_id);
  if (!sourceAgent) {
    notifyAgent(session, `create_agent failed: source agent not found.`);
    log.warn('create_agent failed: missing source agent', { sessionAgent: session.agent_id, name });
    return;
  }

  const localName = normalizeName(name);

  // Collision in the creator's destination namespace
  if (getDestinationByName(sourceAgent.id, localName)) {
    notifyAgent(session, `Cannot create agent "${name}": you already have a destination named "${localName}".`);
    return;
  }

  // Derive a safe folder name, deduplicated globally across agents.folder
  let folder = localName;
  let suffix = 2;
  while (getAgentByFolder(folder)) {
    folder = `${localName}-${suffix}`;
    suffix++;
  }

  const agentPath = path.join(AGENTS_DIR, folder);
  const resolvedPath = path.resolve(agentPath);
  const resolvedAgentsDir = path.resolve(AGENTS_DIR);
  if (!resolvedPath.startsWith(resolvedAgentsDir + path.sep)) {
    notifyAgent(session, `Cannot create agent "${name}": invalid folder path.`);
    log.error('create_agent path traversal attempt', { folder, resolvedPath });
    return;
  }

  const agentId = `ag-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();

  const newAgent: Agent = {
    id: agentId,
    name,
    folder,
    created_at: now,
  };
  createAgent(newAgent);
  initAgentFilesystem(newAgent, { instructions: instructions ?? undefined });

  // Insert bidirectional destination rows (= ACL grants).
  // Creator refers to child by the name it chose; child refers to creator as "parent".
  createDestination({
    agent_id: sourceAgent.id,
    local_name: localName,
    target_type: 'agent',
    target_id: agentId,
    created_at: now,
  });
  // Handle the unlikely case where the child already has a "parent" destination
  // (shouldn't happen for a brand-new agent, but be safe).
  let parentName = 'parent';
  let parentSuffix = 2;
  while (getDestinationByName(agentId, parentName)) {
    parentName = `parent-${parentSuffix}`;
    parentSuffix++;
  }
  createDestination({
    agent_id: agentId,
    local_name: parentName,
    target_type: 'agent',
    target_id: sourceAgent.id,
    created_at: now,
  });

  // REQUIRED: project the new destination into the running container's
  // inbound.db. See the top-of-file invariant in db/agent-destinations.ts
  // — forgetting this causes "dropped: unknown destination" when the parent
  // tries to send to the newly-created child.
  writeDestinations(session.agent_id, session.id);

  // Fire-and-forget notification back to the creator
  notifyAgent(
    session,
    `Agent "${localName}" created. You can now message it with <message to="${localName}">...</message>.`,
  );
  log.info('Agent created', { agentId, name, localName, folder, parent: sourceAgent.id });
  // Note: requestId is unused — this is fire-and-forget, not request/response.
  void requestId;
}
