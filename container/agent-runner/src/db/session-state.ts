/**
 * Persistent key/value state for the container. Lives in outbound.db
 * (container-owned, already scoped per channel/thread).
 *
 * Primary use: remember the Claude session id (the opaque
 * continuation) so the agent's conversation resumes across container
 * restarts.
 */
import { getOutboundDb } from './connection.js';

const CONTINUATION_KEY = 'continuation';

function getValue(key: string): string | undefined {
  const row = getOutboundDb()
    .prepare('SELECT value FROM session_state WHERE key = ?')
    .get(key) as { value: string } | undefined;
  return row?.value;
}

function setValue(key: string, value: string): void {
  getOutboundDb()
    .prepare('INSERT OR REPLACE INTO session_state (key, value, updated_at) VALUES (?, ?, ?)')
    .run(key, value, new Date().toISOString());
}

function deleteValue(key: string): void {
  getOutboundDb().prepare('DELETE FROM session_state WHERE key = ?').run(key);
}

export function getContinuation(): string | undefined {
  return getValue(CONTINUATION_KEY);
}

export function setContinuation(id: string): void {
  setValue(CONTINUATION_KEY, id);
}

export function clearContinuation(): void {
  deleteValue(CONTINUATION_KEY);
}
