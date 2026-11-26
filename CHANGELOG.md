# Changelog

All notable changes to NanoMika are documented in this file.

## [Unreleased]

### Removed

- The Chat SDK bridge, the Slack adapter, the shared webhook server (`WEBHOOK_PORT`), `SqliteStateAdapter` and the `slack-formatting` skill, together with the `chat` and `@chat-adapter/slack` packages. Channels implement `ChannelAdapter` directly.
- The `chat_sdk_*` state tables. Migration `016-drop-chat-sdk-state` drops them if present.
- The `chat-sdk` message kind. Cards and questions are now written as `chat` messages; their content `type` tells the channel how to render them.
- The approval flows: sender approval, channel registration, the approvals module (`requestApproval`, `registerApprovalHandler`, `pickApprover`), the `pending_approvals`, `pending_sender_approvals` and `pending_channel_approvals` tables, `messaging_groups.denied_at` and `ncl approvals`.
- `ncl` inside containers: the container transport, the `ncl` wrapper in the image, the `cli_request` delivery action and the `cli_scope` container config. `ncl` runs only on the host, every write applies directly, and agents can no longer change their own configuration.
- `user_dms`, `ncl user-dms`, `ensureUserDm` and `ChannelAdapter.openDM`.
- The `request_approval` unknown-sender policy. Migration `017-drop-approvals` maps existing rows to `strict` and drops the tables and columns above. Migrations `015-cli-scope`, `module-approvals-pending-approvals` and `module-approvals-title-options` are removed from the registry.

### Changed

- Unknown senders under `strict` and messages from unwired chats are dropped and recorded (`unknown_sender_strict`, `no_agent_wired`; see `ncl dropped-messages list`) instead of raising an approval card. Wire chats with `ncl wirings create` and admit senders with `ncl members add`.

## [3.0.0] - standalone core

Rebuild of the project as a small, standalone core that you clone, run and extend with your own channel. History before this point is in git; tag `v2.0.70` marks the last version before the rebuild.

### Breaking

- **No installer.** `setup/`, `setup.sh`, the `/add-*` and other Claude Code skills, the launchd/systemd service files and the migration scripts are gone. A fresh clone runs with `pnpm install`, `pnpm run build:image` and `pnpm start`. The host runs in the foreground.
- **Runtime data is not migrated.** Start with an empty `data/` and `groups/` after pulling this version.
- **No vendored SQLite binary.** `better-sqlite3` now installs normally on every platform instead of from a macOS arm64 prebuilt.
- **No agent self-modification tools.** The `install_packages` and `add_mcp_server` MCP tools are removed. Packages and MCP servers are still configurable with `ncl groups config`, and a request from an agent still needs approval.
- **Fewer built-in integrations.** The Gmail and Calendar MCP servers are removed from the agent image. The only agent provider is `claude`.
- **Fewer npm scripts.** `setup`, `setup:auto`, `auth` and the `postinstall` step are removed. `pnpm start` now compiles before it runs.
- **No self-customize skill.** The `container/skills/self-customize` skill is removed with the self-modification tools.
- **Trimmed repository.** The translated READMEs, `CONTRIBUTORS.md`, `RELEASING.md`, `CODEOWNERS`, the release and labelling workflows, and the tracked `groups/main` and `groups/global` instructions are removed.
- **Logs go to the terminal.** The service files that redirected output to `logs/` are gone, so nothing writes log files.

### Added

- **First-start bootstrap.** When the database has no agents, the host creates the first agent, the `cli:local` owner and the wiring between them.
- **Startup checks.** The host stops with a message that names the fix when `.env` has no credential, Docker is not running, the agent image is not built, the checkout path is too long for a Unix socket, or the proxy port is taken.
- **Questions and approvals in the terminal.** The CLI channel prints them with numbered options; answer with `pnpm run chat /answer <id> <choice>`.
- **Terminal backlog.** Messages that arrive while no chat is open are kept and shown by the next `pnpm run chat`.
- **`pnpm run build:image`** builds the agent image.
- **[docs/writing-a-channel.md](docs/writing-a-channel.md)**, a guide to adding a channel with a complete example.

### Changed

- The local terminal channel is the only channel enabled by default. The Slack adapter was in the tree at this version and has since been removed (see Unreleased).
- `.env` values may be followed by a `# comment`.
- `minimumReleaseAge` in `pnpm-workspace.yaml` is now at the top level, where pnpm reads it.
- `agent-browser` in the agent image is pinned to an exact version.
- CI runs lint.
- The documentation is rewritten to match the code.
