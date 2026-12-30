// The scheduled tasks automations hold. A task's settings are in its automation's graph, the rest
// in `automation_tasks`; both are written here, with the copy an earlier Yunoo finds in
// `scheduled_tasks`, in one transaction.
import {
  AUTOMATION_LIMITS,
  AUTOMATION_TRIGGER_ID,
  AutomationGraph,
  AutomationId,
  automationProblems,
  type AutomationStep,
  type BotId,
  type SpaceId,
  takesTaskCalls,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";

import {
  decodeRow,
  nextRunAt,
  type ScheduledTaskRow,
  type TaskSettings,
  type TaskState,
} from "../scheduledTasks/taskRow.ts";

const SETTINGS = [
  "title",
  "prompt",
  "schedule_json",
  "project_id",
  "thread_mode",
  "bot_id",
  "workspace_strategy_json",
  "model_selection_json",
  "runtime_mode",
  "interaction_mode",
] as const satisfies ReadonlyArray<keyof TaskSettings>;
/** What `automation_tasks` has of a task's state. */
const STATE = [
  "thread_id",
  "created_by",
  "creation_source",
  "updated_at",
  "next_run_at",
  "last_run_at",
  "last_run_status",
  "last_run_error",
  "run_count",
  "last_run_webhook_delivery_id",
  "pending_outcome_thread_id",
  "pending_outcome_message_id",
  "webhook_token",
  "webhook_secret",
] as const satisfies ReadonlyArray<keyof TaskState>;
/** The address and the key are compared where they are: no third place has them. */
const SECRETS = ["webhook_token", "webhook_secret"] as const;
const COLUMNS = ["task_id", ...SETTINGS, "enabled", "created_at", ...STATE] as const;
type Column = (typeof COLUMNS)[number];
type Mirrored = Omit<ScheduledTaskRow, (typeof SECRETS)[number]>;

const PROMPT_ID = "prompt";

export interface StoredTask {
  readonly automationId: AutomationId;
  readonly row: ScheduledTaskRow;
  /** The server was off at a time it was to run, and nothing came of the task since. */
  readonly missedWhileOff: boolean;
  /** The steps its owner added to the prompt. */
  readonly addedSteps: number;
  /** Nothing stands between its start and its prompt, such as a condition or an approval. */
  readonly sendsFirst: boolean;
}

/** A task no automation can hold: one of its settings cannot be read. */
export class TaskUnreadableError extends Schema.TaggedError<TaskUnreadableError>()(
  "TaskUnreadableError",
  { taskId: Schema.String },
) {}

type StoreError = SqlError.SqlError | Schema.SchemaError;

const GraphJson = Schema.fromJsonString(AutomationGraph);
const encodeGraph = Schema.encodeEffect(GraphJson);
const readGraph = Schema.decodeOption(GraphJson);
const readJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Json));
const MirroredJson = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.NullOr(Schema.Union([Schema.String, Schema.Number]))),
);
const readMirrored = Schema.decodeOption(MirroredJson);
const writeMirrored = Schema.encodeEffect(MirroredJson);

/** The start of a text no longer than `length`, cut between two characters. */
const startOf = (text: string, length: number) => {
  if (text.length <= length) return text;
  const code = text.charCodeAt(length - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? length - 1 : length).trimEnd();
};
/** Trimmed first: a title that starts with more spaces than fit would leave none of it. */
export const nameOf = (title: string) => startOf(title.trim(), AUTOMATION_LIMITS.name);

type PromptStep = Extract<AutomationStep, { readonly type: "prompt" }>;
export const promptIn = (graph: AutomationGraph) =>
  graph.steps.find((step): step is PromptStep => step.type === "prompt");

/** Whether a task made `after` leaves the thread it goes on in: one belongs to its project. */
export const leavesThread = (
  before: Pick<TaskSettings, "project_id"> | null,
  after: Pick<TaskSettings, "project_id" | "thread_mode">,
) =>
  after.thread_mode === "new_thread" || (before !== null && before.project_id !== after.project_id);

/** The task's title: its automation's name, or all of the title that name is the start of. */
const titleOf = (name: string, threadTitle: string | undefined) =>
  threadTitle !== undefined && nameOf(threadTitle) === name ? threadTitle : name;

