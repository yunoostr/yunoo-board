# Workflows

Workflows are durable TypeScript scripts that chain agents, code steps, schedules, webhooks, issue/PR triggers, and human approvals into multi-stage runs that survive server restarts. Each completed step is checkpointed so restarts resume where they left off.

Use a **scheduled task** for a single prompt on a timer or webhook; use a **workflow** for multi-stage pipelines (e.g., triage → fix → approval → release).

## Enable workflows

Workflow files are code, so none of them runs until a person has read them and allowed them. Choose **Open workflow files** in the command palette, on the web or on desktop, or **Review files** on the **Workflow files** line of the **Automations** page: for a server that is not running them yet, it shows the folder, the text of every file and what changes once you allow them. This also works for a headless server you are connected to. You need a connection that can use the terminal; agents cannot allow them for you.

- **What you allow** is the folder: files added or changed later run too, without asking again. If the folder is a link and it leads elsewhere later, the files there run too. A server given another folder with `YUNOO_WORKFLOWS` asks again.
- **If a file changes while you read**, nothing is allowed: the page shows the files again as they are now.
- **To stop**, open the workflow files and choose **Stop…** at the top. It stops the files of that machine, all of them; [automations](./automations.md) made in Yunoo go on. No workflow starts any more. A code step in progress is cut and starts over if you allow the files again, a run waiting for an answer waits, and a schedule does not start. An agent already at work finishes its turn.
- **Coming from an earlier version** where Workflows was on, it stays on. The `workflowsEnabled` line of `settings.json` no longer turns it on.
- **Going back to an earlier version**, Workflows is off there unless you had turned it on before; stopping turns it off there too.

On the phone app, **Automations** lists these workflows with their runs, and the Inbox takes your answers. Allowing the files, stopping them and editing them stay on the web and on desktop.

## Create a workflow

Place `.ts` files in `~/.yunoo/workflows/` (or the path in `YUNOO_WORKFLOWS`). The server watches the folder and hot-reloads valid edits.

