import {
  type BotId,
  clampManagedRuntimeMode,
  CommandId,
  type InboxIssuePlanItem,
  InboxItemId,
  MessageId,
  type OrchestrationV2DomainEvent,
  type RuntimeMode,
  ThreadId,
  type YunooIssue,
  type YunooIssueActor,
  YunooIssueError,
  YunooIssueId,
  type YunooIssuePlanDecisionInput,
} from "@yunoo/contracts";
import { resolveProjectSettings } from "@yunoo/shared/projectSettings";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import * as Bots from "../bots/Bots.ts";
import { botLaunch } from "../bots/botTask.ts";
import * as Inbox from "../inbox/Inbox.ts";
import { runtimeModeRank } from "../mcp/delegatedTaskModes.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import { OWN_MESSAGE } from "../orchestration-v2/ownMessages.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { threadPullRequestsOf } from "../sourceControl/threadPullRequests.ts";
import * as YunooIssues from "./YunooIssues.ts";

/** Planning until the plan is posted, then waiting for the owner, working, and in review. */
type Stage = "planning" | "awaiting_approval" | "working" | "in_review";

interface Task {
  readonly issueId: YunooIssueId;
  readonly botId: BotId;
  readonly threadId: ThreadId;
  readonly stage: Stage;
  readonly round: number;
  readonly roundStartedAt: string;
  /** Null once the planning run ended without a plan: nothing to approve. */
  readonly plan: string | null;
  readonly plannedAt: string | null;
  readonly approvedAt: string | null;
}

const OWNER: YunooIssueActor = { type: "owner" };
const CLOSED = new Set<YunooIssue["status"]>(["done", "canceled"]);
/** The plan phase reads and comments; an edit or a command waits for the owner's approval. */
const PLAN_MODE: RuntimeMode = "approval-required";
const ENDED_WITHOUT_PLAN = new Set<string>(["failed", "cancelled", "interrupted"]);
const NO_PLAN =
  "The planning run ended before the bot posted a plan. Ask for changes to have it plan again.";
const PLAN_LIMIT = 4000;
const SUMMARY_LIMIT = 200;
const clip = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit - 1)}…` : text;

const planItemId = (task: Task) => InboxItemId.make(`issue-plan:${task.issueId}:${task.round}`);

const planText = (issue: YunooIssue) =>
  [
    `The user assigned you the issue ${issue.identifier} in yunoo: "${issue.title}".`,
    "",
    "<issue>",
    issue.description.trim() === "" ? "(No description.)" : issue.description.trim(),
    "</issue>",
    "",
    `Plan first, and don't change any file yet. Read the issue and its comments with the \`yunoo_issues\` tool (action "get", issue "${issue.identifier}") and look at the code it touches. Then post your plan as a comment on the issue (action "comment"): what you will change, where, and how you will check it. Stop there: the user approves the plan or asks for changes, and you hear back in this thread.`,
  ].join("\n");

const approvedText = (issue: YunooIssue) =>
  `The user approved your plan for ${issue.identifier}. Do the work now, in this worktree. When it's done, commit it, push the branch and open a pull request with \`gh pr create\`: Yunoo links it to the issue and moves the issue to In Review. If you can't open a pull request, say why in a comment on the issue.`;

const changesText = (issue: YunooIssue, text: string) =>
  [
    `The user asked for changes to your plan for ${issue.identifier}:`,
    "",
    text,
    "",
    "Post a new plan as a comment on the issue with `yunoo_issues`, then stop and wait again.",
  ].join("\n");

export class IssueWork extends Context.Service<
  IssueWork,
  {
    /** Approve resumes the bot's task; request changes sends the text back for a new plan. */
    readonly decidePlan: (
      input: YunooIssuePlanDecisionInput,
    ) => Effect.Effect<void, YunooIssueError>;
    /**
     * Stops the task of a bot unassigned from the issue; with `start`, starts the task of a bot
     * newly assigned. Without it, it only learns the issue's assignee.
     */
    readonly sync: (issue: YunooIssue, options: { readonly start: boolean }) => Effect.Effect<void>;
    /** A finished run may have posted the plan; a linked pull request moves the issue to review. */
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    /** Puts plans back in the inbox and catches up on what ended during a restart. */
    readonly catchUp: Effect.Effect<void>;
  }
