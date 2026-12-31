/**
 * The server's copy of each connected Linear workspace, kept in SQLite and read again by
 * difference every 30 seconds while someone is subscribed, and at once after a write. Linear's
 * per-team issue count catches what no change list shows (an issue deleted for good).
 */
import {
  type IssueTrackerAccountId,
  IssueTrackerKind,
  LinearIssue,
  type LinearIssueChange,
  type LinearIssueMatch,
  type LinearIssueSearchInput,
  type LinearIssueSearchResult,
  type LinearLookupResult,
  type LinearReference,
  type LinearReferenceSummary,
  LinearWorkspace,
  LinearWorkspaceError,
  type LinearWorkspaceEvent,
  type LinearWorkspaceList,
  type LinearViewIssues,
  LinearWorkflowState,
  LinearSyncStatus,
} from "@yunoo/contracts";
import * as LinearDriver from "@yunoo/issue-tracker-linear/server/driver";
import { parseLinearProjectUrl } from "@yunoo/issue-tracker-linear/shared/issueUrl";
import { rankLinearIssue } from "@yunoo/shared/linearIssueSearch";
import { parseUrl } from "@yunoo/shared/url";
import type { IssueTrackerError } from "@yunoo/source-control-core/server/IssueTracker";
import * as IssueTrackerHost from "@yunoo/source-control-core/server/IssueTrackerHost";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as RcMap from "effect/RcMap";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as IssueTrackerBindings from "../persistence/IssueTrackerBindings.ts";

export const LINEAR = IssueTrackerKind.make("linear");
const REFRESH_EVERY = Duration.seconds(30);
const WORKSPACE_EVERY = Duration.minutes(5);
/** A copy nobody watches stays in memory this long, so reopening the page skips SQLite. */
const IDLE_TTL = Duration.minutes(1);
/**
 * How long Linear's answer for a view's issues is reused, unless the copy's issues change first.
 * Every client asks whenever its copy changes; this keeps it to one Linear call per view.
 */
const VIEW_ISSUES_TTL = Duration.seconds(30);
/** Answers kept before settled, expired or outdated ones are swept. */
const VIEW_ISSUES_KEPT = 256;

/** Linear's answer for one view, while asked or once given. */
interface ViewIssuesMemo {
  readonly answer: Deferred.Deferred<LinearViewIssues, LinearWorkspaceError>;
  /** When Linear answered, in epoch milliseconds; null while asked. */
  settledAt: number | null;
  /** The copy's issues changed since Linear was asked: the answer may miss them. */
  outdated: boolean;
}

const WorkspaceJson = Schema.fromJsonString(LinearWorkspace);
const IssueJson = Schema.fromJsonString(LinearIssue);
const decodeWorkspace = Schema.decodeEffect(WorkspaceJson);
const decodeIssue = Schema.decodeEffect(IssueJson);
const decodeStates = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(LinearWorkflowState)));
const encodeWorkspace = Schema.encodeEffect(WorkspaceJson);
const encodeIssue = Schema.encodeEffect(IssueJson);

export class LinearWorkspaces extends Context.Service<
  LinearWorkspaces,
  {
    /** Each Linear account with a saved key. Reads no further than the server's own copy. */
    readonly list: Effect.Effect<LinearWorkspaceList, LinearWorkspaceError>;
    /**
     * What the stored copies say of the issues and projects some links name, whichever account
     * holds them. It never asks Linear: a link is shown far more often than it is opened.
     */
    readonly lookup: (
      references: ReadonlyArray<LinearReference>,
    ) => Effect.Effect<LinearLookupResult, LinearWorkspaceError>;
    /**
     * The issues of every stored copy that answer a query, the best first, then the latest. An
     * account without a copy gets its first read, one for every caller; no letter typed asks
     * Linear again. A stored copy answers at once, and is refreshed behind as `events` does.
     */
    readonly searchIssues: (
      input: LinearIssueSearchInput,
    ) => Effect.Effect<LinearIssueSearchResult, LinearWorkspaceError>;
    /** The account's copy, then its changes; the copy is kept fresh while this runs. */
    readonly events: (
      accountId: IssueTrackerAccountId | null,
    ) => Stream.Stream<LinearWorkspaceEvent, LinearWorkspaceError>;
    /**
     * The issues Linear lists in a saved view, asked of Linear each time: for a view whose
     * filter the client cannot run on the copy.
     */
    readonly viewIssueIds: (
      accountId: IssueTrackerAccountId | null,
      viewId: string,
    ) => Effect.Effect<LinearViewIssues, LinearWorkspaceError>;
    /**
     * One change to one issue or several. The copy and its subscribers get it at once, then
     * Linear's answer; what Linear refuses goes back to how it was, and the call fails.
     */
    readonly updateIssues: (
      accountId: IssueTrackerAccountId | null,
      issueIds: ReadonlyArray<string>,
      change: LinearIssueChange,
    ) => Effect.Effect<void, LinearWorkspaceError>;
    /** Reads a watched copy again now, after a write to Linear. Nobody watching, it waits. */
    readonly refresh: (accountId: IssueTrackerAccountId | null) => Effect.Effect<void>;
    /** Drops the copy of an account whose key was removed. */
    readonly forget: (
      accountId: IssueTrackerAccountId | null,
    ) => Effect.Effect<void, LinearWorkspaceError>;
  }
>()("yunoo/issue/LinearWorkspaces") {}

interface Copy {
  readonly workspace: LinearWorkspace;
  readonly issues: ReadonlyMap<string, LinearIssue>;
  /** The newest `updatedAt` read; null while the workspace has no issue. */
  readonly cursor: string | null;
  readonly syncedAt: string;
}

/** One account's copy while it is in memory. Only `sync` changes it, one pass at a time. */
interface Live {
  readonly accountId: IssueTrackerAccountId | null;
  readonly copy: Ref.Ref<Copy | null>;
  readonly status: Ref.Ref<LinearSyncStatus>;
  readonly changes: PubSub.PubSub<LinearWorkspaceEvent>;
  readonly wake: Queue.Queue<void>;
  /** Held for a whole pass, so passes never overlap. */
  readonly lock: Semaphore.Semaphore;
  /**
   * Held while the copy changes and its events go out, and while a subscriber takes the copy
   * and subscribes. The subscriber then gets each change once: in the copy or as an event.
   */
  readonly publishing: Semaphore.Semaphore;
  /** When the workspace was last read, in epoch milliseconds; -Infinity for not yet. */
  workspaceReadAt: number;
  /** Linear's issue count less the copy's, after the last full read; null before one. */
  countOffset: number | null;
  /** The first read a search asked for, while it runs. */
  searchRead: Deferred.Deferred<void> | null;
  /** Ids the issues point at that the last workspace read did not have. */
  unresolved: ReadonlySet<string>;
}

