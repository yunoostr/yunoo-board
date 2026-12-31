# Working with threads

Use a separate thread for each task. Choose **New worktree** when a task needs its own Git branch and working directory; threads sharing a checkout share its branch, so Yunoo blocks branch switches while one is running.

## Start a thread

- **New thread** opens a draft in the last project you used; the button under the message field changes the project. `Shift`-click to start in the project of the open thread. To reuse an existing worktree, choose **New thread in this worktree** from the branch toolbar.
- **Defaults**: New threads inherit your last model and mode unless the project sets its own model default.

### Start without a project

Threads don't require a project. Pick **No project** (or press `mod+alt+n`) to start a scratch thread in `~/.yunoo/scratch/<date>-<slug>-<id>`.

- Deleting a scratch thread leaves its folder on disk when the folder holds files.
- Git branch, worktree, and diff controls are hidden (and scratch threads are unavailable if your Yunoo data directory itself is inside a Git repo).
- Choose **Turn into project** from the thread menu to promote the folder into a real project in place, then **Initialize Git** if needed.

### Start in the background and multi-model runs

- **Background start**: Press `Cmd+Enter` (macOS) or `Ctrl+Enter` (Windows/Linux) in a new thread to submit it and immediately open another draft with the same workspace mode and base branch.
- **Send and go to next**: Press the same shortcut in an existing idle thread to send and open the next thread in the list. After the last thread, it opens a new thread. If your send shortcut already requires `Cmd/Ctrl+Enter`, add `Shift`.
- **Same prompt, multiple models** (Git projects): `Shift`-click models in a new thread's model picker to select several. Sending starts a separate thread and worktree for each model.

## Move a thread on the same machine

Choose **Move to project…** from an idle thread's menu or the command palette. The thread keeps its conversation and link. The next message runs in the destination project folder. Files stay in the folder where you left them.

If a turn fails because its workspace folder is missing, Yunoo pauses sending and shows recovery options at the end of the conversation. If you restore the folder yourself, use **Check again** to re-enable sending.

- **Change project folder** opens the folder picker on the thread's machine. Threads that use the project folder pick up the new path. For a thread in a missing worktree, **Choose folder** changes that thread's workspace.
- **Continue without project** moves only this thread to an empty folder managed by Yunoo. Use **Move to project…** when you want to attach it to a project again.

## Sidebar layout and organization

The column of icons at the far left opens, from top to bottom, your chats, the [Inbox](./inbox.md) with its count, [Issues](./issues.md), Atelier and [Automations](./automations.md). **More** (**…**) holds Pull requests, The team and Usage, and **Choose the column's icons**. Settings is at the bottom.

The sidebar beside it shows one of two lists. Choose it in **Settings → Appearance**, under **What the sidebar shows**:

- **Bots**: one row per [bot](./bots.md). Click a bot to see its threads as tabs above the conversation. **⌄** at the end of the tabs (**Other threads**) lists the threads that have no tab, and **See settled threads** those you are done with. Pinned threads stay above the bots, and **Threads without a bot** folds the others at the bottom.
- **Threads**: every thread, under its project. **Settled and snoozed threads**, at the bottom, shows those you put aside.

- **Resize or hide**: Drag the sidebar's right edge past its minimum width to hide it; hover the left window edge and click or drag the handle to bring it back.
- **Drop files onto a thread**: Drag files from your computer onto any thread row to open it and attach them to its composer.
- **Pin and reorder**: Pin a thread from its menu. In **Threads without a bot**, drag threads between **Pinned**, **Active**, and **Settled** (or drag out of **Snoozed** to wake). Custom order syncs across your devices (requires an up-to-date server).
- **Undo**: Unpinning, settling, snoozing, archiving, or discarding a draft shows a 5-second **Undo** toast (`mod+z`).
- **Titles**: Choose **Regenerate title** from a thread's menu, or customize title style in **Settings → Threads → Text generation → Thread title instructions** (global or per-project).

### The dot before a title

On the web and desktop, each thread has one dot for its state, on its row and on its tab. Hover the row or the tab for the name. The mobile app shows the same dot in a bot's threads and in **Threads without a bot**; VoiceOver and TalkBack say its name before the title.

