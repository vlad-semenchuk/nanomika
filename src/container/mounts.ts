/**
 * Container mounts, skill symlinks, `docker run` arguments and the per-agent
 * image build. Pure setup: nothing here spawns or tracks a container
 * (see runner.ts).
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import {
  CONTAINER_IMAGE,
  CONTAINER_IMAGE_BASE,
  CONTAINER_LABEL,
  CREDENTIAL_PROXY_PORT,
  SESSIONS_DIR,
  TIMEZONE,
} from '../config.js';
import { assertValidPackage } from './config.js';
import { getContainerConfig, updateContainerConfigScalars } from '../db/container-configs.js';
import { CONTAINER_HOST_GATEWAY, CONTAINER_RUNTIME_BIN, hostGatewayArgs, readonlyMountArgs } from './runtime.js';
import { detectAuthMode } from '../credential-proxy.js';
import { composeAgentClaudeMd } from './claude-md-compose.js';
import { getAgent } from '../db/agents.js';
import { initAgentFilesystem, resolveAgentFolderPath } from './agent-init.js';
import { log } from '../log.js';
import { validateAdditionalMounts } from '../mount-security.js';
import { sessionDir } from '../session/paths.js';
import type { Agent, Session } from '../types.js';

export interface VolumeMount {
  hostPath: string;
  containerPath: string;
  readonly: boolean;
}

export function buildMounts(
  agent: Agent,
  session: Session,
  containerConfig: import('./config.js').ContainerConfig,
): VolumeMount[] {
  const projectRoot = process.cwd();

  // Per-agent filesystem state lives forever after first creation. Init is
  // idempotent: it only writes paths that don't already exist, so this call
  // is a no-op for agents that have spawned before.
  initAgentFilesystem(agent);

  // Sync skill symlinks based on container.json selection before mounting.
  const claudeDir = path.join(SESSIONS_DIR, agent.id, '.claude-shared');
  syncSkillSymlinks(claudeDir, containerConfig);

  // Compose CLAUDE.md fresh every spawn from the shared base, enabled skill
  // fragments, and MCP server instructions. See `claude-md-compose.ts`.
  composeAgentClaudeMd(agent);

  const mounts: VolumeMount[] = [];
  const sessDir = sessionDir(agent.id, session.id);
  const agentDir = resolveAgentFolderPath(agent.folder);

  // Session folder at /workspace (contains inbound.db, outbound.db, outbox/, .claude/)
  mounts.push({ hostPath: sessDir, containerPath: '/workspace', readonly: false });

  // Agent folder at /workspace/agent (RW for working files + CLAUDE.local.md)
  mounts.push({ hostPath: agentDir, containerPath: '/workspace/agent', readonly: false });

  // container.json — nested RO mount on top of RW agent dir so the agent
  // can read its config but cannot modify it.
  const containerJsonPath = path.join(agentDir, 'container.json');
  if (fs.existsSync(containerJsonPath)) {
    mounts.push({ hostPath: containerJsonPath, containerPath: '/workspace/agent/container.json', readonly: true });
  }

  // Composer-managed CLAUDE.md artifacts — nested RO mounts. These are
  // regenerated from the shared base + fragments on every spawn; any
  // agent-side writes would be clobbered, so enforce read-only. Only
  // CLAUDE.local.md (per-agent memory) remains RW via the agent-dir mount.
  // `.claude-shared.md` is a symlink whose target (`/app/CLAUDE.md`) is
  // already RO-mounted, so writes through it fail regardless — no need for
  // a nested mount there.
  const composedClaudeMd = path.join(agentDir, 'CLAUDE.md');
  if (fs.existsSync(composedClaudeMd)) {
    mounts.push({ hostPath: composedClaudeMd, containerPath: '/workspace/agent/CLAUDE.md', readonly: true });
  }
  const fragmentsDir = path.join(agentDir, '.claude-fragments');
  if (fs.existsSync(fragmentsDir)) {
    mounts.push({ hostPath: fragmentsDir, containerPath: '/workspace/agent/.claude-fragments', readonly: true });
  }

  // Shared CLAUDE.md — read-only, imported by the composed entry point via
  // the `.claude-shared.md` symlink inside the agent dir.
  const sharedClaudeMd = path.join(process.cwd(), 'container', 'CLAUDE.md');
  if (fs.existsSync(sharedClaudeMd)) {
    mounts.push({ hostPath: sharedClaudeMd, containerPath: '/app/CLAUDE.md', readonly: true });
  }

  // Per-agent .claude-shared at /home/node/.claude (Claude state, settings,
  // skill symlinks)
  mounts.push({ hostPath: claudeDir, containerPath: '/home/node/.claude', readonly: false });

  // Shared agent-runner source — read-only, same code for all agents.
  const agentRunnerSrc = path.join(projectRoot, 'container', 'agent-runner', 'src');
  mounts.push({ hostPath: agentRunnerSrc, containerPath: '/app/src', readonly: true });

  // Shared skills — read-only, symlinks in .claude-shared/skills/ point here.
  const skillsSrc = path.join(projectRoot, 'container', 'skills');
  if (fs.existsSync(skillsSrc)) {
    mounts.push({ hostPath: skillsSrc, containerPath: '/app/skills', readonly: true });
  }

  // Additional mounts from container config
  if (containerConfig.additionalMounts && containerConfig.additionalMounts.length > 0) {
    const validated = validateAdditionalMounts(containerConfig.additionalMounts, agent.name);
    mounts.push(...validated);
  }

  return mounts;
}

/**
 * Sync skill symlinks in .claude-shared/skills/ to match the container.json
 * selection. Each symlink points to a container path (/app/skills/<name>)
 * so it's dangling on the host but valid inside the container.
 */