const accountKey = (accountId: IssueTrackerAccountId | null): string => accountId ?? "";

/** The best answers of a search first, then the issues changed last. */
const byRank = (
  left: { readonly rank: number; readonly updatedAt: string },
  right: { readonly rank: number; readonly updatedAt: string },
) => left.rank - right.rank || right.updatedAt.localeCompare(left.updatedAt);

const storageError = (cause: unknown) =>
  Effect.logWarning("the Linear workspace copy could not be stored", { cause }).pipe(
    Effect.andThen(
      Effect.fail(
        new LinearWorkspaceError({
          reason: "storage",
          detail: "The server could not store its copy of the workspace.",
        }),
      ),
    ),
  );

const notConnected = () =>
  new LinearWorkspaceError({
    reason: "not-connected",
    detail: "This Linear account has no key saved on the server.",
  });

const fromTrackerError = (error: IssueTrackerError) =>
  new LinearWorkspaceError({
    reason:
      error.reason === "unauthenticated" || error.reason === "rate-limited"
        ? error.reason
        : "failed",
    detail: error.detail.trim() || "Linear could not be read.",
    ...(error.retryAt === undefined ? {} : { retryAt: error.retryAt }),
  });

/** Every record an issue points at that the workspace does not hold. */
function unresolvedIds(workspace: LinearWorkspace, issues: Iterable<LinearIssue>): Set<string> {
  const known = new Set<string>([
    ...workspace.teams.map((team) => team.id),
    ...workspace.states.map((state) => state.id),
    ...workspace.labels.map((label) => label.id),
    ...workspace.users.map((user) => user.id),
    ...workspace.projects.map((project) => project.id),
    ...workspace.milestones.map((milestone) => milestone.id),
    ...workspace.cycles.map((cycle) => cycle.id),
  ]);
  const missing = new Set<string>();
  for (const issue of issues) {
    for (const id of [
      issue.teamId,
      issue.stateId,
      issue.assigneeId,
      issue.creatorId,
      issue.projectId,
      issue.projectMilestoneId,
      issue.cycleId,
      ...issue.labelIds,
    ]) {
      if (id !== null && !known.has(id)) missing.add(id);
    }
  }
  return missing;
}

/** Linear changes at most this many issues a call. */
const BATCH_UPDATE_LIMIT = 50;

/** What Linear is sent for one issue: the change, read against the issue's own team. */
interface IssueWrite {
  stateId?: string;
  assigneeId?: string | null;
  priority?: number;
  projectId?: string | null;
  projectMilestoneId?: string | null;
  addedLabelIds?: ReadonlyArray<string>;
  removedLabelIds?: ReadonlyArray<string>;
  sortOrder?: number;
}

/**
 * A change that names a record the copy does not have, or cannot hold: refused before anything
 * is shown or sent. Null when every value is known.
 */
function invalidLinearChange(change: LinearIssueChange, workspace: LinearWorkspace): string | null {
  if (change.stateId !== undefined && !workspace.states.some((s) => s.id === change.stateId)) {
    return "This status is not in the workspace.";
  }
  if (change.assigneeId != null) {
    const user = workspace.users.find((entry) => entry.id === change.assigneeId);
    if (user === undefined || !user.active) return "This person is not an active member.";
  }
  if (
    change.projectId != null &&
    !workspace.projects.some((project) => project.id === change.projectId)
  ) {
    return "This project is not in the workspace.";
  }
  if (change.projectMilestoneId != null) {
    const milestone = workspace.milestones.find((entry) => entry.id === change.projectMilestoneId);
    if (milestone === undefined) return "This milestone is not in the workspace.";
    if (change.projectId != null && change.projectId !== milestone.projectId) {
      return "This milestone belongs to another project.";
    }
  }
  for (const id of change.addedLabelIds ?? []) {
    const label = workspace.labels.find((entry) => entry.id === id);
    if (label === undefined) return "This label is not in the workspace.";
    if (label.isGroup) return "A label group cannot be put on an issue; pick one of its labels.";
  }
  return null;
}

/**
 * The change as it applies to one issue, without what it already has. A status of another team
 * becomes the issue team's status of the same name, else of the same type. `skipped` when part
 * of the change cannot apply to the issue's team and was left out.
 */
export function linearIssueWrite(
  issue: LinearIssue,
  change: LinearIssueChange,
  workspace: LinearWorkspace,
): { readonly write: IssueWrite; readonly skipped: boolean } {
  const write: IssueWrite = {};
  let skipped = false;
  if (change.stateId !== undefined) {
    const wanted = workspace.states.find((state) => state.id === change.stateId);
    const own = workspace.states
      .filter((state) => state.teamId === issue.teamId)
      .toSorted((left, right) => left.position - right.position);
    const state =
      wanted === undefined || wanted.teamId === issue.teamId
        ? wanted
        : (own.find((candidate) => candidate.name === wanted.name) ??
          own.find((candidate) => candidate.type === wanted.type));
    if (state === undefined) skipped = true;
    else if (state.id !== issue.stateId) write.stateId = state.id;
  }
  if (change.assigneeId !== undefined && change.assigneeId !== issue.assigneeId) {
    write.assigneeId = change.assigneeId;
  }
  if (change.priority !== undefined && change.priority !== issue.priority) {
    write.priority = change.priority;
  }
  const milestone =
    change.projectMilestoneId == null
      ? undefined
      : workspace.milestones.find((entry) => entry.id === change.projectMilestoneId);
  const projectId = milestone?.projectId ?? change.projectId;
  if (projectId !== undefined && projectId !== issue.projectId) {
    write.projectId = projectId;
    // Linear drops a milestone of the project the issue leaves.
    if (change.projectMilestoneId === undefined && issue.projectMilestoneId !== null) {
      write.projectMilestoneId = null;
    }
  }
  if (
    change.projectMilestoneId !== undefined &&
    change.projectMilestoneId !== issue.projectMilestoneId
  ) {
    write.projectMilestoneId = change.projectMilestoneId;
  }
  // Linear refuses a label of another team than the issue's.
  const fits = (id: string) => {
    const label = workspace.labels.find((entry) => entry.id === id);
    return label !== undefined && (label.teamId === null || label.teamId === issue.teamId);
  };
  if ((change.addedLabelIds ?? []).some((id) => !fits(id))) skipped = true;
  const added = (change.addedLabelIds ?? []).filter(
    (id) => !issue.labelIds.includes(id) && fits(id),
  );
  const removed = (change.removedLabelIds ?? []).filter((id) => issue.labelIds.includes(id));
  if (added.length > 0) write.addedLabelIds = added;
  if (removed.length > 0) write.removedLabelIds = removed;
  if (change.sortOrder !== undefined && change.sortOrder !== issue.sortOrder) {
    write.sortOrder = change.sortOrder;
  }
  return { write, skipped };
}

