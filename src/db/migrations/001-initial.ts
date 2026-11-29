import type Database from 'better-sqlite3';

import type { Migration } from './index.js';

export const migration001: Migration = {
  version: 1,
  name: 'initial-schema',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE agent_groups (
        id               TEXT PRIMARY KEY,
        name             TEXT NOT NULL,
        folder           TEXT NOT NULL UNIQUE,
        agent_provider   TEXT,
        created_at       TEXT NOT NULL
      );

      CREATE TABLE messaging_groups (
        id                    TEXT PRIMARY KEY,
        channel_type          TEXT NOT NULL,
        platform_id           TEXT NOT NULL,
        name                  TEXT,
        is_group              INTEGER DEFAULT 0,
        unknown_sender_policy TEXT NOT NULL DEFAULT 'strict',
        created_at            TEXT NOT NULL,
        UNIQUE(channel_type, platform_id)
      );

      -- engage_mode            'pattern' | 'mention' | 'mention-sticky'
      -- engage_pattern         regex; required when engage_mode='pattern'
      --                        ('.' matches everything)
      -- sender_scope           'all' | 'known'
      -- ignored_message_policy 'drop' | 'accumulate'
      CREATE TABLE messaging_group_agents (
        id                     TEXT PRIMARY KEY,
        messaging_group_id     TEXT NOT NULL REFERENCES messaging_groups(id),
        agent_group_id         TEXT NOT NULL REFERENCES agent_groups(id),
        session_mode           TEXT DEFAULT 'shared',
        priority               INTEGER DEFAULT 0,
        created_at             TEXT NOT NULL,
        engage_mode            TEXT,
        engage_pattern         TEXT,
        sender_scope           TEXT,
        ignored_message_policy TEXT,
        UNIQUE(messaging_group_id, agent_group_id)
      );

      CREATE TABLE users (
        id           TEXT PRIMARY KEY,
        kind         TEXT NOT NULL,
        display_name TEXT,
        created_at   TEXT NOT NULL
      );

      -- role ∈ {owner, admin}
      -- owner: agent_group_id must be NULL (always global)
      -- admin: agent_group_id NULL = global, else scoped
      CREATE TABLE user_roles (
        user_id        TEXT NOT NULL REFERENCES users(id),
        role           TEXT NOT NULL,
        agent_group_id TEXT REFERENCES agent_groups(id),
        granted_by     TEXT REFERENCES users(id),
        granted_at     TEXT NOT NULL,
        PRIMARY KEY (user_id, role, agent_group_id)
      );
      CREATE INDEX idx_user_roles_scope ON user_roles(agent_group_id, role);

      -- "known" membership in an agent group. Admin @ A implies membership
      -- without needing a row (invariant enforced in code).
      CREATE TABLE agent_group_members (
        user_id        TEXT NOT NULL REFERENCES users(id),
        agent_group_id TEXT NOT NULL REFERENCES agent_groups(id),
        added_by       TEXT REFERENCES users(id),
        added_at       TEXT NOT NULL,
        PRIMARY KEY (user_id, agent_group_id)
      );

      CREATE TABLE sessions (
        id                 TEXT PRIMARY KEY,
        agent_group_id     TEXT NOT NULL REFERENCES agent_groups(id),
        messaging_group_id TEXT REFERENCES messaging_groups(id),
        thread_id          TEXT,
        agent_provider     TEXT,
        status             TEXT DEFAULT 'active',
        container_status   TEXT DEFAULT 'stopped',
        last_active        TEXT,
        created_at         TEXT NOT NULL
      );
      CREATE INDEX idx_sessions_agent_group ON sessions(agent_group_id);
      CREATE INDEX idx_sessions_lookup ON sessions(messaging_group_id, thread_id);

      CREATE TABLE unregistered_senders (
        channel_type       TEXT NOT NULL,
        platform_id        TEXT NOT NULL,
        user_id            TEXT,
        sender_name        TEXT,
        reason             TEXT NOT NULL,
        messaging_group_id TEXT,
        agent_group_id     TEXT,
        message_count      INTEGER NOT NULL DEFAULT 1,
        first_seen         TEXT NOT NULL,
        last_seen          TEXT NOT NULL,
        PRIMARY KEY (channel_type, platform_id)
      );
      CREATE INDEX idx_unregistered_senders_last_seen ON unregistered_senders(last_seen);

      CREATE TABLE container_configs (
        agent_group_id          TEXT PRIMARY KEY REFERENCES agent_groups(id) ON DELETE CASCADE,
        provider                TEXT,
        model                   TEXT,
        effort                  TEXT,
        image_tag               TEXT,
        assistant_name          TEXT,
        max_messages_per_prompt INTEGER,
        skills                  TEXT NOT NULL DEFAULT '"all"',
        mcp_servers             TEXT NOT NULL DEFAULT '{}',
        packages_apt            TEXT NOT NULL DEFAULT '[]',
        packages_npm            TEXT NOT NULL DEFAULT '[]',
        additional_mounts       TEXT NOT NULL DEFAULT '[]',
        updated_at              TEXT NOT NULL
      );

      -- Per-agent named map of allowed message targets. A row is both the
      -- routing entry and the ACL: no row = unauthorized.
      -- target_type 'channel' references messaging_groups(id),
      -- 'agent' references agent_groups(id). Names are scoped per source agent.
      CREATE TABLE agent_destinations (
        agent_group_id  TEXT NOT NULL REFERENCES agent_groups(id),
        local_name      TEXT NOT NULL,
        target_type     TEXT NOT NULL,
        target_id       TEXT NOT NULL,
        created_at      TEXT NOT NULL,
        PRIMARY KEY (agent_group_id, local_name)
      );
      CREATE INDEX idx_agent_dest_target ON agent_destinations(target_type, target_id);
    `);
  },
};
