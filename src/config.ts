import os from 'os';
import path from 'path';

import { readEnvFile } from './env.js';

// Read config values from .env (falls back to process.env).
// Secrets (API keys, tokens) are NOT read here — they are loaded only
// by the credential proxy (credential-proxy.ts), never exposed to containers.
const envConfig = readEnvFile(['ASSISTANT_NAME', 'TZ']);

export const ASSISTANT_NAME = process.env.ASSISTANT_NAME || envConfig.ASSISTANT_NAME || 'Andy';

// Absolute paths needed for container mounts
const PROJECT_ROOT = process.cwd();
const HOME_DIR = process.env.HOME || os.homedir();

// Mount security: allowlist stored OUTSIDE project root, never mounted into containers
export const MOUNT_ALLOWLIST_PATH = path.join(HOME_DIR, '.config', 'nanomika', 'mount-allowlist.json');
export const AGENTS_DIR = path.resolve(PROJECT_ROOT, 'agents');
export const DATA_DIR = path.resolve(PROJECT_ROOT, 'data');
export const CLI_SOCKET_PATH = path.join(DATA_DIR, 'ncl.sock');
export const CENTRAL_DB_PATH = path.join(DATA_DIR, 'nanomika.db');
export const SESSIONS_DIR = path.join(DATA_DIR, 'sessions');

// Agent image. container/build.sh builds the same name. Per-agent images
// (with extra packages) are tagged `${CONTAINER_IMAGE_BASE}:<agent-id>`.
export const CONTAINER_IMAGE_BASE = 'nanomika-agent';
export const CONTAINER_IMAGE = `${CONTAINER_IMAGE_BASE}:latest`;
// Stamped onto every spawned container via --label so cleanupOrphans can
// find them after a host crash.
export const CONTAINER_LABEL = 'nanomika=1';
// Port the host-side credential proxy listens on. Containers route outbound
// API calls through this; secrets are injected here, never in the container.
export const CREDENTIAL_PROXY_PORT = parseInt(process.env.CREDENTIAL_PROXY_PORT || '3001', 10);

/** Whether a timezone string is an IANA identifier that Intl.DateTimeFormat accepts. */
export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// Timezone for scheduled tasks, message formatting, etc.
// Validates each candidate is a real IANA identifier before accepting.
function resolveConfigTimezone(): string {
  const candidates = [process.env.TZ, envConfig.TZ, Intl.DateTimeFormat().resolvedOptions().timeZone];
  for (const tz of candidates) {
    if (tz && isValidTimezone(tz)) return tz;
  }
  return 'UTC';
}
export const TIMEZONE = resolveConfigTimezone();