/** The settings `graph` gives a task; null once its start or its prompt is no longer a task's. */
const settingsOf = (name: string, graph: AutomationGraph): TaskSettings | null => {
  const { trigger } = graph;
  const step = promptIn(graph);
  if (trigger?.type !== "scheduledTask" || trigger.schedule === undefined || step === undefined) {
    return null;
  }
  const { prompt, project, threadMode, workspaceStrategy, modelSelection } = step;
  const { runtimeMode, interactionMode } = step;
  if (
    prompt === undefined ||
    project === undefined ||
    threadMode === undefined ||
    workspaceStrategy === undefined ||
    modelSelection === undefined ||
    runtimeMode === undefined ||
    interactionMode === undefined
  ) {
    return null;
  }
  return {
    title: titleOf(name, step.threadTitle),
    prompt,
    schedule_json: JSON.stringify(trigger.schedule),
    project_id: project,
    thread_mode: threadMode,
    bot_id: step.bot ?? null,
    workspace_strategy_json: JSON.stringify(workspaceStrategy),
    model_selection_json: JSON.stringify(modelSelection),
    runtime_mode: runtimeMode,
    interaction_mode: interactionMode,
  };
};

/** `graph` with these settings of its task, and all else as it is. */
const withSettings = Effect.fnUntraced(function* (
  graph: AutomationGraph,
  changed: Partial<TaskSettings>,
  oldTitle?: string,
) {
  const schedule =
    changed.schedule_json === undefined ? undefined : yield* readJson(changed.schedule_json);
  const workspaceStrategy =
    changed.workspace_strategy_json === undefined
      ? undefined
      : yield* readJson(changed.workspace_strategy_json);
  const modelSelection =
    changed.model_selection_json === undefined
      ? undefined
      : yield* readJson(changed.model_selection_json);
  const { trigger } = graph;
  const first = promptIn(graph);
  const titled = (title: string) => startOf(title, AUTOMATION_LIMITS.title);
  const set = (step: PromptStep): PromptStep => {
    const { bot, ...rest } = step;
    const kept = changed.bot_id === undefined ? bot : (changed.bot_id ?? undefined);
    return {
      ...rest,
      ...(kept === undefined ? {} : { bot: kept }),
      ...(changed.title === undefined
        ? {}
        : {
            threadTitle: changed.title,
            // One the owner named otherwise keeps its name.
            ...(oldTitle === undefined || step.title === titled(oldTitle)
              ? { title: titled(changed.title) }
              : {}),
          }),
      ...(changed.prompt === undefined ? {} : { prompt: changed.prompt }),
      ...(changed.project_id === undefined ? {} : { project: changed.project_id }),
      ...(changed.thread_mode === undefined ? {} : { threadMode: changed.thread_mode }),
      ...(workspaceStrategy === undefined ? {} : { workspaceStrategy }),
      ...(modelSelection === undefined ? {} : { modelSelection }),
      ...(changed.runtime_mode === undefined ? {} : { runtimeMode: changed.runtime_mode }),
      ...(changed.interaction_mode === undefined
        ? {}
        : { interactionMode: changed.interaction_mode }),
    };
  };
  return {
    ...graph,
    trigger:
      schedule !== undefined && trigger?.type === "scheduledTask"
        ? { ...trigger, schedule }
        : trigger,
    steps: graph.steps.map((step) => (step === first ? set(first) : step)),
  } satisfies AutomationGraph;
});

const BARE: AutomationGraph = {
  trigger: { type: "scheduledTask" },
  steps: [{ id: PROMPT_ID, title: "", type: "prompt" }],
  links: [{ from: AUTOMATION_TRIGGER_ID, to: PROMPT_ID }],
};

const changedSettings = (from: TaskSettings, to: TaskSettings): Partial<TaskSettings> =>
  Object.fromEntries(SETTINGS.filter((key) => from[key] !== to[key]).map((key) => [key, to[key]]));

const withoutSecrets = ({
  webhook_secret: _secret,
  webhook_token: _token,
  ...row
}: ScheduledTaskRow): Mirrored => row;

/** How the history of an automation has a time the server was off. */
const MISSED = "missed";
const WHILE_OFF = "skippedWhileOff";
/**
 * Whether the last thing that came of the task `t` is a time it missed: a run, a time passed over
 * for another reason and an edit all write `updated_at`. Its status is how its last run went, so a
 * time at which nothing ran is no part of it.
 */
export const missedWhileOff = (sql: SqlClient.SqlClient) => sql`
  EXISTS (
    SELECT 1 FROM automation_events e
    WHERE e.automation_id = t.automation_id AND e.kind = ${MISSED}
      AND json_extract(e.about_json, '$.code') = ${WHILE_OFF}
      AND e.last_at >= COALESCE(t.updated_at, '')
  )
`;