| Dot                  | State                   | Meaning                                                                          |
| -------------------- | ----------------------- | -------------------------------------------------------------------------------- |
| Question mark        | Waiting for your answer | A question, an approval or a plan waits for you.                                 |
| Cross                | Failed                  | The last run failed or hit a usage limit, or the thread could not start.         |
| Half circle          | Working                 | The agent works, or waits for work it left running.                              |
| Dashed circle        | Queued                  | The thread starts by itself at its turn.                                         |
| Check                | Done                    | Its pull request is merged or, when it has none, the thread is settled.          |
| Three-quarter circle | In review               | A pull request is open, not a draft, and the agent does not work.                |
| Dash                 | Stopped                 | The last run was stopped, or the thread was taken out of the queue.              |
| Empty circle         | Replied                 | The agent answered and nothing else is true. A thread that never ran has it too. |

When several are true, the first in this list shows. A pale dot is the last known state of a thread whose machine is out of reach. An unread thread has a bolder title, or a blue mark in the mobile app.

### A thread in the queue

Open a queued thread to see the message it will start with. Above the composer, one sentence says why it waits, **Waits for** lists the threads it starts after, and **Next** lists those that start after it. Click or tap one to open it.

- **Start now** starts it without waiting.
- **Change** chooses the threads it starts after. Yunoo refuses a choice that would make threads wait for each other.
- **Answer** or **See the failure** opens the thread that holds it back.
- A thread out of the queue does not start by itself. **Start now** starts it, and **Put back in the queue** makes it wait for its turn again.

You cannot write in the thread until it starts. In the mobile app, a draft you already typed there is kept.

### Working section (beta)

This section is in **Threads without a bot**. Enabled by default (**Settings → General → Working section**, per device). Unpinned threads that are actively running - or waiting on subagents, watched PRs, or monitors - collapse into a **Working** section below Active, and return to the top of Active when they finish, fail, or need input. Threads in a group stay with their group in Active or Pinned.

Drag a thread in **Active** to change its position. When a thread returns from **Working**, it goes to the top of **Active**. The other threads keep their order.

### Thread groups

A group keeps threads with a shared goal together in the sidebar. Its threads can be in different projects and on different machines.