- **With an agent (recommended)**: Copy the [`yunoo-workflows` skill](https://github.com/yunoostr/yunoo-board/blob/main/skills/yunoo-workflows/SKILL.md) into your agent's skills folder (e.g. `~/.claude/skills/` or `~/.agents/skills/`) and describe what you want.
- **Directly**: Edit files in `~/.yunoo/workflows/` or on the **Workflow files** page (**Open workflow files** in the command palette; saving/deleting in the app requires terminal access). If the file changed on disk while you were writing, nothing is saved over it until you save again, and what you wrote stays.

Example (`~/.yunoo/workflows/release.ts`):

```ts
const { workflow, step, ask, stop, title } = yunoo;

export default workflow(
  "release",
  { version: 1, payload: Schema.Struct({ name: Schema.String }) },
  Effect.fn(function* (payload) {
    yield* title(`Release ${payload.name}`);
    const notes = yield* step("notes", { returns: Schema.String }, Effect.succeed("3 fixes"));
    const answer = yield* ask("ship", {
      title: `Ship ${payload.name}? ${notes}`,
      choices: ["Ship", "Hold"],
    });
    if (Option.isNone(answer) || answer.value.choice !== "Ship") return yield* stop("held back");
    return { shipped: payload.name };
  }),
);
```

- `yunoo`, `Effect`, `Schema`, and `Option` are globals - no imports needed.
- Filenames may use letters, digits, `-`, `_`, and `.`. Dot-files and subfolders are ignored (put shared helpers in a subfolder; edits to them reload the workflows that import them).
- **Versioning**: Keep older workflow versions defined while they have unfinished runs; bump `version` to deploy new steps alongside active runs. If a version cannot be loaded (its file is broken, empty or gone), its unfinished runs wait, however long it takes, and go on where they were once it is back. They can be stopped meanwhile.

## CLI commands

```sh
yunoo workflow start <name> --input '<json>' --key <key>
yunoo workflow list [--status paused] [--tag <tag>] [--subject <url or id>]
yunoo workflow show <run>
yunoo workflow resume <run>
yunoo workflow cancel <run> [--reason '<why>']
yunoo workflow questions [--kind <kind>]
yunoo workflow signal '{"choice":"yes"}' --run <run> --wait <name>
yunoo workflow signal '<json>' --workflow <name> --channel <channel>
yunoo workflow withdraw --run <run> --wait <name> [--reason '<why>']
yunoo workflow hooks
yunoo workflow store list
yunoo workflow store set <key> '<json>'
```

- `--key` deduplicates starts across retries and version bumps.
- `signal` answers an open question or wakes a channel wait (signals sent before a wait opens are buffered for 7 days by default). It is refused when the question is closed or already has another answer, and when the run is over; the same answer sent again changes nothing.
- `withdraw` cancels an open question so `ask` returns `None`.
- `store` reads/writes shared state persisted between runs.

## Questions, tags, and subjects

- **Question kinds & tags**: Declare `asks: { kindKey: "Label" }` in workflow options and pass `kind` to `ask(...)` to filter open questions under **Needs you** (and `yunoo workflow questions --kind <kind>`). Use `tags([...])` to label runs for filtering.
- **Rich choices & links**: Pass `links: [{ label, url }]` and choice objects `{ value, description, requireReason }` to require an explanation before answering. Answers record `answeredAt` and `answeredBy`.
- **Subjects**: Call `subject(issueOrPrOrThreadOrUrl)` (or pass `{ subject }` to `start(...)`) to display and link the target item in run lists, issue/PR views, and `yunoo workflow list --subject <url>`. An issue or pull request view, and `--subject`, also show the runs that opened or touched that item, not only the run it is the subject of.

## Concurrency limits

- **Whole-workflow cap**: Set `concurrency: 4` in workflow options.
- **Step pools**: Wrap a section in `within("builders", { limit: 4 }, ...)` (`limit: 1` acts as a lock). Waiting runs show as **Queued** in FIFO order; resumed runs re-acquire their pools first.
- Avoid nesting `within` on the same pool name (or a workflow's own concurrency pool), and avoid holding a lock across `invoke` if the child needs the same pool. Step names starting with `@pool:` are reserved.

## Triggers

- **Schedules**: `every` runs on an interval; `daily` runs at a local time of day (skipped if missed by >10 minutes while offline).
- **Webhooks**: Run `yunoo workflow hooks` to get each hook's secret path (prepend your server URL). Deduplicates retries by delivery header (e.g. `X-GitHub-Delivery`; GitLab before 17.4 sends none that tells two events apart, so a call it retries can start a second run), rejects bodies >1 MiB, and rate-limits to 60 runs/min (`429`). Blocked if managed policy disables webhooks.
- **Issues & PRs**: Triggers automatically on new issues or PRs via **Settings → Source control & issues** (polled ~every minute; only items opened after the workflow first loads).

## Follow runs, agent threads, and failures

Each workflow of your files has a row in **Automations** on the web and on desktop, marked _written in code_, with how its latest run went. **See** opens that run, or **Reply** when it waits for your answer; from there, **History** lists the runs it still has, and **Code** opens its file. A workflow cannot be paused on its own. Until the files are allowed, or while they are stopped, one line, **Workflow files**, stands for all of them and leads to the review. The questions they ask are also in the [Inbox](./inbox.md), and count on its badge.

If the file of a workflow is deleted while one of its runs is not over, its last version stays until its runs are over, and its page says so.

The workflows your files define are on the **Automations** page, after the automations. Open one to read its latest run: answer its question, open its linked issue or pull request, read its steps and agent threads, or resume or cancel it. **History** lists its other runs. What the workflows ask is also in your [inbox](./inbox.md), one after the other.

A workflow that no file defines any more is under **Without a file**, at the end of the **Workflow files** page, with its history. While one of its runs waits for you, it also stays on the **Automations** page.

- **Agent steps**: Each `agent` step runs in a regular thread (hidden from sidebar lists) that you can open live from the run. Supports custom `workspace`, `runtimeMode`, `interactionMode`, `title`, typed `returns`, and [linked environments](./remote-access.md#link-another-environment).
- **Retries & pausing**: Failed code steps auto-retry after 5, 20, and 80 minutes (or immediately on **Resume**). Failed or timed-out agent steps pause for manual resume (offline-start failures auto-retry). Cancelling stops active agent turns and child runs permanently. If the link to another machine is made again before that machine said whether an agent started, Yunoo may not be able to tell: the run then pauses, so look there before you resume. If a linked machine restarts and does not take its agent's turn up again, the run pauses, and **Resume** goes on in the same thread. If a linked machine does not confirm that a cancelled agent stopped, the step says that it may still be at work, and on which machine.
- **Restarts**: Saving a file, or publishing or deleting an automation, does not cut a step in progress. A run takes the new code of its file from its next step on, once the steps it has under way are over. If the server stops during a code step, that step can run again from its start, even if it had already acted: a comment could be posted twice. Put each action that must not happen twice in a step of its own, and check first whether it is already done.
- **Database unavailable**: If the server cannot save for a while (for example, the disk is full), running steps keep their result and save it once they can, and open questions get that time back. They also get back the time Yunoo was not running, since nobody could answer then. Answering, resuming or cancelling then says that nothing changed, so you can try again.
- **Skipped runs**: Up to 500 skipped top-level runs are kept per workflow (configurable via **Settings → Maintenance → Skipped runs kept** or `"workflowSkippedRunsKept"` in `settings.json`).
- **Always-on requirement**: Runs only advance while the server that started them is online.
