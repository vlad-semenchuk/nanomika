import { getDb } from '../../db/connection.js';
import { registerResource } from '../crud.js';

registerResource({
  name: 'role',
  plural: 'roles',
  table: 'user_roles',
  description:
    'User role — privilege grant. "owner" is always global and has full control. "admin" can be global (agent_id null) or scoped to a specific agent. Admin at an agent implies membership.',
  idColumn: 'user_id',
  columns: [
    { name: 'user_id', type: 'string', description: 'User receiving the role. Must exist in users table.' },
    {
      name: 'role',
      type: 'string',
      description: '"owner" has full control, always global. "admin" can manage agents and approve actions.',
      enum: ['owner', 'admin'],
    },
    {
      name: 'agent_id',
      type: 'string',
      description:
        'Null = global (all agents). A specific ID limits the role to that agent. Owner must always be null.',
    },
    { name: 'granted_by', type: 'string', description: 'Who granted this role. Informational.' },
    { name: 'granted_at', type: 'string', description: 'Auto-set.' },
  ],
  operations: { list: 'open' },
  customOperations: {
    grant: {
      access: 'open',
      description: 'Grant a role. Use --user, --role, and optionally --agent for scoped admin.',
      handler: async (args) => {
        const userId = args.user as string;
        const role = args.role as string;
        const agentId = (args.agent as string) ?? null;
        const grantedBy = (args.granted_by as string) ?? null;
        if (!userId) throw new Error('--user is required');
        if (!role || !['owner', 'admin'].includes(role)) throw new Error('--role must be owner or admin');
        if (role === 'owner' && agentId) throw new Error('owner role is always global (do not pass --agent)');
        getDb()
          .prepare(
            `INSERT OR IGNORE INTO user_roles (user_id, role, agent_id, granted_by, granted_at)
             VALUES (?, ?, ?, ?, datetime('now'))`,
          )
          .run(userId, role, agentId, grantedBy);
        return { user_id: userId, role, agent_id: agentId };
      },
    },
    revoke: {
      access: 'open',
      description: 'Revoke a role. Use --user, --role, and --agent if scoped.',
      handler: async (args) => {
        const userId = args.user as string;
        const role = args.role as string;
        const agentId = (args.agent as string) ?? null;
        if (!userId) throw new Error('--user is required');
        if (!role) throw new Error('--role is required');
        const result = getDb()
          .prepare('DELETE FROM user_roles WHERE user_id = ? AND role = ? AND agent_id IS ?')
          .run(userId, role, agentId);
        if (result.changes === 0) throw new Error('role not found');
        return { revoked: { user_id: userId, role, agent_id: agentId } };
      },
    },
  },
});