/** The issue as Linear will have it once the write lands, for the copy to show meanwhile. */
function writtenIssue(issue: LinearIssue, write: IssueWrite, workspace: LinearWorkspace) {
  const { addedLabelIds = [], removedLabelIds = [], ...fields } = write;
  // A label group holds one of its labels at a time: adding one takes its siblings off.
  const groups = new Set(
    addedLabelIds.flatMap(
      (id) => workspace.labels.find((label) => label.id === id)?.parentId ?? [],
    ),
  );
  const labelIds = issue.labelIds.filter((id) => {
    if (removedLabelIds.includes(id)) return false;
    const parentId = workspace.labels.find((label) => label.id === id)?.parentId ?? null;
    return parentId === null || !groups.has(parentId);
  });
  return { ...issue, ...fields, labelIds: [...labelIds, ...addedLabelIds] } satisfies LinearIssue;
}

/** Equal for two writes that send Linear the same fields. */
const writeKey = (write: IssueWrite) =>
  [
    write.stateId,
    write.assigneeId,
    write.priority,
    write.projectId,
    write.projectMilestoneId,
    write.addedLabelIds?.join(","),
    write.removedLabelIds?.join(","),
    write.sortOrder,
  ]
    .map(String)
    .join("|");

const chunked = <A>(items: ReadonlyArray<A>, size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, index * size + size),
  );

const newest = (left: string | null, right: string | null) =>
  left === null || (right !== null && right > left) ? right : left;

const failureOf = (exit: Exit.Exit<unknown, LinearWorkspaceError>) =>
  exit._tag === "Failure" ? Option.getOrNull(Cause.findErrorOption(exit.cause)) : null;

const syncFailure = (error: LinearWorkspaceError): NonNullable<LinearSyncStatus["failure"]> => ({
  reason: error.reason,
  detail: error.detail,
  ...(error.retryAt === undefined ? {} : { retryAt: error.retryAt }),
});

