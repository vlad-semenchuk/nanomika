import fs from 'fs';
import path from 'path';

import { log } from '../log.js';
import { sessionDir } from './paths.js';

/**
 * Derive a safe, extensioned filename for inbound attachments when the
 * channel bridge passes data without an explicit `name`.
 *
 * Two-step lookup:
 *   1. `mimeType` → extension (Discord/Slack documents, Telegram document
 *      uploads — channels that set the MIME but not a filename).
 *   2. `att.type` → extension (Telegram photos/stickers/voice/animations —
 *      coarse media-class set by an adapter with no MIME).
 *
 * Output is still passed through `isSafeAttachmentName` at the call site.
 * The maps emit static values, so no derivation path can construct a
 * traversal payload — only an attacker-controlled `att.name` can, and that
 * goes through the safety guard unchanged.
 */

// Map common MIME types to canonical file extensions. Without an extension,
// agents (and humans) can't tell what kind of file landed in the inbox, and
// tools keyed on extension (image viewers, exiftool, etc.) misbehave.
const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/mp4': 'm4a',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'application/json': 'json',
  'application/zip': 'zip',
};

// Fallback when `mimeType` is missing — Telegram photos and stickers arrive
// without an explicit MIME on the attachment object. The channel bridge sets
// `att.type` to a coarse media-class (`photo` / `sticker` / `voice` / etc.)
// which is reliable enough to derive a canonical extension. Telegram's GIFs
// are actually MP4, hence `animation: 'mp4'`.
const TYPE_TO_EXT: Record<string, string> = {
  image: 'jpg',
  photo: 'jpg',
  sticker: 'webp',
  voice: 'ogg',
  audio: 'mp3',
  video: 'mp4',
  animation: 'mp4',
};

export function extForMime(mime: unknown): string {
  if (typeof mime !== 'string' || !mime) return '';
  const clean = mime.split(';')[0].trim().toLowerCase();
  return MIME_TO_EXT[clean] ?? '';
}

export function deriveAttachmentName(att: Record<string, unknown>): string {
  const explicit = att.name;
  if (typeof explicit === 'string' && explicit) return explicit;
  let ext = extForMime(att.mimeType);
  if (!ext && typeof att.type === 'string') {
    ext = TYPE_TO_EXT[att.type.toLowerCase()] ?? '';
  }
  const ts = Date.now();
  return ext ? `attachment-${ts}.${ext}` : `attachment-${ts}`;
}

/**
 * Is `name` safe to use as the last segment of a path inside an
 * attachment-staging directory? Filenames originate from untrusted sources —
 * channel messages from any chat participant, agent-to-agent forwards from
 * a possibly-compromised peer agent — and land in `path.join(dir, name)`
 * sinks on the host. Without this guard, a `..`-laden name escapes the
 * inbox and writes anywhere the host process has filesystem permission.
 *
 * Rejects:
 *   - non-string / empty
 *   - `.` / `..` (traversal sentinels that path.basename returns as-is)
 *   - anything containing a path separator (`/` or `\`) or NUL
 *   - any value where `path.basename(name) !== name`, catching OS-specific
 *     separators and covering drives/prefixes on Windows runtimes
 */
export function isSafeAttachmentName(name: string): boolean {
  if (typeof name !== 'string' || name.length === 0) return false;
  if (name === '.' || name === '..') return false;
  if (/[\\/\0]/.test(name)) return false;
  return path.basename(name) === name;
}

/**
 * Walk `parts` below a session folder and return the path, or null when it is
 * unsafe or missing. Everything under the session folder is writable by the
 * container, so every component must be a real directory: a symlink anywhere
 * on the path could point the host at any file it can read, write or delete.
 * With `create`, missing components are made one at a time (never through a
 * symlink).
 */
export function safeSessionPath(agentId: string, sessionId: string, parts: string[], create = false): string | null {
  let p = sessionDir(agentId, sessionId);
  for (const part of parts) {
    if (!isSafeAttachmentName(part)) return null;
    p = path.join(p, part);
    let st: fs.Stats | null = null;
    try {
      st = fs.lstatSync(p);
    } catch {
      // missing
    }
    if (!st) {
      if (!create) return null;
      try {
        fs.mkdirSync(p);
      } catch {
        return null;
      }
    } else if (st.isSymbolicLink() || !st.isDirectory()) {
      return null;
    }
  }
  return p;
}

/**
 * If message content has attachments with base64 `data`, save them to
 * the session's inbox directory and replace with `localPath`.
 *
 * Both `messageId` and `att.name` originate in untrusted input. WhatsApp
 * passes `msg.key.id` through raw (and that field is client generated, so a
 * peer can craft it), and other adapters may follow. The session dir is
 * mounted writable into the container, so a compromised agent can also
 * pre-place a symlink at `inbox/<future msgId>/` and wait for a chat message
 * with a matching id to redirect the host's write.
 *
 * Defenses, mirrored from the outbound side:
 *   1. basename check on `messageId` and `filename`.
 *   2. `safeSessionPath`: no symlink anywhere between the session folder and
 *      the inbox directory.
 *   3. `wx` flag on writeFileSync to refuse following a pre-existing symlink
 *      at the target file path or overwriting any existing file.
 */
export function extractAttachmentFiles(
  agentId: string,
  sessionId: string,
  messageId: string,
  contentStr: string,
): string {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(contentStr);
  } catch {
    return contentStr;
  }

  const attachments = parsed.attachments as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(attachments)) return contentStr;

  if (!isSafeAttachmentName(messageId)) {
    log.warn('Rejecting unsafe inbound message id', { messageId });
    return contentStr;
  }

  let changed = false;
  for (const att of attachments) {
    if (typeof att.data !== 'string') continue;

    const rawName = deriveAttachmentName(att);
    const filename = isSafeAttachmentName(rawName) ? rawName : `attachment-${Date.now()}`;
    if (filename !== rawName) {
      log.warn('Refused unsafe attachment filename, would escape inbox', {
        messageId,
        rawName,
        replacement: filename,
      });
    }

    const inboxDir = safeSessionPath(agentId, sessionId, ['inbox', messageId], true);
    if (!inboxDir) {
      log.warn('Rejecting unsafe inbox directory', { messageId });
      continue;
    }

    const filePath = path.join(inboxDir, filename);
    try {
      // wx = exclusive create. Refuses to follow a pre existing symlink or
      // overwrite any existing file. The host expects to be the sole writer
      // of these attachments.
      fs.writeFileSync(filePath, Buffer.from(att.data as string, 'base64'), { flag: 'wx' });
    } catch (err: unknown) {
      const e = err as NodeJS.ErrnoException;
      if (e.code === 'EEXIST') {
        log.warn('Inbox attachment target already exists, refusing to overwrite', {
          messageId,
          filename,
        });
        continue;
      }
      throw err;
    }

    att.name = filename;
    att.localPath = `inbox/${messageId}/${filename}`;
    delete att.data;
    changed = true;
    log.debug('Saved attachment to inbox', { messageId, filename, size: att.size });
  }

  return changed ? JSON.stringify(parsed) : contentStr;
}
