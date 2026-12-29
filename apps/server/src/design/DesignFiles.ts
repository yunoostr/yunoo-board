// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import {
  type BotId,
  DESIGN_FORMAT,
  DESIGN_LIMITS,
  type DesignActor,
  DesignActor as DesignActorSchema,
  type DesignApplyInput,
  DesignApplyResult,
  DesignElement,
  type DesignElementId,
  DesignError,
  type DesignEvent,
  type DesignOperation,
  DesignProps,
  type DesignTarget,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  ThreadId,
} from "@yunoo/contracts";
import { compareDesignSiblings, placeDesignElements } from "@yunoo/shared/designOrder";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as Bots from "../bots/Bots.ts";
import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { scratchFolderRoot } from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  designLockOver,
  type DesignNode,
  type DesignPlan,
  designPropsBytes,
  designPropsToRead,
  type DesignRefusal,
  firstDesignPage,
  keepsDesignRank,
  lockedForBots,
  planDesignBatch,
} from "./designBatch.ts";

/** Who reads or changes a file. A bot acts from the thread its agent runs in. */
export type DesignCaller =
  | { readonly type: "owner" }
  | { readonly type: "bot"; readonly botId: BotId; readonly threadId: ThreadId };

export interface DesignFile {
  readonly format: number;
  readonly revision: number;
  readonly elements: ReadonlyArray<DesignElement>;
}

