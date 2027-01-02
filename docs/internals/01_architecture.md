# Architecture

Yunoo keeps execution in the environment that owns the workspace. Web, desktop, and mobile
clients control it over authenticated RPC. A remote client must never substitute its own filesystem,
provider credentials, or machine state for the environment's. The desktop app bundles a server,
but its renderer follows the same boundary.

## Ownership boundaries

- **Server (`apps/server`).** Owns provider processes, terminals, Git, checkpoints, durable state,
  and project files.
- **Client runtime (`packages/client-runtime`).** Owns shared connection management and domain
  state across web, desktop, and mobile so reconnect and multi-environment behavior do not diverge.
  Clients supply platform services and UI. See [connection runtime](./09_connection-runtime.md) and
  [remote environments](./05_remote.md).
- **Contracts (`packages/contracts`).** The typed wire boundary between independently versioned
  clients and servers. Subscriptions send only the state a client needs. Authentication of a socket
  does not authorize every method on it; see [environment auth](./04_environment-auth.md).
- **Providers (`packages/provider-*`).** Provider-specific protocols and quirks stay behind an
  adapter. Orchestration and clients read capabilities, never provider names. See
  [providers](./03_providers.md).

## Settings ownership

Client preferences live in the current client; environment defaults and project overrides live on
their owning server. An unavailable settings target must never fall back to another environment.
**All environments** is an explicit bulk edit of currently connected servers, not a durable global
default or sync promise.

## Durable intent and side effects

Orchestration state is decided as events, and persisted projections are the source of truth once
applied. The [orchestrator](../../apps/server/src/orchestration-v2/Orchestrator.ts) serializes
commands and decides events without doing I/O.
[EventSink](../../apps/server/src/orchestration-v2/EventSink.ts) commits events, persisted
projections, command receipts, and outbox effects in one database transaction, then notifies
subscribers.

The [effect worker](../../apps/server/src/orchestration-v2/EffectWorker.ts) runs side effects after
commit and feeds results back as commands. A command acknowledgement therefore means intent
committed, not that provider, checkpoint, or follow-up work finished. Never put external I/O in
command decisions or the database transaction. Effects tied to a lost provider process are retired
on recovery rather than replayed.

A restart sends again a prompt that no person is there to send again: one from an agent, a schedule or
a bot's mail whose provider turn was never recorded. The attempt's `sendStartedAt`, committed just
before the provider can get the prompt, marks the ones it may already have. Those are sent with a note
to check what is already done, since neither dropping nor silently repeating them is safe.

The event log retains only a bounded replay window, so projections cannot be rebuilt from scratch
from the log. Retained events must remain decodable across upgrades: schema changes affect stored
history at startup, not just live RPC traffic.

## Threads that wait for their turn

A bot's `create_threads` call commits each thread with its prompt and no run: the thread's `queue`
holds the prompt, the threads it waits for and why it still waits.
[ThreadQueue](../../apps/server/src/orchestration-v2/ThreadQueue.ts) starts it once those threads
are finished and its bot has a place free, in the order the threads were created.

- `threadOutcome` in [threadQueue](../../packages/shared/src/threadQueue.ts) is the only rule for
  "finished": its pull requests are merged or, without one, the thread is settled or archived.
  Nothing else may decide it, clients included.
- The queue decides from stored state on every pass, never from the event that woke it, so a missed
  event or a restart only delays a start.
- One command removes `queue` and creates the run, so a thread starts once or not at all. The run
  keeps `queueStart` until its workspace is ready: recovery leaves such a run alone and the queue
  prepares it again, at most three times.
- A thread whose turn a restart cut keeps its place while its continuation is unsettled in the effect
  outbox. One given up writes no event, so the queue waits for it to settle.
- One call can link the threads it creates. Everything it can be refused for is checked first, then
  each thread is committed after those it waits for, so a failure on the way never leaves a thread
  waiting for one that does not exist. The same call again replays the committed ones.
- Stopping a waiting thread takes it out of the queue (`hold.type` is `removed`) and keeps its prompt.
- A thread that a queued one waits for never settles automatically, since that would start the
  waiting one after a failure or an unfinished turn. Settled by hand, it counts as finished.

## Reactions and replies to a message

A reaction (`message.reaction.set`) names the wanted result, not a toggle, so a repeat or a second
device changes nothing. Its event holds only the change, and is the only thing that writes
`message.reactions`: a `message.updated` never does, because its writers hold older copies. It is not
activity: it moves no timestamp, starts no turn and has no effect to run. The agent reads new
reactions in a note at the start of its next prompted turn (`messageReactionNote.ts`). They are
marked with the attempt that told them once the provider accepted its prompt, so a crash in between
repeats the note and never loses it. When the provider drops that prompt, or a rewind erases its
turn, the state of the turn makes them new again: nothing has to undo the mark.

What a person writes in a thread that a bot's main chat started reaches that chat the same way
(`launchedThreadNote.ts`), but also with a message that joins a running turn. Nothing is stored when
it is written: `getUntoldThreadMessages` reads those threads when the chat gets a message, and that
message then keeps the ids it told in `toldOfThreads`. A message the provider refused has no mark,
so what it carried goes with the next one that is accepted. The first message of a chat also keeps
`from`, before it is sent: what was written up to then is never told, and that date never moves.

