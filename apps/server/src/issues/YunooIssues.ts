import {
  type ProjectId,
  type YunooIssue,
  type YunooIssueActivity,
  YunooIssueActor,
  YunooIssueChange,
  type YunooIssueComment,
  type YunooIssueCommentInput,
  type YunooIssueCreateInput,
  type YunooIssueDetail,
  YunooIssueError,
  type YunooIssueEvent,
  YunooIssueId,
  type YunooIssueListInput,
  YunooIssue as YunooIssueSchema,
  type YunooIssueSetProjectKeyInput,
  type YunooIssueUpdateInput,
  YunooIssueView,
  type YunooIssueViewSaveInput,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import * as Bots from "../bots/Bots.ts";
import * as ProjectService from "../project/ProjectService.ts";

const ActorJson = Schema.fromJsonString(YunooIssueActor);
const AssigneeJson = Schema.fromJsonString(Schema.NullOr(YunooIssueActor));
const LabelsJson = Schema.fromJsonString(YunooIssueSchema.fields.labels);
const ChangeJson = Schema.fromJsonString(YunooIssueChange);
const encodeActor = Schema.encodeEffect(ActorJson);
const encodeAssignee = Schema.encodeEffect(AssigneeJson);
const encodeLabels = Schema.encodeEffect(LabelsJson);
const encodeChange = Schema.encodeEffect(ChangeJson);

const StoredIssue = Schema.Struct({
  ...YunooIssueSchema.fields,
  assignee: AssigneeJson,
  labels: LabelsJson,
  createdBy: ActorJson,
});
const decodeIssues = Schema.decodeEffect(Schema.Array(StoredIssue));

const StoredEntry = Schema.Struct({
  id: Schema.String,
  actor: ActorJson,
  body: Schema.NullOr(Schema.String),
  change: Schema.NullOr(ChangeJson),
  createdAt: Schema.String,
});
const decodeEntries = Schema.decodeEffect(Schema.Array(StoredEntry));

const StoredView = Schema.Struct({
  ...YunooIssueView.fields,
  filters: Schema.fromJsonString(YunooIssueView.fields.filters),
});
const decodeViews = Schema.decodeEffect(Schema.Array(StoredView));
const encodeFilters = Schema.encodeEffect(Schema.fromJsonString(YunooIssueView.fields.filters));

const sameActor = Schema.toEquivalence(Schema.NullOr(YunooIssueActor));
const IDENTIFIER = /^([A-Z][A-Z0-9]*)-(\d+)$/;

/** The first three letters of the project's name, or `ISS` for a name without any. */
const defaultProjectKey = (name: string) =>
  name
    .normalize("NFD")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 3) || "ISS";

export class YunooIssues extends Context.Service<
  YunooIssues,
  {
    /** A bot sees only its projects' issues. */
    readonly list: (
      input: YunooIssueListInput,
      actor: YunooIssueActor,
    ) => Effect.Effect<ReadonlyArray<YunooIssue>, YunooIssueError>;
    /** `ref` is the issue's id or its identifier, as `YUN-12`; so is every `id` input. */
    readonly get: (
      ref: string,
      actor: YunooIssueActor,
    ) => Effect.Effect<YunooIssueDetail, YunooIssueError>;
    readonly create: (
      input: YunooIssueCreateInput,
      actor: YunooIssueActor,
    ) => Effect.Effect<YunooIssue, YunooIssueError>;
    readonly update: (
      input: YunooIssueUpdateInput,
      actor: YunooIssueActor,
    ) => Effect.Effect<YunooIssue, YunooIssueError>;
    readonly comment: (
      input: YunooIssueCommentInput,
      actor: YunooIssueActor,
    ) => Effect.Effect<YunooIssueComment, YunooIssueError>;
    /** Cancels the issue: its number, comments and activity stay. */
    readonly remove: (
      ref: string,
      actor: YunooIssueActor,
    ) => Effect.Effect<YunooIssue, YunooIssueError>;
    /** Adds an activity entry that no field change makes, as a bot's task starting. */
    readonly record: (
      id: YunooIssueId,
      actor: YunooIssueActor,
      change: YunooIssueChange,
    ) => Effect.Effect<void, YunooIssueError>;
    readonly setProjectKey: (
      input: YunooIssueSetProjectKeyInput,
    ) => Effect.Effect<ReadonlyArray<YunooIssue>, YunooIssueError>;
    /** Every saved view, oldest first. */
    readonly views: Effect.Effect<ReadonlyArray<YunooIssueView>, YunooIssueError>;
    readonly saveView: (
      input: YunooIssueViewSaveInput,
    ) => Effect.Effect<YunooIssueView, YunooIssueError>;
    readonly deleteView: (id: string) => Effect.Effect<YunooIssueView, YunooIssueError>;
    /** Every issue and view first, then each one that is added or changes. */
    readonly events: Stream.Stream<YunooIssueEvent, YunooIssueError>;
  }