// Field order differs between a decoded copy and a fresh read, so compare by schema.
const sameWorkspace = Schema.toEquivalence(LinearWorkspace);
const sameFailure = Schema.toEquivalence(LinearSyncStatus.fields.failure);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bindings = yield* IssueTrackerBindings.IssueTrackerBindingsRepository;
  const host = yield* IssueTrackerHost.IssueTrackerHost;
  const reader = yield* LinearDriver.makeWorkspaceReader;
  const scope = yield* Effect.scope;
  /** Linear's answers for views, by account key and view id. */
  const viewMemos = new Map<string, ViewIssuesMemo>();
  const viewMemoKey = (accountId: IssueTrackerAccountId | null, viewId: string) =>
    `${accountKey(accountId)}\n${viewId}`;
  /** The account's issues changed: its views' answers, given or still asked, may miss that. */
  const outdateViewIssues = (accountId: IssueTrackerAccountId | null) => {
    const prefix = `${accountKey(accountId)}\n`;
    for (const [key, memo] of viewMemos) if (key.startsWith(prefix)) memo.outdated = true;
  };

  const as =
    (accountId: IssueTrackerAccountId | null) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.provideService(effect, IssueTrackerHost.IssueTrackerAccount, accountId);

  const linear = <A>(
    accountId: IssueTrackerAccountId | null,
    effect: Effect.Effect<A, IssueTrackerError>,
  ) => effect.pipe(as(accountId), Effect.mapError(fromTrackerError));

  /** The account's saved key; null without one. */
  const savedKey = (accountId: IssueTrackerAccountId | null) =>
    host.credentials.get(LINEAR).pipe(
      as(accountId),
      Effect.map((credential) => Option.getOrNull(credential)?.token ?? null),
      Effect.mapError(fromTrackerError),
    );
  const connected = (accountId: IssueTrackerAccountId | null) =>
    Effect.map(savedKey(accountId), (key) => key !== null);

  /**
   * The last refusal that says when Linear can be asked again, by account key. It outlives the
   * copy in memory, and holds only for the key Linear refused.
   */
  const refusals = new Map<
    string,
    { readonly key: string; readonly retryAt: number; readonly error: LinearWorkspaceError }
  >();
  /** The refusal that still holds for the account; null when Linear can be asked. */
  const refusalOf = Effect.fnUntraced(function* (accountId: IssueTrackerAccountId | null) {
    const refusal = refusals.get(accountKey(accountId));
    if (refusal === undefined) return null;
    const now = yield* Clock.currentTimeMillis;
    return now < refusal.retryAt && (yield* savedKey(accountId)) === refusal.key
      ? refusal.error
      : null;
  });

  const loadCopy = Effect.fn("LinearWorkspaces.loadCopy")(function* (key: string) {
    const [row] = yield* sql<{
      readonly workspaceJson: string;
      readonly cursor: string | null;
      readonly syncedAt: string;
    }>`
      SELECT workspace_json AS "workspaceJson", cursor, synced_at AS "syncedAt"
      FROM linear_workspaces WHERE account_key = ${key}
    `;
    if (row === undefined) return null;
    const rows = yield* sql<{ readonly issueJson: string }>`
      SELECT issue_json AS "issueJson" FROM linear_workspace_issues WHERE account_key = ${key}
    `;
    const issues = yield* Effect.forEach(rows, (issueRow) => decodeIssue(issueRow.issueJson));
    return {
      workspace: yield* decodeWorkspace(row.workspaceJson),
      issues: new Map(issues.map((issue) => [issue.id, issue])),
      cursor: row.cursor,
      syncedAt: row.syncedAt,
    } satisfies Copy;
  });

  /** Writes one pass: the whole issue set after a full read, else only what changed. */
  const storeCopy = Effect.fn("LinearWorkspaces.storeCopy")(function* (
    key: string,
    copy: Copy,
    change:
      | { readonly full: true }
      | {
          readonly full: false;
          readonly workspaceChanged: boolean;
          readonly upserted: ReadonlyArray<LinearIssue>;
          readonly removed: ReadonlyArray<string>;
        },
  ) {
    // The workspace's JSON is the bulk of the row; most passes only move the cursor.
    const workspaceJson =
      change.full || change.workspaceChanged ? yield* encodeWorkspace(copy.workspace) : null;
    const written = change.full ? [...copy.issues.values()] : change.upserted;
    const issueRows = yield* Effect.forEach(written, (issue) =>
      Effect.map(encodeIssue(issue), (issueJson) => ({ id: issue.id, issueJson })),
    );
    yield* Effect.gen(function* () {
      yield* workspaceJson === null
        ? sql`
            UPDATE linear_workspaces SET cursor = ${copy.cursor}, synced_at = ${copy.syncedAt}
            WHERE account_key = ${key}
          `
        : sql`
            INSERT INTO linear_workspaces (account_key, workspace_json, cursor, synced_at)
            VALUES (${key}, ${workspaceJson}, ${copy.cursor}, ${copy.syncedAt})
            ON CONFLICT (account_key) DO UPDATE SET
              workspace_json = excluded.workspace_json,
              cursor = excluded.cursor,
              synced_at = excluded.synced_at
          `;
      if (change.full) {
        yield* sql`DELETE FROM linear_workspace_issues WHERE account_key = ${key}`;
      } else if (change.removed.length > 0) {
        yield* sql`
          DELETE FROM linear_workspace_issues
          WHERE account_key = ${key} AND issue_id IN ${sql.in(change.removed)}
        `;
      }
      for (const row of issueRows) {
        yield* sql`
          INSERT INTO linear_workspace_issues (account_key, issue_id, issue_json)
          VALUES (${key}, ${row.id}, ${row.issueJson})
          ON CONFLICT (account_key, issue_id) DO UPDATE SET issue_json = excluded.issue_json
        `;
      }
    }).pipe(sql.withTransaction);
  });

  /** One pass against Linear. Fails without touching the copy, which stays as it was. */
  const readPass = Effect.fn("LinearWorkspaces.pass")(function* (live: Live) {
    const now = yield* Clock.currentTimeMillis;
    const syncedAt = DateTime.formatIso(DateTime.makeUnsafe(now));
    const previous = yield* Ref.get(live.copy);
    const readWorkspace = linear(live.accountId, reader.readWorkspace).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          live.workspaceReadAt = now;
        }),
      ),
    );
    const readAll = linear(live.accountId, reader.readIssues({ updatedSince: null }));

    let workspace: LinearWorkspace;
    let issues: Map<string, LinearIssue>;
    let cursor: string | null;
    let full: boolean;
    let upserted: ReadonlyArray<LinearIssue> = [];
    let removed: ReadonlyArray<string> = [];
    let issueCount: number | null = null;

    if (previous === null) {
      const read = yield* readWorkspace;
      const all = yield* readAll;
      workspace = read.workspace;
      issueCount = read.issueCount;
      issues = new Map(all.issues.map((issue) => [issue.id, issue]));
      cursor = all.newest;
      full = true;
    } else {
      // Without a cursor the workspace had no issue, so reading them all costs next to nothing.
      const changes = yield* linear(
        live.accountId,
        reader.readIssues({ updatedSince: previous.cursor }),
      );
      issues = new Map(previous.issues);
      upserted = changes.issues.filter(
        (issue) => issues.get(issue.id)?.updatedAt !== issue.updatedAt,
      );
      removed = changes.archivedIds.filter((id) => issues.has(id));
      for (const issue of upserted) issues.set(issue.id, issue);
      for (const id of removed) issues.delete(id);
      cursor = newest(previous.cursor, changes.newest);
      workspace = previous.workspace;
      full = false;
      const pointsElsewhere = [...unresolvedIds(workspace, upserted)].some(
        (id) => !live.unresolved.has(id),
      );
      if (now - live.workspaceReadAt >= Duration.toMillis(WORKSPACE_EVERY) || pointsElsewhere) {
        const read = yield* readWorkspace;
        issueCount = read.issueCount;
        // Following an issue leaves its updatedAt alone, so no change list carries it. When
        // Linear did not list the followed issues, `subscribed` stays as the copy has it.
        if (read.subscribedIssueIds !== null) {
          const followed = new Set(read.subscribedIssueIds);
          const changed = new Map(upserted.map((issue) => [issue.id, issue]));
          for (const issue of issues.values()) {
            if (issue.subscribed === followed.has(issue.id)) continue;
            const fixed = { ...issue, subscribed: !issue.subscribed };
            issues.set(issue.id, fixed);
            changed.set(issue.id, fixed);
          }
          upserted = [...changed.values()];
        }
        // A new key for the same account may reach another workspace entirely.
        const moved = read.workspace.organization.id !== previous.workspace.organization.id;
        workspace = read.workspace;
        if (moved || read.issueCount - issues.size !== (live.countOffset ?? 0)) {
          const all = yield* readAll;
          issues = new Map(all.issues.map((issue) => [issue.id, issue]));
          cursor = all.newest;
          full = true;
        }
      }
    }

    if (issueCount !== null) {
      live.unresolved = unresolvedIds(workspace, issues.values());
      if (full) live.countOffset = issueCount - issues.size;
    }
    const copy: Copy = { workspace, issues, cursor, syncedAt };
    const workspaceChanged = previous === null || !sameWorkspace(workspace, previous.workspace);
    yield* storeCopy(
      accountKey(live.accountId),
      copy,
      full ? { full: true } : { full: false, workspaceChanged, upserted, removed },
    ).pipe(Effect.catch(storageError));
    const events: Array<LinearWorkspaceEvent> = full
      ? [{ type: "snapshot", workspace, issues: [...issues.values()] }]
      : [
          ...(workspaceChanged ? [{ type: "workspace" as const, workspace }] : []),
          ...(upserted.length === 0 ? [] : [{ type: "upserted" as const, issues: upserted }]),
          ...(removed.length === 0 ? [] : [{ type: "removed" as const, issueIds: removed }]),
        ];
    // Before subscribers hear of it, so the view answers they ask for next are read again.
    if (full || upserted.length > 0 || removed.length > 0) outdateViewIssues(live.accountId);
    yield* live.publishing.withPermits(1)(
      Effect.andThen(Ref.set(live.copy, copy), PubSub.publishAll(live.changes, events)),
    );
    return copy;
  });

  /** A pass, unless Linear asked to wait: then its refusal again, without a request. */
  const pass = Effect.fnUntraced(function* (live: Live) {
    const key = yield* savedKey(live.accountId);
    if (key === null) return yield* notConnected();
    const refusal = yield* refusalOf(live.accountId);
    if (refusal !== null) return yield* refusal;
    return yield* readPass(live).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          const { retryAt } = error;
          if (retryAt !== undefined) {
            refusals.set(accountKey(live.accountId), { key, retryAt, error });
          }
        }),
      ),
    );
  });

  /** A pass, with its outcome kept as the copy's status and told to subscribers on change. */
  const passAndReport = (live: Live) =>
    pass(live).pipe(
      Effect.exit,
      Effect.flatMap((exit) =>
        Effect.gen(function* () {
          const copy = yield* Ref.get(live.copy);
          const error = failureOf(exit);
          const status: LinearSyncStatus = {
            syncedAt: copy?.syncedAt ?? null,
            failure: error === null ? null : syncFailure(error),
          };
          yield* live.publishing.withPermits(1)(
            Ref.getAndSet(live.status, status).pipe(
              Effect.flatMap((before) =>
                sameFailure(before.failure, status.failure)
                  ? Effect.void
                  : PubSub.publish(live.changes, { type: "status", status }),
              ),
            ),
          );
          return yield* exit;
        }),
      ),
    );
  const sync = (live: Live) => live.lock.withPermits(1)(passAndReport(live));

  const held = (copy: Copy | null): copy is Copy => copy !== null;
  /**
   * A stored copy at once, without waiting on Linear; else the first full read, which fails the
   * caller when Linear refuses it. The second look under the lock spares a read already done.
   */
  const ensureLoaded = (live: Live) =>
    Ref.get(live.copy).pipe(
      Effect.filterOrElse(held, () =>
        live.lock.withPermits(1)(
          Ref.get(live.copy).pipe(Effect.filterOrElse(held, () => passAndReport(live))),
        ),
      ),
    );

  const lives = yield* RcMap.make({
    lookup: Effect.fnUntraced(function* (accountId: IssueTrackerAccountId | null) {
      const stored = yield* loadCopy(accountKey(accountId)).pipe(
        // An unreadable copy is read again from Linear, and rewritten.
        Effect.catch((cause) =>
          Effect.as(
            Effect.logWarning("the Linear workspace copy could not be read", { cause }),
            null,
          ),
        ),
      );
      const refusal = yield* refusalOf(accountId).pipe(Effect.orElseSucceed(() => null));
      const live: Live = {
        accountId,
        copy: yield* Ref.make<Copy | null>(stored),
        status: yield* Ref.make<LinearSyncStatus>({
          syncedAt: stored?.syncedAt ?? null,
          failure: refusal === null ? null : syncFailure(refusal),
        }),
        changes: yield* PubSub.unbounded<LinearWorkspaceEvent>(),
        wake: yield* Queue.sliding<void>(1),
        lock: yield* Semaphore.make(1),
        publishing: yield* Semaphore.make(1),
        workspaceReadAt: Number.NEGATIVE_INFINITY,
        countOffset: null,
        searchRead: null,
        unresolved: new Set(),
      };
      // Refreshes while the copy is held; a refusal is already in the status, so it waits
      // for the next turn, or for Linear's quota to reset.
      const wait = (millis: number) =>
        Effect.raceFirst(Effect.sleep(Duration.millis(millis)), Queue.take(live.wake));
      yield* Effect.forkScoped(
        // Without a stored copy, the first subscriber's own full read comes first.
        (stored === null ? wait(Duration.toMillis(REFRESH_EVERY)) : Effect.void).pipe(
          Effect.andThen(
            Effect.forever(
              Effect.gen(function* () {
                const exit = yield* Effect.exit(sync(live));
                const now = yield* Clock.currentTimeMillis;
                const retryAt = failureOf(exit)?.retryAt;
                yield* wait(Math.max(Duration.toMillis(REFRESH_EVERY), (retryAt ?? 0) - now));
              }),
            ),
          ),
        ),
      );
      return live;
    }),
    idleTimeToLive: IDLE_TTL,
  });

  /** The tracker's first account, then the added ones, that have a saved key. */
  const connectedAccounts = Effect.gen(function* () {
    const added = yield* bindings.listAccounts.pipe(Effect.catch(storageError));
    return yield* Effect.filter(
      [
        null,
        ...added
          .filter((account) => account.tracker === LINEAR)
          .map((account) => account.accountId),
      ],
      connected,
    );
  });

  const list: LinearWorkspaces["Service"]["list"] = Effect.gen(function* () {
    const accounts = yield* connectedAccounts;
    const workspaces = yield* Effect.forEach(accounts, (accountId) =>
      Effect.gen(function* () {
        const [row] = yield* sql<{ readonly workspaceJson: string; readonly syncedAt: string }>`
          SELECT workspace_json AS "workspaceJson", synced_at AS "syncedAt"
          FROM linear_workspaces WHERE account_key = ${accountKey(accountId)}
        `.pipe(Effect.catch(storageError));
        // A copy that no longer decodes names no workspace; the next read rewrites it.
        const workspace =
          row === undefined
            ? Option.none()
            : yield* decodeWorkspace(row.workspaceJson).pipe(Effect.option);
        return {
          ...(accountId === null ? {} : { accountId }),
          organization: Option.getOrNull(Option.map(workspace, (found) => found.organization)),
          syncedAt: row?.syncedAt ?? null,
        };
      }),
    );
    return { workspaces };
  }).pipe(Effect.withSpan("LinearWorkspaces.list"));

  /** One account's answers, by the reference's place in the call. */
  const lookupIn = Effect.fnUntraced(function* (
    accountId: IssueTrackerAccountId | null,
    references: ReadonlyArray<LinearReference>,
    found: Map<number, LinearReferenceSummary>,
  ) {
    const key = accountKey(accountId);
    // The key alone first: most accounts are not of the workspace the links name.
    const [named] = yield* sql<{ readonly urlKey: string | null }>`
      SELECT json_extract(workspace_json, '$.organization.urlKey') AS "urlKey"
      FROM linear_workspaces WHERE account_key = ${key}
    `;
    const urlKey = named?.urlKey?.toLowerCase();
    const wanted = references.flatMap((reference, index) =>
      !found.has(index) && reference.workspace.toLowerCase() === urlKey
        ? [{ reference, index }]
        : [],
    );
    if (wanted.length === 0) return;
    const [row] = yield* sql<{ readonly workspaceJson: string }>`
      SELECT workspace_json AS "workspaceJson" FROM linear_workspaces WHERE account_key = ${key}
    `;
    if (row === undefined) return;
    const workspace = yield* decodeWorkspace(row.workspaceJson);
    const personOf = (id: string | null) =>
      workspace.users.find((user) => user.id === id)?.displayName ?? null;
    const statusOf = (
      status: { readonly name: string; readonly type: string; readonly color: string } | undefined,
    ) =>
      status === undefined ? null : { name: status.name, type: status.type, color: status.color };

    const projects = new Map(
      workspace.projects.flatMap((project) => {
        const url = parseUrl(project.url);
        const id = url === null ? undefined : parseLinearProjectUrl(url)?.id;
        return id === undefined ? [] : [[id, project] as const];
      }),
    );
    for (const { reference, index } of wanted) {
      const project = reference.type === "project" ? projects.get(reference.key) : undefined;
      if (project === undefined) continue;
      found.set(index, {
        title: project.name,
        status: statusOf(
          workspace.projectStatuses.find((status) => status.id === project.statusId),
        ),
        person: personOf(project.leadId),
        project: null,
      });
    }

    const identifiers = [
      ...new Set(
        wanted.flatMap(({ reference }) => (reference.type === "issue" ? [reference.key] : [])),
      ),
    ];
    if (identifiers.length === 0) return;
    const rows = yield* sql<{ readonly issueJson: string }>`
      SELECT issue_json AS "issueJson" FROM linear_workspace_issues
      WHERE account_key = ${key}
        AND CASE WHEN json_valid(issue_json) THEN json_extract(issue_json, '$.identifier') END
          IN ${sql.in(identifiers)}
    `;
    // One unreadable issue leaves its own links unnamed, not the others.
    const readable = yield* Effect.forEach(rows, (row) =>
      Effect.option(decodeIssue(row.issueJson)),
    );
    const issues = new Map(
      readable.flatMap(Option.toArray).map((issue) => [issue.identifier, issue]),
    );
    for (const { reference, index } of wanted) {
      const issue = reference.type === "issue" ? issues.get(reference.key) : undefined;
      if (issue === undefined) continue;
      found.set(index, {
        title: issue.title,
        status: statusOf(workspace.states.find((state) => state.id === issue.stateId)),
        person: personOf(issue.assigneeId),
        project: workspace.projects.find((project) => project.id === issue.projectId)?.name ?? null,
      });
    }
  });

  const lookup: LinearWorkspaces["Service"]["lookup"] = Effect.fn("LinearWorkspaces.lookup")(
    function* (references) {
      const accounts = yield* connectedAccounts;
      const found = new Map<number, LinearReferenceSummary>();
      for (const accountId of accounts) {
        yield* lookupIn(accountId, references, found).pipe(
          // One unreadable copy leaves its links unnamed; the next read of Linear rewrites it.
          Effect.catch((cause) =>
            Effect.logWarning("the Linear workspace copy could not be read", { cause }),
          ),
        );
      }
      return {
        connected: accounts.length > 0,
        entries: references.map((_, index) => found.get(index) ?? null),
      };
    },
  );

  /**
   * One account's best issues for a query, each with what orders it among the other accounts'.
   * Null without a stored copy.
   */
  const searchIn = Effect.fnUntraced(function* (
    accountId: IssueTrackerAccountId | null,
    { query, limit }: LinearIssueSearchInput,
  ) {
    const key = accountKey(accountId);
    const [workspace] = yield* sql<{ readonly statesJson: string | null }>`
      SELECT CASE WHEN json_valid(workspace_json)
        THEN json_extract(workspace_json, '$.states') END AS "statesJson"
      FROM linear_workspaces WHERE account_key = ${key}
    `;
    if (workspace === undefined) return null;
    // Only what the ranking reads: a whole issue is decoded for the few that are kept.
    const rows = yield* sql<{
      readonly id: string;
      readonly identifier: string | null;
      readonly title: string | null;
      readonly updatedAt: string | null;
    }>`
      SELECT issue_id AS "id",
        json_extract(issue_json, '$.identifier') AS "identifier",
        json_extract(issue_json, '$.title') AS "title",
        json_extract(issue_json, '$.updatedAt') AS "updatedAt"
      FROM linear_workspace_issues WHERE account_key = ${key} AND json_valid(issue_json)
    `;
    const best = rows
      .flatMap(({ id, identifier, title, updatedAt }) => {
        // A row of another shape is no answer; the next read of Linear rewrites it.
        if (identifier === null || title === null || updatedAt === null) return [];
        const rank = rankLinearIssue({ identifier, title }, query);
        return rank === null ? [] : [{ id, rank, updatedAt }];
      })
      .toSorted(byRank)
      .slice(0, limit);
    if (best.length === 0) return [];
    // Unreadable statuses leave the issues without one.
    const states = yield* decodeStates(workspace.statesJson ?? "[]").pipe(
      Effect.orElseSucceed((): ReadonlyArray<LinearWorkflowState> => []),
    );
    const kept = yield* sql<{ readonly id: string; readonly issueJson: string }>`
      SELECT issue_id AS "id", issue_json AS "issueJson" FROM linear_workspace_issues
      WHERE account_key = ${key} AND issue_id IN ${sql.in(best.map((issue) => issue.id))}
    `;
    const issues = new Map(
      yield* Effect.forEach(kept, (row) =>
        // One unreadable issue hides itself, not the others.
        Effect.map(
          Effect.option(decodeIssue(row.issueJson)),
          (issue) => [row.id, Option.getOrUndefined(issue)] as const,
        ),
      ),
    );
    return best.flatMap(({ id, rank, updatedAt }) => {
      const issue = issues.get(id);
      if (issue === undefined) return [];
      const state = states.find((candidate) => candidate.id === issue.stateId);
      const match: LinearIssueMatch = {
        identifier: issue.identifier,
        title: issue.title,
        url: issue.url,
        status:
          state === undefined ? null : { name: state.name, type: state.type, color: state.color },
      };
      return [{ match, rank, updatedAt }];
    });
  });

  /**
   * The first read of an account without a copy, started once for every search that waits on it.
   * Null when Linear refused one: the copy's own refresh asks again, when Linear allows it.
   */
  const firstReadOf = Effect.fnUntraced(function* (accountId: IssueTrackerAccountId | null) {
    const live = yield* RcMap.get(lives, accountId);
    const { failure } = yield* Ref.get(live.status);
    // From here to the assignment nothing yields, so no other search starts a second read.
    if (live.searchRead !== null || failure !== null) return live.searchRead;
    const read = Deferred.makeUnsafe<void>();
    live.searchRead = read;
    // In the service's scope: a menu that closes does not throw the read away.
    yield* RcMap.get(lives, accountId).pipe(
      Effect.flatMap(ensureLoaded),
      Effect.scoped,
      Effect.exit,
      Effect.flatMap(() => {
        live.searchRead = null;
        return Deferred.succeed(read, undefined);
      }),
      Effect.forkIn(scope),
    );
    return read;
  }, Effect.scoped);

  const searchIssues: LinearWorkspaces["Service"]["searchIssues"] = Effect.fn(
    "LinearWorkspaces.searchIssues",
  )(function* (input) {
    const search = (accountId: IssueTrackerAccountId | null) =>
      searchIn(accountId, input).pipe(
        Effect.catch((cause) =>
          Effect.as(
            Effect.logWarning("the Linear workspace copy could not be read", { cause }),
            [],
          ),
        ),
      );
    const found = yield* Effect.forEach(
      yield* connectedAccounts,
      Effect.fnUntraced(function* (accountId) {
        const stored = yield* search(accountId);
        if (stored !== null) {
          // Held in memory as for the page, which refreshes it; the answer does not wait for that.
          yield* RcMap.get(lives, accountId).pipe(Effect.scoped, Effect.forkIn(scope));
          return { matches: stored, isReading: false };
        }
        const read = yield* firstReadOf(accountId);
        if (read === null || input.waitForCopies !== true) {
          return { matches: null, isReading: read !== null };
        }
        yield* Deferred.await(read);
        return { matches: yield* search(accountId), isReading: false };
      }),
      { concurrency: "unbounded" },
    );
    // Two accounts of the same workspace hold the same issues: the best placed copy stays.
    const byUrl = new Map<string, LinearIssueMatch>();
    for (const { match } of found.flatMap(({ matches }) => matches ?? []).toSorted(byRank)) {
      if (!byUrl.has(match.url)) byUrl.set(match.url, match);
    }
    return {
      hasCopy: found.some(({ matches }) => matches !== null),
      isReading: found.some(({ isReading }) => isReading),
      issues: [...byUrl.values()].slice(0, input.limit),
    };
  });

  const events: LinearWorkspaces["Service"]["events"] = (accountId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const live = yield* RcMap.get(lives, accountId);
        const loaded = yield* ensureLoaded(live);
        const [subscription, current, status] = yield* live.publishing.withPermits(1)(
          Effect.all([PubSub.subscribe(live.changes), Ref.get(live.copy), Ref.get(live.status)]),
        );
        const copy = current ?? loaded;
        return Stream.fromIterable<LinearWorkspaceEvent>([
          { type: "snapshot", workspace: copy.workspace, issues: [...copy.issues.values()] },
          { type: "status", status },
        ]).pipe(Stream.concat(Stream.fromSubscription(subscription)));
      }),
    );

  const askViewIssues = Effect.fnUntraced(function* (
    accountId: IssueTrackerAccountId | null,
    viewId: string,
  ) {
    if (!(yield* connected(accountId))) {
      return yield* notConnected();
    }
    return { issueIds: yield* linear(accountId, reader.readViewIssueIds(viewId)) };
  });

  /**
   * One call in flight per view, and its answer, or refusal, kept 30 seconds or until the copy's
   * issues change: every client asks at each change, and a burst against Linear's quota would
   * stall the copy too. A call asked before a change is waited for, then asked again.
   */
  const viewIssueIds: LinearWorkspaces["Service"]["viewIssueIds"] = Effect.fn(
    "LinearWorkspaces.viewIssueIds",
  )(function* (accountId, viewId) {
    const key = viewMemoKey(accountId, viewId);
    const ttl = Duration.toMillis(VIEW_ISSUES_TTL);
    while (true) {
      const now = yield* Clock.currentTimeMillis;
      const memo = viewMemos.get(key);
      if (memo !== undefined && memo.settledAt === null) {
        const exit = yield* Effect.exit(Deferred.await(memo.answer));
        if (!memo.outdated) return yield* exit;
        continue;
      }
      if (memo !== undefined && memo.settledAt !== null) {
        if (!memo.outdated && now - memo.settledAt < ttl) return yield* Deferred.await(memo.answer);
      }
      // From the lookup to here nothing yields, so no other caller starts a second call.
      if (viewMemos.size >= VIEW_ISSUES_KEPT) {
        for (const [other, entry] of viewMemos) {
          if (entry.settledAt !== null && (entry.outdated || now - entry.settledAt >= ttl)) {
            viewMemos.delete(other);
          }
        }
      }
      const fresh: ViewIssuesMemo = {
        answer: Deferred.makeUnsafe<LinearViewIssues, LinearWorkspaceError>(),
        settledAt: null,
        outdated: false,
      };
      viewMemos.set(key, fresh);
      // In the service's scope: a caller that leaves does not strand the others waiting.
      yield* askViewIssues(accountId, viewId).pipe(
        Effect.exit,
        Effect.flatMap((exit) =>
          Effect.flatMap(Clock.currentTimeMillis, (settledAt) => {
            fresh.settledAt = settledAt;
            return Deferred.done(fresh.answer, exit);
          }),
        ),
        Effect.forkIn(scope),
      );
    }
  });

  /** Puts issues into the copy and tells subscribers, without storing them. */
  const showIssues = (live: Live, shown: ReadonlyArray<LinearIssue>) =>
    live.publishing.withPermits(1)(
      Effect.gen(function* () {
        const copy = yield* Ref.get(live.copy);
        if (copy === null || shown.length === 0) return;
        const issues = new Map(copy.issues);
        for (const issue of shown) issues.set(issue.id, issue);
        yield* Ref.set(live.copy, { ...copy, issues });
        yield* PubSub.publish(live.changes, { type: "upserted", issues: shown });
      }),
    );

  const updateIssues: LinearWorkspaces["Service"]["updateIssues"] = Effect.fn(
    "LinearWorkspaces.updateIssues",
  )(
    function* (accountId, issueIds, change) {
      if (!(yield* connected(accountId))) {
        return yield* notConnected();
      }
      const live = yield* RcMap.get(lives, accountId);
      yield* ensureLoaded(live);
      // Under the pass lock: a pass read before the write must not show the old issues after it.
      yield* live.lock.withPermits(1)(
        Effect.gen(function* () {
          const copy = yield* Ref.get(live.copy);
          if (copy === null) return yield* notConnected();
          const invalid = invalidLinearChange(change, copy.workspace);
          if (invalid !== null) {
            return yield* new LinearWorkspaceError({ reason: "invalid", detail: invalid });
          }
          const requested = [...new Set(issueIds)];
          const writes: Array<{ readonly before: LinearIssue; readonly write: IssueWrite }> = [];
          /** Issues part of the change could not apply to. */
          const skipped = new Set<string>();
          for (const id of requested) {
            const before = copy.issues.get(id);
            if (before === undefined) {
              return yield* new LinearWorkspaceError({
                reason: "invalid",
                detail: "An issue is no longer in the workspace; it may have been archived.",
              });
            }
            const planned = linearIssueWrite(before, change, copy.workspace);
            if (planned.skipped) skipped.add(id);
            if (Object.keys(planned.write).length > 0)
              writes.push({ before, write: planned.write });
          }
          // Issues of one team get the same write, so a selection takes a call per team at most.
          const batches = new Map<string, { write: IssueWrite; ids: Array<string> }>();
          for (const { before, write } of writes) {
            const key = writeKey(write);
            const batch = batches.get(key) ?? { write, ids: [] };
            batch.ids.push(before.id);
            batches.set(key, batch);
          }
          const confirmed: Array<LinearIssue> = [];
          /**
           * Whatever ends the write (an answer, a refusal, the caller leaving), the copy keeps what
           * Linear confirmed and takes back the rest: no later pass would, its `updatedAt` being
           * unchanged. Storing comes after, so a storage failure cannot leave a value Linear lacks.
           */
          const settle = Effect.gen(function* () {
            const landed = new Set(confirmed.map((issue) => issue.id));
            const refused = writes.flatMap(({ before }) => (landed.has(before.id) ? [] : [before]));
            // Before subscribers hear of it, so the view answers they ask for next are read again.
            if (confirmed.length > 0) outdateViewIssues(accountId);
            yield* showIssues(live, [...confirmed, ...refused]);
            if (confirmed.length === 0) return;
            const stored = yield* Ref.get(live.copy);
            if (stored === null) return;
            yield* storeCopy(accountKey(accountId), stored, {
              full: false,
              workspaceChanged: false,
              upserted: confirmed,
              removed: [],
            }).pipe(
              Effect.catch((cause) =>
                Effect.logWarning("a Linear write could not be stored; the next read will", {
                  cause,
                }),
              ),
            );
          });
          const exit = yield* Effect.gen(function* () {
            yield* showIssues(
              live,
              writes.map(({ before, write }) => writtenIssue(before, write, copy.workspace)),
            );
            yield* Effect.forEach(
              [...batches.values()].flatMap(({ write, ids }) =>
                chunked(ids, BATCH_UPDATE_LIMIT).map((chunk) => ({ write, chunk })),
              ),
              ({ write, chunk }) =>
                linear(accountId, reader.updateIssues(chunk, write)).pipe(
                  Effect.tap((issues) => Effect.sync(() => confirmed.push(...issues))),
                ),
              { discard: true },
            );
          }).pipe(Effect.ensuring(settle), Effect.exit);
          const landed = new Set(confirmed.map((issue) => issue.id));
          const missed = writes.filter(({ before }) => !landed.has(before.id)).length;
          const unchanged = new Set([
            ...skipped,
            ...writes.flatMap(({ before }) => (landed.has(before.id) ? [] : [before.id])),
          ]).size;
          const changed = requested.length - unchanged;
          const error = failureOf(exit);
          // A defect or an interruption is not Linear's answer: it goes on as it is.
          if (Exit.isFailure(exit) && error === null) return yield* exit;
          if (error !== null) {
            return yield* new LinearWorkspaceError({
              ...error,
              detail:
                changed <= 0
                  ? error.detail
                  : `${changed} of ${requested.length} issues changed; the other ${unchanged} did not. ${error.detail}`,
            });
          }
          if (unchanged > 0) {
            return yield* new LinearWorkspaceError({
              reason: "failed",
              detail:
                missed > 0
                  ? `Linear left ${unchanged} of ${requested.length} issues unchanged.`
                  : `${unchanged} of ${requested.length} issues were left unchanged: their team has no such status or label.`,
            });
          }
        }),
      );
    },
    // Holds the copy for the write; it then idles out like an unwatched one.
    Effect.scoped,
  );

  const refresh: LinearWorkspaces["Service"]["refresh"] = (accountId) =>
    RcMap.getOption(lives, accountId).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.void,
          onSome: (live) => Effect.asVoid(Queue.offer(live.wake, undefined)),
        }),
      ),
      Effect.scoped,
    );

  const forget: LinearWorkspaces["Service"]["forget"] = Effect.fn("LinearWorkspaces.forget")(
    function* (accountId) {
      yield* RcMap.invalidate(lives, accountId);
      const key = accountKey(accountId);
      yield* Effect.gen(function* () {
        yield* sql`DELETE FROM linear_workspace_issues WHERE account_key = ${key}`;
        yield* sql`DELETE FROM linear_workspaces WHERE account_key = ${key}`;
      }).pipe(sql.withTransaction, Effect.catch(storageError));
    },
  );

  return LinearWorkspaces.of({
    list,
    lookup,
    searchIssues,
    events,
    viewIssueIds,
    updateIssues,
    refresh,
    forget,
  });
});

export const layer = Layer.effect(LinearWorkspaces, make);
