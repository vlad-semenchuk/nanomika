/**
 * Session directory layout: where a session's folder, DBs and heartbeat live,
 * and how the folder is initialised.
 */
import fs from 'fs';
import path from 'path';

import { SESSIONS_DIR } from '../config.js';
import { ensureSchema } from '../db/session/connection.js';

/** Root directory for all session data. */
function sessionsBaseDir(): string {
  return SESSIONS_DIR;
}

/** Directory for a specific session: sessions/{agent_id}/{session_id}/ */
export function sessionDir(agentId: string, sessionId: string): string {
  return path.join(sessionsBaseDir(), agentId, sessionId);
}

/** Path to the host-owned inbound DB (messages_in + delivered). */
export function inboundDbPath(agentId: string, sessionId: string): string {
  return path.join(sessionDir(agentId, sessionId), 'inbound.db');
}

/** Path to the container-owned outbound DB (messages_out + processing_ack). */
export function outboundDbPath(agentId: string, sessionId: string): string {
  return path.join(sessionDir(agentId, sessionId), 'outbound.db');
}

/** Path to the container heartbeat file (touched instead of DB writes). */
export function heartbeatPath(agentId: string, sessionId: string): string {
  return path.join(sessionDir(agentId, sessionId), '.heartbeat');
}

/** Create the session folder and initialize both DBs. */
export function initSessionFolder(agentId: string, sessionId: string): void {
  const dir = sessionDir(agentId, sessionId);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, 'outbox'), { recursive: true });

  ensureSchema(inboundDbPath(agentId, sessionId), 'inbound');
  ensureSchema(outboundDbPath(agentId, sessionId), 'outbound');
}
