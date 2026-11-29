import fs from 'fs';
import net from 'net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../config.js', async () => {
  const actual = await vi.importActual('../../config.js');
  return { ...actual, DATA_DIR: '/tmp/nanomika-test-cli', SESSIONS_DIR: '/tmp/nanomika-test-cli' + '/sessions' };
});

import type { ChannelSetup } from '../../channels/adapter.js';
import { getChannelAdapter, initChannelAdapters, teardownChannelAdapters } from '../../channels/channel-registry.js';
import { formatOutbound } from '../../channels/cli.js';

describe('CLI outbound text', () => {
  const save = (name: string) => `data/cli-files/1-${name}`;
  const msg = (content: unknown, files?: { filename: string; data: Buffer }[]) => ({ kind: 'chat', content, files });

  it('shows text, markdown, edits and reactions', () => {
    expect(formatOutbound(msg({ text: 'hi' }), save)).toBe('hi');
    expect(formatOutbound(msg({ markdown: '**hi**' }), save)).toBe('**hi**');
    expect(formatOutbound(msg({ operation: 'edit', messageId: 'm', text: 'fixed' }), save)).toBe('(edited) fixed');
    expect(formatOutbound(msg({ operation: 'reaction', messageId: 'm', emoji: '👍' }), save)).toBe('(reaction 👍)');
  });

  it('saves attachments and prints their paths', () => {
    const out = formatOutbound(msg({ text: 'report' }, [{ filename: 'a.pdf', data: Buffer.from('x') }]), save);
    expect(out).toBe('report\n[file saved: data/cli-files/1-a.pdf]');
    expect(formatOutbound(msg({}), save)).toBeNull();
  });
});

describe('CLI backlog', () => {
  const DIR = '/tmp/nanomika-test-cli';
  const setup: ChannelSetup = { onInbound: vi.fn(), onInboundEvent: vi.fn(), onMetadata: vi.fn() };

  beforeAll(async () => {
    fs.mkdirSync(DIR, { recursive: true });
    await initChannelAdapters(() => setup);
  });

  afterAll(async () => {
    await teardownChannelAdapters();
    fs.rmSync(DIR, { recursive: true, force: true });
  });

  /** Connect, send one line, collect the JSON lines received within `ms`. */
  function exchange(line: object, ms = 150): Promise<Array<Record<string, unknown>>> {
    return new Promise((resolve, reject) => {
      const socket = net.connect(`${DIR}/cli.sock`);
      let buffer = '';
      socket.on('error', reject);
      socket.on('data', (chunk) => (buffer += chunk.toString('utf8')));
      socket.on('connect', () => {
        socket.write(JSON.stringify(line) + '\n');
        setTimeout(() => {
          socket.end();
          resolve(
            buffer
              .split('\n')
              .filter(Boolean)
              .map((l) => JSON.parse(l)),
          );
        }, ms);
      });
    });
  }

  it('keeps messages delivered with no client and hands them to the next one, once', async () => {
    const adapter = getChannelAdapter('cli')!;
    await adapter.deliver('local', null, { kind: 'chat', content: { text: 'late reply' } });
    await adapter.deliver('local', null, { kind: 'chat', content: { text: 'second reply' } });

    const first = await exchange({ backlog: true });
    expect(first).toHaveLength(2);
    expect(first[0]).toEqual({ text: 'late reply', backlog: true });
    expect(first[1]).toEqual({ text: 'second reply', backlog: true });
    expect(setup.onInbound).not.toHaveBeenCalled();

    // Let the server see the first client close before the next one connects.
    await new Promise((r) => setTimeout(r, 50));
    expect(await exchange({ backlog: true })).toEqual([]);
  });
});
