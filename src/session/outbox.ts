/**
 * Outbox files: the host side of attachments the container writes into a
 * session's `outbox/<messageId>/` directory. Symmetric with
 * `extractAttachmentFiles` in attachments.ts on the inbound side.
 */
import fs from 'fs';
import path from 'path';

import { isSafeAttachmentName, safeSessionPath } from './attachments.js';
import type { OutboundFile } from '../channels/adapter.js';
import { log } from '../log.js';
import { sessionDir } from './paths.js';

/** Read a regular file without following a symlink in its last component. */
function readFileNoFollow(filePath: string): Buffer | null {
  let fd: number;
  try {
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  } catch {
    return null;
  }
  try {
    return fs.fstatSync(fd).isFile() ? fs.readFileSync(fd) : null;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Load outbox attachments for a delivered message.
 *
 * Symmetric with `extractAttachmentFiles` on the inbound side: the container
 * writes files into the session's `outbox/<messageId>/` directory alongside
 * its `messages_out` row, and the host reads them back at delivery time.
 *
 * Returns undefined when the outbox dir is missing or no declared file was
 * actually on disk — delivery continues without attachments rather than
 * failing the whole message.
 */
export function readOutboxFiles(
  agentId: string,
  sessionId: string,
  messageId: string,
  filenames: string[],
): OutboundFile[] | undefined {
  const outboxDir = safeSessionPath(agentId, sessionId, ['outbox', messageId]);
  if (!outboxDir) {
    if (fs.existsSync(path.join(sessionDir(agentId, sessionId), 'outbox', String(messageId)))) {
      log.warn('Rejecting unsafe outbox directory', { messageId });
    }
    return undefined;
  }

  const files: OutboundFile[] = [];
  for (const filename of filenames) {
    if (!isSafeAttachmentName(filename)) {
      log.warn('Refused unsafe outbox filename, would escape outbox', { messageId, filename });
      continue;
    }
    const data = readFileNoFollow(path.join(outboxDir, filename));
    if (data) files.push({ filename, data });
    else log.warn('Outbox file missing or not a regular file', { messageId, filename });
  }
  // Re-check after reading: a directory swapped for a symlink mid-read voids the result.
  if (safeSessionPath(agentId, sessionId, ['outbox', messageId]) !== outboxDir) return undefined;
  return files.length > 0 ? files : undefined;
}

/**
 * Remove a message's outbox directory after successful delivery. Best-effort:
 * failures log and swallow. A cleanup failure must NOT propagate to the
 * delivery caller — the message is already on the user's screen, and a
 * thrown error would trigger the delivery retry path and deliver twice.
 */
export function clearOutbox(agentId: string, sessionId: string, messageId: string): void {
  const outboxDir = safeSessionPath(agentId, sessionId, ['outbox', messageId]);
  if (!outboxDir) return;
  try {
    fs.rmSync(outboxDir, { recursive: true, force: true });
  } catch (err) {
    log.warn('Outbox cleanup failed (message already delivered)', { messageId, err });
  }
}