>()("yunoo/issues/IssueWork") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const issues = yield* YunooIssues.YunooIssues;
  const bots = yield* Bots.Bots;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const launches = yield* ThreadLaunchService.ThreadLaunchService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const projects = yield* ProjectService.ProjectService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const inbox = yield* Inbox.Inbox;
  const random = yield* SecureRandom.SecureRandom;
  // ponytail: one lock for every issue's task; per-issue locks if many bots work at once.
  const lock = yield* Semaphore.make(1);
  // Only a new assignee starts a task: any other change, as a failed start's comment, must not retry.
  const assignees = new Map<YunooIssueId, BotId | null>();

  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const refuse = (message: string) => new YunooIssueError({ reason: "refused", message });
  const stored = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.mapError(
        () => new YunooIssueError({ reason: "storage", message: "The issue store failed." }),
      ),
    );
  const botActor = (task: Pick<Task, "botId">): YunooIssueActor => ({
    type: "bot",
    botId: task.botId,
  });

  const columns = sql`
    issue_id AS "issueId", bot_id AS "botId", thread_id AS "threadId", stage, round,
    round_started_at AS "roundStartedAt", plan, planned_at AS "plannedAt",
    approved_at AS "approvedAt"
  `;
  const tasks = (where: Statement.Fragment) =>
    stored(sql<Task>`SELECT ${columns} FROM yunoo_issue_tasks ${where}`);
  const taskOf = (issueId: YunooIssueId) =>
    tasks(sql`WHERE issue_id = ${issueId}`).pipe(Effect.map((found) => found[0] ?? null));
  const setStage = (task: Task, stage: Stage) =>
    stored(sql`UPDATE yunoo_issue_tasks SET stage = ${stage} WHERE issue_id = ${task.issueId}`);

  const tell = (task: Task, issue: YunooIssue, key: string, text: string) =>
    threads
      .sendToThread({
        projectId: issue.projectId,
        commandId: CommandId.make(`issue-task:${task.threadId}:${key}`),
        threadId: task.threadId,
        messageId: MessageId.make(`${OWN_MESSAGE.issueTask}${task.threadId}:${key}`),
        text,
        attachments: [],
        mode: "auto",
        createdBy: "user",
        creationSource: "server",
      })
      .pipe(Effect.asVoid);

  /** Through the orchestrator, so the administrator's mode limits still apply. */
  const setMode = (task: Task, runtimeMode: RuntimeMode) =>
    random.uuidV4().pipe(
      Effect.flatMap((id) =>
        threads.dispatch({
          type: "thread.runtime-mode.set",
          commandId: CommandId.make(`issue-task-mode:${id}`),
          threadId: task.threadId,
          runtimeMode,
        }),
      ),
    );

  const planItem = (task: Task, issue: YunooIssue): InboxIssuePlanItem => ({
    id: planItemId(task),
    kind: "issue-plan",
    threadId: task.threadId,
    botId: task.botId,
    projectId: issue.projectId,
    title: issue.title,
    summary: clip(
      (task.plan ?? NO_PLAN)
        .replace(/[*_`#>]/g, "")
        .trim()
        .split("\n", 1)[0] ?? "",
      SUMMARY_LIMIT,
    ),
    createdAt: task.plannedAt ?? task.roundStartedAt,
    readAt: null,
    doneAt: null,
    issueId: issue.id,
    identifier: issue.identifier,
    plan: clip(task.plan ?? NO_PLAN, PLAN_LIMIT),
    ...(task.plan === null ? { failed: true } : {}),
  });

  const modelFor = Effect.fn("IssueWork.modelFor")(function* (issue: YunooIssue) {
    const project = yield* projects.getById(issue.projectId);
    if (Option.isNone(project)) return null;
    const current = yield* settings.getSettings;
    return resolveProjectSettings(current, issue.projectId, project.value).settings
      .defaultModelSelection;
  });

  /** Opens the bot's task the way the composer does, with the issue as its first message. */
  const start = Effect.fn("IssueWork.start")(function* (issue: YunooIssue, botId: BotId) {
    const bot = yield* bots.get(botId);
    if (!Bots.worksIn(bot, issue.projectId)) {
      yield* bots.update({ id: bot.id, addProjects: [issue.projectId] });
    }
    const base = bot.model ?? (yield* modelFor(issue));
    if (base === null) {
      return yield* refuse(`${bot.name} has no model, and the project has no default model.`);
    }
    const resolved = yield* botLaunch(
      bot,
      {
        modelSelection: base,
        runtimeMode: bot.permissions,
        workspaceStrategy: { type: "root" },
        ceiling: PLAN_MODE,
      },
      yield* providers.getProviders,
    );
    const id = yield* random.uuidV4();
    const commandId = CommandId.make(`issue-task:${id}`);
    const workspaceStrategy = yield* launches.resolveClientWorkspaceStrategy({
      projectId: issue.projectId,
      workspaceStrategy: resolved.workspaceStrategy,
    });
    yield* launches.checkWorktreeBase({
      commandId,
      projectId: issue.projectId,
      workspaceStrategy,
    });
    const threadId = ThreadId.make(`issue-task:${id}`);
    const startedAt = yield* now;
    // Stored first: a run that ends before `launch` returns must still find its task.
    yield* stored(sql`
      INSERT INTO yunoo_issue_tasks (issue_id, bot_id, thread_id, stage, round, round_started_at)
      VALUES (${issue.id}, ${bot.id}, ${threadId}, 'planning', 1, ${startedAt})
    `);
    yield* launches
      .launch({
        commandId,
        threadId,
        projectId: issue.projectId,
        title: `${issue.identifier} ${issue.title}`,
        titleRenamed: true,
        modelSelection: resolved.modelSelection,
        runtimeMode: resolved.runtimeMode,
        interactionMode: "default",
        workspaceStrategy,
        botId: bot.id,
        initialMessage: {
          messageId: MessageId.make(`${OWN_MESSAGE.issueTask}${id}`),
          text: planText(issue),
          attachments: [],
        },
        createdBy: "user",
        creationSource: "server",
      })
      .pipe(
        Effect.tapError(() =>
          sql`DELETE FROM yunoo_issue_tasks WHERE issue_id = ${issue.id}`.pipe(Effect.ignore),
        ),
      );
    yield* issues.record(issue.id, botActor({ botId: bot.id }), {
      field: "task",
      state: "started",
      threadId,
    });
  });

  const stop = Effect.fn("IssueWork.stop")(function* (
    task: Task,
    issue: YunooIssue,
    reason: string,
  ) {
    yield* stored(sql`DELETE FROM yunoo_issue_tasks WHERE issue_id = ${task.issueId}`);
    yield* threads
      .interruptThread({
        projectId: issue.projectId,
        commandId: CommandId.make(`issue-task-stop:${task.threadId}:${yield* random.uuidV4()}`),
        threadId: task.threadId,
        reason,
      })
      .pipe(Effect.ignoreCause({ log: true }));
    if (task.stage === "awaiting_approval") yield* inbox.decideHeld(planItemId(task), "stopped");
    yield* issues.record(issue.id, botActor(task), {
      field: "task",
      state: "stopped",
      threadId: task.threadId,
    });
  });

  const sync: IssueWork["Service"]["sync"] = (issue, options) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const task = yield* taskOf(issue.id);
          const assigned = issue.assignee?.type === "bot" ? issue.assignee.botId : null;
          const before = assignees.get(issue.id);
          assignees.set(issue.id, assigned);
          if (task !== null && task.botId !== assigned) {
            yield* stop(task, issue, "The bot was unassigned from the issue.");
          } else if (task !== null && CLOSED.has(issue.status)) {
            yield* stop(task, issue, `The issue was marked ${issue.status}.`);
          }
          if (
            options.start &&
            assigned !== null &&
            before !== assigned &&
            task?.botId !== assigned &&
            !CLOSED.has(issue.status)
          ) {
            yield* start(issue, assigned).pipe(
              Effect.catchCause((cause) => {
                const reason = Cause.squash(cause);
                return Effect.logWarning("starting a bot's task on an issue failed", {
                  issueId: issue.id,
                  cause,
                }).pipe(
                  Effect.andThen(
                    issues.comment(
                      {
                        id: issue.id,
                        body: `I couldn't start on this issue: ${reason instanceof Error ? reason.message : "the task didn't open."}`,
                      },
                      { type: "bot", botId: assigned },
                    ),
                  ),
                );
              }),
            );
          }
        }),
      )
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("following an issue's assignee failed", { issueId: issue.id, cause }),
        ),
      );

  /** The bot's latest comment of the round, or its last message posted as one for it. */
  const postedPlan = Effect.fn("IssueWork.postedPlan")(function* (task: Task) {
    const detail = yield* issues.get(task.issueId, OWNER);
    const comment = detail.comments
      .filter(
        (entry) =>
          entry.author.type === "bot" &&
          entry.author.botId === task.botId &&
          entry.createdAt > task.roundStartedAt,
      )
      .at(-1);
    if (comment !== undefined) return { issue: detail.issue, plan: comment.body };
    const { messages } = yield* threads.getThreadRecords(task.threadId, ["messages"], {
      messageRoles: ["assistant"],
      recentMessageLimit: 1,
    });
    const answer = messages.at(-1)?.text.trim() ?? "";
    if (answer === "") return null;
    yield* issues.comment({ id: task.issueId, body: answer }, botActor(task));
    return { issue: detail.issue, plan: answer };
  });

  /** The owner hears of it on the issue and in the inbox, where asking for changes tries again. */
  const endedWithoutPlan = Effect.fn("IssueWork.endedWithoutPlan")(function* (
    task: Task,
    status: string,
  ) {
    const note = `My planning run ${status === "failed" ? "failed" : "was stopped"} before I posted a plan. Ask for changes to have me plan again.`;
    yield* issues.comment({ id: task.issueId, body: note }, botActor(task));
    const { issue } = yield* issues.get(task.issueId, OWNER);
    return { issue, plan: null };
  });

  const check = Effect.fn("IssueWork.check")(
    function* (task: Task) {
      switch (task.stage) {
        case "planning": {
          const { runs } = yield* threads.getThreadRecords(task.threadId, ["runs"], {
            latestRunLimit: 1,
          });
          const run = runs.at(-1);
          if (run === undefined || DateTime.formatIso(run.requestedAt) < task.roundStartedAt) {
            return;
          }
          const posted =
            run.status === "completed"
              ? yield* postedPlan(task)
              : ENDED_WITHOUT_PLAN.has(run.status)
                ? yield* endedWithoutPlan(task, run.status)
                : null;
          if (posted === null) return;
          const plannedAt = yield* now;
          yield* stored(sql`
            UPDATE yunoo_issue_tasks
            SET stage = 'awaiting_approval', plan = ${posted.plan}, planned_at = ${plannedAt}
            WHERE issue_id = ${task.issueId}
          `);
          yield* inbox.putHeld(planItem({ ...task, plan: posted.plan, plannedAt }, posted.issue));
          return;
        }
        case "awaiting_approval": {
          const { issue } = yield* issues.get(task.issueId, OWNER);
          yield* inbox.putHeld(planItem(task, issue));
          return;
        }
        case "working": {
          const shell = yield* threads.getThreadShell(task.threadId);
          if (shell === null) return;
          const { approvedAt } = task;
          const links = threadPullRequestsOf(shell);
          const link =
            links.findLast((candidate) => candidate.source === "created") ??
            links.findLast(
              (candidate) =>
                candidate.source === "agent" &&
                approvedAt !== null &&
                candidate.linkedAt >= approvedAt,
            );
          if (link === undefined) return;
          const { issue } = yield* issues.get(task.issueId, OWNER);
          yield* issues.update(
            {
              id: issue.id,
              pullRequestUrl: link.url,
              ...(CLOSED.has(issue.status) ? {} : { status: "in_review" as const }),
            },
            botActor(task),
          );
          yield* setStage(task, "in_review");
          return;
        }
        case "in_review":
          return;
      }
    },
    (effect, task) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("following a bot's task on an issue failed", {
            issueId: task.issueId,
            cause,
          }),
        ),
      ),
  );

  const handle: IssueWork["Service"]["handle"] = (event) =>
    (event.type === "run.updated" &&
      (event.payload.status === "completed" || ENDED_WITHOUT_PLAN.has(event.payload.status))) ||
    event.type === "thread.pull-request-link-updated"
      ? lock.withPermits(1)(
          tasks(sql`WHERE thread_id = ${event.threadId}`).pipe(
            Effect.flatMap((found) => Effect.forEach(found, check, { discard: true })),
            Effect.ignoreCause({ log: true }),
          ),
        )
      : Effect.void;

  const catchUp: IssueWork["Service"]["catchUp"] = lock.withPermits(1)(
    tasks(sql``).pipe(
      Effect.flatMap((found) => Effect.forEach(found, check, { discard: true })),
      Effect.ignoreCause({ log: true }),
    ),
  );

  const decidePlan: IssueWork["Service"]["decidePlan"] = Effect.fn("IssueWork.decidePlan")(
    function* (input) {
      const { issue } = yield* issues.get(input.id, OWNER);
      const task = yield* taskOf(issue.id);
      if (task === null || task.stage !== "awaiting_approval") {
        return yield* refuse("No plan on this issue waits for your answer.");
      }
      // Until the bot hears the answer the decision is not taken: the owner can give it again.
      const undo = stored(sql`
        UPDATE yunoo_issue_tasks
        SET stage = 'awaiting_approval', round = ${task.round},
          round_started_at = ${task.roundStartedAt}, plan = ${task.plan},
          planned_at = ${task.plannedAt}, approved_at = NULL
        WHERE issue_id = ${task.issueId}
      `);
      const unresumed = <E>(cause: Cause.Cause<E>) =>
        Effect.logWarning("resuming a bot's task on an issue failed", {
          issueId: issue.id,
          cause,
        }).pipe(
          Effect.andThen(undo),
          Effect.andThen(refuse("The bot's task couldn't be resumed. Try again.")),
        );
      if (input.decision === "approve") {
        if (task.plan === null) {
          return yield* refuse("The bot posted no plan to approve. Ask for changes instead.");
        }
        const bot = yield* bots
          .get(task.botId)
          .pipe(Effect.mapError(() => refuse("The assigned bot no longer exists.")));
        yield* stored(sql`
          UPDATE yunoo_issue_tasks SET stage = 'working', approved_at = ${yield* now}
          WHERE issue_id = ${task.issueId}
        `);
        const mode = clampManagedRuntimeMode(settings.managedPolicy, bot.permissions);
        if (mode !== undefined && runtimeModeRank(mode) > runtimeModeRank(PLAN_MODE)) {
          yield* setMode(task, mode).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("an issue task keeps its plan mode", { issueId: issue.id, cause }),
            ),
          );
        }
        yield* tell(task, issue, `approved:${task.round}`, approvedText(issue)).pipe(
          Effect.catchCause((cause) =>
            setMode(task, PLAN_MODE).pipe(
              Effect.retry({ times: 2 }),
              Effect.tapCause((reverted) =>
                Effect.logError("an issue task could not go back to its plan mode", {
                  issueId: issue.id,
                  cause: reverted,
                }),
              ),
              Effect.ignore,
              Effect.andThen(unresumed(cause)),
            ),
          ),
        );
        // The bot heard the go-ahead: a failure below must not turn the decision into an error.
        if (issue.status !== "in_progress") {
          yield* issues
            .update({ id: issue.id, status: "in_progress" }, botActor(task))
            .pipe(Effect.ignoreCause({ log: true }));
        }
        yield* inbox
          .decideHeld(planItemId(task), "approved")
          .pipe(Effect.ignoreCause({ log: true }));
        return;
      }
      yield* stored(sql`
        UPDATE yunoo_issue_tasks
        SET stage = 'planning', round = ${task.round + 1}, round_started_at = ${yield* now},
          plan = NULL, planned_at = NULL
        WHERE issue_id = ${task.issueId}
      `);
      yield* tell(task, issue, `changes:${task.round}`, changesText(issue, input.text)).pipe(
        Effect.catchCause(unresumed),
      );
      yield* issues
        .comment({ id: issue.id, body: input.text }, OWNER)
        .pipe(Effect.ignoreCause({ log: true }));
      yield* inbox
        .decideHeld(planItemId(task), "changes-requested")
        .pipe(Effect.ignoreCause({ log: true }));
    },
    lock.withPermits(1),
  );

  return IssueWork.of({ decidePlan, sync, handle, catchUp });
});

