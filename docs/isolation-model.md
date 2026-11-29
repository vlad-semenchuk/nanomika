# Channel Isolation Model

NanoMika decouples messaging channels from agent groups. When you connect a channel, you decide how it relates to your existing agents. There are three isolation levels.

Only the local CLI channel (`src/channels/cli.ts`) is enabled by default. Other platforms named below (Slack, GitHub, Telegram, Discord, Linear) are examples of channel adapters you could write — none of them ship.

## The Three Levels

### 1. Shared Session

Multiple channels feed into the same conversation. The agent sees all messages from all channels in one thread.

**What's shared:** Everything — workspace, memory, CLAUDE.md, and the conversation itself. A GitHub PR comment and a Slack message appear side by side in the agent's context.

**Example:** A Slack channel paired with GitHub webhooks. The agent receives PR review requests via GitHub and discusses them in Slack — all in one session. When someone comments on a PR, the agent can reference the earlier Slack discussion about that feature.

**When to use:** When one channel feeds context into another. Webhook/notification channels (GitHub, Linear) paired with a chat channel (Slack, Discord) are the classic case.

**Technical:** Both messaging groups are wired to the same agent group with `session_mode: 'agent-shared'`. Session resolution looks up by agent group ID only, ignoring the messaging group — so all channels converge on one session.

---

### 2. Same Agent, Separate Sessions

Multiple channels share the same agent (same workspace, memory, personality) but have independent conversations.

**What's shared:** Workspace, memory, CLAUDE.md, and all persistent state. If you tell the agent something in one session, it can save that to memory and recall it in another. The agent's personality, knowledge, and tools are identical across sessions.

**What's separate:** The conversation thread. Messages from one channel don't appear in the other channel's session. Each channel has its own context window and conversation history.

**Example:** You have three Telegram chats with your agent — one for a side project, one for personal tasks, one for work. All three share the same agent workspace. If you ask it to remember your API key naming convention in the project chat, it may recall that convention in the work chat too. But the conversations themselves are independent.

**When to use:** When you're the primary (or sole) participant across channels and you want a unified agent identity. This is the most common setup for personal use across multiple platforms or multiple groups within one platform.

**Technical:** Multiple messaging groups are wired to the same agent group with `session_mode: 'shared'` (or `'per-thread'`). Each messaging group gets its own session, but they all run in the same agent group folder.

---

### 3. Separate Agent Groups

Each channel gets its own agent with its own workspace, memory, and personality. Nothing is shared.

**What's shared:** Nothing. The agents don't know about each other. Different CLAUDE.md, different memory, different workspace, different conversation history.

**Example:** You have a Telegram group with a friend and a Discord server for a team project. The friend shouldn't know what you discuss with your team, and vice versa. Each gets its own agent with its own memory and personality.

**When to use:** When different people are involved, or when the information in one channel should never leak to another. This is the right choice whenever there's a privacy or confidentiality boundary between channels.

**Technical:** Each channel is wired to a different agent group, each with its own folder under `groups/`. Separate containers, separate session databases, separate everything.

---

## Applying a Level with `ncl`

The isolation level is set per wiring (`messaging_group_agents` row) with the `ncl` admin CLI (`pnpm run ncl ...` or `bin/ncl`, against a running host). Flags come from `src/cli/resources/wirings.ts`; column names map to `--kebab-case` flags.

```bash
# Shared session (level 1): wire each messaging group to the same agent group
ncl wirings create --messaging-group-id <mg-id> --agent-group-id <ag-id> --session-mode agent-shared

# Same agent, separate sessions (level 2)
ncl wirings create --messaging-group-id <mg-id> --agent-group-id <ag-id> --session-mode shared   # or per-thread

# Separate agent groups (level 3): create a new agent group, then wire the chat to it
ncl groups create --name <name> --folder <folder>
ncl wirings create --messaging-group-id <mg-id> --agent-group-id <new-ag-id>

# Change the level of an existing wiring
ncl wirings update --id <wiring-id> --session-mode agent-shared
```

`ncl wirings create` also accepts `--engage-mode`, `--engage-pattern`, `--sender-scope` and `--ignored-message-policy` (see `ncl wirings help`). It inserts only the wiring row; if the agent must send to a chat other than the one a session started from (common with `agent-shared`), add a destination too: `ncl destinations add --agent-group-id <ag-id> --local-name <name> --target-type channel --target-id <mg-id>`.

Engage modes: `pattern` matches a regex against every message, `mention` engages only when the adapter flags the message as a mention (adapters set this for @mentions and DMs), and `mention-sticky` engages on a mention or, in group chats only (`is_group != 0`), when an active session already exists for that agent + chat + thread. "Sticky" therefore means session existence, and it never sticks in DMs. With `--ignored-message-policy accumulate`, messages that do not engage the agent are stored in its session as silent context without waking it. Messages refused by the access or sender-scope gate are never accumulated.

---

## How to Decide

The key question: **Are you okay with any and every piece of information from one channel being available in the other?**

- **No** → Separate agent groups (level 3)
- **Yes, and the channels should see each other's messages** → Shared session (level 1)
- **Yes, but the conversations should be independent** → Same agent, separate sessions (level 2)

### Rules of Thumb

| Scenario | Recommended Level |
|----------|------------------|
| Just you, multiple platforms (Telegram + Discord + Slack) | Same agent, separate sessions |
| Just you, multiple groups on one platform (3 Telegram chats) | Same agent, separate sessions |
| Webhook channel + chat channel (GitHub + Slack) | Shared session |
| Channel with friend A and channel with friend B | Separate agent groups |
| Personal channel and work channel | Separate agent groups |
| Team channel with different access levels | Separate agent groups |

### When in Doubt

If the participants are the same across channels → same agent group is usually fine.

If different people are involved → separate agent groups. Information will cross-pollinate through agent memory if you don't.

## Several Agents in One Chat

When a messaging group has several wirings, the router evaluates every wiring independently (fan-out, not first-match). Each engaging agent gets its own session, its own `messages_in` row and its own wake. The access and sender-scope gates refuse per agent.

`priority` only sets iteration order (`priority DESC`), meaning which agent is woken first. It is not exclusive. `ncl wirings` cannot set it; it defaults to 0.

## Entity Model

```
agent_groups (workspace, memory, CLAUDE.md, personality)
    ↕ many-to-many
messaging_groups (a specific channel/chat/group on a platform)
    via
messaging_group_agents (session_mode, engage_mode, engage_pattern, sender_scope, priority)
```

- **Shared session:** multiple messaging_groups → same agent_group, `session_mode = 'agent-shared'`
- **Same agent, separate sessions:** multiple messaging_groups → same agent_group, `session_mode = 'shared'`
- **Separate agents:** each messaging_group → different agent_group