/** The calls a task has yet to take in hand: one `running` goes, whatever is published since. */
const isCallWaiting = (sql: SqlClient.SqlClient) => sql`state IN ('pending', 'dispatching')`;
/** How many calls wait to start the task `taskId`, a column or a value. */
export const waitingCalls = (sql: SqlClient.SqlClient, taskId: Statement.Fragment) => sql`(
  SELECT COUNT(*) FROM scheduled_task_webhook_pending
  WHERE task_id = ${taskId} AND ${isCallWaiting(sql)}
)`;

/** The keys the task's own scheduler starts runs under; the send of each keeps it. */
export const TASK_KEY = "scheduled-task:";
const CALL = ":webhook:";
/** What stands for a call in the key of its run, after `TASK_KEY`. */
export const callFireKey = (taskId: string, deliveryId: string) => `${taskId}${CALL}${deliveryId}`;
/**
 * The calls a pause of the task keeps from ever starting: those that wait, and one in hand whose
 * run is not stored yet, which is turned down at its next try. `p` is the row of the call.
 */
export const isCallNotBegun = (sql: SqlClient.SqlClient) => sql`(
  ${isCallWaiting(sql)} OR (state = 'running' AND NOT EXISTS (
    SELECT 1 FROM workflow_runs
    WHERE idempotency_key = ${TASK_KEY} || p.task_id || ${CALL} || p.delivery_id
  ))
)`;

/** What the log of a task's calls says of one that waited for a start it no longer has. */
export const TRIGGER_CHANGED = "The task's trigger changed before this delivery ran.";
/** The same of one that waited as the task was paused. */
export const TASK_PAUSED = "The task was paused before this delivery ran.";

/** What the history says of starts deleted because of a new version, in English for an older app. */
export const droppedByPublishing = (count: number) =>
  ({
    code: "droppedByPublishing",
    count,
    reason:
      count === 1
        ? "A start that waited was dropped: it no longer matches what starts the automation."
        : `${count} starts that waited were dropped: they no longer match what starts the automation.`,
  }) as const;

/** `paused_by` of what a bot paused itself: it alone may turn it on again without a person. */
export const pausedByBot = (botId: BotId) => `bot:${botId}` as const;

/** The agent that writes a task's prompt: `botId` is null for one that works for no bot. */
export interface AgentWriter {
  readonly botId: BotId | null;
}

/** What a write did, for those who follow automations. */
interface Written {
  /** The versions the engine runs changed. */
  readonly isPublished: boolean;
}