>()("yunoo/issues/YunooIssues") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bots = yield* Bots.Bots;
  const projects = yield* ProjectService.ProjectService;
  const random = yield* SecureRandom.SecureRandom;
  const changes = yield* PubSub.unbounded<YunooIssueEvent>();
  // Numbering reads then bumps a project's counter, and an update reads then writes an issue.
  const writes = yield* Semaphore.make(1);

  const refuse = (message: string) => new YunooIssueError({ reason: "refused", message });
  const notFound = (message: string) => new YunooIssueError({ reason: "not-found", message });
  const stored = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.tapError((cause) => Effect.logWarning("the issue store failed", { cause })),
      Effect.mapError(
        () => new YunooIssueError({ reason: "storage", message: "The issue store failed." }),
      ),
    );
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const newId = random.uuidV4();
  const publish = (issue: YunooIssue) => PubSub.publish(changes, { type: "upserted", issue });

  const select = sql`
    SELECT
      i.issue_id AS "id", i.project_id AS "projectId", i.number,
      p.issue_key || '-' || i.number AS "identifier", i.title, i.description, i.status,
      i.priority, i.assignee_json AS "assignee", i.labels_json AS "labels",
      i.created_by_json AS "createdBy", i.pull_request_url AS "pullRequestUrl",
      i.created_at AS "createdAt", i.updated_at AS "updatedAt"
    FROM yunoo_issues i JOIN yunoo_issue_projects p ON p.project_id = i.project_id
  `;
  const issues = (where: Statement.Fragment) =>
    stored(sql<typeof StoredIssue.Encoded>`${select} ${where}`.pipe(Effect.flatMap(decodeIssues)));
  const NEWEST_FIRST = sql`ORDER BY i.created_at DESC, i.number DESC`;

  const find = Effect.fn("YunooIssues.find")(function* (ref: string) {
    const identifier = IDENTIFIER.exec(ref);
    const found = yield* issues(
      identifier === null
        ? sql`WHERE i.issue_id = ${ref}`
        : sql`WHERE i.number = ${Number(identifier[2])} AND i.project_id = (
            SELECT project_id FROM yunoo_issue_project_keys WHERE issue_key = ${identifier[1]}
          )`,
    );
    return found[0] ?? (yield* notFound(`There is no issue ${ref}.`));
  });

  /** The projects a bot may work in, or null for the owner, who may work in all of them. */
  const reach = (actor: YunooIssueActor) =>
    actor.type === "owner"
      ? Effect.succeed(null)
      : bots.get(actor.botId).pipe(
          Effect.map((bot) => ({ name: bot.name, projects: new Set(bot.projects) })),
          Effect.mapError(() => refuse(`There is no bot ${actor.botId}.`)),
        );

  const allow = Effect.fn("YunooIssues.allow")(function* (
    actor: YunooIssueActor,
    projectId: ProjectId,
  ) {
    const bot = yield* reach(actor);
    if (bot !== null && !bot.projects.has(projectId)) {
      return yield* refuse(`${bot.name} can only work on issues of its own projects.`);
    }
  });

  const checkAssignee = (assignee: YunooIssueActor | null | undefined) =>
    assignee?.type === "bot"
      ? bots.get(assignee.botId).pipe(
          Effect.asVoid,
          Effect.mapError(() => refuse(`There is no bot ${assignee.botId}.`)),
        )
      : Effect.void;

  const insertEntry = Effect.fn("YunooIssues.insertEntry")(function* (
    issueId: YunooIssueId,
    entry: {
      readonly id: string;
      readonly actor: YunooIssueActor;
      readonly createdAt: string;
      readonly body?: string;
      readonly change?: YunooIssueChange;
    },
  ) {
    const actor = yield* encodeActor(entry.actor);
    const change = entry.change === undefined ? null : yield* encodeChange(entry.change);
    yield* sql`
      INSERT INTO yunoo_issue_entries (entry_id, issue_id, actor_json, body, change_json, created_at)
      VALUES (${entry.id}, ${issueId}, ${actor}, ${entry.body ?? null}, ${change}, ${entry.createdAt})
    `;
  });

  /** A free key for a project's first issue: `YUN`, then `YUN2`, `YUN3`... */
  const freeKey = Effect.fn("YunooIssues.freeKey")(function* (name: string) {
    const base = defaultProjectKey(name);
    const taken = yield* sql<{ readonly key: string }>`
      SELECT issue_key AS "key" FROM yunoo_issue_project_keys WHERE issue_key LIKE ${`${base}%`}
    `;
    const keys = new Set(taken.map((row) => row.key));
    let key = base;
    for (let suffix = 2; keys.has(key); suffix++) key = `${base}${suffix}`;
    return key;
  });

  const projectName = Effect.fn("YunooIssues.projectName")(function* (projectId: ProjectId) {
    const shell = yield* stored(projects.getShell(projectId));
    if (Option.isNone(shell)) return yield* notFound(`There is no project ${projectId}.`);
    return shell.value.title;
  });

  const list = Effect.fn("YunooIssues.list")(function* (
    input: YunooIssueListInput,
    actor: YunooIssueActor,
  ) {
    const bot = yield* reach(actor);
    if (input.projectId !== undefined) yield* allow(actor, input.projectId);
    // ponytail: filters run in memory; move them to SQL if a project grows past a few thousand issues.
    const found = yield* issues(
      input.projectId === undefined
        ? NEWEST_FIRST
        : sql`WHERE i.project_id = ${input.projectId} ${NEWEST_FIRST}`,
    );
    return found.filter(
      (issue) =>
        (bot === null || bot.projects.has(issue.projectId)) &&
        (input.status === undefined || input.status.includes(issue.status)) &&
        (input.priority === undefined || input.priority.includes(issue.priority)) &&
        (input.assignee === undefined || sameActor(input.assignee, issue.assignee)) &&
        (input.labels === undefined ||
          input.labels.length === 0 ||
          input.labels.some((label) => issue.labels.includes(label))),
    );
  });

  const get = Effect.fn("YunooIssues.get")(function* (ref: string, actor: YunooIssueActor) {
    const issue = yield* find(ref);
    yield* allow(actor, issue.projectId);
    const entries = yield* stored(
      sql<typeof StoredEntry.Encoded>`
        SELECT entry_id AS "id", actor_json AS "actor", body, change_json AS "change",
          created_at AS "createdAt"
        FROM yunoo_issue_entries WHERE issue_id = ${issue.id} ORDER BY created_at, rowid
      `.pipe(Effect.flatMap(decodeEntries)),
    );
    const comments: Array<YunooIssueComment> = [];
    const activity: Array<YunooIssueActivity> = [];
    for (const { id, actor: author, body, change, createdAt } of entries) {
      if (change !== null) activity.push({ id, actor: author, change, createdAt });
      else if (body !== null) comments.push({ id, author, body, createdAt });
    }
    return { issue, comments, activity };
  });

  const create = Effect.fn("YunooIssues.create")(function* (
    input: YunooIssueCreateInput,
    actor: YunooIssueActor,
  ) {
    yield* allow(actor, input.projectId);
    yield* checkAssignee(input.assignee);
    const name = yield* projectName(input.projectId);
    const id = YunooIssueId.make(yield* newId);
    const createdAt = yield* now;
    yield* stored(
      sql.withTransaction(
        Effect.gen(function* () {
          const known = yield* sql`
              SELECT 1 FROM yunoo_issue_projects WHERE project_id = ${input.projectId}
            `;
          if (known.length === 0) {
            const key = yield* freeKey(name);
            yield* sql`
                INSERT INTO yunoo_issue_projects (project_id, issue_key, last_number)
                VALUES (${input.projectId}, ${key}, 0)
              `;
            yield* sql`
                INSERT INTO yunoo_issue_project_keys (issue_key, project_id)
                VALUES (${key}, ${input.projectId})
              `;
          }
          yield* sql`
              UPDATE yunoo_issue_projects SET last_number = last_number + 1
              WHERE project_id = ${input.projectId}
            `;
          const assignee = yield* encodeAssignee(input.assignee ?? null);
          const labels = yield* encodeLabels([...new Set(input.labels ?? [])]);
          const createdBy = yield* encodeActor(actor);
          yield* sql`
              INSERT INTO yunoo_issues (
                issue_id, project_id, number, title, description, status, priority, assignee_json,
                labels_json, created_by_json, pull_request_url, created_at, updated_at
              ) SELECT
                ${id}, ${input.projectId}, last_number, ${input.title}, ${input.description ?? ""},
                ${input.status ?? "backlog"}, ${input.priority ?? "none"}, ${assignee}, ${labels},
                ${createdBy}, ${input.pullRequestUrl ?? null}, ${createdAt}, ${createdAt}
              FROM yunoo_issue_projects WHERE project_id = ${input.projectId}
            `;
        }),
      ),
    );
    const issue = yield* find(id);
    yield* publish(issue);
    return issue;
  }, writes.withPermits(1));

  const update = Effect.fn("YunooIssues.update")(function* (
    input: YunooIssueUpdateInput,
    actor: YunooIssueActor,
  ) {
    const current = yield* find(input.id);
    yield* allow(actor, current.projectId);
    yield* checkAssignee(input.assignee);
    const next: YunooIssue = {
      ...current,
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.description === undefined ? {} : { description: input.description }),
      ...(input.status === undefined ? {} : { status: input.status }),
      ...(input.priority === undefined ? {} : { priority: input.priority }),
      ...(input.assignee === undefined ? {} : { assignee: input.assignee }),
      ...(input.labels === undefined ? {} : { labels: [...new Set(input.labels)] }),
      ...(input.pullRequestUrl === undefined ? {} : { pullRequestUrl: input.pullRequestUrl }),
    };
    const recorded: Array<YunooIssueChange> = [];
    if (next.status !== current.status) {
      recorded.push({ field: "status", from: current.status, to: next.status });
    }
    if (next.priority !== current.priority) {
      recorded.push({ field: "priority", from: current.priority, to: next.priority });
    }
    if (!sameActor(next.assignee, current.assignee)) {
      recorded.push({ field: "assignee", from: current.assignee, to: next.assignee });
    }
    if (next.pullRequestUrl !== current.pullRequestUrl) {
      recorded.push({
        field: "pullRequestUrl",
        from: current.pullRequestUrl,
        to: next.pullRequestUrl,
      });
    }
    const unchanged =
      recorded.length === 0 &&
      next.title === current.title &&
      next.description === current.description &&
      next.labels.join("\n") === current.labels.join("\n");
    if (unchanged) return current;
    const updatedAt = yield* now;
    const entryIds = yield* Effect.forEach(recorded, () => newId);
    yield* stored(
      sql.withTransaction(
        Effect.gen(function* () {
          const assignee = yield* encodeAssignee(next.assignee);
          const labels = yield* encodeLabels(next.labels);
          yield* sql`
              UPDATE yunoo_issues SET
                title = ${next.title}, description = ${next.description}, status = ${next.status},
                priority = ${next.priority}, assignee_json = ${assignee}, labels_json = ${labels},
                pull_request_url = ${next.pullRequestUrl}, updated_at = ${updatedAt}
              WHERE issue_id = ${current.id}
            `;
          yield* Effect.forEach(recorded, (change, index) =>
            insertEntry(current.id, {
              id: entryIds[index] ?? "",
              actor,
              change,
              createdAt: updatedAt,
            }),
          );
        }),
      ),
    );
    const issue = { ...next, updatedAt };
    yield* publish(issue);
    return issue;
  }, writes.withPermits(1));

  const comment = Effect.fn("YunooIssues.comment")(function* (
    input: YunooIssueCommentInput,
    actor: YunooIssueActor,
  ) {
    const issue = yield* find(input.id);
    yield* allow(actor, issue.projectId);
    const created: YunooIssueComment = {
      id: yield* newId,
      author: actor,
      body: input.body,
      createdAt: yield* now,
    };
    yield* stored(
      sql.withTransaction(
        Effect.andThen(
          insertEntry(issue.id, {
            id: created.id,
            actor,
            body: created.body,
            createdAt: created.createdAt,
          }),
          sql`UPDATE yunoo_issues SET updated_at = ${created.createdAt} WHERE issue_id = ${issue.id}`,
        ),
      ),
    );
    yield* publish({ ...issue, updatedAt: created.createdAt });
    return created;
  }, writes.withPermits(1));

  const record = Effect.fn("YunooIssues.record")(function* (
    id: YunooIssueId,
    actor: YunooIssueActor,
    change: YunooIssueChange,
  ) {
    const issue = yield* find(id);
    const entry = { id: yield* newId, actor, change, createdAt: yield* now };
    yield* stored(
      sql.withTransaction(
        Effect.andThen(
          insertEntry(issue.id, entry),
          sql`UPDATE yunoo_issues SET updated_at = ${entry.createdAt} WHERE issue_id = ${issue.id}`,
        ),
      ),
    );
    yield* publish({ ...issue, updatedAt: entry.createdAt });
  }, writes.withPermits(1));

  const setProjectKey = Effect.fn("YunooIssues.setProjectKey")(function* (
    input: YunooIssueSetProjectKeyInput,
  ) {
    yield* projectName(input.projectId);
    const owner = yield* stored(
      sql<{ readonly projectId: string }>`
          SELECT project_id AS "projectId" FROM yunoo_issue_project_keys
          WHERE issue_key = ${input.key}
        `,
    );
    if (owner[0] !== undefined && owner[0].projectId !== input.projectId) {
      return yield* refuse(`Another project uses or used the key ${input.key}.`);
    }
    yield* stored(
      sql.withTransaction(
        Effect.andThen(
          sql`
            INSERT INTO yunoo_issue_projects (project_id, issue_key, last_number)
            VALUES (${input.projectId}, ${input.key}, 0)
            ON CONFLICT (project_id) DO UPDATE SET issue_key = excluded.issue_key
          `,
          sql`
            INSERT INTO yunoo_issue_project_keys (issue_key, project_id)
            VALUES (${input.key}, ${input.projectId})
            ON CONFLICT (issue_key) DO NOTHING
          `,
        ),
      ),
    );
    const renamed = yield* issues(sql`WHERE i.project_id = ${input.projectId} ${NEWEST_FIRST}`);
    yield* Effect.forEach(renamed, publish);
    return renamed;
  }, writes.withPermits(1));

  const views = stored(
    sql<typeof StoredView.Encoded>`
      SELECT view_id AS "id", name, filters_json AS "filters", display, created_at AS "createdAt"
      FROM yunoo_issue_views ORDER BY created_at, view_id
    `.pipe(Effect.flatMap(decodeViews)),
  );
  const publishViews = Effect.flatMap(views, (all) =>
    PubSub.publish(changes, { type: "views", views: all }),
  );

  const saveView = Effect.fn("YunooIssues.saveView")(function* (input: YunooIssueViewSaveInput) {
    const view: YunooIssueView = {
      id: yield* newId,
      name: input.name,
      filters: input.filters,
      display: input.display,
      createdAt: yield* now,
    };
    const filters = yield* stored(encodeFilters(view.filters));
    yield* stored(sql`
      INSERT INTO yunoo_issue_views (view_id, name, filters_json, display, created_at)
      VALUES (${view.id}, ${view.name}, ${filters}, ${view.display}, ${view.createdAt})
    `);
    yield* publishViews;
    return view;
  }, writes.withPermits(1));

  const deleteView = Effect.fn("YunooIssues.deleteView")(function* (id: string) {
    const found = (yield* views).find((view) => view.id === id);
    if (found === undefined) return yield* notFound(`There is no view ${id}.`);
    yield* stored(sql`DELETE FROM yunoo_issue_views WHERE view_id = ${id}`);
    yield* publishViews;
    return found;
  }, writes.withPermits(1));

  const events: YunooIssues["Service"]["events"] = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(changes);
      const first: YunooIssueEvent = { type: "snapshot", issues: yield* issues(NEWEST_FIRST) };
      const saved: YunooIssueEvent = { type: "views", views: yield* views };
      return Stream.make(first, saved).pipe(Stream.concat(Stream.fromSubscription(subscription)));
    }),
  );

  return YunooIssues.of({
    list,
    get,
    create,
    update,
    comment,
    remove: Effect.fn("YunooIssues.remove")(function* (ref: string, actor: YunooIssueActor) {
      return yield* update({ id: YunooIssueId.make(ref), status: "canceled" }, actor);
    }),
    record,
    setProjectKey,
    views,
    saveView,
    deleteView,
    events,
  });
});

export const layer = Layer.effect(YunooIssues, make);
