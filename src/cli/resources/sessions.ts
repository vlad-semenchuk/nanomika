import { randomUUID } from 'crypto';

import { getSession } from '../../db/sessions.js';
import { writeSessionMessage } from '../../session/manager.js';
import { registerResource } from '../crud.js';

registerResource({
  name: 'session',
  plural: 'sessions',
  table: 'sessions',
  description:
    'Session — the runtime unit. Maps one (agent, messaging_group, thread) combination to a container with its own inbound.db and outbound.db. Created automatically by the router when a message arrives.',
  idColumn: 'id',
  columns: [
    { name: 'id', type: 'string', description: 'UUID.', generated: true },
    { name: 'agent_id', type: 'string', description: 'Agent this session runs.' },
    {
      name: 'messaging_group_id',
      type: 'string',
      description: 'Messaging group this session serves. Null for agent-shared sessions.',
    },
    {
      name: 'thread_id',
      type: 'string',
      description: 'Thread ID. Only set for per-thread session mode.',
    },
    {
      name: 'status',
      type: 'string',
      description: '"active" receives messages. "closed" is archived.',
      enum: ['active', 'closed'],
    },
    {
      name: 'container_status',
      type: 'string',
      description:
        '"running" — container alive and polling. "stopped" — container exited; the sweep will restart it automatically when due messages arrive. "idle" — reserved, currently unused.',
      enum: ['running', 'idle', 'stopped'],
    },
    { name: 'last_active', type: 'string', description: 'Last message or heartbeat. Used for stale detection.' },
    { name: 'created_at', type: 'string', description: 'Auto-set.', generated: true },
  ],
  operations: { list: true, get: true },
  customOperations: {
    reset: {
      description:
        'Start a session fresh by dropping its stored Claude continuation. Use --id <session-id>. ' +
        'Writes a "reset" row to the session inbound.db; the container applies it in message order. ' +
        'It does not wake a stopped container: the reset runs at its next start, before later messages.',
      handler: async (args) => {
        const id = args.id as string;
        if (!id) throw new Error('--id is required');
        const session = getSession(id);
        if (!session) throw new Error(`Session not found: ${id}`);
        writeSessionMessage(session.agent_id, session.id, {
          id: `reset-${randomUUID()}`,
          kind: 'reset',
          timestamp: new Date().toISOString(),
          content: '{}',
          trigger: 0,
        });
        return `Session ${session.id} reset queued.`;
      },
    },
  },
});