export const makeTaskStore = (input: {
  readonly sql: SqlClient.SqlClient;
  readonly newId: Effect.Effect<AutomationId>;
  /** The graph of a version that is stored; it never changes. */
  readonly graphAt: (
    id: AutomationId,
    version: number,
  ) => Effect.Effect<Option.Option<AutomationGraph>, StoreError>;
  readonly told: (written: Written) => Effect.Effect<void>;
}) => {
  const { sql, graphAt } = input;

  interface Loaded extends Omit<TaskState, "enabled" | "created_at"> {
    readonly automation_id: AutomationId;
    readonly task_id: string;
    readonly name: string;
    readonly enabled: number;
    readonly created_at: string;
    readonly version: number;
    readonly missed: number;
  }
  const load = (where: Statement.Fragment) =>
    sql<Loaded>`
      SELECT t.automation_id, t.task_id, a.name, a.enabled, a.created_at,
        a.published_version AS version, ${missedWhileOff(sql)} AS missed,
        ${sql.literal(STATE.map((key) => `t.${key}`).join(", "))}
      FROM automation_tasks t JOIN automations a ON a.automation_id = t.automation_id
      WHERE a.published_version IS NOT NULL AND ${where}
      ORDER BY a.created_at DESC, t.task_id ASC
    `;

  const storedAs = (loaded: Loaded, graph: AutomationGraph): StoredTask | null => {
    const settings = settingsOf(loaded.name, graph);
    if (settings === null) return null;
    const { automation_id, missed, name: _name, version: _, updated_at, ...state } = loaded;
    const prompt = promptIn(graph);
    return {
      automationId: automation_id,
      row: { ...settings, ...state, updated_at: updated_at ?? loaded.created_at },
      missedWhileOff: missed === 1,
      addedSteps: graph.steps.length - 1,
      sendsFirst: graph.links.some(
        ({ from, to }) => from === AUTOMATION_TRIGGER_ID && to === prompt?.id,
      ),
    };
  };
  const read = Effect.fnUntraced(function* (where: Statement.Fragment) {
    const tasks: Array<StoredTask> = [];
    for (const loaded of yield* load(where)) {
      const graph = yield* graphAt(loaded.automation_id, loaded.version);
      const task = Option.isNone(graph) ? null : storedAs(loaded, graph.value);
      if (task !== null) tasks.push(task);
    }
    return tasks;
  });
  const get = (taskId: string) =>
    Effect.map(read(sql`t.task_id = ${taskId}`), (tasks) => tasks.at(0));

  const columns = sql.literal(COLUMNS.join(", "));
  const copyOf = (taskId: string) =>
    sql<ScheduledTaskRow>`SELECT ${columns} FROM scheduled_tasks WHERE task_id = ${taskId}`;

  /**
   * Writes the copy. An earlier Yunoo knows the prompt alone: with a step before it, such as a
   * condition, the copy is paused, or that one would send what the owner made wait.
   */
  const copy = Effect.fnUntraced(function* (taskId: string, task: StoredTask | null) {
    const known = task?.row ?? (yield* copyOf(taskId)).at(0);
    if (known === undefined) return;
    const row: ScheduledTaskRow = task?.sendsFirst
      ? known
      : {
          ...known,
          enabled: 0,
          next_run_at: null,
          last_run_status: known.last_run_status === "running" ? "never" : known.last_run_status,
        };
    // In place: what waits of its calls goes with a row that is deleted.
    yield* sql`
      INSERT INTO scheduled_tasks (${columns})
      VALUES (${sql.csv(COLUMNS.map((key: Column) => sql`${row[key]}`))})
      ON CONFLICT (task_id) DO UPDATE SET ${sql.literal(
        COLUMNS.filter((key) => key !== "task_id")
          .map((key) => `${key} = excluded.${key}`)
          .join(", "),
      )}
    `;
    const mirrored = yield* writeMirrored({ ...withoutSecrets(row) });
    yield* sql`UPDATE automation_tasks SET mirrored_json = ${mirrored} WHERE task_id = ${taskId}`;
  });

  /** Writes the copy again after a change made to the automation; `graph` when it is a new one. */
  const mirror = Effect.fnUntraced(function* (id: AutomationId, graph?: AutomationGraph) {
    for (const loaded of yield* load(sql`t.automation_id = ${id}`)) {
      const published =
        graph === undefined ? yield* graphAt(id, loaded.version) : Option.some(graph);
      yield* copy(
        loaded.task_id,
        Option.isNone(published) ? null : storedAs(loaded, published.value),
      );
    }
  });

  /** Deletes the stored calls `which`, and gives how many. What was sent can be sent again, as after a failure. */
  const refuseWhere = Effect.fnUntraced(function* (which: Statement.Fragment, error: string) {
    const dropped = yield* sql<{ readonly id: string }>`
      DELETE FROM scheduled_task_webhook_pending WHERE ${which} RETURNING delivery_id AS id
    `;
    if (dropped.length === 0) return 0;
    const ids = sql.in(dropped.map((call) => call.id));
    yield* sql`
      UPDATE scheduled_task_webhook_deliveries
      SET outcome = 'dispatch_failed', error = ${error}
      WHERE delivery_id IN ${ids}
    `;
    yield* sql`DELETE FROM scheduled_task_webhook_replay_keys WHERE delivery_id IN ${ids}`;
    return dropped.length;
  });
  /** The same because of a new version, and the history says so. */
  const dropWhere = Effect.fnUntraced(function* (
    id: AutomationId,
    which: Statement.Fragment,
    at: string,
  ) {
    const dropped = yield* refuseWhere(which, TRIGGER_CHANGED);
    if (dropped === 0) return;
    const { code, count, reason } = droppedByPublishing(dropped);
    yield* sql`
      INSERT INTO automation_events (
        automation_id, kind, reason, about_json, first_at, last_at, count
      ) VALUES (${id}, 'skipped', ${reason}, ${`{"code":"${code}","count":${count}}`}, ${at}, ${at}, 1)
    `;
  });
  /**
   * Calls no longer start a task: those that wait are deleted with the version that says so, or
   * they would go once calls start it again.
   */
  const dropCalls = (id: AutomationId, taskId: string, at: string) =>
    dropWhere(id, sql`task_id = ${taskId} AND ${isCallWaiting(sql)}`, at);
  /** The same for one that was taken in hand by then, and that nothing started after all. */
  const dropCall = (id: AutomationId, deliveryId: string, at: string) =>
    sql.withTransaction(dropWhere(id, sql`delivery_id = ${deliveryId}`, at));
  /** The task is paused with all the others: its calls that wait never go, even once it is on again. */
  const refuseCalls = (id: AutomationId) =>
    refuseWhere(
      sql`task_id IN (SELECT task_id FROM automation_tasks WHERE automation_id = ${id})
        AND ${isCallWaiting(sql)}`,
      TASK_PAUSED,
    );

  /**
   * After its automation was turned on or off, or published: its thread, its next time, then its
   * copy. A time it missed is past, as after an edit in the settings.
   */
  const settled = Effect.fnUntraced(function* (
    id: AutomationId,
    now: DateTime.DateTime,
    graph?: { readonly published: AutomationGraph; readonly before: AutomationGraph | null },
  ) {
    const at = DateTime.formatIso(DateTime.toUtc(now));
    yield* sql`UPDATE automation_tasks SET updated_at = ${at} WHERE automation_id = ${id}`;
    for (const loaded of yield* load(sql`t.automation_id = ${id}`)) {
      const published =
        graph === undefined ? yield* graphAt(id, loaded.version) : Option.some(graph.published);
      const task = Option.isNone(published) ? null : storedAs(loaded, published.value);
      const before = graph?.before ? settingsOf(loaded.name, graph.before) : null;
      if (graph !== undefined && task !== null && leavesThread(before, task.row)) {
        yield* sql`UPDATE automation_tasks SET thread_id = NULL WHERE automation_id = ${id}`;
      }
      const decoded = task === null ? Option.none() : yield* Effect.option(decodeRow(task.row));
      // Its address and key go with the calls: started by them again, it gets new ones.
      if (graph !== undefined && !takesTaskCalls(graph.published.trigger)) {
        yield* dropCalls(id, loaded.task_id, at);
        yield* sql`
          UPDATE automation_tasks SET webhook_token = NULL, webhook_secret = NULL
          WHERE automation_id = ${id}
        `;
      }
      // Only another time restarts the clock: changing the prompt neither delays a run nor repeats it.
      if (before === null || before.schedule_json !== task?.row.schedule_json) {
        const next = Option.isNone(decoded) ? null : nextRunAt(decoded.value, now);
        yield* sql`UPDATE automation_tasks SET next_run_at = ${next} WHERE automation_id = ${id}`;
      }
    }
    yield* mirror(id, graph?.published);
  });

  const setEnabled = (id: AutomationId, isOn: boolean, at: string, by: string | null) =>
    isOn
      ? sql`
          UPDATE automations SET enabled = 1, paused_at = NULL, paused_by = NULL,
            starts_counted_from = ${at}, turned_on_at = ${at}, updated_at = ${at}
          WHERE automation_id = ${id}
        `
      : sql`
          UPDATE automations SET enabled = 0, paused_at = COALESCE(paused_at, ${at}),
            paused_by = ${by}, updated_at = ${at}
          WHERE automation_id = ${id}
        `;
  const writeState = (id: AutomationId, row: ScheduledTaskRow) => sql`
    UPDATE automation_tasks SET ${sql.csv(
      STATE.map((key) => sql`${sql.literal(key)} = ${row[key]}`),
    )} WHERE automation_id = ${id}
  `;

  const add = Effect.fnUntraced(function* (row: ScheduledTaskRow, by: string | null = null) {
    const unreadable = new TaskUnreadableError({ taskId: row.task_id });
    const graph = yield* withSettings(BARE, row).pipe(Effect.mapError(() => unreadable));
    if (
      Option.isNone(yield* Effect.option(decodeRow(row))) ||
      automationProblems(graph, { publishing: true }).length > 0
    ) {
      return yield* unreadable;
    }
    const id = yield* input.newId;
    // Not held to the size an editor may save: a task is brought over whole, or it would be lost.
    const json = yield* encodeGraph(graph);
    yield* sql`
      INSERT INTO automations (
        automation_id, name, enabled, published_version, draft_json, draft_updated_at,
        created_at, updated_at, paused_at, paused_by
      ) VALUES (
        ${id}, ${nameOf(row.title)}, ${row.enabled}, 1, ${json}, ${row.updated_at},
        ${row.created_at}, ${row.updated_at}, ${row.enabled === 1 ? null : row.updated_at},
        ${row.enabled === 1 ? null : by}
      )
    `;
    yield* sql`
      INSERT INTO automation_versions (automation_id, version, graph_json, published_at)
      VALUES (${id}, 1, ${json}, ${row.updated_at})
    `;
    yield* sql`
      INSERT INTO automation_tasks (automation_id, task_id, created_by, creation_source)
      VALUES (${id}, ${row.task_id}, ${row.created_by}, ${row.creation_source})
    `;
    yield* writeState(id, row);
    const task: StoredTask = {
      automationId: id,
      row,
      missedWhileOff: false,
      addedSteps: 0,
      sendsFirst: true,
    };
    yield* copy(row.task_id, task);
    return task;
  });

  /** Makes `task` what `row` says, in a new version when its settings change. */
  const put = Effect.fnUntraced(function* (
    task: StoredTask,
    row: ScheduledTaskRow,
    by: string | null = null,
  ) {
    const { automationId: id } = task;
    const changed = changedSettings(task.row, row);
    const isPublished = Object.keys(changed).length > 0;
    if (isPublished) {
      const [stored] = yield* sql<{
        readonly version: number;
        readonly draft: string;
        readonly published: string;
      }>`
        SELECT v.version, a.draft_json AS draft, v.graph_json AS published
        FROM automations a JOIN automation_versions v
          ON v.automation_id = a.automation_id AND v.version = a.published_version
        WHERE a.automation_id = ${id}
      `;
      const graph = stored === undefined ? Option.none() : readGraph(stored.published);
      if (stored === undefined || Option.isNone(graph)) {
        return yield* new TaskUnreadableError({ taskId: row.task_id });
      }
      const next = yield* withSettings(graph.value, changed, task.row.title);
      const json = yield* encodeGraph(next);
      // What the owner is still writing keeps what is theirs, and takes what changed.
      const draft = stored.draft === stored.published ? Option.none() : readGraph(stored.draft);
      const draftJson = Option.isNone(draft)
        ? json
        : yield* encodeGraph(yield* withSettings(draft.value, changed, task.row.title));
      yield* sql`
        INSERT INTO automation_versions (automation_id, version, graph_json, published_at)
        VALUES (${id}, ${stored.version + 1}, ${json}, ${row.updated_at})
      `;
      yield* sql`
        UPDATE automations SET
          ${changed.title === undefined ? sql`` : sql`name = ${nameOf(changed.title)},`}
          published_version = ${stored.version + 1}, draft_json = ${draftJson},
          draft_revision = draft_revision + 1, draft_updated_at = ${row.updated_at},
          updated_at = ${row.updated_at}
        WHERE automation_id = ${id}
      `;
      if (!takesTaskCalls(next.trigger)) yield* dropCalls(id, row.task_id, row.updated_at);
    }
    if (row.enabled !== task.row.enabled) {
      yield* setEnabled(id, row.enabled === 1, row.updated_at, by);
    }
    yield* writeState(id, row);
    const next: StoredTask = { ...task, row };
    yield* copy(row.task_id, next);
    return { task: next, isPublished };
  });

  /** The bot that wrote `prompt` for a task of `id`; null when a person did. */
  const writerOf = (id: AutomationId, prompt: string) =>
    sql<{ readonly botId: BotId }>`
      SELECT bot_id AS "botId" FROM automation_bot_prompts
      WHERE automation_id = ${id} AND prompt = ${prompt}
    `.pipe(Effect.map(([row]) => row?.botId ?? null));
  const noteWriter = (id: AutomationId, prompt: string, botId: string) => sql`
    INSERT INTO automation_bot_prompts (automation_id, prompt, bot_id)
    VALUES (${id}, ${prompt}, ${botId})
    ON CONFLICT (automation_id, prompt) DO UPDATE SET bot_id = excluded.bot_id
  `;

  /** Who paused it; null for a person, or when nothing says who did. */
  const pauserOf = (id: AutomationId) =>
    sql<{ readonly pausedBy: string | null }>`
      SELECT paused_by AS "pausedBy" FROM automations WHERE automation_id = ${id}
    `.pipe(Effect.map(([row]) => row?.pausedBy ?? null));

  /**
   * What a task becomes, from what it is now, in one transaction: undefined leaves it as it is.
   * A task that is not there yet is made. `agent` is who writes, when that is not the owner: a
   * prompt it changes is noted as its bot's, and one that was a bot's stays so under any agent.
   * A bot turns on only what it paused itself: it changes any other, which stays paused.
   */
  const change = <E>(
    taskId: string,
    next: (task: StoredTask | undefined) => Effect.Effect<ScheduledTaskRow | undefined, E>,
    agent?: AgentWriter,
    /** Where it is put, for when no bot says it. One a bot makes is put in that bot's space. */
    spaceId?: SpaceId,
  ) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const task = yield* get(taskId);
          const asked = yield* next(task);
          if (asked === undefined) return { task, written: null };
          const by = agent?.botId == null ? null : pausedByBot(agent.botId);
          const staysPaused =
            by !== null &&
            task?.row.enabled === 0 &&
            asked.enabled === 1 &&
            (yield* pauserOf(task.automationId)) !== by;
          const row = staysPaused ? { ...asked, enabled: 0, next_run_at: null } : asked;
          const writer =
            agent === undefined || task?.row.prompt === row.prompt
              ? null
              : (agent.botId ??
                (task === undefined ? null : yield* writerOf(task.automationId, task.row.prompt)));
          const { isPublished, task: changed } =
            task === undefined
              ? { isPublished: true, task: yield* add(row, by) }
              : yield* put(task, row, by);
          if (writer !== null) yield* noteWriter(changed.automationId, row.prompt, writer);
          const maker = task === undefined ? (agent?.botId ?? null) : null;
          if (spaceId !== undefined || maker !== null) {
            yield* sql`
              UPDATE automations SET space_id = COALESCE(
                ${spaceId ?? null}, (SELECT space_id FROM space_bots WHERE bot_id = ${maker})
              )
              WHERE automation_id = ${changed.automationId}
            `;
          }
          return { task: changed, written: { isPublished } };
        }),
      )
      .pipe(
        Effect.tap(({ written }) => (written === null ? Effect.void : input.told(written))),
        Effect.map(({ task, written }) => ({ task, isWritten: written !== null })),
      );

  /** Writes in the history that the server was off at a time: one line while nothing else is said. */
  const noteMissed = Effect.fnUntraced(function* (id: AutomationId, at: string) {
    const again = yield* sql`
      UPDATE automation_events SET last_at = ${at}, count = count + 1
      WHERE kind = ${MISSED} AND json_extract(about_json, '$.code') = ${WHILE_OFF}
        AND event_id = (
          SELECT MAX(event_id) FROM automation_events WHERE automation_id = ${id}
        )
      RETURNING event_id
    `;
    if (again.length > 0) return;
    yield* sql`
      INSERT INTO automation_events (
        automation_id, kind, reason, about_json, first_at, last_at, count
      ) VALUES (
        ${id}, ${MISSED},
        'The server was asleep or off at that time, and missed times are skipped.',
        ${`{"code":"${WHILE_OFF}"}`}, ${at}, ${at}, 1
      )
    `;
  });

  /** Takes a task's copy away, with what was received at its address. */
  const forget = Effect.fnUntraced(function* (id: AutomationId) {
    yield* sql`
      DELETE FROM scheduled_task_webhook_deliveries
      WHERE task_id IN (SELECT task_id FROM automation_tasks WHERE automation_id = ${id})
    `;
    yield* sql`
      DELETE FROM scheduled_tasks
      WHERE task_id IN (SELECT task_id FROM automation_tasks WHERE automation_id = ${id})
    `;
  });
  const drop = Effect.fnUntraced(function* (id: AutomationId) {
    yield* forget(id);
    yield* sql`DELETE FROM automation_tasks WHERE automation_id = ${id}`;
    yield* sql`DELETE FROM automation_versions WHERE automation_id = ${id}`;
    yield* sql`DELETE FROM automations WHERE automation_id = ${id}`;
  });
  /** Deletes the tasks that are still as `isGone` finds them, and gives them. */
  const remove = (isGone: (task: StoredTask) => boolean) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const gone = (yield* read(sql`1 = 1`)).filter(isGone);
          yield* Effect.forEach(gone, ({ automationId }) => drop(automationId), { discard: true });
          return gone;
        }),
      )
      .pipe(
        Effect.tap((gone) => (gone.length === 0 ? Effect.void : input.told({ isPublished: true }))),
      );

  /** The columns of `row` an earlier Yunoo wrote since the copy was made. */
  const changedIn = (
    row: ScheduledTaskRow,
    mirrored: Readonly<Record<string, string | number | null>>,
    ours: Pick<ScheduledTaskRow, (typeof SECRETS)[number]>,
  ): Partial<ScheduledTaskRow> =>
    Object.fromEntries(
      COLUMNS.filter((key) =>
        key === "webhook_token" || key === "webhook_secret"
          ? row[key] !== ours[key]
          : row[key] !== mirrored[key],
      ).map((key) => [key, row[key]]),
    );

  /** Adds a task an earlier Yunoo saved without who wrote its prompt: a bot's counts as the bot's. */
  const addUnsigned = Effect.fnUntraced(function* (row: ScheduledTaskRow) {
    const { automationId } = yield* add(row);
    if (row.bot_id !== null) yield* noteWriter(automationId, row.prompt, row.bot_id);
  });

  /**
   * Once at each start, before anything runs. A task no automation holds yet is brought over; of
   * one that is held, what an earlier Yunoo changed in the copy is taken, and the rest stays.
   */
  const reconcileOne = Effect.fnUntraced(function* (taskId: string, now: DateTime.Zoned) {
    const [row] = yield* copyOf(taskId);
    const [held] = yield* sql<{
      readonly id: AutomationId;
      readonly mirrored: string | null;
    }>`
      SELECT automation_id AS id, mirrored_json AS mirrored
      FROM automation_tasks WHERE task_id = ${taskId}
    `;
    if (held === undefined) {
      if (row !== undefined) yield* addUnsigned(row);
      return;
    }
    const mirrored = Option.flatMap(Option.fromNullishOr(held.mirrored), readMirrored);
    if (Option.isNone(mirrored)) return;
    // Left without a copy: an earlier Yunoo deleted it. With another, it made it anew.
    if (row === undefined) return yield* drop(held.id);
    if (row.created_at !== mirrored.value["created_at"]) {
      yield* drop(held.id);
      yield* addUnsigned(row);
      return;
    }
    const [ours] = yield* load(sql`t.task_id = ${taskId}`);
    if (ours === undefined) return;
    const changed = changedIn(row, mirrored.value, ours);
    if (Object.keys(changed).length === 0) return;
    const task = yield* get(taskId);
    if (task === undefined) return yield* mirror(held.id);
    const merged = { ...task.row, ...changed };
    const readable = yield* Effect.option(decodeRow(merged));
    if (Option.isNone(readable)) return yield* new TaskUnreadableError({ taskId });
    yield* put(task, {
      ...merged,
      // The copy of one that was paused for its first step has no time to go by.
      ...(changed.schedule_json !== undefined && changed.next_run_at === undefined
        ? { next_run_at: nextRunAt(readable.value, now) }
        : {}),
    });
    const bot = merged.bot_id ?? task.row.bot_id;
    if (changed.prompt !== undefined && bot !== null) {
      yield* noteWriter(held.id, merged.prompt, bot);
    }
    if (changed.last_run_at === undefined && changed.last_run_status === undefined) return;
    yield* sql`
      UPDATE automation_tasks SET taken_at = ${DateTime.formatIso(DateTime.toUtc(now))}
      WHERE automation_id = ${held.id}
    `;
  });

  /** Gives whether all of it is done: what storage refused is to be asked again. */
  const reconcile = Effect.gen(function* () {
    const now = yield* DateTime.withCurrentZoneLocal(DateTime.nowInCurrentZone);
    let isDone = true;
    const alone = (taskId: string, write: Effect.Effect<void, StoreError | TaskUnreadableError>) =>
      sql.withTransaction(write).pipe(
        // One that cannot be brought over stays as it was, and keeps none of the others.
        Effect.catch((error) => {
          if (error._tag === "TaskUnreadableError") {
            return Effect.logWarning(
              "A scheduled task cannot be read: it stays in its old table, and does not run",
              { taskId },
            );
          }
          isDone = false;
          return Effect.logWarning("A scheduled task was not brought over to automations yet", {
            taskId,
            cause: error,
          });
        }),
      );
    const known = yield* sql<{ readonly task_id: string }>`
      SELECT task_id FROM scheduled_tasks WHERE task_id IS NOT NULL
      UNION SELECT task_id FROM automation_tasks
    `;
    for (const { task_id: taskId } of known) {
      yield* alone(taskId, reconcileOne(taskId, now));
    }
    return isDone;
  });

  return {
    all: read(sql`1 = 1`),
    due: (now: string) =>
      read(sql`
        a.enabled = 1 AND t.next_run_at IS NOT NULL AND t.next_run_at <= ${now}
          AND t.last_run_status <> 'running'
      `).pipe(
        Effect.map((tasks) =>
          tasks.toSorted((left, right) =>
            (left.row.next_run_at ?? "") < (right.row.next_run_at ?? "") ? -1 : 1,
          ),
        ),
      ),
    /** The first time one of them is due, as text; null while none is planned. */
    nextDue: Effect.map(
      sql<{ readonly next: string | null }>`
        SELECT MIN(t.next_run_at) AS "next"
        FROM automation_tasks t JOIN automations a ON a.automation_id = t.automation_id
        WHERE a.enabled = 1 AND t.next_run_at IS NOT NULL AND t.last_run_status <> 'running'
      `,
      ([row]) => row?.next ?? null,
    ),
    get: (taskId: string) => get(taskId),
    writerOf,
    change,
    noteMissed,
    dropCall,
    refuseCalls,
    remove,
    reconcile,
    mirror,
    settled,
    forget,
  };
};
export type TaskStore = ReturnType<typeof makeTaskStore>;
