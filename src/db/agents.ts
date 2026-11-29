import type { Agent } from '../types.js';
import { getDb } from './connection.js';

export function createAgent(agent: Agent): void {
  getDb()
    .prepare(
      `INSERT INTO agents (id, name, folder, created_at)
       VALUES (@id, @name, @folder, @created_at)`,
    )
    .run(agent);
}

export function getAgent(id: string): Agent | undefined {
  return getDb().prepare('SELECT * FROM agents WHERE id = ?').get(id) as Agent | undefined;
}

export function getAgentByFolder(folder: string): Agent | undefined {
  return getDb().prepare('SELECT * FROM agents WHERE folder = ?').get(folder) as Agent | undefined;
}

export function getAllAgents(): Agent[] {
  return getDb().prepare('SELECT * FROM agents ORDER BY name').all() as Agent[];
}

export function updateAgent(id: string, updates: Partial<Pick<Agent, 'name'>>): void {
  const fields: string[] = [];
  const values: Record<string, unknown> = { id };

  for (const [key, value] of Object.entries(updates)) {
    if (value !== undefined) {
      fields.push(`${key} = @${key}`);
      values[key] = value;
    }
  }
  if (fields.length === 0) return;

  getDb()
    .prepare(`UPDATE agents SET ${fields.join(', ')} WHERE id = @id`)
    .run(values);
}

export function deleteAgent(id: string): void {
  getDb().prepare('DELETE FROM agents WHERE id = ?').run(id);
}
