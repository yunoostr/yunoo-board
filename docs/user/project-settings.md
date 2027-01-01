# Settings and project overrides

Yunoo separates **device preferences** (saved locally per browser/device, like Appearance and Confirmations) from **server settings** (stored on each environment, like Threads, Worktrees, and Source control).

## Scope and inheritance

Use the **"Applying settings for …"** selector at the top of Settings to choose which **environment(s)** and **project** you are editing:

- **All environments**: Bulk-edits every currently connected environment (offline environments keep their values). Controls show **Mixed** where environments disagree.
- **Project scope**: Creates a project override for that setting without changing environment defaults. Settings that cannot be overridden appear read-only.
- **Inheritance order**: `Project override` → `Environment setting` → `yunoo.json` in the repo → `Built-in default`. Leave a setting on **Inherit** to defer to the next tier.
- Click the **layers icon** beside a server setting to inspect its inheritance chain, jump to overriding projects, or **Reset all** back to the environment default.
- **Per-project providers**: With a project selected in **Settings → Providers**, toggling a provider enables or disables it for that project only (in either direction). Running turns finish; no new turns start on a disabled provider.

## Pin and archive projects

- **Pin**: Pinned projects sort first in project pickers and the command palette (`mod+shift+p` on a highlighted row, or **Settings → Projects**).
- **Archive**: Archive finished projects in **Settings → Projects**. Archived projects leave pickers while keeping their threads, settings, and files; unarchive anytime from Settings.
- Pinning or archiving a project that exists on multiple machines requires all of those machines to be connected.

## Project icons and multi-repo projects

- **Icons**: In **Settings → Projects**, set an icon, emoji, monogram, or image (applies across checkouts). Without one, Yunoo generates a two-character monogram (or single CJK character) from the project name.
- **Multiple repositories**: See [Projects with several repositories](./multi-repo-projects.md).

## Worktree settings

Configure worktrees in **Settings → Worktrees** (environment default or project override):

- **Projects inside another repository**: A project folder that sits inside a repository without being committed to it can't start a worktree; Yunoo names that repository's root instead of checking out the whole parent tree. Add the repository root as the project, or run `git init` in the folder and create an initial commit.

- **Branch naming**: Choose a static prefix (default `yunoo/`), model-selected semantic prefix (`feat/`, `fix/`), or custom instructions. Falls back to the temporary branch name if generation fails or collides.
- **Submodules** (under Advanced): Defaults to recursive checkout; set to **Top level only** or **Skip** (or `"worktreeSubmodules"` in `yunoo.json`) for repos with heavy nested submodules.
- **Sparse checkout**: Set `"worktreeSparsePatternsPath"` in `yunoo.json` to a repo-relative file of Git sparse-checkout patterns (non-cone syntax; requires Git 2.35+; enables `extensions.worktreeConfig`). Set Submodules to **Skip** if you don't want submodules initialized under excluded paths.
- **Worktree location** (per machine): Set an absolute path (e.g. `D:\worktrees` or `~/worktrees`) to store new worktrees elsewhere. Existing worktrees stay where they are; cleanup covers both folders.
- **Fast worktree checkout (macOS beta)**: Enable **Settings → Labs → Fast worktree checkout** (Git 2.42+) to clone new worktrees via APFS copy-on-write from a local cache. Falls back to normal checkout for cross-drive paths, sparse checkouts, or Git LFS/filter repos.

### Storage cleanup

Enable automatic cleanup in **Settings → Worktrees → Cleanup** (runs on startup, on change, and hourly). On a new installation, **Delete merged working copies** is on from the start; the other rules are off, and an update never changes your settings. A working copy is the worktree a thread works in. Projects can set **Automatic cleanup of working copies** to **Inherit**, **Off**, or **Custom**.

