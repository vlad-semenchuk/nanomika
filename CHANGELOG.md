# Changelog

All notable changes to NanoMika are documented in this file.

## [0.1.0]

NanoMika is a small personal Claude agent. This release includes:

- A single Node host that routes messages from channel adapters through users, messaging groups and agents into per-session agent containers.
- The local terminal channel (`pnpm run chat`), and a `ChannelAdapter` interface for adding more channels.
- One Docker container per session, running a Bun agent-runner that calls Claude.
- The two-DB session split: the host writes `inbound.db`, the container writes `outbound.db`, and the two files are the only link between them.
- A central database (`data/nanomika.db`) for users, roles, agents, messaging groups, wirings and container configs.
- `ncl`, the admin CLI for managing agents, wirings, users, roles, members, destinations and sessions.
- Chat messages cannot run slash commands. The command gate is removed; `ncl sessions reset --id <session-id>` replaces `/clear`.
- Scheduled tasks and recurrence.
- Agent-to-agent messaging and `create_agent`.
- A host credential proxy, so containers never hold the real Anthropic credential.
