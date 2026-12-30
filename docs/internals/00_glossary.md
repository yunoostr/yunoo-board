# Glossary

Shared vocabulary across Yunoo. Architecture and lifecycle constraints belong in the
[architecture](./01_architecture.md).

## Workspace and conversation

| Term           | Meaning                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------- |
| Environment    | One running server and the machine, credentials, workspace access, and state it owns.             |
| Client         | A web, desktop, or mobile UI connected to an environment. The desktop app can also host a server. |
| Project        | An environment-local workspace record rooted at a directory.                                      |
| Workspace root | The project's base filesystem directory on the environment.                                       |
| Worktree       | A separate Git checkout a thread can use instead of the project's main checkout.                  |
| Thread         | The durable conversation and work history for a project. Survives provider process exits.         |
| Turn           | One user-to-agent cycle (a run). Provider work can end before checkpoint and diff work settles.   |
| Space          | An owner's grouping of bots, one per bot. See [spaces](#spaces).                                  |
| Yunoo home     | The base data directory. Runtime state normally lives under its `userdata` directory.             |

## Orchestration

| Term                    | Meaning                                                                                                   |
| ----------------------- | --------------------------------------------------------------------------------------------------------- |
| Command                 | A request to change domain state. Accepting it means intent committed, not that side effects finished.    |
| Event                   | A persisted fact produced by a command.                                                                   |
| Orchestrator            | The service that serializes commands and decides their events from current state, without I/O.            |
| Projection / read model | A persisted view of current state, committed in the same transaction as the events that change it.        |
| Command receipt         | A durable record of a command's result, used to make retries idempotent.                                  |
| Outbox effect           | Side-effect intent committed with the events, such as starting a provider turn or capturing a checkpoint. |
| Effect worker           | The worker that runs outbox effects after commit and feeds their results back as commands.                |

## Providers and checkpoints

| Term              | Meaning                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------ |
| Provider          | The agent runtime Yunoo controls, such as Codex or Claude Code.                                              |
| Driver            | The integration for a provider kind.                                                                         |
| Provider instance | One configured provider, with its own settings and lifecycle. Multiple instances can use the same driver.    |
| Adapter           | The boundary translating a provider's native protocol into Yunoo operations and events.                      |
| Session           | The provider runtime attached to a thread. A session can be stopped and resumed without deleting the thread. |
| Runtime mode      | The thread's permission policy. See [permission modes](../user/permission-modes.md).                         |
| Interaction mode  | How the agent approaches the task, such as planning. Separate from permission policy.                        |
| Checkpoint        | A saved workspace state used for diffs and restore, stored as a hidden Git ref.                              |

## Spaces

The spaces of a server and which bot is in which are in its database
([`Spaces.ts`](../../apps/server/src/bots/Spaces.ts)), not in the bots' folders, which their agents
write. Changing them takes `settings:write`; no MCP tool does it.

- One space is the default, made by the migration. It can't be deleted, and has the server's name
  until it is given one. A bot with no row, or whose space is gone, is in it.
- The rest is worked out from there by
  [`spaces.ts`](../../packages/client-runtime/src/state/spaces.ts): a thread and its inbox items are
  in the space of its bot, else in its own `spaceId`, else in that of the bot it was opened from; an
  automation is in every space of the bots it wakes, else in the one it was made in.
- A bot writes only to bots of its space
  ([`spaceMates.ts`](../../apps/server/src/bots/spaceMates.ts)), checked as each message leaves:
  mail in `BotMail`, every tool that writes to a thread in `McpToolAccess.writesThreads`, and a
  prompt a bot wrote in `taskLaunch`, which pauses the task and tells the owner. A refusal names no
  bot of another space. After a move, only the first reply to an earlier question or handoff still
  goes. The owner writes to every bot.
- Deleting a space rewrites none of what named it. Deleting a bot keeps its row, which tells where
  its threads are; `Spaces.createBot` clears it when a new bot takes the id.
- The image of a space is a file of the server's `space-images` folder, named by its content and
  noted on the space, so a device keeps it by that name and shows it offline. The app sends the
  square its frame shows; the server checks the bytes and removes the files no space names.
- Which space is open is each device's own choice.
  [`openSpace.ts`](../../packages/client-runtime/src/state/openSpace.ts) lists the spaces of every
  server and has the one filter of the pages, `isInOpenSpace`.
- A space can be on several servers, under one id. Each keeps its own row and only its own bots, and
  servers never talk to each other: the connected app joins the parts, and copies the latest name,
  color, icon, image or deletion to the servers that missed it, also when one comes back
  ([`sharedSpaces.ts`](../../packages/client-runtime/src/state/sharedSpaces.ts)). `updatedAt` is the
  version and the last change wins whole. A server writes one later than every version the app
  knows, so a clock far ahead does not win forever. The image has a version of its own,
  `imageUpdatedAt`: a server that has none was never told of one, which takes it from no other;
  one taken away has a version and no image. `deleted_spaces` keeps when a space was deleted.
- A client without the `spaces` capability on its server shows one space, under the server's name.
  An app older than spaces shows every bot, and the server keeps each group's space when it saves
  the order.