A reply is a `response` record in the message's context: the id of the quoted message and its
opening. The agent gets the opening as reference and reads the rest itself. The quoted message can
go away later, so a client must show the opening without it.

## Turn completion and checkpoints

A provider turn ending and follow-up work settling (checkpoints, diffs, PR sync) are separate
milestones. Late finalization must not keep the client showing provider work as active or extend
recorded provider duration.

A run is `completed` when its provider turn ends; the turn-end checkpoint is captured afterwards as
an outbox effect on the thread's effect lane. Until that capture commits, readers treat the missing
checkpoint as pending, and command decisions still see the run as `waiting`, so steers, queued
turns, rollback and restore line up behind the capture.

Checkpoints use hidden Git refs so workspace snapshots never add commits to the user's branch.
Reverting a checkpoint must coordinate workspace state with the provider conversation: if the
provider cannot roll back its conversation, reject the revert before touching the filesystem.

Thread settlement is server-owned. Clients render persisted settlement state rather than deriving it
from local clocks or PR caches.

[SettledThreadDeletion](../../apps/server/src/orchestration-v2/SettledThreadDeletion.ts) deletes
threads settled for longer than `settledThreadDeleteAfterDays`. Any doubt or failed check keeps the
thread.

- The count a client confirms and the hourly pass share one check, so they agree on every rule.
- The pass repeats the check under the thread's deletion locks (`deleteThreadIf`): a thread reopened,
  changed or given work since the first check stays.
- The delay runs from `settleRecordedAt`, when the thread was settled. `settledAt` can be older:
  automatic settlement dates it from the last activity. Creation or activity after that counts too.
- Only time the server saw go by counts. Each pass compares the wall clock with the monotonic one
  since the last pass, and notes a jump in `settled-thread-deletion.json` in the state directory,
  also while no delay is set. A thread's age leaves out the jumps noted after its date. After a
  restart, the time since the last pass is a jump if it is over 2 hours.
- Unsent work goes through the same `unsentWorkInspector` as worktree cleanup.
- A client asks for confirmation whenever a delay starts to apply, also when a project drops its own
  value and follows its machine again.

## Worktree cleanup

[StorageCleanup](../../apps/server/src/storageCleanup.ts) never deletes work that exists only on this
machine. Every rule goes through `unsentWorkReason`, and any doubt keeps the worktree.

- Every commit the worktree was ever on, read from its own HEAD log, must be on a branch, a tag or a
  remote, landed, in a merged pull request, or in the log of a branch that still exists. How the
  worktree left it does not matter. The only exceptions are a commit replaced by an amend, or by a
  fixup or squash of a rebase, on the line that replaces it.
- A log that is missing, unreadable or has a hole keeps the worktree. So does more than strictly
  needed: a rebase or a reworded commit on no branch, an aborted rebase, a deleted branch. Commits
  Git already expired from the log are not seen: a branch's log protects a commit for 30 days by
  default (Git's own setting), not forever.
- A removal stopped partway is finished only when nothing but deletions changed since. A file someone
  deletes by hand in a half-deleted worktree looks like one of those.
- Some worktrees stay out of caution: a pull request head this repository never fetched, a
  half-deleted submodule, or a disk that does not record when folders were created.
- `workingCopiesOf` runs the same checks before a deletion, for the question that deletes threads. Its
  answer deletes nothing. The copies the person chose go through `deleteWorkingCopiesOf`, which only
  takes deleted threads, notes them in `storage-cleanup-requests.json` and asks for a cleanup: for
  these threads alone it runs as if `worktreeOnDelete` were on. Clients never remove a worktree
  themselves.

A new server turns cleanup of merged pull requests on
([serverSettings](../../apps/server/src/serverSettings.ts)). A server with any earlier database,
settings file or environment id counts as existing, and its settings do not change. That is
settled before the first start creates anything, and written before a startup step can save a setting.

[WorktreeUsage](../../apps/server/src/worktreeUsage.ts) measures the space worktrees take, and only
while a client is subscribed. The space it says can be freed comes from a preview, which runs the
cleanup loop itself without deleting or writing anything, so it goes through the same checks. The
figure is approximate; reading the disk without a pause is not allowed.

- Measuring and previewing share one limit: one worktree at a time, at most 30 seconds in any minute.
- A preview keeps what it found for each worktree and goes on from there when the limit, or a cleanup
  with a rule to apply, stops it. A cleanup without one lets it run.
- It walks no folder: the size, and whether the folder holds another repository, come from measuring.
  It asks the host about a pull request once a day for the same branch and commit. A real cleanup asks
  every time.
- A change to any cleanup rule, of the server or of a project, drops the figure at once.

## Desktop process isolation

Native modules never load on the Electron main process startup path. Native capabilities that can
crash or stall (such as accessibility or window-capture helpers) run in isolated child processes or
workers with deadlines, never as top-level imports in main.

See the [glossary](./00_glossary.md) for shared terms and the
[development runbook](../operations/00_development.md) for setup and checks.
