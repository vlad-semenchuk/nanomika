/**
 * Unknown senders and unwired chats are dropped and recorded in
 * `unregistered_senders` (the dropped-messages log). No approval flow exists.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { closeDb, getDb, initTestDb } from '../../../db/connection.js';
import { createAgent } from '../../../db/agents.js';
import { createMessagingGroup, createMessagingGroupAgent } from '../../../db/messaging-groups.js';
import { runMigrations } from '../../../db/migrations/index.js';
import { findSession } from '../../../db/sessions.js';
import type { InboundEvent } from '../../../channels/adapter.js';

vi.mock('../../../container-runner.js', () => ({
  wakeContainer: vi.fn().mockResolvedValue(undefined),
  isContainerRunning: vi.fn().mockReturnValue(false),
  killContainer: vi.fn(),
}));

vi.mock('../../../config.js', async () => {
  const actual = await vi.importActual('../../../config.js');
  return {
    ...actual,
    DATA_DIR: '/tmp/nanomika-test-unknown-sender',
    SESSIONS_DIR: '/tmp/nanomika-test-unknown-sender' + '/sessions',
  };
});

function now(): string {
  return new Date().toISOString();
}

function event(platformId: string, overrides: Partial<InboundEvent['message']> = {}): InboundEvent {
  return {
    channelType: 'discord',
    platformId,
    threadId: null,
    message: {
      id: `msg-${platformId}`,
      kind: 'chat',
      content: JSON.stringify({ sender: 'Stranger', senderId: 'discord:stranger', text: 'hello' }),
      timestamp: now(),
      ...overrides,
    },
  };
}

function dropped(platformId: string): Array<{ reason: string; user_id: string | null }> {
  return getDb()
    .prepare('SELECT reason, user_id FROM unregistered_senders WHERE platform_id = ?')
    .all(platformId) as Array<{ reason: string; user_id: string | null }>;
}

beforeEach(async () => {
  runMigrations(initTestDb());
  await import('../../../modules/permissions/index.js');
  createAgent({ id: 'ag-1', name: 'A', folder: 'a', created_at: now() });
});

afterEach(() => {
  closeDb();
});

describe('unknown senders and unwired chats', () => {
  it('drops a non-member on a strict messaging group and records it', async () => {
    const { routeInbound } = await import('../../../router.js');
    createMessagingGroup({
      id: 'mg-strict',
      channel_type: 'discord',
      platform_id: 'chan-strict',
      name: null,
      is_group: 0,
      unknown_sender_policy: 'strict',
      created_at: now(),
    });
    createMessagingGroupAgent({
      id: 'mga-1',
      messaging_group_id: 'mg-strict',
      agent_id: 'ag-1',
      engage_mode: 'pattern',
      engage_pattern: '.',
      sender_scope: 'all',
      ignored_message_policy: 'drop',
      session_mode: 'shared',
      priority: 0,
      created_at: now(),
    });

    await routeInbound(event('chan-strict'));

    expect(findSession('mg-strict', null)).toBeUndefined();
    const rows = dropped('chan-strict');
    expect(rows.map((r) => r.reason)).toContain('unknown_sender_strict');
    expect(rows.some((r) => r.user_id === 'discord:stranger')).toBe(true);
    // No approval tables remain.
    expect(getDb().prepare("SELECT name FROM sqlite_master WHERE name LIKE 'pending_%approvals'").all()).toEqual([]);
  });

  it('drops a mention in an unwired chat, records no_agent_wired, and auto-creates a strict messaging group', async () => {
    const { routeInbound } = await import('../../../router.js');
    const { getMessagingGroupByPlatform } = await import('../../../db/messaging-groups.js');

    await routeInbound(event('chan-unwired', { isMention: true }));

    expect(dropped('chan-unwired').map((r) => r.reason)).toEqual(['no_agent_wired']);
    expect(getMessagingGroupByPlatform('discord', 'chan-unwired')?.unknown_sender_policy).toBe('strict');
  });

  it('ignores plain chatter in an unwired chat without recording anything', async () => {
    const { routeInbound } = await import('../../../router.js');
    await routeInbound(event('chan-quiet'));
    expect(dropped('chan-quiet')).toEqual([]);
  });
});
