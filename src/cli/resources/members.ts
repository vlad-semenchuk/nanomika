import { getDb } from '../../db/connection.js';
import { registerResource } from '../crud.js';

registerResource({
  name: 'member',
  plural: 'members',
  table: 'agent_members',
  description:
    'Agent member — grants an unprivileged user permission to interact with an agent. Users with admin or owner roles on the agent are implicitly members and do not need a separate membership row. Membership is checked by the router when sender_scope is "known".',
  idColumn: 'user_id',
  columns: [
    {
      name: 'user_id',
      type: 'string',
      description: 'The user to grant membership. Must reference an existing user (users.id).',
    },
    {
      name: 'agent_id',
      type: 'string',
      description: 'The agent to grant access to. Must reference an existing agent (agents.id).',
    },
    {
      name: 'added_by',
      type: 'string',
      description: 'User ID of whoever added this member. Informational — not enforced.',
    },
    { name: 'added_at', type: 'string', description: 'ISO 8601 timestamp of when the membership was granted.' },
  ],
  operations: { list: 'open' },
  customOperations: {
    add: {
      access: 'open',
      description: 'Add a user as a member of an agent. Use --user and --agent.',
      handler: async (args) => {
        const userId = args.user as string;
        const agentId = args.agent as string;
        const addedBy = (args.added_by as string) ?? null;
        if (!userId) throw new Error('--user is required');
        if (!agentId) throw new Error('--agent is required');
        getDb()
          .prepare(
            `INSERT OR IGNORE INTO agent_members (user_id, agent_id, added_by, added_at)
             VALUES (?, ?, ?, datetime('now'))`,
          )
          .run(userId, agentId, addedBy);
        return { user_id: userId, agent_id: agentId };
      },
    },
    remove: {
      access: 'open',
      description: 'Remove a user from an agent. Use --user and --agent.',
      handler: async (args) => {
        const userId = args.user as string;
        const agentId = args.agent as string;
        if (!userId) throw new Error('--user is required');
        if (!agentId) throw new Error('--agent is required');
        const result = getDb()
          .prepare('DELETE FROM agent_members WHERE user_id = ? AND agent_id = ?')
          .run(userId, agentId);
        if (result.changes === 0) throw new Error('member not found');
        return { removed: { user_id: userId, agent_id: agentId } };
      },
    },
  },
});