function syncSkillSymlinks(claudeDir: string, containerConfig: import('./config.js').ContainerConfig): void {
  const skillsDir = path.join(claudeDir, 'skills');
  // claudeDir is writable by the container: never work inside a symlinked skills dir.
  try {
    const st = fs.lstatSync(skillsDir);
    if (st.isSymbolicLink() || !st.isDirectory()) fs.rmSync(skillsDir, { force: true });
  } catch {
    // missing
  }
  fs.mkdirSync(skillsDir, { recursive: true });

  // Determine desired skill set
  const projectRoot = process.cwd();
  const sharedSkillsDir = path.join(projectRoot, 'container', 'skills');
  let desired: string[];
  if (containerConfig.skills === 'all') {
    // Recompute from shared dir — newly added skills appear automatically
    desired = fs.existsSync(sharedSkillsDir)
      ? fs.readdirSync(sharedSkillsDir).filter((e) => {
          try {
            return fs.statSync(path.join(sharedSkillsDir, e)).isDirectory();
          } catch {
            return false;
          }
        })
      : [];
  } else {
    desired = containerConfig.skills;
  }

  const desiredSet = new Set(desired);

  // Remove symlinks not in the desired set
  for (const entry of fs.readdirSync(skillsDir)) {
    const entryPath = path.join(skillsDir, entry);
    let isSymlink = false;
    try {
      isSymlink = fs.lstatSync(entryPath).isSymbolicLink();
    } catch {
      continue;
    }
    if (isSymlink && !desiredSet.has(entry)) {
      fs.unlinkSync(entryPath);
    }
  }

  // Create symlinks for desired skills (container path targets)
  for (const skill of desired) {
    const linkPath = path.join(skillsDir, skill);
    let exists = false;
    try {
      fs.lstatSync(linkPath);
      exists = true;
    } catch {
      /* missing */
    }
    if (!exists) {
      fs.symlinkSync(`/app/skills/${skill}`, linkPath);
    }
  }
}

