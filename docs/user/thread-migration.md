# Threads from older yunoo versions

On your first V2 launch, yunoo automatically copies your V1 database (`state.sqlite`) to `statev2.sqlite` in the same data directory and migrates it. V1 and V2 stay independent afterward (changes in one do not sync to the other), while settings, attachments, and workspace files remain shared.

## What migrates

- **Included**: Thread metadata (title, project, provider/model, modes, branch/worktree, archive/settle/snooze/pin state, linked PR), user/assistant messages, timestamps, and supported attachments. On desktop, first launch also copies V1 stashed prompts, drafts, layout, and theme (browser cookies/caches do not carry over).
- **Not included**: Live provider sessions, old run records, checkpoints/diffs, tool activity, approvals, and proposed plan history.

## Continuing a migrated thread

Sending your first message starts a fresh provider session using the [portable handoff budget](./portable-handoffs.md). Omitted text remains saved in the thread and readable by the agent, though for long or critical threads it's worth restating key constraints - or starting a fresh thread with a short summary.

## Data from `~/.t3`

yunoo keeps its data in `~/.yunoo`. If you used T3 Code, the app yunoo started from, the first launch copies `~/.t3` there and leaves `~/.t3` as it was, with a `MIGRATED_TO_YUNOO` file in it. Your threads, projects and settings come along.

- **Worktrees** created before the move stay in `~/.t3/worktrees`, because Git links them to their repository by path. Their threads keep working; new worktrees go to `~/.yunoo/worktrees`. Delete `~/.t3` only once you no longer need them.
- **If `~/.yunoo` already holds data**, nothing is copied. If it holds anything besides the folders the installer creates (`bin`, `runtime` and similar), yunoo does not mix the two: it says which entries are in the way and keeps using `~/.t3` until you move them.
- **If the old app is still running** on `~/.t3`, including its background service, nothing is copied until you quit it.
- **If the copy fails** (full disk, permissions), yunoo says why and keeps using `~/.t3` for that run. It tries again on the next launch.
- **A background service installed by the old app** has `~/.t3` written into its definition and keeps using it. Run `yunoo service uninstall`, then `yunoo service install` to move it to `~/.yunoo`.

## Keeping a recovery copy

yunoo does not have a whole-thread export command. Before a major server update, stop the server and back up your `userdata` directory (`~/.yunoo/userdata` by default, or `<base-dir>/userdata`).

If a migrated transcript is missing, inspect your backup read-only without pointing a server at it:

```sh
sqlite3 -readonly /path/to/recovery-copy/state.sqlite
```

```sql
-- List legacy threads
.headers on
.mode tabs
SELECT thread_id, title, updated_at
FROM projection_threads
ORDER BY updated_at DESC;

-- Print one transcript
SELECT role, text, created_at
FROM projection_thread_messages
WHERE thread_id = '<thread-id>'
  AND role IN ('user', 'assistant')
ORDER BY created_at, message_id;
```