export class DesignFiles extends Context.Service<
  DesignFiles,
  {
    /** The whole file. One nobody has drawn in yet has a single page, and is not saved. */
    readonly read: (
      target: DesignTarget,
      caller: DesignCaller,
    ) => Effect.Effect<DesignFile, DesignError>;
    /** The one way a file changes: by hand, by a bot, by an undo. */
    readonly apply: <E = never>(
      input: DesignApplyInput,
      caller: DesignCaller,
      /** Asked once the change's turn has come, right before it is made: a failure stops it. */
      stillAllowed?: Effect.Effect<void, E>,
    ) => Effect.Effect<DesignApplyResult, DesignError | E>;
    /** The whole file first, then each change. */
    readonly events: (target: DesignTarget) => Stream.Stream<DesignEvent, DesignError>;
    /** Gives the file of a thread that got a project to it; deletes that of a deleted thread. */
    readonly settleThread: (threadId: ThreadId) => Effect.Effect<void, DesignError>;
    /** Settles every thread that has a file, then each one as it moves or is deleted. */
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("yunoo/design/DesignFiles") {}

/** What a batch replaced is kept this long, and always for this many batches. */
const KEPT_DAYS = 30;
const KEPT_REVISIONS = 1000;
/** A part of a snapshot stays under both. */
const PART_ELEMENTS = 500;
const PART_BYTES = 1024 * 1024;

const isDesignError = Schema.is(DesignError);
const PropsJson = Schema.fromJsonString(DesignProps);
const decodeProps = Schema.decodeEffect(PropsJson);
const encodeProps = Schema.encodeSync(PropsJson);
const encodeActor = Schema.encodeSync(Schema.fromJsonString(DesignActorSchema));
const ResultJson = Schema.fromJsonString(DesignApplyResult);
const encodeResult = Schema.encodeSync(ResultJson);
const decodeResult = Schema.decodeEffect(ResultJson);
const decodeElements = Schema.decodeEffect(
  Schema.Array(Schema.Struct({ ...DesignElement.fields, props: PropsJson })),
);
/** Written by this file, and read back by SQLite's own JSON functions. */
const toJson = (value: object) => JSON.stringify(value);

interface FileRow {
  readonly fileId: string;
  readonly format: number;
  readonly revision: number;
  readonly timesEmptied: number;
  /** False until something is drawn in it. */
  readonly saved: boolean;
}

type Owner =
  | { readonly type: "project"; readonly projectId: ProjectId }
  | { readonly type: "thread"; readonly threadId: ThreadId };

/**
 * Told after the change is saved. `reload` stands for changes too wide to list, `thread` for a
 * thread that may have another file now, or none.
 */
type Notice =
  | { readonly type: "thread"; readonly threadId: ThreadId }
  | { readonly fileId: string; readonly type: "reload" }
  | {
      readonly fileId: string;
      readonly type: "changed";
      readonly event: Extract<DesignEvent, { type: "changed" }>;
    };

const digestOf = (value: object) =>
  NodeCrypto.createHash("sha256").update(toJson(value)).digest("hex");

const FIRST_ORDER = placeDesignElements([], 0).orders[0]!;

const refuse = (reason: DesignError["reason"], message: string) =>
  new DesignError({ reason, message });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettings.ServerSettingsService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const bots = yield* Bots.Bots;
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const notices = yield* PubSub.unbounded<Notice>();
  // A batch reads the tree, then writes it.
  const writes = yield* Semaphore.make(1);

  const storage = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.tapError((cause) => Effect.logWarning("the design store failed", { cause })),
      Effect.mapError(() => refuse("storage", "The design file could not be read or saved.")),
    );

  /** As `storage`, for work that also refuses on its own. */
  const storageOrRefusal = <A, E, R>(effect: Effect.Effect<A, E | DesignError, R>) =>
    effect.pipe(
      Effect.catchIf(
        (error): error is Exclude<E | DesignError, DesignError> => !isDesignError(error),
        (error) => storage(Effect.fail(error)),
      ),
    );

  const checkOn = storage(settings.getSettings).pipe(
    Effect.flatMap(({ designEnabled }) =>
      designEnabled ? Effect.void : refuse("off", "Design is turned off on this server."),
    ),
  );

  /**
   * Whether it is the one hidden project that every thread without a project shares. Read from the
   * folder alone: a wrong "no" would show one thread's drawings to all the others.
   */
  const isScratch = Effect.fn("DesignFiles.isScratch")(function* (projectId: ProjectId) {
    const project = yield* storage(projects.getById(projectId, { includeDeleted: true }));
    if (Option.isNone(project)) return yield* refuse("not-found", "This project is gone.");
    const root = scratchFolderRoot(config.baseDir, path);
    const folder = path.resolve(project.value.workspaceRoot);
    if (folder === root) return true;
    const target = yield* storage(
      fileSystem.realPath(root).pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "NotFound",
          () => Effect.succeed(root),
        ),
      ),
    );
    return folder === target;
  });

  const ownerOf = Effect.fn("DesignFiles.ownerOf")(function* (
    thread: Pick<OrchestrationV2ThreadShell, "id" | "projectId">,
  ): Effect.fn.Return<Owner, DesignError> {
    return (yield* isScratch(thread.projectId))
      ? { type: "thread", threadId: thread.id }
      : { type: "project", projectId: thread.projectId };
  });

  /** Null for a deleted thread. */
  const readShell = (threadId: ThreadId) => storage(threads.getThreadShell(threadId));

  const checkBot = Effect.fn("DesignFiles.checkBot")(function* (
    caller: Extract<DesignCaller, { type: "bot" }>,
    owner: Owner,
    writing: boolean,
  ) {
    const bot = yield* storageOrRefusal(
      bots.get(caller.botId).pipe(
        Effect.catchTags({
          BotNotFoundError: () => refuse("not-allowed", `There is no bot ${caller.botId}.`),
        }),
      ),
    );
    const own = yield* readShell(caller.threadId);
    if (own === null || own.deletedAt !== null || own.botId !== caller.botId) {
      return yield* refuse("not-allowed", `This is not a thread of ${bot.name}.`);
    }
    if (own.linkOrigin !== undefined) {
      return yield* refuse(
        "not-allowed",
        "Work started from a linked environment cannot use this server's design files.",
      );
    }
    const isAllowed =
      owner.type === "project"
        ? Bots.worksIn(bot, owner.projectId)
        : owner.threadId === caller.threadId;
    if (!isAllowed) {
      return yield* refuse("not-allowed", `${bot.name} only works on designs of its own projects.`);
    }
    if (writing && (own.interactionMode === "plan" || own.runtimeMode === "approval-required")) {
      return yield* refuse(
        "not-allowed",
        "This thread may only read. Nobody can approve a change to a design from here: ask the user to give the thread more access.",
      );
    }
  });

  /** The owner of the target's file, once the caller may use it. */
  const resolve = Effect.fn("DesignFiles.resolve")(function* (
    target: DesignTarget,
    caller: DesignCaller,
    writing: boolean,
  ) {
    yield* checkOn;
    let owner: Owner;
    if (target.type === "thread") {
      const shell = yield* readShell(target.threadId);
      if (shell === null || shell.deletedAt !== null) {
        return yield* refuse("not-found", "This thread is gone.");
      }
      owner = yield* ownerOf(shell);
    } else {
      const project = yield* storage(projects.getById(target.projectId));
      if (Option.isNone(project)) return yield* refuse("not-found", "This project is gone.");
      if (yield* isScratch(target.projectId)) {
        return yield* refuse("not-found", "Without a project, a design belongs to its thread.");
      }
      owner = { type: "project", projectId: target.projectId };
    }
    if (caller.type === "bot") yield* checkBot(caller, owner, writing);
    return owner;
  });

  const readFile = Effect.fn("DesignFiles.readFile")(function* (owner: Owner) {
    const rows = yield* sql<Omit<FileRow, "saved">>`
      SELECT file_id AS "fileId", format, revision, times_emptied AS "timesEmptied"
      FROM design_files WHERE ${
        owner.type === "project"
          ? sql`project_id = ${owner.projectId}`
          : sql`thread_id = ${owner.threadId}`
      }
    `;
    const row = rows[0];
    return row === undefined
      ? {
          // Known before anything is saved, so whoever looks at an empty file hears of its first change.
          fileId: digestOf(owner).slice(0, 32),
          format: DESIGN_FORMAT,
          revision: 0,
          timesEmptied: 0,
          saved: false,
        }
      : { ...row, saved: true };
  });

  const selectElements = sql`
    SELECT element_id AS "id", parent_id AS "parentId", order_key AS "order", type, version,
      props_json AS "props"
    FROM design_elements
  `;
  const firstPage = (file: FileRow): DesignElement => ({
    id: firstDesignPage(file.fileId, file.timesEmptied),
    parentId: null,
    order: FIRST_ORDER,
    type: "page",
    version: 1,
    props: {},
  });

  /** One moment of the file, whatever is being written meanwhile. */
  const load = (owner: Owner) =>
    storage(
      sql
        .withTransaction(
          Effect.gen(function* () {
            const file = yield* readFile(owner);
            const elements = yield* sql<
              (typeof DesignElement)["Encoded"] & { readonly props: string }
            >`${selectElements} WHERE file_id = ${file.fileId} AND deleted_at IS NULL
              ORDER BY element_id`.pipe(Effect.flatMap(decodeElements));
            return {
              file,
              elements: elements.some((element) => element.type === "page")
                ? elements
                : [firstPage(file)],
            };
          }),
        )
        .pipe(NodeSqliteClient.readOnly),
    );

  /**
   * Moves the pages drawn while the thread had no project into its project's file, ids kept. A no-op
   * once done, so whoever comes first does it.
   */
  const joinProject = Effect.fn("DesignFiles.joinProject")(function* (
    threadId: ThreadId,
    projectId: ProjectId,
  ) {
    const source = yield* storage(readFile({ type: "thread", threadId }));
    if (!source.saved) return;
    const now = DateTime.formatIso(yield* DateTime.now);
    const target = yield* storage(
      sql.withTransaction(
        Effect.gen(function* () {
          const file = yield* readFile({ type: "project", projectId });
          const pagesOf = (fileId: string) => sql<{ readonly id: string; readonly order: string }>`
            SELECT element_id AS "id", order_key AS "order" FROM design_elements
            WHERE file_id = ${fileId} AND type = 'page' AND deleted_at IS NULL
          `;
          const moving = (yield* pagesOf(source.fileId)).toSorted(compareDesignSiblings);
          if (moving.length === 0) return null;
          // Two formats are never mixed: the pages wait for a version that reads both.
          if (source.format !== file.format || file.format > DESIGN_FORMAT) {
            yield* Effect.logWarning("a thread's design file waits to join its project's", {
              threadId,
              projectId,
            });
            return null;
          }
          const revision = file.revision + 1;
          yield* saveFile({ type: "project", projectId }, file, revision, now);
          const staying = (yield* pagesOf(file.fileId)).toSorted(compareDesignSiblings);
          const { orders } = placeDesignElements(staying, staying.length, moving.length);
          yield* sql`
            UPDATE design_elements
            SET order_key = json_extract(page.value, '$.order'), version = version + 1
            FROM json_each(${toJson(moving.map(({ id }, at) => ({ id, order: orders[at]! })))}) AS page
            WHERE element_id = json_extract(page.value, '$.id')
          `;
          yield* sql`
            UPDATE design_elements SET file_id = ${file.fileId}, revision = ${revision}
            WHERE file_id = ${source.fileId}
          `;
          yield* sql`
            UPDATE design_changes SET file_id = ${file.fileId}, revision = ${revision}
            WHERE file_id = ${source.fileId}
          `;
          // The thread's file starts over, should the thread leave its project again.
          yield* sql`
            UPDATE design_files
            SET revision = revision + 1, times_emptied = times_emptied + 1, updated_at = ${now}
            WHERE file_id = ${source.fileId}
          `;
          return file.fileId;
        }),
      ),
    );
    if (target === null) return;
    yield* PubSub.publish(notices, { type: "reload", fileId: target });
    yield* PubSub.publish(notices, { type: "thread", threadId });
  });

  const saveFile = (owner: Owner, file: FileRow, revision: number, now: string) =>
    sql`
      INSERT INTO design_files (file_id, project_id, thread_id, format, revision, created_at, updated_at)
      VALUES (
        ${file.fileId}, ${owner.type === "project" ? owner.projectId : null},
        ${owner.type === "thread" ? owner.threadId : null}, ${file.format}, ${revision}, ${now}, ${now}
      )
      ON CONFLICT (file_id) DO UPDATE SET revision = excluded.revision, updated_at = excluded.updated_at
    `;

  /** Joins the thread's own file to its project's first, if it has one. */
  const settleOwner = (target: DesignTarget, owner: Owner) =>
    target.type === "thread" && owner.type === "project"
      ? joinProject(target.threadId, owner.projectId).pipe(
          Effect.uninterruptible,
          writes.withPermits(1),
        )
      : Effect.void;

  const read = Effect.fn("DesignFiles.read")(function* (
    target: DesignTarget,
    caller: DesignCaller,
  ) {
    const owner = yield* resolve(target, caller, false);
    yield* settleOwner(target, owner);
    const { file, elements } = yield* load(owner);
    return { format: file.format, revision: file.revision, elements };
  });

  /** Forgets what batches replaced, and elements deleted, long ago. */
  const forgetOld = Effect.fn("DesignFiles.forgetOld")(function* (
    fileId: string,
    revision: number,
    before: string,
  ) {
    const last = revision - KEPT_REVISIONS;
    yield* sql`
      UPDATE design_changes SET before_json = NULL
      WHERE file_id = ${fileId} AND before_json IS NOT NULL AND created_at < ${before}
        AND revision <= ${last}
    `;
    yield* sql`
      DELETE FROM design_elements
      WHERE file_id = ${fileId} AND deleted_at < ${before} AND revision <= ${last}
    `;
  });

  /** What the user locked is out of a bot's reach, whatever version the bot read. */
  const checkLocks = Effect.fn("DesignFiles.checkLocks")(function* (
    fileId: string,
    nodes: ReadonlyMap<string, DesignNode>,
    operations: ReadonlyArray<DesignOperation>,
    planned: Result.Result<DesignPlan, DesignRefusal>,
  ) {
    const rows = yield* sql<{ readonly id: string }>`
      SELECT element_id AS "id" FROM design_elements
      WHERE file_id = ${fileId} AND json_extract(props_json, '$.locked') = 1
    `;
    const locked = new Set(rows.map(({ id }) => id));
    const isLocked = (id: string) => locked.has(id);
    const after = Result.isSuccess(planned)
      ? new Map(planned.success.nodes.map((node) => [node.id, node]))
      : undefined;
    // A neighbour may get another key, as long as it stays where it is.
    const isRekeyed = (operation: DesignOperation) =>
      operation.type === "move" &&
      isLocked(operation.id) &&
      nodes.get(operation.id)?.parentId === operation.parentId &&
      (after === undefined || keepsDesignRank(operation.id, nodes, after, isLocked));
    const rekeyed = new Set<string>(operations.filter(isRekeyed).map(({ id }) => id));
    const named = operations.flatMap((operation) => [
      ...(isRekeyed(operation) ? [] : [operation.id]),
      ...("parentId" in operation && operation.parentId !== null ? [operation.parentId] : []),
    ]);
    // A deletion reaches all that an element holds.
    const reached = Result.match(planned, {
      onSuccess: (plan) => plan.nodes.map(({ id }) => id),
      onFailure: (refusal) => (refusal.reason === "conflict" ? refusal.ids : []),
    }).filter((id) => !rekeyed.has(id));
    const lock = designLockOver([...named, ...reached], (id) => nodes.get(id), isLocked);
    if (lock !== undefined) return yield* refuse("not-allowed", lockedForBots(lock));
    const locks = operations.some(
      (operation) => "props" in operation && Object.hasOwn(operation.props, "locked"),
    );
    if (locks) return yield* refuse("not-allowed", "Only the user locks and unlocks an element.");
  });

  const applyBatch = Effect.fn("DesignFiles.applyBatch")(function* (
    owner: Owner,
    input: DesignApplyInput,
    by: DesignActor,
  ) {
    const { batchId, operations } = input;
    const at = yield* DateTime.now;
    const now = DateTime.formatIso(at);
    const digest = digestOf({ by, operations });
    const file = yield* readFile(owner);
    const receipts = yield* sql<{
      readonly fileId: string;
      readonly digest: string;
      readonly result: string;
    }>`
      SELECT file_id AS "fileId", digest, result_json AS "result"
      FROM design_changes WHERE batch_id = ${batchId}
    `;
    const receipt = receipts[0];
    if (receipt !== undefined) {
      if (receipt.fileId !== file.fileId || receipt.digest !== digest) {
        return yield* refuse("batch-reused", "This batch id was used for another change.");
      }
      return { result: yield* decodeResult(receipt.result), notice: null };
    }
    if (file.format > DESIGN_FORMAT) {
      return yield* refuse(
        "newer-format",
        "A newer version of Yunoo made this design file. Update this server to change it.",
      );
    }

    const revision = file.revision + 1;
    const stored = yield* sql<DesignNode>`
      SELECT element_id AS "id", parent_id AS "parentId", order_key AS "order", type, version,
        revision, bytes, deleted_at AS "deletedAt", deleted_with AS "deletedWith"
      FROM design_elements WHERE file_id = ${file.fileId}
    `;
    const nodes = new Map(stored.map((node) => [node.id, node]));
    const page = firstPage(file);
    const isBlank = !stored.some((node) => node.type === "page" && node.deletedAt === null);
    if (isBlank) {
      yield* sql`
        INSERT INTO design_elements (
          element_id, file_id, parent_id, order_key, type, version, revision, props_json, bytes
        ) VALUES (${page.id}, ${file.fileId}, NULL, ${page.order}, 'page', 1, ${revision}, '{}', 2)
      `;
      nodes.set(page.id, {
        ...page,
        revision: 0,
        bytes: designPropsBytes({}),
        deletedAt: null,
        deletedWith: null,
      });
    }

    const creating = operations.flatMap((operation) =>
      operation.type === "create" ? operation.id : [],
    );
    const taken = yield* sql<{ readonly id: string }>`
      SELECT element_id AS "id" FROM design_elements
      WHERE element_id IN (SELECT value FROM json_each(${toJson(creating)}))
    `;
    if (taken[0] !== undefined) {
      return yield* refuse("invalid", `"${taken[0].id}" is already the id of an element.`);
    }

    const propsRows = yield* sql<{ readonly id: string; readonly props: string }>`
      SELECT element_id AS "id", props_json AS "props" FROM design_elements
      WHERE file_id = ${file.fileId}
        AND element_id IN (SELECT value FROM json_each(${toJson(designPropsToRead(operations))}))
    `;
    const props = new Map<string, DesignProps>();
    for (const row of propsRows) props.set(row.id, yield* decodeProps(row.props));

    const planned = planDesignBatch({ nodes, props, operations, revision, now });
    if (by.type === "bot") yield* checkLocks(file.fileId, nodes, operations, planned);
    if (Result.isFailure(planned)) {
      const refusal = planned.failure;
      if (refusal.reason === "invalid") return yield* refuse("invalid", refusal.message);
      const held = refusal.ids.flatMap((id) => nodes.get(id) ?? []);
      const isWide = held.reduce((bytes, node) => bytes + node.bytes, 0) > PART_BYTES;
      return yield* new DesignError({
        reason: "conflict",
        message: "Some elements changed since you read them. Read them again before changing them.",
        // Too wide to list, the caller reads the whole file again.
        ...(!isWide && {
          elements: yield* readLive(refusal.ids),
          gone: held.flatMap((node) =>
            node.deletedAt === null ? [] : (node.id as DesignElementId),
          ),
        }),
      });
    }

    const plan = planned.success;
    yield* saveFile(owner, file, revision, now);
    // One statement for the whole batch: deleting a page can touch thousands of elements.
    yield* sql`
      INSERT INTO design_elements (
        element_id, file_id, parent_id, order_key, type, version, revision, props_json, bytes,
        deleted_at, deleted_with
      )
      SELECT json_extract(value, '$.id'), ${file.fileId}, json_extract(value, '$.parentId'),
        json_extract(value, '$.order'), json_extract(value, '$.type'),
        json_extract(value, '$.version'), ${revision}, json_extract(value, '$.props'),
        json_extract(value, '$.bytes'), json_extract(value, '$.deletedAt'),
        json_extract(value, '$.deletedWith')
      FROM json_each(${toJson(
        plan.nodes.map((node) => {
          const changed = plan.props.get(node.id);
          return { ...node, props: changed === undefined ? "" : encodeProps(changed) };
        }),
      )}) WHERE true
      ON CONFLICT (element_id) DO UPDATE SET
        parent_id = excluded.parent_id, order_key = excluded.order_key,
        version = excluded.version, revision = excluded.revision,
        props_json = CASE excluded.props_json WHEN '' THEN props_json ELSE excluded.props_json END,
        bytes = excluded.bytes, deleted_at = excluded.deleted_at,
        deleted_with = excluded.deleted_with
    `;
    const named = new Set<string>(operations.map((operation) => operation.id));
    const result: DesignApplyResult = {
      revision,
      versions: Object.fromEntries(
        plan.nodes.flatMap((node) => (named.has(node.id) ? [[node.id, node.version]] : [])),
      ),
    };
    const before = Object.fromEntries([
      ...(isBlank ? [[page.id, null] as const] : []),
      ...plan.before,
    ]);
    yield* sql`
      INSERT INTO design_changes (
        batch_id, file_id, revision, digest, actor_json, result_json, before_json, created_at
      ) VALUES (
        ${batchId}, ${file.fileId}, ${revision}, ${digest}, ${encodeActor(by)},
        ${encodeResult(result)}, ${toJson(before)}, ${now}
      )
    `;
    yield* forgetOld(
      file.fileId,
      revision,
      DateTime.formatIso(DateTime.subtract(at, { days: KEPT_DAYS })),
    );

    const live = plan.nodes.filter((node) => node.deletedAt === null);
    const isWide = live.reduce((bytes, node) => bytes + node.bytes, 0) > PART_BYTES;
    const notice: Notice = isWide
      ? { type: "reload", fileId: file.fileId }
      : {
          type: "changed",
          fileId: file.fileId,
          event: {
            type: "changed",
            revision,
            batchId,
            by,
            at: now,
            elements: yield* readLive([
              ...new Set([...(isBlank ? [page.id] : []), ...live.map((node) => node.id)]),
            ]),
            deleted: plan.nodes.flatMap((node) =>
              node.deletedAt === null ? [] : (node.id as DesignElementId),
            ),
          },
        };
    return { result, notice };
  });

  const readLive = (ids: ReadonlyArray<string>) =>
    sql<(typeof DesignElement)["Encoded"] & { readonly props: string }>`
      ${selectElements} WHERE deleted_at IS NULL
        AND element_id IN (SELECT value FROM json_each(${toJson(ids)}))
    `.pipe(Effect.flatMap(decodeElements));

  const apply = Effect.fn("DesignFiles.apply")(function* <E = never>(
    input: DesignApplyInput,
    caller: DesignCaller,
    stillAllowed: Effect.Effect<void, E> = Effect.void,
  ) {
    const owner = yield* resolve(input.target, caller, true);
    if (designPropsBytes({ operations: input.operations }) > DESIGN_LIMITS.batchBytes) {
      return yield* refuse("invalid", "This change is too large: split it into several.");
    }
    const by: DesignActor =
      caller.type === "bot" ? { type: "bot", botId: caller.botId } : { type: "owner" };
    yield* settleOwner(input.target, owner);
    // A bot may have lost its rights, or its thread its project, while it waited for its turn.
    const checkAgain =
      caller.type === "owner"
        ? Effect.void
        : resolve(input.target, caller, true).pipe(
            Effect.filterOrFail(
              (now) => digestOf(now) === digestOf(owner),
              () => refuse("conflict", "This thread's design file is now another one."),
            ),
          );
    // Whoever asked may leave: the batch is then saved and told, or neither.
    const { result } = yield* checkAgain.pipe(
      Effect.andThen(stillAllowed),
      Effect.andThen(storageOrRefusal(sql.withTransaction(applyBatch(owner, input, by)))),
      Effect.tap(({ notice }) => (notice === null ? Effect.void : PubSub.publish(notices, notice))),
      Effect.uninterruptible,
      writes.withPermits(1),
    );
    return result;
  });

  const snapshot = (file: DesignFile): ReadonlyArray<DesignEvent> => {
    const parts: Array<Array<DesignElement>> = [[]];
    let bytes = 0;
    for (const element of file.elements) {
      const size = designPropsBytes(element.props);
      const part = parts.at(-1)!;
      if (part.length === PART_ELEMENTS || (part.length > 0 && bytes + size > PART_BYTES)) {
        parts.push([element]);
        bytes = size;
      } else {
        part.push(element);
        bytes += size;
      }
    }
    return parts.map((elements, at) => ({
      type: "snapshot",
      format: file.format,
      revision: file.revision,
      elements,
      first: at === 0,
      last: at === parts.length - 1,
    }));
  };

  const events: DesignFiles["Service"]["events"] = (target) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(notices);
        // The thread's file changes when the thread gets a project.
        let shown = { fileId: "", revision: 0 };
        const whole = Effect.gen(function* () {
          const owner = yield* resolve(target, { type: "owner" }, false);
          yield* settleOwner(target, owner);
          const { file, elements } = yield* load(owner);
          shown = file;
          return snapshot({ ...file, elements });
        });
        const moved = resolve(target, { type: "owner" }, false).pipe(
          Effect.flatMap((owner) => storage(readFile(owner))),
          Effect.flatMap(({ fileId }) => (fileId === shown.fileId ? Effect.succeed([]) : whole)),
        );
        const first = yield* whole;
        return Stream.fromIterable(first).pipe(
          Stream.concat(
            Stream.fromSubscription(subscription).pipe(
              Stream.mapEffect((notice): Effect.Effect<ReadonlyArray<DesignEvent>, DesignError> => {
                if (notice.type === "thread") {
                  return target.type === "thread" && notice.threadId === target.threadId
                    ? moved
                    : Effect.succeed([]);
                }
                if (notice.fileId !== shown.fileId) return Effect.succeed([]);
                if (notice.type === "reload") return whole;
                const { revision } = notice.event;
                // Already in the file as it was read.
                if (revision <= shown.revision) return Effect.succeed([]);
                if (revision > shown.revision + 1) return whole;
                shown = { fileId: notice.fileId, revision };
                return Effect.succeed([notice.event]);
              }),
              Stream.flattenIterable,
            ),
          ),
        );
      }),
    );

  const settleThread = Effect.fn("DesignFiles.settleThread")(
    function* (threadId: ThreadId) {
      const file = yield* storage(readFile({ type: "thread", threadId }));
      if (!file.saved) return;
      // Deleted threads too, which a shell leaves out: their pages may be due to a project.
      const { thread } = yield* storage(threads.getThreadRecords(threadId, []));
      const owner = yield* ownerOf(thread);
      if (owner.type === "project") return yield* joinProject(threadId, owner.projectId);
      if (thread.deletedAt === null) return;
      yield* storage(
        sql.withTransaction(
          Effect.forEach(
            ["design_elements", "design_changes", "design_files"],
            (table) => sql`DELETE FROM ${sql(table)} WHERE file_id = ${file.fileId}`,
          ),
        ),
      );
    },
    (effect, threadId) =>
      effect.pipe(
        // Whoever has it open follows the thread to its file, even with nothing to join or delete.
        Effect.ensuring(PubSub.publish(notices, { type: "thread", threadId })),
        Effect.uninterruptible,
        writes.withPermits(1),
      ),
  );

  const settleQuietly = (threadId: ThreadId) =>
    settleThread(threadId).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("a thread's design file could not be settled", { threadId, cause }),
      ),
    );

  const start = Effect.fn("DesignFiles.start")(function* () {
    yield* forkParked(
      Effect.gen(function* () {
        const rows = yield* sql<{ readonly threadId: string }>`
          SELECT thread_id AS "threadId" FROM design_files WHERE thread_id IS NOT NULL
          ORDER BY thread_id
        `;
        yield* Effect.forEach(rows, (row) => settleQuietly(ThreadId.make(row.threadId)), {
          discard: true,
        });
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("the threads' design files could not be listed", { cause }),
        ),
      ),
    );
    yield* forkParked(
      Stream.runForEach(threads.streamDomainEvents, (event) =>
        event.type === "thread.deleted" || event.type === "thread.metadata-updated"
          ? settleQuietly(event.threadId)
          : Effect.void,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("the design files' event stream failed", { cause }),
        ),
      ),
    );
  });

  return DesignFiles.of({ read, apply, events, settleThread, start });
});

export const layer = Layer.effect(DesignFiles, make);