export async function buildContainerArgs(
  mounts: VolumeMount[],
  containerName: string,
  containerConfig: import('./config.js').ContainerConfig,
): Promise<string[]> {
  const args: string[] = ['run', '--rm', '--name', containerName, '--label', CONTAINER_LABEL];

  // Environment — only vars read by code we don't own.
  // Everything NanoMika-specific is in container.json (read by runner at startup).
  args.push('-e', `TZ=${TIMEZONE}`);

  // Credential proxy — containers route Anthropic API calls through the
  // host-side proxy (credential-proxy.ts), which injects the real key/token so
  // secrets never enter the container. Channel credentials (e.g. Slack) are
  // used host-side only.
  args.push('-e', `ANTHROPIC_BASE_URL=http://${CONTAINER_HOST_GATEWAY}:${CREDENTIAL_PROXY_PORT}`);
  // Mirror the host's auth method with a placeholder value.
  //   API key mode: SDK sends x-api-key, proxy swaps in the real key.
  //   OAuth mode:   SDK exchanges the placeholder token for a temp API key;
  //                 the proxy injects the real OAuth token on that exchange.
  if (detectAuthMode() === 'api-key') {
    args.push('-e', 'ANTHROPIC_API_KEY=placeholder');
  } else {
    args.push('-e', 'CLAUDE_CODE_OAUTH_TOKEN=placeholder');
  }
  log.info('Credential proxy wired', { containerName });

  // Host gateway
  args.push(...hostGatewayArgs());

  // User mapping
  const hostUid = process.getuid?.();
  const hostGid = process.getgid?.();
  if (hostUid != null && hostUid !== 0 && hostUid !== 1000) {
    args.push('--user', `${hostUid}:${hostGid}`);
    args.push('-e', 'HOME=/home/node');
  }

  // Volume mounts
  for (const mount of mounts) {
    if (mount.readonly) {
      args.push(...readonlyMountArgs(mount.hostPath, mount.containerPath));
    } else {
      args.push('-v', `${mount.hostPath}:${mount.containerPath}`);
    }
  }

  // tini as PID 1 reaps Chromium zombies and forwards SIGTERM to bun, so
  // in-flight outbound.db writes finish. Stated here so a per-agent image or
  // a different image entrypoint still runs the same way.
  args.push('--entrypoint', '/usr/bin/tini');

  // Use per-agent image if one has been built, otherwise base image
  const imageTag = containerConfig.imageTag || CONTAINER_IMAGE;
  args.push(imageTag);

  args.push('--', 'bun', 'run', '/app/src/index.ts');

  return args;
}

/** Build a per-agent Docker image with custom packages. */
export async function buildAgentImage(agentId: string): Promise<void> {
  const agent = getAgent(agentId);
  if (!agent) throw new Error('Agent not found');

  const configRow = getContainerConfig(agent.id);
  if (!configRow) throw new Error('Container config not found');
  const aptPackages = JSON.parse(configRow.packages_apt) as string[];
  const npmPackages = JSON.parse(configRow.packages_npm) as string[];
  if (aptPackages.length === 0 && npmPackages.length === 0) {
    throw new Error('No packages to install. Add one with `ncl agents config add-package` first.');
  }
  for (const p of aptPackages) assertValidPackage('apt', p);
  for (const p of npmPackages) assertValidPackage('npm', p);

  let dockerfile = `FROM ${CONTAINER_IMAGE}\nUSER root\n`;
  if (aptPackages.length > 0) {
    dockerfile += `RUN apt-get update && apt-get install -y ${aptPackages.join(' ')} && rm -rf /var/lib/apt/lists/*\n`;
  }
  if (npmPackages.length > 0) {
    // pnpm skips build scripts unless packages are allowlisted. Append each
    // to /root/.npmrc (base image sets it up for agent-browser) so packages
    // with postinstall — e.g. playwright, puppeteer, native addons — don't
    // install silently broken.
    const allowlist = npmPackages.map((p) => `echo 'only-built-dependencies[]=${p}' >> /root/.npmrc`).join(' && ');
    dockerfile += `RUN ${allowlist} && pnpm install -g ${npmPackages.join(' ')}\n`;
  }
  dockerfile += 'USER node\n';

  const imageTag = `${CONTAINER_IMAGE_BASE}:${agentId}`;

  log.info('Building per-agent image', { agentId, imageTag, apt: aptPackages, npm: npmPackages });

  // Build from an empty temporary context so nothing on the host is sent to the build.
  const buildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nanomika-build-'));
  fs.writeFileSync(path.join(buildDir, 'Dockerfile'), dockerfile);
  try {
    execFileSync(CONTAINER_RUNTIME_BIN, ['build', '-t', imageTag, buildDir], { stdio: 'pipe', timeout: 900_000 });
  } finally {
    fs.rmSync(buildDir, { recursive: true, force: true });
  }

  // Store the image tag in the DB
  updateContainerConfigScalars(agent.id, { image_tag: imageTag });

  log.info('Per-agent image built', { agentId, imageTag });
}