- **Add threads**: Open **Add to group** in a thread's menu and pick a group, or choose **New group…** to name one. Select several threads first to add them together. **Remove from group** takes a thread out.
- **Start a thread in a group**: Choose **New thread in group** in the group's **⋯** menu. It opens a draft that joins the group when you send it. When the group's threads are in more than one project or on more than one machine, pick where the thread starts. The draft is separate from the project's normal new-thread draft.
- **Drag**: In **Threads without a bot**, drop a thread on a group's heading or between its threads to add it. Drag a thread out of the group to remove it. Drag the heading to move the whole group.
- **Threads an agent starts**: A thread that an agent starts joins no group by itself, also when the agent's own thread is in one. A fork joins the group of the thread you forked, and a thread with no group joins a new group with its first fork. Side chats do not join groups. A thread you take out of a group stays out.
- **Ask an agent**: Agents can read each thread's group and add or remove threads, on this machine and on linked machines. Ask one to organize your threads, or schedule a task that keeps them organized.
- **What each row shows**: Only the details that differ between the group's threads: machine, model, pull request, or project. Details that all threads share are left out.
- **Act on the group**: Right-click the group's heading or open its **⋯** menu. It renames or ungroups the group's threads. Pin, settle, reopen, snooze, and wake act on the threads under that heading. **Unpin group** in **Pinned** unpins every pinned thread in the group, also threads in other projects and snoozed threads. Snoozed threads stay snoozed. A group with threads in more than one section has a heading in each. Each thread still has its own menu and hover controls. **Settled** lists a large group one page at a time: a count such as **10+** means more of the group's settled threads are below **Show more**.
- **With a bot**: **Other threads** (**⌄**, after the bot's tabs) lists the bot's threads in a group under the group's name. Right-click the name, or open its **⋯** menu, for a new thread, to settle or reopen all, and to rename or ungroup.
- **In the mobile app**: A bot's threads, on their page and in their sheet, list the bot's groups under their names, below its threads in no group. Tap the name to fold or open a group; this phone remembers it. Touch and hold the name to rename or ungroup, or a thread to add it to a group, move it, or remove it. Ungrouping keeps every thread, and those at work go on. With no connection to the machine, the app says the change did not go through and does not send it later. The other thread lists of the app do not show groups.
- **Order**: A group stays in place while its threads run, ask for input, or finish, also with the **Working** section on. The first thread in the group lists first, and new threads join below the others. Snoozed and settled threads stay in their sections.

Threads on a machine with an older server cannot join a group until you update it. An organization's policy can keep groups off on a machine: its threads then list as normal threads, and keep their groups for when it is lifted. Rename and ungroup do not reach archived threads, or older settled threads this device has not loaded.

### Group threads by project (beta)

Enable **Settings → Labs → Boring sidebar (group by project)** (per device) to group the active threads of **Threads without a bot** into collapsible project folders. The **Threads** list always has them. Pinned threads stay above; Snoozed and Settled stay below. In this mode, the Working section and active thread reordering are disabled (dragging a thread onto the composer on web/desktop still works).

## Settle, snooze, and archive

| Action      | When to use          | Effect                                                                                                                                         |
| ----------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Settle**  | Task is done for now | Moves to **Settled**; stays searchable; any new message reactivates it. Closes idle terminals (and stops actions with `stopOnSettle: true`).   |
| **Snooze**  | Defer until later    | Hides until wake time (thread keeps working in the background). Wakes early on approvals, questions, errors, or new messages.                  |
| **Archive** | Out of the way       | Leaves sidebar and search; lives in **Settings → Archive**. Refuses new messages (including from agents and scheduled tasks) until unarchived. |

> Tip: If a scheduled task targets a thread, settle it instead of archiving - archiving causes scheduled runs to fail.

### Settlement rules and hooks

- **Automatic settlement**: By default, environments settle threads after 7 days of inactivity or when their linked PR merges/closes (even while your apps are closed). Active work, pending questions/approvals, waited-on background work, and a queued thread waiting for this one block auto-settlement. Configure rules in **Settings → Threads** (per environment or **All environments**), including **Keep threads with a PR**.
- **Delete settled threads after**: Off (**Never**) until you choose 1, 2, 3, 7 or 30 days in **Settings → Threads**, for one environment, all of them or one project. See [Automatic deletion](#automatic-deletion).
- **Per-thread override**: Open a thread's menu → **Auto-settle behavior → Never** to exempt a single thread.
- **Drag-to-settle**: Press and drag down/up from a thread's **Settle**, **Un-settle**, or **Wake** button to act on a contiguous range (`Esc` cancels).
- **Offline settle/snooze**: Queues locally (**Pending** / **Waiting to sync**) and syncs on reconnect; remote changes take precedence if the thread changed in the meantime.
- **Worktree cleanup on settle**: Enable **Run in the thread's worktree when the thread settles** on a project action (or `"runOnSettle": true` in `yunoo.json`), e.g. `cargo clean`, to reclaim disk space automatically in worktree threads.

### Automatic deletion

With **Delete settled threads after**, a machine deletes threads that have been settled for that long, also while your apps are closed. Before it saves a delay, Yunoo says how many threads go right away and asks you to confirm: deleted threads can't be recovered. A thread you reopen and settle again starts from zero.

The delay counts while Yunoo runs on the machine. Time with the machine off or Yunoo closed comes on top, if it lasts over 2 hours, and so does a jump ahead of its clock. Sleep comes on top on Linux, but not always on other systems.

It deletes a thread the way you do by hand, with its subagents and side chats, and leaves its worktree to your [Storage cleanup](./project-settings.md#storage-cleanup) rules. These threads are kept, and checked again later:

- Pinned threads, archived ones, and ones whose auto-settle behavior is **Never**.
- Threads at work, snoozed, or waiting for an answer, an approval or another thread, and threads another one waits for.
- Threads with an open pull request, or one Yunoo cannot check.
- Threads whose worktree holds uncommitted changes or commits that were never sent, or that Yunoo cannot check.
- Threads an automation, a scheduled task or a running workflow uses, and a bot's main chat.

A machine that runs an older version does not offer the setting.

### Snooze options

Customize presets in **Settings → Threads → Snooze options** (durations like `3 hours` or times like `9:00 PM tomorrow`), or pick **Snooze → Custom…** for an exact date/time or duration. **Snooze → Indefinitely** keeps a thread snoozed until you wake it (it still wakes early on approvals, questions, errors, or new messages). Choose **Wake thread** to bring a thread back early.

## Link a pull request

The server automatically links open PRs matching an unsettled thread's branch. Right-click any PR link in a thread and choose **Link to thread** or **Unlink from thread** to override it. Linked PRs participate in auto-settlement.

## Find and reference work

- **Command palette** (`Cmd/Ctrl+K`): Searches threads across connected environments by title, branch, PR, project, and message contents (use `"exact phrase"` for exact matches).
- **Copy reference**: Copies the linked PR URL if one exists, otherwise a thread link that pastes into any composer as a thread chip. Use **Copy → Thread** to force a thread link, or **Thread ID** for scripts and the `yunoo` CLI.

## Usage limits, subagents, and thread details

The **Details** tab of the right panel shows what the thread works on: its environment, branch, pull requests, changed files, steps, subagents and side chats.

- **Usage limits**: When a provider hits a rate/usage limit, press **Resume** in an empty composer after reset (or send a message). If the provider reports a reset time, choose **Resume at reset** or **Snooze until reset** - or enable defaults in **Settings → Threads** (**Resume after usage limits** / **Snooze until limits reset**).
- **Subagents**: Follow delegated work from the conversation card, **Lineage**, or the right panel's **Subagents** tab (which opens automatically when proactive panels are enabled, stays closed for the same subagents after dismissal until a new subagent starts, and can always be opened manually). Stopping a parent thread also stops its delegated subagents. Subagents started internally by the provider are read-only; message the parent thread instead.
- **Running dev servers**: **Details** lists local servers started by the thread's terminals or Claude agent with their ports. Click one to open it in the browser panel, or **Stop** to end it (macOS/Linux only).
- **Customize thread details**: Right-click in **Details** or open **Settings → Appearance → Thread details** to show/hide rows.

## Open a thread beside the one you are in

Subagents, side chats, and [threads on linked machines](./remote-access.md#read-a-linked-machines-threads) open as a tab in the right panel by default so your main thread stays visible.

- Hold `Cmd`/`Ctrl` while clicking (or middle-click) to open in the main view instead.
- Change the default in **Settings → Chat → Open subagents and side chats in**.
- From a right-panel tab, choose **Open in main view** to promote it.

## Pop a thread out into its own window (beta)

In the desktop app, enable **Settings → Labs → Thread pop-out windows**, then right-click a thread in the sidebar or its tab and choose **Pop out into window**. The chat opens in its own window, so you can keep it on another screen while you work in the main window.

- The main window shows **Bring back here** for that thread. Closing the pop-out, or **Return to main window** in the right-click menu, also brings it back.
- A pop-out has the chat and composer only. A diff, file, pull request, or preview opened from it returns the thread to the main window with that panel open. **Run in terminal** returns the thread to the main window but does not run the command: run it again there.
- Pop-outs close with the main window.

## Side chats

Ask a quick side question about a thread without polluting its history. A side chat starts with the parent thread's context, folder, model, and permissions while the parent keeps working.

- **Start**: Send `/side <question>` or `/btw <question>`, or choose **Side chat** from the right panel's **+** menu.
- **Ask about a passage**: Select text in an assistant message and click **Ask in side chat**. A new side chat opens with the selection quoted in its composer. Nothing is sent until you send it, and the parent thread's draft stays as it is. The action shows once the thread's worktree is set up, and needs a server that supports side chats.
- **Find later**: Listed under **Side chats** in **Details**; hidden from the sidebar.
- **Bring results back**: Click **Add to chat** in the side chat, or `@`-mention its title in the parent composer (not readable by external OpenCode servers).
- **Lifecycle**: Closing an unused side chat deletes it. Deleting or archiving the parent thread deletes or archives its side chats.