export const layer = Layer.effect(IssueWork, make);

const FOLLOW_RETRY_DELAY = "5 seconds";

/** Follows issue changes for assignees, and thread events for plans and pull requests. */
export const start = Effect.gen(function* () {
  const work = yield* IssueWork;
  const issues = yield* YunooIssues.YunooIssues;
  const eventSink = yield* EventSink.EventSinkV2;
  const retried = <A, E, R>(name: string, effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.tapCause((cause) =>
        Effect.logWarning(`${name} stopped; restarting in ${FOLLOW_RETRY_DELAY}`, { cause }),
      ),
      Effect.retry(Schedule.spaced(FOLLOW_RETRY_DELAY)),
      Effect.ignore,
    );
  // A snapshot only stops tasks: an assignment made while nobody followed starts nothing by surprise.
  yield* forkParked(
    retried(
      "following issue assignees",
      Stream.runForEach(issues.events, (event) => {
        switch (event.type) {
          case "snapshot":
            return Effect.forEach(event.issues, (issue) => work.sync(issue, { start: false }), {
              discard: true,
            });
          case "upserted":
            return work.sync(event.issue, { start: true });
          case "views":
            return Effect.void;
        }
      }),
    ),
  );
  yield* forkParked(
    retried(
      "following bots' tasks on issues",
      Effect.gen(function* () {
        const fromSequence = yield* eventSink.latestSequence();
        yield* work.catchUp;
        yield* Stream.runForEach(eventSink.stream({ afterSequence: fromSequence }), (stored) =>
          work.handle(stored.event),
        );
      }),
    ),
  );
});
