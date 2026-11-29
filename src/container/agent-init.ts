import fs from 'fs';
import path from 'path';

import { AGENTS_DIR, SESSIONS_DIR } from '../config.js';
import { ensureContainerConfig } from '../db/container-configs.js';
import { log } from '../log.js';
import type { Agent } from '../types.js';

const DEFAULT_SETTINGS_JSON =
  JSON.stringify(
    {
      env: {
        CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: '1',
        CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1',
        CLAUDE_CODE_DISABLE_AUTO_MEMORY: '0',
      },
      hooks: {
        PreCompact: [
          {
            hooks: [
              {
                type: 'command',
                command: 'bun /app/src/compact-instructions.ts',
              },
            ],
          },
        ],
      },
    },
    null,
    2,
  ) + '\n';

/**
 * Initialize the on-disk filesystem state for an agent. Idempotent —
 * every step is gated on the target not already existing, so re-running on
 * an already-initialized agent is a no-op.
 *
 * Called once per agent lifetime at creation, and defensively from
 * `buildMounts()` before each spawn.
 *
 * Source code and skills are shared RO mounts — not copied per-agent.
 * Skill symlinks are synced at spawn time by container/runner.ts.
 *
 * The composed `CLAUDE.md` is NOT written here — it's regenerated on every
 * spawn by `composeAgentClaudeMd()` (see `claude-md-compose.ts`). Initial
 * per-agent instructions (if provided) seed `CLAUDE.local.md`.
 */
export function initAgentFilesystem(agent: Agent, opts?: { instructions?: string }): void {
  const initialized: string[] = [];

  // 1. agents/<folder>/ — agent memory + working dir
  const agentDir = resolveAgentFolderPath(agent.folder);
  if (!fs.existsSync(agentDir)) {
    fs.mkdirSync(agentDir, { recursive: true });
    initialized.push('agentDir');
  }

  // agents/<folder>/CLAUDE.local.md — per-agent agent memory, auto-loaded by
  // Claude Code. Seeded with caller-provided instructions on first creation.
  // lstat, not exists: a dangling symlink planted by the agent must not make
  // the host create a file elsewhere. `wx` refuses anything already there.
  const claudeLocalFile = path.join(agentDir, 'CLAUDE.local.md');
  if (!lexists(claudeLocalFile)) {
    const body = opts?.instructions ? opts.instructions + '\n' : '';
    fs.writeFileSync(claudeLocalFile, body, { flag: 'wx' });
    initialized.push('CLAUDE.local.md');
  }

  // Ensure container_configs row exists in the DB. Idempotent — no-op if
  // the row already exists (e.g. created with the agent).
  ensureContainerConfig(agent.id);
  initialized.push('container_configs');

  // 2. data/sessions/<id>/.claude-shared/ — Claude state + per-agent skills
  const claudeDir = path.join(SESSIONS_DIR, agent.id, '.claude-shared');
  if (!fs.existsSync(claudeDir)) {
    fs.mkdirSync(claudeDir, { recursive: true });
    initialized.push('.claude-shared');
  }

  // .claude-shared is writable by the container. Replace a symlinked
  // settings.json instead of writing through it.
  const settingsFile = path.join(claudeDir, 'settings.json');
  if (lexists(settingsFile) && fs.lstatSync(settingsFile).isSymbolicLink()) fs.unlinkSync(settingsFile);
  if (!fs.existsSync(settingsFile)) {
    fs.writeFileSync(settingsFile, DEFAULT_SETTINGS_JSON, { flag: 'wx' });
    initialized.push('settings.json');
  } else {
    ensurePreCompactHook(settingsFile, initialized);
  }

  // Skills directory — created empty here; symlinks are synced at spawn
  // time by container/runner.ts based on container.json skills selection.
  const skillsDst = path.join(claudeDir, 'skills');
  if (!fs.existsSync(skillsDst)) {
    fs.mkdirSync(skillsDst, { recursive: true });
    initialized.push('skills/');
  }

  if (initialized.length > 0) {
    log.info('Initialized agent filesystem', {
      agent: agent.name,
      folder: agent.folder,
      id: agent.id,
      steps: initialized,
    });
  }
}

const PRE_COMPACT_COMMAND = 'bun /app/src/compact-instructions.ts';

/** True when anything, including a dangling symlink, is at `p`. */
function lexists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Patch an existing settings.json to add the PreCompact hook if missing.
 * Runs on every agent init so pre-existing agents pick up the hook.
 */
function ensurePreCompactHook(settingsFile: string, initialized: string[]): void {
  try {
    const raw = fs.readFileSync(settingsFile, 'utf-8');
    const settings = JSON.parse(raw);

    // Check if there's already a PreCompact hook with our command.
    const existing = settings.hooks?.PreCompact as unknown[] | undefined;
    if (existing && JSON.stringify(existing).includes(PRE_COMPACT_COMMAND)) return;

    // Add the hook, preserving existing hooks.
    if (!settings.hooks) settings.hooks = {};
    if (!settings.hooks.PreCompact) settings.hooks.PreCompact = [];
    settings.hooks.PreCompact.push({
      hooks: [{ type: 'command', command: PRE_COMPACT_COMMAND }],
    });

    const tmp = `${settingsFile}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n', { flag: 'wx' });
    fs.renameSync(tmp, settingsFile);
    initialized.push('settings.json (added PreCompact hook)');
  } catch {
    // Don't break init if settings.json is malformed — it'll use whatever's there.
  }
}

// Agent folder name validation and path resolution.

const AGENT_FOLDER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const RESERVED_FOLDERS = new Set(['global']);

export function isValidAgentFolder(folder: string): boolean {
  if (!folder) return false;
  if (folder !== folder.trim()) return false;
  if (!AGENT_FOLDER_PATTERN.test(folder)) return false;
  if (folder.includes('/') || folder.includes('\\')) return false;
  if (folder.includes('..')) return false;
  if (RESERVED_FOLDERS.has(folder.toLowerCase())) return false;
  return true;
}

export function assertValidAgentFolder(folder: string): void {
  if (!isValidAgentFolder(folder)) {
    throw new Error(`Invalid agent folder "${folder}"`);
  }
}

function ensureWithinBase(baseDir: string, resolvedPath: string): void {
  const rel = path.relative(baseDir, resolvedPath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path escapes base directory: ${resolvedPath}`);
  }
}

export function resolveAgentFolderPath(folder: string): string {
  assertValidAgentFolder(folder);
  const agentPath = path.resolve(AGENTS_DIR, folder);
  ensureWithinBase(AGENTS_DIR, agentPath);
  return agentPath;
}
