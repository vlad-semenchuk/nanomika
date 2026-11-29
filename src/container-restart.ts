/**
 * Helper to restart all running containers for an agent.
 *
 * Writes an on_wake message to each session, kills the container, then
 * wakes a fresh container via the onExit callback — race-free.
 */
import { isContainerRunning, killContainer, wakeContainer } from './container-runner.js';
import { getSession, getSessionsByAgent } from './db/sessions.js';
import { log } from './log.js';
import { writeSessionMessage } from './session-manager.js';

/**
 * Kill all running containers for an agent and respawn them.
 *
 * Only targets sessions that actually have a running container.
 * If `wakeMessage` is provided, each session gets an on_wake message
 * (picked up only by the fresh container's first poll) and a
 * wakeContainer call on exit. Without it, containers are killed and
 * only come back on the next real user message.
 */
export function restartAgentContainers(agentId: string, reason: string, wakeMessage?: string): number {
  const sessions = getSessionsByAgent(agentId).filter((s) => s.status === 'active' && isContainerRunning(s.id));

  for (const session of sessions) {
    if (wakeMessage) {
      writeSessionMessage(agentId, session.id, {
        id: `restart-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        kind: 'chat',
        timestamp: new Date().toISOString(),
        platformId: agentId,
        channelType: 'agent',
        threadId: null,
        content: JSON.stringify({
          text: wakeMessage,
          sender: 'system',
          senderId: 'system',
        }),
        onWake: 1,
      });
    }
    killContainer(
      session.id,
      reason,
      wakeMessage
        ? () => {
            const s = getSession(session.id);
            if (s) wakeContainer(s);
          }
        : undefined,
    );
  }

  if (sessions.length > 0) {
    log.info('Restarting agent containers', { agentId, reason, count: sessions.length });
  }
  return sessions.length;
}
