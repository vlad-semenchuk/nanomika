/**
 * Container Runner
 * Spawns agent containers with session folder + agent folder mounts.
 * The container runs the agent-runner which polls the session DB.
 * Mounts and `docker run` arguments are built in mounts.ts.
 */
import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';

import { materializeContainerJson } from './config.js';
import { CONTAINER_RUNTIME_BIN, stopContainer } from './runtime.js';
import { getAgent } from '../db/agents.js';
import { buildContainerArgs, buildMounts } from './mounts.js';
import { writeDestinations } from '../agent-to-agent/write-destinations.js';
import { stopTypingRefresh } from '../typing.js';
import { log } from '../log.js';
import { markContainerRunning, markContainerStopped, writeSessionRouting } from '../session/manager.js';
import { heartbeatPath } from '../session/paths.js';
import type { Session } from '../types.js';

/** Active containers tracked by session ID. */
const activeContainers = new Map<string, { process: ChildProcess; containerName: string }>();

/**
 * In-flight wake promises, keyed by session id. Deduplicates concurrent
 * `wakeContainer` calls while the first spawn is still mid-setup (async
 * buildContainerArgs, etc.) — otherwise a second
 * wake in that window passes the `activeContainers.has` check and spawns
 * a duplicate container against the same session directory, producing
 * racy double-replies.
 */
const wakePromises = new Map<string, Promise<boolean>>();

export function isContainerRunning(sessionId: string): boolean {
  return activeContainers.has(sessionId);
}

/**
 * Wake up a container for a session. If already running or mid-spawn, no-op
 * (the in-flight wake promise is reused).
 *
 * The container runs the agent-runner which polls the session DB.
 *
 * Contract: never throws. Returns `true` on successful spawn, `false` on
 * transient spawn failure (e.g. container runtime unavailable). Callers don't
 * need to wrap — the inbound row stays pending and host-sweep retries on
 * its next tick. Callers that care (e.g. the router's typing indicator)
 * can branch on the boolean.
 */
export function wakeContainer(session: Session): Promise<boolean> {
  if (activeContainers.has(session.id)) {
    log.debug('Container already running', { sessionId: session.id });
    return Promise.resolve(true);
  }
  const existing = wakePromises.get(session.id);
  if (existing) {
    log.debug('Container wake already in-flight — joining existing promise', { sessionId: session.id });
    return existing;
  }
  const promise = spawnContainer(session)
    .then(() => true)
    .catch((err) => {
      log.warn('wakeContainer failed — host-sweep will retry', { sessionId: session.id, err });
      return false;
    })
    .finally(() => {
      wakePromises.delete(session.id);
    });
  wakePromises.set(session.id, promise);
  return promise;
}

async function spawnContainer(session: Session): Promise<void> {
  const agent = getAgent(session.agent_id);
  if (!agent) {
    log.error('Agent not found', { agentId: session.agent_id });
    return;
  }

  // Refresh the destination map and default reply routing so any admin
  // changes take effect on wake.
  writeDestinations(agent.id, session.id);
  writeSessionRouting(agent.id, session.id);

  // Materialize container.json from DB — writes fresh file and returns
  // the config object, threaded through buildMounts
  // and buildContainerArgs so we don't re-read.
  const containerConfig = materializeContainerJson(agent.id);

  const mounts = buildMounts(agent, session, containerConfig);
  const containerName = `nanomika-${agent.folder}-${Date.now()}`;
  const args = await buildContainerArgs(mounts, containerName, containerConfig);

  log.info('Spawning container', { sessionId: session.id, agent: agent.name, containerName });

  // Clear any orphan heartbeat from a previous container instance — the
  // sweep's ceiling check treats a missing file as "fresh spawn, give grace"
  // (host-sweep.ts line 87). Without this, the stale mtime can trigger an
  // immediate kill before the new container touches the file itself.
  fs.rmSync(heartbeatPath(agent.id, session.id), { force: true });

  const container = spawn(CONTAINER_RUNTIME_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });

  activeContainers.set(session.id, { process: container, containerName });
  markContainerRunning(session.id);

  // Log stderr
  container.stderr?.on('data', (data) => {
    for (const line of data.toString().trim().split('\n')) {
      if (line) log.debug(line, { container: agent.folder });
    }
  });

  // stdout is unused (all IO is via session DB)
  container.stdout?.on('data', () => {});

  // No host-side idle timeout. Stale/stuck detection is driven by the host
  // sweep reading heartbeat mtime + processing_ack claim age + container_state
  // (see src/host-sweep.ts). This avoids killing long-running legitimate work
  // on a wall-clock timer.

  container.on('close', (code) => {
    activeContainers.delete(session.id);
    markContainerStopped(session.id);
    stopTypingRefresh(session.id);
    log.info('Container exited', { sessionId: session.id, code, containerName });
  });

  container.on('error', (err) => {
    activeContainers.delete(session.id);
    markContainerStopped(session.id);
    stopTypingRefresh(session.id);
    log.error('Container spawn error', { sessionId: session.id, err });
  });
}

/** Kill a container for a session. */
export function killContainer(sessionId: string, reason: string, onExit?: () => void): void {
  const entry = activeContainers.get(sessionId);
  if (!entry) return;

  if (onExit) {
    entry.process.once('close', onExit);
  }

  log.info('Killing container', { sessionId, reason, containerName: entry.containerName });
  try {
    stopContainer(entry.containerName);
  } catch {
    entry.process.kill('SIGKILL');
  }
}
