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
  type DesignCommentWork,
  type DesignCopyVersionInput,
  DesignElement,
  type DesignElementId,
  DesignError,
  type DesignEvent,
  type DesignKeepCommentsInput,
  type DesignOperation,
  DesignProps,
  type DesignReadVersionInput,
  type DesignRestoreVersionInput,
  type DesignSubscribeInput,
  type DesignTarget,
  type DesignUndoCommentsInput,
  type DesignUndoCommentsResult,
  type DesignVersion,
  type DesignVersions,
  type DesignWorkedPage,
  type DesignWorkedPageInput,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  ThreadId,
} from "@yunoo/contracts";
import { DESIGN_COPY } from "@yunoo/shared/designCopies";
import { designFormatOf, drawnDesign } from "@yunoo/shared/designLibrary";
import { compareDesignSiblings, placeDesignElements } from "@yunoo/shared/designOrder";
import { keepsDesignTrack } from "@yunoo/shared/designTracks";
import { truncate } from "@yunoo/shared/String";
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
import type { SqlError } from "effect/sql/SqlError";
import type { Fragment } from "effect/sql/Statement";

import * as Bots from "../bots/Bots.ts";
import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { scratchFolderRoot } from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { mendJoinedAssets, moveDesignAssets, useDesignAssets } from "./assets/designAssetRows.ts";
import {
  outsideComments,
  outsideCommentsForBots,
  readCommentedElements,
} from "./comments/commentedElements.ts";
import {
  type DesignLink,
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
import {
  COMMENT_TABLES,
  commentedOver,
  keepComments as keepCommentsIn,
  leftOfComments,
  markUndone,
  noteCommentWork,
  planCommentUndo,
  readCommentWork,
} from "./comments/commentWork.ts";
import {
  coverEarlierDesign,
  designCopyOperations,
  designPropsPatch,
  designRequestTitle,
  designRestoreOperations,
  type DesignWork,
  forgetOldDesign,
  HAND_WORK,
  keptTrackWork,
  insertDesignVersion,
  readDesignAt,
  recordDesignVersion,
} from "./designVersions.ts";
import { forFormat } from "./plainNotes.ts";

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
      /** A bot's words about the comments on an element. Without operations, it only answers. */
      answer?: { readonly elementId: DesignElementId; readonly text: string },
    ) => Effect.Effect<DesignApplyResult, DesignError | E>;
    /** What bots did about the comments of a file, whole each time it changes. */
    readonly commentWork: (target: DesignTarget) => Stream.Stream<DesignCommentWork, DesignError>;
    /** The page a thread's bot worked on last, again each time it is another one. */
    readonly workedPage: (
      input: DesignWorkedPageInput,
    ) => Stream.Stream<DesignWorkedPage, DesignError>;
    /** Takes back what bots did about some comments, except where someone else drew since. */
    readonly undoComments: (
      input: DesignUndoCommentsInput,
    ) => Effect.Effect<DesignUndoCommentsResult, DesignError>;
    /** Ends the review of some comments. */
    readonly keepComments: (input: DesignKeepCommentsInput) => Effect.Effect<void, DesignError>;
    /** The whole file first, then each change. */
    readonly events: (input: DesignSubscribeInput) => Stream.Stream<DesignEvent, DesignError>;
    /** What the file was after each request to a bot and each series of changes by hand. */
    readonly versions: (target: DesignTarget) => Effect.Effect<DesignVersions, DesignError>;
    /** A version, as a whole file. Changes nothing, and keeps nobody from drawing. */
    readonly readVersion: (
      input: DesignReadVersionInput,
    ) => Stream.Stream<DesignEvent, DesignError>;
    /** Makes the file what a version was, by operations on its elements. */
    readonly restoreVersion: (
      input: DesignRestoreVersionInput,
    ) => Effect.Effect<DesignApplyResult, DesignError>;
    /** Adds a page of a version as a new page. */
    readonly copyVersion: (
      input: DesignCopyVersionInput,
    ) => Effect.Effect<DesignApplyResult, DesignError>;
    /**
     * For what is kept beside a file: runs `work` with the file's id once the caller may read it, or
     * change it. No design changes or moves meanwhile.
     */
    readonly besideFile: <A, E, R>(
      target: DesignTarget,
      caller: DesignCaller,
      writing: boolean,
      work: (fileId: string) => Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, DesignError | E, R>;
    /**
     * Joins a thread's own file to the one it draws in now, if that is another; deletes the file of
     * a deleted thread.
     */
    readonly settleThread: (threadId: ThreadId) => Effect.Effect<void, DesignError>;
    /** Settles every thread that has a file, then each one as it moves or is deleted. */
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("yunoo/design/DesignFiles") {}

/** A part of a snapshot stays under both. */
const PART_ELEMENTS = 500;
const PART_BYTES = 1024 * 1024;
/** The batches a snapshot names: more than a client can have on their way at once. */
const KNOWN_BATCHES = 100;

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
const decodeActor = Schema.decodeEffect(Schema.fromJsonString(DesignActorSchema));
const TITLE_LENGTH = 120;
/** How far back in a file's journal the page a bot worked on is looked for. */
const WORKED_BATCHES = 10_000;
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
  /** The drawing is the same: a comment was answered, or its review ended. */
  | { readonly fileId: string; readonly type: "comments" }
  | {
      readonly fileId: string;
      readonly type: "changed";
      readonly event: Extract<DesignEvent, { type: "changed" }>;
      /** The thread a bot was asked in. */
      readonly threadId: ThreadId | undefined;
    };

const digestOf = (value: object) =>
  NodeCrypto.createHash("sha256").update(toJson(value)).digest("hex");

const isSameOwner = (one: Owner, other: Owner) => digestOf(one) === digestOf(other);

/** A file says this until something is saved in it that older apps do not know. */
const FIRST_FORMAT = 1;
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

  /** Null for a deleted thread. */
  const readShell = (threadId: ThreadId) => storage(threads.getThreadShell(threadId));

  type Delegated = Pick<OrchestrationV2ThreadShell, "id" | "projectId" | "botId" | "lineage">;
  /**
   * The thread a bot was asked in, from any task it delegated there, however deep. A copy of a
   * thread, one launched apart and one of another bot each stand on their own.
   */
  const askedIn = Effect.fn("DesignFiles.askedIn")(function* (thread: Delegated) {
    let top = thread;
    /** Every thread the answer depends on. */
    const through = new Set([thread.id]);
    while (top.botId !== undefined && top.lineage.relationshipToParent === "subagent") {
      const { parentThreadId } = top.lineage;
      if (parentThreadId === null || through.has(parentThreadId)) break;
      through.add(parentThreadId);
      const parent = yield* readShell(parentThreadId);
      if (parent === null || parent.deletedAt !== null || parent.botId !== top.botId) break;
      top = parent;
    }
    return { thread: top, through };
  });

  const ownerOf = Effect.fn("DesignFiles.ownerOf")(function* (
    thread: Delegated,
  ): Effect.fn.Return<Owner, DesignError> {
    if (!(yield* isScratch(thread.projectId))) {
      return { type: "project", projectId: thread.projectId };
    }
    const { thread: top } = yield* askedIn(thread);
    return top.id === thread.id || (yield* isScratch(top.projectId))
      ? { type: "thread", threadId: top.id }
      : { type: "project", projectId: top.projectId };
  });
  const isOwnFile = (owner: Owner, threadId: ThreadId) =>
    owner.type === "thread" && owner.threadId === threadId;

  const threadAskedIn = Effect.fn("DesignFiles.threadAskedIn")(function* (threadId: ThreadId) {
    const shell = yield* readShell(threadId);
    return shell === null ? { id: threadId, botId: undefined } : (yield* askedIn(shell)).thread;
  });

  /** The threads that decide which file the target has. */
  const threadsBehind = Effect.fn("DesignFiles.threadsBehind")(function* (target: DesignTarget) {
    if (target.type === "project") return new Set<ThreadId>();
    const shell = yield* readShell(target.threadId);
    return shell === null ? new Set([target.threadId]) : (yield* askedIn(shell)).through;
  });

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
        : isSameOwner(owner, yield* ownerOf(own));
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
          format: FIRST_FORMAT,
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
  /** The file, its elements and the last batches that are in it, all of the same moment. */
  const load = (owner: Owner) =>
    storage(
      sql
        .withTransaction(
          Effect.gen(function* () {
            const file = yield* readFile(owner);
            const batches = yield* sql<{ readonly batchId: string }>`
              SELECT batch_id AS "batchId" FROM design_changes WHERE file_id = ${file.fileId}
              ORDER BY seq DESC LIMIT ${KNOWN_BATCHES}
            `;
            const elements = yield* sql<
              (typeof DesignElement)["Encoded"] & { readonly props: string }
            >`${selectElements} WHERE file_id = ${file.fileId} AND deleted_at IS NULL
              ORDER BY element_id`.pipe(Effect.flatMap(decodeElements));
            return {
              file,
              batches: batches.map(({ batchId }) => batchId).toReversed(),
              elements: elements.some((element) => element.type === "page")
                ? elements
                : [firstPage(file)],
            };
          }),
        )
        .pipe(NodeSqliteClient.readOnly),
    );

  /**
   * Before a thread's files move or go: a project it joined earlier may still lack some of them. A
   * journal that cannot be read does not keep the thread from it, and the disk keeps what it names.
   */
  const mendQuietly = (fileId: string) =>
    mendJoinedAssets(sql, fileId).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("the files of a joined design could not be mended", { fileId, cause }),
      ),
    );

  /**
   * Moves the pages of the thread's own file into the one it draws in now, ids kept: its project's,
   * or that of the thread that delegated it. A no-op once done, so whoever comes first does it.
   */
  const joinFile = Effect.fn("DesignFiles.joinFile")(function* (threadId: ThreadId, owner: Owner) {
    const source = yield* storage(readFile({ type: "thread", threadId }));
    if (!source.saved) return;
    yield* mendQuietly(source.fileId);
    const now = DateTime.formatIso(yield* DateTime.now);
    const askedId = owner.type === "thread" ? owner.threadId : (yield* threadAskedIn(threadId)).id;
    const target = yield* storage(
      sql.withTransaction(
        Effect.gen(function* () {
          const file = yield* readFile(owner);
          const pagesOf = (fileId: string) => sql<{ readonly id: string; readonly order: string }>`
            SELECT element_id AS "id", order_key AS "order" FROM design_elements
            WHERE file_id = ${fileId} AND type = 'page' AND deleted_at IS NULL
          `;
          const moving = (yield* pagesOf(source.fileId)).toSorted(compareDesignSiblings);
          if (moving.length === 0) return null;
          // What this version cannot read is not mixed with the rest: it waits for one that does.
          const format = Math.max(source.format, file.format);
          if (format > DESIGN_FORMAT) {
            yield* Effect.logWarning("a thread's design file waits to join another", {
              threadId,
              owner,
            });
            return null;
          }
          const revision = file.revision + 1;
          yield* saveFile(owner, { ...file, format }, revision, now);
          const staying = (yield* pagesOf(file.fileId)).toSorted(compareDesignSiblings);
          const { orders } = placeDesignElements(staying, staying.length, moving.length);
          yield* sql`
            UPDATE design_elements
            SET order_key = json_extract(page.value, '$.order'), version = version + 1
            FROM json_each(${toJson(moving.map(({ id }, at) => ({ id, order: orders[at]! })))}) AS page
            WHERE element_id = json_extract(page.value, '$.id')
          `;
          // The earlier versions of the file they join had none of these. The thread's own versions
          // end here: each was a whole file, which the other never was.
          const joinedElements = yield* sql<{ readonly before: string }>`
            SELECT json_group_object(element_id, NULL) AS "before" FROM design_elements
            WHERE file_id = ${source.fileId}
          `;
          yield* deleteFrom(["design_versions", ...COMMENT_TABLES], source.fileId);
          yield* sql`
            UPDATE design_elements SET file_id = ${file.fileId}, revision = ${revision}
            WHERE file_id = ${source.fileId}
          `;
          // Null would say that the file forgot what came before: these replaced nothing in it.
          yield* sql`
            UPDATE design_changes
            SET file_id = ${file.fileId}, revision = ${revision}, before_json = '{}',
              -- Told now for earlier work: among others, nothing says whose it was.
              actor_json = CASE
                WHEN json_extract(actor_json, '$.type') = 'bot'
                  AND json_extract(actor_json, '$.threadId') IS NULL
                THEN json_set(actor_json, '$.threadId', ${askedId}) ELSE actor_json END
            WHERE file_id = ${source.fileId}
          `;
          yield* moveDesignAssets(sql, source.fileId, file.fileId);
          yield* coverEarlierDesign(sql, file.fileId, file.revision);
          const actorJson = encodeActor({ type: "owner" });
          yield* sql`
            INSERT INTO design_changes (
              batch_id, file_id, revision, digest, actor_json, result_json, before_json, created_at
            ) VALUES (
              ${`joined-${source.fileId}-${source.timesEmptied}`}, ${file.fileId}, ${revision}, '',
              ${actorJson}, ${encodeResult({ revision, versions: {} })},
              ${joinedElements[0]!.before}, ${now}
            )
          `;
          yield* insertDesignVersion(sql, {
            fileId: file.fileId,
            revision,
            kind: "joined",
            series: "joined",
            actorJson,
            title: null,
            sourceAt: null,
            now,
          });
          yield* forgetOldDesign(sql, file.fileId, revision, now);
          // The thread's file starts over, should it be the thread's own again.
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

  const deleteFrom = (tables: ReadonlyArray<string>, fileId: string) =>
    Effect.forEach(tables, (table) => sql`DELETE FROM ${sql(table)} WHERE file_id = ${fileId}`);

  const saveFile = (owner: Owner, file: FileRow, revision: number, now: string) =>
    sql`
      INSERT INTO design_files (file_id, project_id, thread_id, format, revision, created_at, updated_at)
      VALUES (
        ${file.fileId}, ${owner.type === "project" ? owner.projectId : null},
        ${owner.type === "thread" ? owner.threadId : null}, ${file.format}, ${revision}, ${now}, ${now}
      )
      ON CONFLICT (file_id) DO UPDATE SET
        format = excluded.format, revision = excluded.revision, updated_at = excluded.updated_at
    `;

  /** Joins what the thread drew in a file of its own first, if it now draws in another. */
  const settleOwner = (target: DesignTarget, owner: Owner) =>
    target.type === "thread" && !isOwnFile(owner, target.threadId)
      ? Effect.gen(function* () {
          // Asked again in its turn: the thread that delegated it may be deleted meanwhile.
          const shell = yield* readShell(target.threadId);
          if (shell === null || shell.deletedAt !== null) return;
          const now = yield* ownerOf(shell);
          if (!isOwnFile(now, target.threadId)) yield* joinFile(target.threadId, now);
        }).pipe(Effect.uninterruptible, writes.withPermits(1))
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

  /**
   * What a bot's change is part of: the request its thread works on. A background subagent goes on
   * after its turn, and is still at that same request.
   */
  const workOf = Effect.fn("DesignFiles.workOf")(function* (caller: DesignCaller) {
    if (caller.type === "owner") return HAND_WORK;
    const shell = yield* readShell(caller.threadId);
    const runId = shell?.activeRunId ?? shell?.latestRunId ?? null;
    if (runId === null) return { ...HAND_WORK, series: `thread:${caller.threadId}` };
    const title = Effect.gen(function* () {
      const { runs } = yield* threads.getThreadRecords(caller.threadId, ["runs"], {
        runIds: [runId],
      });
      const messageId = runs.find((run) => run.id === runId)?.userMessageId;
      if (messageId === undefined) return null;
      const { messages } = yield* threads.getThreadRecords(caller.threadId, ["messages"], {
        messageIds: [messageId],
      });
      const message = messages.find(({ id }) => id === messageId);
      // Yunoo wrote these itself, for the agent alone.
      if (
        message === undefined ||
        message.notification !== undefined ||
        message.delegatedCompletion !== undefined ||
        message.workflowScript === true
      ) {
        return null;
      }
      const asked = designRequestTitle(message.text);
      return asked === null ? null : truncate(asked, TITLE_LENGTH);
    }).pipe(
      // A version without a name is better than a drawing that is refused.
      Effect.catchCause((cause) =>
        Effect.logWarning("a design version's request could not be read", { cause }).pipe(
          Effect.as(null),
        ),
      ),
    );
    return {
      kind: "drawn",
      series: `run:${runId}`,
      isRequest: true,
      title,
      sourceAt: null,
    } satisfies DesignWork;
  });

  /** The only elements that a bot's present work may change. Null for any that are not locked. */
  const commentedFor = Effect.fn("DesignFiles.commentedFor")(function* (caller: DesignCaller) {
    if (caller.type === "owner") return null;
    const shell = yield* readShell(caller.threadId);
    const runId = shell?.activeRunId ?? shell?.latestRunId ?? null;
    return runId === null
      ? null
      : yield* storage(readCommentedElements(threads, caller.threadId, runId));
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
      onSuccess: ({ nodes, hidden }) => [...nodes.map(({ id }) => id), ...hidden],
      onFailure: (refusal) => (refusal.reason === "conflict" ? refusal.ids : []),
    }).filter((id) => !rekeyed.has(id));
    const lock = designLockOver([...named, ...reached], (id) => nodes.get(id), isLocked);
    if (lock !== undefined) return yield* refuse("not-allowed", lockedForBots(lock));
    const locks = operations.some(
      (operation) => "props" in operation && Object.hasOwn(operation.props, "locked"),
    );
    if (locks) return yield* refuse("not-allowed", "Only the user locks and unlocks an element.");
  });

  /** A change to make once its turn has come, on the file as it is then. */
  interface Batch<E, R> {
    readonly batchId: string;
    /** What the caller sent: the same again is the same batch. */
    readonly asked: object;
    readonly plan: (
      file: FileRow,
      nodes: ReadonlyMap<string, DesignNode>,
    ) => Effect.Effect<
      {
        readonly work: DesignWork;
        readonly operations: ReadonlyArray<DesignOperation>;
        /** Written with the batch, even when it changes nothing of the drawing. */
        readonly note?: (batchId: string | null) => Effect.Effect<void, SqlError>;
      },
      E,
      R
    >;
    /** For operations the caller did not write: what changed after this revision is not undone. */
    readonly seenRevision?: number;
    /** The work answers comments on these elements, and changes nothing else. */
    readonly commented?: ReadonlySet<string> | undefined;
  }

  const applyBatch = Effect.fn("DesignFiles.applyBatch")(function* <E, R>(
    owner: Owner,
    batch: Batch<E, R>,
    by: DesignActor,
    /** The thread a bot was asked in. Only the journal knows it. */
    threadId: ThreadId | undefined,
  ) {
    const { batchId } = batch;
    const now = DateTime.formatIso(yield* DateTime.now);
    const digest = digestOf(batch.asked);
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
      return { result: yield* decodeResult(receipt.result), notice: undefined };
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

    const { operations, work, note } = yield* batch.plan(file, nodes);
    if (operations.length === 0) {
      if (note !== undefined) yield* note(null);
      return {
        result: { revision: file.revision, versions: {} },
        notice: note && ({ type: "comments", fileId: file.fileId } satisfies Notice),
      };
    }

    const missing = yield* useDesignAssets(sql, file.fileId, operations);
    if (missing !== undefined) {
      return yield* refuse("invalid", `This design does not hold the file "${missing}".`);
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

    // Components alone change nothing for the rest: only their copies do.
    const hasCopies =
      file.format >= designFormatOf(DESIGN_COPY) ||
      operations.some(
        (operation) => operation.type === "create" && operation.elementType === DESIGN_COPY,
      );
    const links = hasCopies ? yield* readLinks(file.fileId) : undefined;

    const { seenRevision } = batch;
    // The settings come from an older drawing.
    const isKept = work.kind !== "drawn";
    const drawn = planDesignBatch({
      nodes,
      props,
      operations,
      revision,
      now,
      isKept,
      ...(links !== undefined && { links }),
    });
    if (by.type === "bot") yield* checkLocks(file.fileId, nodes, operations, drawn);
    if (batch.commented !== undefined) {
      const after = Result.isSuccess(drawn)
        ? new Map(drawn.success.nodes.map((node) => [node.id, node]))
        : undefined;
      const { commented } = batch;
      const outside = outsideComments({ nodes, operations, after, commented });
      if (outside !== undefined) {
        return yield* refuse("not-allowed", outsideCommentsForBots(outside, commented));
      }
    }
    const unseen =
      seenRevision === undefined || Result.isFailure(drawn)
        ? []
        : drawn.success.nodes.flatMap(({ id }) =>
            (nodes.get(id)?.revision ?? 0) > seenRevision ? [id] : [],
          );
    const planned: typeof drawn =
      unseen.length > 0 ? Result.fail({ reason: "conflict", ids: unseen }) : drawn;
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
    const format = plan.nodes.reduce(
      (newest, { id, type }) => Math.max(newest, designFormatOf(type, plan.props.get(id))),
      file.format,
    );
    yield* saveFile(owner, { ...file, format }, revision, now);
    if (!isBlank) yield* coverEarlierDesign(sql, file.fileId, file.revision);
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
    // What the caller named itself, or the page that a copy is on.
    const named = new Set<string>(
      (work.kind === "drawn"
        ? operations
        : work.kind === "copied"
          ? operations.slice(0, 1)
          : []
      ).map(({ id }) => id),
    );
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
        ${batchId}, ${file.fileId}, ${revision}, ${digest}, ${toJson({ ...by, threadId })},
        ${encodeResult(result)}, ${toJson(before)}, ${now}
      )
    `;
    if (note !== undefined) yield* note(batchId);
    yield* recordDesignVersion(sql, {
      fileId: file.fileId,
      revision,
      actorJson: encodeActor(by),
      work,
      now,
    });
    yield* forgetOldDesign(sql, file.fileId, revision, now);

    const live = plan.nodes.filter((node) => node.deletedAt === null);
    const isWide = live.reduce((bytes, node) => bytes + node.bytes, 0) > PART_BYTES;
    // Only a whole file says its format.
    const notice: Notice =
      isWide || format !== file.format
        ? { type: "reload", fileId: file.fileId }
        : {
            type: "changed",
            fileId: file.fileId,
            threadId,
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

  /** Its components and copies, deleted ones included. */
  const readLinks = (fileId: string) =>
    sql<{ readonly id: string; readonly role: string; readonly component: string | null }>`
      SELECT element_id AS "id",
        CASE type WHEN ${DESIGN_COPY} THEN 'copy' ELSE json_extract(props_json, '$.role') END AS "role",
        json_extract(props_json, '$.component') AS "component"
      FROM design_elements
      WHERE file_id = ${fileId} AND (
        type = ${DESIGN_COPY}
        OR (type = 'frame' AND json_extract(props_json, '$.role') IN ('component', 'variants'))
      )
    `.pipe(
      Effect.map(
        (rows) =>
          new Map(
            rows.map(({ id, role, component }): [string, DesignLink] => [
              id,
              {
                isComponent: role === "component",
                holdsStates: role === "variants",
                ...(role === "copy" && component !== null && { component }),
              },
            ]),
          ),
      ),
    );

  const readLive = (ids: ReadonlyArray<string>) =>
    sql<(typeof DesignElement)["Encoded"] & { readonly props: string }>`
      ${selectElements} WHERE deleted_at IS NULL
        AND element_id IN (SELECT value FROM json_each(${toJson(ids)}))
    `.pipe(Effect.flatMap(decodeElements));

  const apply = Effect.fn("DesignFiles.apply")(function* <E = never>(
    input: DesignApplyInput,
    caller: DesignCaller,
    stillAllowed: Effect.Effect<void, E> = Effect.void,
    answer?: { readonly elementId: DesignElementId; readonly text: string },
  ) {
    const owner = yield* resolve(input.target, caller, true);
    if (designPropsBytes({ operations: input.operations }) > DESIGN_LIMITS.batchBytes) {
      return yield* refuse("invalid", "This change is too large: split it into several.");
    }
    const by: DesignActor =
      caller.type === "bot" ? { type: "bot", botId: caller.botId } : { type: "owner" };
    yield* settleOwner(input.target, owner);
    const { batchId, operations } = input;
    // The version before still has the tracks, as they were last changed.
    const work =
      caller.type === "owner" && keepsDesignTrack(operations)
        ? keptTrackWork(batchId)
        : yield* workOf(caller);
    const commented = yield* commentedFor(caller);
    return yield* save(
      { target: input.target, caller, owner },
      {
        batchId,
        asked: { by, operations },
        commented: commented?.elements,
        plan: Effect.fnUntraced(function* (file, nodes) {
          if (caller.type === "owner") return { work, operations };
          const parentOf = (id: string) => nodes.get(id)?.parentId;
          // A bot's batch is about one element: the first, and the neighbours that make room for it.
          const [first] = operations;
          const about =
            answer?.elementId ?? (first?.type === "create" ? first.parentId : (first?.id ?? null));
          const elementId = commented
            ? commentedOver(about, parentOf, commented.elements)
            : undefined;
          if (commented == null || elementId === undefined) {
            if (answer === undefined) return { work, operations };
            return yield* refuse(
              "invalid",
              `Nothing was changed: the user has no comment on "${answer.elementId}" in this work. Leave answer out.`,
            );
          }
          const { botId, threadId } = caller;
          const now = DateTime.formatIso(yield* DateTime.now);
          return {
            work,
            operations,
            note: (batchId) =>
              noteCommentWork(sql, {
                fileId: file.fileId,
                threadId,
                botId,
                work: commented,
                elementId,
                batchId,
                answer: answer?.text ?? null,
                now,
              }),
          };
        }),
      },
      by,
      stillAllowed,
      caller.type === "bot" ? (yield* threadAskedIn(caller.threadId)).id : undefined,
    );
  });

  /** Whoever asked may leave: the batch is then saved and told, or neither. */
  const save = <E, R, E2 = never>(
    {
      target,
      caller,
      owner,
    }: { readonly target: DesignTarget; readonly caller: DesignCaller; readonly owner: Owner },
    batch: Batch<E, R>,
    by: DesignActor,
    stillAllowed: Effect.Effect<void, E2> = Effect.void,
    threadId?: ThreadId,
  ) =>
    // While it waited for its turn, a bot may have lost its rights, and a thread its project or the
    // one that delegated it.
    resolve(target, caller, true).pipe(
      Effect.filterOrFail(
        (now) => isSameOwner(now, owner),
        () => refuse("conflict", "This thread's design file is now another one."),
      ),
      Effect.andThen(stillAllowed),
      Effect.andThen(storageOrRefusal(sql.withTransaction(applyBatch(owner, batch, by, threadId)))),
      Effect.tap(({ notice }) =>
        notice === undefined ? Effect.void : PubSub.publish(notices, notice),
      ),
      Effect.map(({ result }) => result),
      Effect.uninterruptible,
      writes.withPermits(1),
    );

  const undoComments = Effect.fn("DesignFiles.undoComments")(function* (
    input: DesignUndoCommentsInput,
  ) {
    const by = { type: "owner" } as const;
    const owner = yield* resolve(input.target, by, true);
    yield* settleOwner(input.target, owner);
    const { batchId, elements } = input;
    yield* save(
      { target: input.target, caller: by, owner },
      {
        batchId,
        asked: { kind: "undo-comments", elements },
        plan: Effect.fnUntraced(function* (file, nodes) {
          const { fileId, revision } = file;
          const { operations, undone } = yield* planCommentUndo(sql, {
            fileId,
            revision,
            asked: elements,
            nodes,
          });
          return {
            // What a hand drew just before stays in the list, as it does before a restored version.
            work: { ...HAND_WORK, kind: "undone", series: "undone" },
            operations,
            // Its own changes may already be gone: there is then no batch, and nothing to undo.
            note: () => markUndone(sql, undone, batchId),
          };
        }),
      },
      by,
    );
    const { fileId } = yield* storage(readFile(owner));
    return { left: yield* storage(leftOfComments(sql, fileId, elements)) };
  });

  const keepComments = Effect.fn("DesignFiles.keepComments")(function* ({
    target,
    elements,
  }: DesignKeepCommentsInput) {
    const owner = yield* resolve(target, { type: "owner" }, true);
    const { fileId } = yield* storage(readFile(owner));
    const now = DateTime.formatIso(yield* DateTime.now);
    yield* storage(keepCommentsIn(sql, fileId, elements, now)).pipe(writes.withPermits(1));
    yield* PubSub.publish(notices, { type: "comments", fileId });
  });

  const commentWork: DesignFiles["Service"]["commentWork"] = (target) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(notices);
        let shownId = "";
        let behind: ReadonlySet<ThreadId> = new Set();
        const look = Effect.gen(function* () {
          behind = yield* threadsBehind(target);
          const owner = yield* resolve(target, { type: "owner" }, false);
          const { fileId } = yield* storage(readFile(owner));
          shownId = fileId;
          return yield* storage(readCommentWork(sql, fileId).pipe(NodeSqliteClient.readOnly));
        });
        return Stream.concat(
          Stream.fromEffect(look),
          Stream.fromSubscription(subscription).pipe(
            Stream.filter((notice) =>
              notice.type === "thread" ? behind.has(notice.threadId) : notice.fileId === shownId,
            ),
            Stream.mapEffect(() => look),
          ),
        ).pipe(Stream.changesWith((before, after) => toJson(before) === toJson(after)));
      }),
    );

  const readWorkedPage = Effect.fn("DesignFiles.readWorkedPage")(function* (
    fileId: string,
    owner: Owner,
    asked: Pick<Delegated, "id" | "botId">,
  ) {
    // From the newest back, up to the first whose page is still there: the index on the file gives
    // them in that order, so nothing older is read.
    const pageOfLast = (isWork: Fragment) =>
      sql<{ readonly pageId: DesignElementId }>`
        SELECT (
          WITH RECURSIVE above (id) AS (
            SELECT key FROM json_each(change.result_json, '$.versions')
            UNION
            SELECT element.parent_id FROM above
            JOIN design_elements AS element ON element.element_id = above.id
            WHERE element.parent_id IS NOT NULL
          )
          SELECT page.element_id FROM above
          JOIN design_elements AS page ON page.element_id = above.id
          WHERE page.file_id = change.file_id AND page.type = 'page' AND page.deleted_at IS NULL
          -- A page that is added can move the others: the new one is the one worked on.
          ORDER BY page.version LIMIT 1
        ) AS "pageId"
        FROM design_changes AS change
        WHERE change.file_id = ${fileId} AND change.seq > COALESCE((
            SELECT seq FROM design_changes WHERE file_id = ${fileId}
            ORDER BY seq DESC LIMIT 1 OFFSET ${WORKED_BATCHES}
          ), 0)
          AND ${isWork} AND "pageId" IS NOT NULL
        ORDER BY change.seq DESC LIMIT 1
      `.pipe(Effect.map((rows) => rows[0]?.pageId ?? null));
    const known = yield* pageOfLast(sql`json_extract(actor_json, '$.threadId') = ${asked.id}`);
    if (known !== null) return known;
    // Before the journal knew threads, only the bot says whose work it was. A file that is the
    // thread's own holds no other.
    return yield* pageOfLast(
      sql`json_extract(actor_json, '$.threadId') IS NULL AND ${
        owner.type === "thread"
          ? sql`json_extract(actor_json, '$.type') = 'bot'`
          : sql`json_extract(actor_json, '$.botId') = ${asked.botId ?? null}`
      }`,
    );
  });

  const workedPage: DesignFiles["Service"]["workedPage"] = ({ target, threadId }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(notices);
        let shownId = "";
        let askedId = threadId;
        let toldId: string | null = null;
        let behind: ReadonlySet<ThreadId> = new Set();
        const look = Effect.gen(function* () {
          behind = new Set([
            ...(yield* threadsBehind(target)),
            ...(yield* threadsBehind({ type: "thread", threadId })),
          ]);
          const owner = yield* resolve(target, { type: "owner" }, false);
          const asked = yield* threadAskedIn(threadId);
          const { fileId } = yield* storage(readFile(owner));
          shownId = fileId;
          askedId = asked.id;
          const pageId = yield* storage(
            readWorkedPage(fileId, owner, asked).pipe(NodeSqliteClient.readOnly),
          );
          toldId = pageId;
          return { pageId };
        });
        return Stream.concat(
          Stream.fromEffect(look),
          Stream.fromSubscription(subscription).pipe(
            Stream.filter((notice) => {
              if (notice.type === "thread") return behind.has(notice.threadId);
              if (notice.fileId !== shownId || notice.type === "comments") return false;
              if (notice.type === "reload" || notice.threadId === askedId) return true;
              // What others do only matters when a page goes, or comes back.
              const { deleted, elements } = notice.event;
              return (
                deleted.some((id) => id === toldId) || elements.some(({ type }) => type === "page")
              );
            }),
            Stream.mapEffect(() => look),
          ),
        ).pipe(Stream.changesWith((before, after) => before.pageId === after.pageId));
      }),
    );

  const besideFile: DesignFiles["Service"]["besideFile"] = (target, caller, writing, work) =>
    resolve(target, caller, writing).pipe(
      Effect.tap((owner) => settleOwner(target, owner)),
      // Asked again in its turn: a thread may have left its project meanwhile.
      Effect.andThen(
        resolve(target, caller, writing).pipe(
          Effect.flatMap((owner) => storage(readFile(owner))),
          Effect.flatMap(({ fileId }) => work(fileId)),
          Effect.uninterruptible,
          writes.withPermits(1),
        ),
      ),
    );

  const versions = Effect.fn("DesignFiles.versions")(function* (target: DesignTarget) {
    const owner = yield* resolve(target, { type: "owner" }, false);
    yield* settleOwner(target, owner);
    return yield* storage(
      sql
        .withTransaction(
          Effect.gen(function* () {
            const file = yield* readFile(owner);
            const rows = yield* sql<Omit<DesignVersion, "by"> & { readonly by: string }>`
              SELECT version_id AS "id", last_revision AS "revision", kind, actor_json AS "by",
                title, source_at AS "sourceAt", changes, started_at AS "startedAt",
                ended_at AS "endedAt"
              FROM design_versions
              WHERE file_id = ${file.fileId} AND last_revision >= COALESCE((
                SELECT MAX(revision) FROM design_changes
                WHERE file_id = ${file.fileId} AND before_json IS NULL
              ), 0)
              ORDER BY last_revision DESC
            `;
            return {
              format: file.format,
              revision: file.revision,
              versions: yield* Effect.forEach(rows, (row) =>
                decodeActor(row.by).pipe(Effect.map((by): DesignVersion => ({ ...row, by }))),
              ),
            };
          }),
        )
        .pipe(NodeSqliteClient.readOnly),
    );
  });

  /** The elements of a version, and when it was made. */
  const loadVersion = Effect.fn("DesignFiles.loadVersion")(function* (
    file: FileRow,
    { versionId, revision }: Pick<DesignReadVersionInput, "versionId" | "revision">,
  ) {
    const [version] = yield* sql<{ readonly endedAt: string }>`
      SELECT ended_at AS "endedAt" FROM design_versions
      WHERE version_id = ${versionId} AND file_id = ${file.fileId}
        AND ${revision} BETWEEN first_revision AND last_revision
    `;
    const rows = version && (yield* readDesignAt(sql, file.fileId, revision, file.revision));
    if (!version || !rows) {
      return yield* refuse("not-found", "This version is no longer kept.");
    }
    return { endedAt: version.endedAt, rows };
  });

  const readVersion: DesignFiles["Service"]["readVersion"] = (input) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const owner = yield* resolve(input.target, { type: "owner" }, false);
        const { file, elements } = yield* storageOrRefusal(
          sql
            .withTransaction(
              Effect.gen(function* () {
                const file = yield* readFile(owner);
                const { rows } = yield* loadVersion(file, input);
                return { file, elements: yield* decodeElements(rows) };
              }),
            )
            .pipe(NodeSqliteClient.readOnly),
        );
        return Stream.fromIterable(
          snapshot({
            format: file.format,
            revision: input.revision,
            elements: shownIn(input.format, { ...file, elements, revision: input.revision }),
          }),
        );
      }),
    );

  /** Work that starts from a version, which only a person does. */
  const saveFromVersion = Effect.fn("DesignFiles.saveFromVersion")(function* (
    input: DesignRestoreVersionInput | DesignCopyVersionInput,
    kind: "restored" | "copied",
    operations: (
      rows: NonNullable<Effect.Success<ReturnType<typeof readDesignAt>>>,
      file: FileRow,
      nodes: ReadonlyMap<string, DesignNode>,
    ) => Effect.Effect<ReadonlyArray<DesignOperation>, DesignError | SqlError | Schema.SchemaError>,
  ) {
    const owner = yield* resolve(input.target, { type: "owner" }, true);
    yield* settleOwner(input.target, owner);
    const { target: _target, ...asked } = input;
    return yield* save(
      { target: input.target, caller: { type: "owner" }, owner },
      {
        batchId: input.batchId,
        asked: { kind, ...asked },
        plan: Effect.fnUntraced(function* (file, nodes) {
          const { endedAt, rows } = yield* loadVersion(file, input);
          return {
            work: {
              kind,
              series: kind,
              isRequest: false,
              title: Effect.succeed(null),
              sourceAt: endedAt,
            },
            operations: yield* operations(rows, file, nodes),
          };
        }),
        ...("seenRevision" in input && { seenRevision: input.seenRevision }),
      },
      { type: "owner" },
    );
  });

  const restoreVersion = (input: DesignRestoreVersionInput) =>
    saveFromVersion(input, "restored", (rows, file, nodes) =>
      Effect.gen(function* () {
        const present = new Map(
          (yield* sql<{ readonly id: string; readonly props: string }>`
            SELECT element_id AS "id", props_json AS "props" FROM design_elements
            WHERE file_id = ${file.fileId}
          `).map(({ id, props }) => [id, props]),
        );
        const patches = new Map<string, DesignProps>();
        for (const { id, props } of rows) {
          const now = present.get(id)!;
          if (now === props) continue;
          const patch = designPropsPatch(yield* decodeProps(now), yield* decodeProps(props));
          if (patch !== null) patches.set(id, patch);
        }
        const then = yield* decodeElements(rows);
        return designRestoreOperations({ nodes, then, patches, revision: file.revision });
      }),
    );

  const copyVersion = (input: DesignCopyVersionInput) =>
    saveFromVersion(input, "copied", (rows, file, nodes) =>
      Effect.gen(function* () {
        const present = yield* sql<(typeof DesignElement)["Encoded"] & { readonly props: string }>`
          ${selectElements} WHERE file_id = ${file.fileId} AND deleted_at IS NULL
        `.pipe(Effect.flatMap(decodeElements));
        const operations = designCopyOperations({
          ...input,
          then: yield* decodeElements(rows),
          nodes,
          present,
        });
        if (operations.length === 0) {
          return yield* refuse("invalid", "There is no such page in this version.");
        }
        return operations;
      }),
    );

  /** A file for a client that reads up to `known`: past it, only the drawing, as it is seen. */
  const shownIn = (known: number | undefined, { format, revision, elements }: DesignFile) =>
    format > (known ?? FIRST_FORMAT)
      ? forFormat(
          known ?? FIRST_FORMAT,
          drawnDesign(new Map(elements.map((element) => [element.id, element])), revision),
        )
      : elements;

  const snapshot = (
    file: DesignFile,
    /** Those that are in it, for the file as it is now. */
    batches?: ReadonlyArray<string>,
  ): ReadonlyArray<DesignEvent> => {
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
      ...(at === parts.length - 1 && batches !== undefined && { batches }),
    }));
  };

  const events: DesignFiles["Service"]["events"] = ({ target, format: known }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(notices);
        // The thread's file changes when it, or the one that delegated it, gets a project.
        let behind: ReadonlySet<ThreadId> = new Set();
        let shown = { fileId: "", revision: 0, format: FIRST_FORMAT };
        const whole = Effect.gen(function* () {
          const owner = yield* resolve(target, { type: "owner" }, false);
          yield* settleOwner(target, owner);
          const { file, elements, batches } = yield* load(owner);
          shown = file;
          return snapshot({ ...file, elements: shownIn(known, { ...file, elements }) }, batches);
        });
        const moved = threadsBehind(target).pipe(
          Effect.tap((now) => Effect.sync(() => void (behind = now))),
          Effect.andThen(resolve(target, { type: "owner" }, false)),
          Effect.flatMap((owner) => storage(readFile(owner))),
          Effect.flatMap(({ fileId }) => (fileId === shown.fileId ? Effect.succeed([]) : whole)),
        );
        behind = yield* threadsBehind(target);
        const first = yield* whole;
        return Stream.fromIterable(first).pipe(
          Stream.concat(
            Stream.fromSubscription(subscription).pipe(
              Stream.mapEffect((notice): Effect.Effect<ReadonlyArray<DesignEvent>, DesignError> => {
                if (notice.type === "thread") {
                  return behind.has(notice.threadId) ? moved : Effect.succeed([]);
                }
                if (notice.fileId !== shown.fileId) return Effect.succeed([]);
                if (notice.type === "comments") return Effect.succeed([]);
                if (notice.type === "reload") return whole;
                const { revision } = notice.event;
                // Already in the file as it was read.
                if (revision <= shown.revision) return Effect.succeed([]);
                if (revision > shown.revision + 1) return whole;
                // One change can show on every page: a saved color.
                if (shown.format > (known ?? FIRST_FORMAT)) return whole;
                shown = { ...shown, revision };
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
      // Deleted threads too, which a shell leaves out: their pages may be due to another file.
      const { thread } = yield* storage(threads.getThreadRecords(threadId, []));
      const owner = yield* ownerOf(thread);
      if (!isOwnFile(owner, threadId)) return yield* joinFile(threadId, owner);
      if (thread.deletedAt === null) return;
      yield* mendQuietly(file.fileId);
      yield* storage(
        sql.withTransaction(
          deleteFrom(
            [
              ...COMMENT_TABLES,
              "design_elements",
              "design_changes",
              "design_versions",
              "design_assets",
              "design_files",
            ],
            file.fileId,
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

  const settleAll = Effect.gen(function* () {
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
  );

  const start = Effect.fn("DesignFiles.start")(function* () {
    yield* forkParked(settleAll);
    yield* forkParked(
      Stream.runForEach(threads.streamDomainEvents, (event) => {
        switch (event.type) {
          case "thread.deleted":
          case "thread.metadata-updated":
            return settleQuietly(event.threadId);
          // What the thread delegated to its bot may be due to its file again, or no longer.
          case "thread.bot-changed":
            return settleQuietly(event.threadId).pipe(Effect.andThen(settleAll));
          default:
            return Effect.void;
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("the design files' event stream failed", { cause }),
        ),
      ),
    );
  });

  return DesignFiles.of({
    read,
    apply,
    events,
    versions,
    readVersion,
    restoreVersion,
    copyVersion,
    commentWork,
    workedPage,
    undoComments,
    keepComments,
    besideFile,
    settleThread,
    start,
  });
});

export const layer = Layer.effect(DesignFiles, make);