- **Disk space**: At the top of the page, Yunoo shows for each machine how much space working copies take, what the last cleanup deleted, and **Kept**: the copies whose work is finished but that cleanup did not delete, each with the reason.
- **Offer**: From 10 working copies or 20 GB, if cleanup of merged pull requests is off and would free space, the sidebar offers to turn it on. **Later** hides the offer for a week on all your devices.
- **Triggers**: Inactive days, days after settlement (`0` = next cleanup), merged PRs (including GitHub squash/rebase merges into the default branch), or settled/archived threads with no commits beyond the default branch. A merged pull request also counts when the host added commits to it before the merge, as GitHub's **Update branch** does.
- **Tasks from a bot's message**: A review or a trial that one bot asked of another often has no pull request of its own. Once its thread is settled or archived, the next cleanup deletes its working copy, without waiting for the days after settlement, as long as one of **Delete merged working copies**, **Delete settled working copies** or **Delete unchanged working copies** is on. The copy must have no commit made in it, no changed or untracked file, and sit on a commit a remote already has. Threads you open yourself follow the other rules only.
- **Safety**: Active sessions and shared worktrees are never removed. Neither is a worktree whose commit, or one it was on earlier and no branch holds, is not on a remote, on the default branch or in a merged pull request, one with a rebase, merge or bisect in progress, or one Yunoo cannot check. **Keep working copies with local changes** defaults to **Uncommitted changes** (protects tracked edits and untracked files; removes ignored files like `.env`/build output). Choose **Any local files** to also protect ignored files except `node_modules`. A machine that runs an older version can still show **Edited tracked files**, which deletes untracked files: update it, or choose another option.
- **Interrupted removal**: If Yunoo stops while it deletes a worktree, the next cleanup finishes the job. It keeps the worktree if anything else changed there since.
- **Delete with deleted threads**: Enable **Delete working copies with their threads** to automatically clean up safe worktrees once their last thread is deleted.
- **When you delete a thread**: The question says what becomes of the thread's working copy. With **Delete working copies with their threads** on, a copy with nothing to lose goes too. With it off, the copy stays unless you choose to delete it too, for this deletion only. A copy that holds unsent work or that another thread uses stays either way, and the question says why. When Yunoo could not finish checking a copy, the question says that it may be deleted if the setting is on, and that it stays if it is off. For several threads, one question gives the totals. Yunoo checks each copy again just before it deletes it. Archiving a thread never deletes its working copy.
- **Scratch folders**: Inactive and settled rules also apply to [no-project scratch folders](./thread-sidebar.md#start-without-a-project) (skipped if an enabled scheduled task uses them). Because scratch files aren't in Git, a folder that holds anything other than `node_modules` is kept.
- **Manual run**: Click **Delete now** to run rules immediately and inspect what was removed, kept, or orphaned (untracked folders are listed but never auto-deleted).
- **Captures and logs**: Browser captures and rotated logs have separate machine-wide retention periods.

## Keep the default branch current

Enable **Settings → Source control & issues → Automatically pull** to fast-forward clean default-branch checkouts from their configured upstream. Skips checkouts with local changes, untracked files, local commits, other branches, or no upstream.

## Scheduled tasks and webhooks

Create and manage scheduled tasks in **Settings → Scheduled tasks**.

Each scheduled task is an automation with one step, its prompt. It is in the **Automations** page too, where you can add steps to it. Tasks run even on a machine where [automations are stopped](./automations.md#automations-are-stopped).

- **Schedules**: Recurring fixed-time schedules use the target environment's time zone. **Once** uses your local time zone (runs on reconnect if offline).
- **Destination**: Choose **New thread each run**, **One thread, continuing the conversation**, or **One thread, fresh session each run**. Deleting a target thread deletes tasks bound to it; archiving a target thread causes runs to fail (settle it instead).
- **Bot**: Pick a bot to make the task one of that bot's [automations](./bots.md#automations), or **None** for a regular task. Each run then starts as a task of that bot, with its instructions, memory, skills, model and effort, and the bot's permissions capped at the task's. The list shows the bots of the task's environment; picking one doesn't change the project. Opened from a bot's page, the editor starts with that bot chosen and the bot's first project selected. The task is deleted with the bot, and paused if its run finds the bot gone. A task you save keeps its bot when you leave the field alone. The 15-minute minimum and the 20 active automations apply only to what a bot creates itself; here an interval can go down to 1 minute.
- **Controls**: Edit, pause, resume, run now (except webhook tasks), or delete from the list.

### Webhook automations

Choose **On webhook** as a task's schedule to trigger runs from external services (e.g., GitHub PR or CI events). The URL uses the address you reach the environment at, so an external service must be able to reach that address too (see [Remote access](./remote-access.md)); click **Rotate** to invalidate and replace the URL.

- **Prompt placeholders**: Insert `{{body.path}}`, `{{headers.name}}`, `{{query.name}}`, `{{body}}`, or `{{request}}`. Missing values render empty.
- **Untrusted input protection**: Placeholder values are wrapped in `<webhook-data-…>` tags, and `$`/`@`/leading `/` tokens are neutralized so untrusted payloads can't invoke skills or commands.
- **Signatures**: Enable **Require signature** to verify HMAC signatures (for GitHub, keep `x-hub-signature-256`, hex, and `sha256=` prefix with the same secret and `application/json`). A new secret needs at least 16 characters, not counting `whsec_`; one saved before keeps working.
- **Old requests**: Set **Skip requests older than** to skip a request its service sent more than that many minutes ago, give or take a minute for the clocks. It answers `202` and is listed as **Too old**. The time comes from the request: `webhookTimestamp` in the body (Linear), in milliseconds or seconds, or the `webhook-timestamp`, `svix-timestamp`, `x-slack-request-timestamp` or `stripe-signature` header. A request that gives no time, such as GitHub's, always runs.
- **Filters**: Add conditions (using paths without braces, e.g. `headers.x-github-event` equals `pull_request`, or `body.action` is one of `opened, reopened`). All filters must match; non-matching requests are logged as **Filtered**.
- **Deduplication & coalescing**: Set a **Duplicate request key** (e.g. `{{headers.delivery-id}}`; ignores repeats for 7 days) or a **Coalesce key** with a window of 10 to 3600 seconds (default 120s; runs once with the latest payload when the window closes). Coalesced updates are rate-limited to 60/min (`HTTP 429`).
- **Limits**: A body holds at most 1 MiB and has to arrive within 30 seconds. An address takes about 64 MiB a minute, and past that answers `429` without touching the others. A task answers `429` past 60 requests a minute whose filled-in prompt is too long.
- **Offline delivery**: Requests sent while the environment is offline fail; the sending service has to retry them.
- **Debugging**: Open **Deliveries** from a task's menu to inspect recent payloads and rendered prompts.
