/**
 * What a bot did about the comments of a message: its answers, the batches that go with each
 * commented element, and how to take them back. It holds no drawing: what a batch replaced is in the
 * journal, and taking it back is one more batch of `DesignFiles`.
 */
import {
  type DesignCommentedElement,
  DesignCommentRow,
  DesignElementId,
  type DesignOperation,
  DesignProps,
  type ThreadId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import type { DesignNode } from "../designBatch.ts";
import { designPropsPatch, designRestoreOperations } from "../designVersions.ts";
import type { CommentedWork } from "./commentedElements.ts";

const toJson = (value: object) => JSON.stringify(value);

/** As long as the journal keeps what a batch replaced. */
const KEPT_DAYS = 30;

const Before = Schema.Record(
  Schema.String,
  Schema.NullOr(
    Schema.Struct({
      parentId: Schema.NullOr(Schema.String),
      order: Schema.String,
      deleted: Schema.Boolean,
      props: Schema.optionalKey(DesignProps),
    }),
  ),
);
type Before = (typeof Before.Type)[string];
const decodeBefore = Schema.decodeEffect(Schema.fromJsonString(Before));
const decodeProps = Schema.decodeEffect(Schema.fromJsonString(DesignProps));
const decodeRows = Schema.decodeEffect(
  Schema.Array(
    Schema.Struct({
      ...DesignCommentRow.fields,
      comments: Schema.fromJsonString(DesignCommentRow.fields.comments),
      before: Schema.fromJsonString(DesignCommentRow.fields.before),
    }),
  ),
);

/** The commented element that `id` is, or is in: the innermost one. */
export const commentedOver = (
  id: string | null,
  parentOf: (id: string) => string | null | undefined,
  commented: ReadonlySet<string>,
): string | undefined => {
  for (let at = id; at !== null; at = parentOf(at) ?? null) if (commented.has(at)) return at;
  return undefined;
};

/** Writes down an answer, a batch, or both. The first of a message lists all of its comments. */
export const noteCommentWork = Effect.fn("commentWork.note")(function* (
  sql: SqlClient.SqlClient,
  input: {
    readonly fileId: string;
    readonly threadId: ThreadId;
    readonly botId: string;
    readonly work: CommentedWork;
    readonly elementId: string;
    readonly batchId: string | null;
    readonly answer: string | null;
    readonly now: string;
  },
) {
  const { fileId, elementId, batchId, answer, now } = input;
  // Commented again in the same work, the last comments are the ones being answered.
  const message = input.work.messages.findLast(({ comments }) => comments.has(elementId));
  if (message === undefined) return;
  const { messageId } = message;
  const rows = [...message.comments].map(([id, comments], position) => ({
    id,
    position,
    comments: toJson(comments),
  }));
  yield* sql`
    INSERT INTO design_commented (
      message_id, element_id, file_id, thread_id, bot_id, position, comments_json, created_at
    )
    SELECT ${messageId}, json_extract(value, '$.id'), ${fileId}, ${input.threadId}, ${input.botId},
      json_extract(value, '$.position'), json_extract(value, '$.comments'), ${now}
    FROM json_each(${toJson(rows)}) WHERE true
    ON CONFLICT (message_id, element_id) DO NOTHING
  `;
  if (batchId !== null) {
    yield* sql`
      INSERT INTO design_comment_changes (batch_id, message_id, element_id, file_id)
      VALUES (${batchId}, ${messageId}, ${elementId}, ${fileId})
    `;
  }
  // Kept already, it comes back: there is something new to look at.
  yield* sql`
    UPDATE design_commented SET answer = COALESCE(${answer}, answer), kept_at = NULL
    WHERE message_id = ${messageId} AND element_id = ${elementId}
  `;
  const oldest = DateTime.formatIso(
    DateTime.subtract(DateTime.makeUnsafe(now), { days: KEPT_DAYS }),
  );
  yield* sql`DELETE FROM design_commented WHERE file_id = ${fileId} AND created_at < ${oldest}`;
  yield* sql`
    DELETE FROM design_comment_changes AS change WHERE file_id = ${fileId} AND NOT EXISTS (
      SELECT 1 FROM design_commented
      WHERE message_id = change.message_id AND element_id = change.element_id
    )
  `;
});

/** What is still to be looked at in a file, oldest first. */
export const readCommentWork = Effect.fn("commentWork.read")(function* (
  sql: SqlClient.SqlClient,
  fileId: string,
) {
  const rows = yield* sql<
    (typeof DesignCommentRow)["Encoded"] & Record<"comments" | "before", string>
  >`
    WITH change AS MATERIALIZED (
      SELECT mine.message_id, mine.element_id,
        SUM(mine.undone_by IS NULL) AS standing,
        MIN(CASE WHEN mine.undone_by IS NULL THEN journal.revision END) AS first,
        MAX(mine.undone_by IS NULL AND journal.before_json IS NULL) AS lost
      FROM design_comment_changes AS mine
      JOIN design_changes AS journal ON journal.batch_id = mine.batch_id
      WHERE mine.file_id = ${fileId} AND mine.kept_at IS NULL
      GROUP BY mine.message_id, mine.element_id
    )
    SELECT commented.message_id AS "messageId", commented.element_id AS "elementId",
      commented.thread_id AS "threadId", commented.bot_id AS "botId",
      commented.comments_json AS "comments", commented.answer,
      CASE WHEN change.standing IS NULL THEN 'none'
        WHEN change.standing = 0 THEN 'undone'
        WHEN change.lost = 1 THEN 'lost'
        ELSE 'made' END AS "state",
      COALESCE((
        SELECT json_object('versionId', version_id, 'revision', change.first - 1)
        FROM design_versions
        WHERE file_id = ${fileId} AND change.lost = 0
          AND change.first - 1 BETWEEN first_revision AND last_revision
        LIMIT 1
      ), 'null') AS "before"
    FROM design_commented AS commented
    LEFT JOIN change ON change.message_id = commented.message_id
      AND change.element_id = commented.element_id
    WHERE commented.file_id = ${fileId} AND commented.kept_at IS NULL
    ORDER BY commented.created_at, commented.message_id, commented.position
  `;
  return { rows: yield* decodeRows(rows) };
});

const asJson = (asked: ReadonlyArray<DesignCommentedElement>) =>
  toJson(asked.map(({ messageId, elementId }) => [messageId, elementId]));

/** Those of `asked` that still have a change. */
export const leftOfComments = (
  sql: SqlClient.SqlClient,
  fileId: string,
  asked: ReadonlyArray<DesignCommentedElement>,
) =>
  sql<DesignCommentedElement>`
    SELECT DISTINCT message_id AS "messageId", element_id AS "elementId"
    FROM design_comment_changes
    WHERE file_id = ${fileId} AND undone_by IS NULL AND kept_at IS NULL
      AND (message_id, element_id) IN (
      SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]')
      FROM json_each(${asJson(asked)})
    )
  `;

/** Ends their review. What the bot does about them after that starts from the drawing as it is. */
export const keepComments = (
  sql: SqlClient.SqlClient,
  fileId: string,
  asked: ReadonlyArray<DesignCommentedElement>,
  now: string,
) =>
  sql.withTransaction(
    Effect.forEach(
      COMMENT_TABLES,
      (table) => sql`
        UPDATE ${sql(table)} SET kept_at = ${now}
        WHERE file_id = ${fileId} AND kept_at IS NULL AND (message_id, element_id) IN (
          SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]')
          FROM json_each(${asJson(asked)})
        )
      `,
      { discard: true },
    ),
  );

interface Change {
  readonly batchId: string;
  /** Which comments it answered: a message and an element. */
  readonly group: string;
  readonly revision: number;
  readonly before: ReadonlyMap<string, Before>;
}

interface Was {
  readonly place: Before;
  readonly props: DesignProps | undefined;
  /** The first of the batches that touched it. */
  readonly revision: number;
  readonly groups: ReadonlySet<string>;
}

/**
 * What taking `changes` back makes of each element they touched, without the ones that cannot: an
 * element that someone else changed since stays as it is, and so does all that goes with it.
 */
const undoableComments = (input: {
  /** In the order they were made. */
  readonly changes: ReadonlyArray<Change>;
  /** Every later batch that touched the same elements. */
  readonly touches: ReadonlyArray<{
    readonly batchId: string;
    readonly revision: number;
    readonly id: string;
  }>;
  /** Every element of the file, deleted ones included. */
  readonly nodes: ReadonlyMap<string, DesignNode>;
}) => {
  const { touches, nodes } = input;
  for (let changes = input.changes; ;) {
    const own = new Set(changes.map(({ batchId }) => batchId));
    const lastTouch = new Map<string, number>();
    for (const { batchId, id, revision } of touches) {
      if (!own.has(batchId)) lastTouch.set(id, Math.max(revision, lastTouch.get(id) ?? 0));
    }
    const was = new Map<string, Was>();
    for (const { group, revision, before } of changes) {
      for (const [id, place] of before) {
        const known = was.get(id);
        was.set(id, {
          place: known === undefined ? place : known.place,
          props: known?.props ?? place?.props,
          revision: known?.revision ?? revision,
          groups: new Set([...(known?.groups ?? []), group]),
        });
      }
    }

    const refused = new Set<string>();
    const refuse = (id: string | null) => {
      for (const group of was.get(id ?? "")?.groups ?? []) refused.add(group);
    };
    const back = new Map<string, Was>();
    for (const [id, each] of was) {
      if ((lastTouch.get(id) ?? 0) <= each.revision) back.set(id, each);
      // A neighbour that only made room keeps the key it has: nothing of it was changed.
      else if (!isOnlyRekeyed(each, nodes.get(id))) refuse(id);
    }
    for (const { group, before } of changes) {
      if (![...before.keys()].some((id) => back.has(id))) refused.add(group);
    }

    const then = new Map<string, Pick<DesignNode, "id" | "parentId" | "order">>();
    for (const node of nodes.values()) if (node.deletedAt === null) then.set(node.id, node);
    for (const [id, { place }] of back) {
      if (place === null || place.deleted) then.delete(id);
      else then.set(id, { id, parentId: place.parentId, order: place.order });
    }
    // Something was put into what would go, or what held it is gone.
    for (const { id, parentId } of then.values()) {
      if (parentId === null || then.has(parentId)) continue;
      refuse(id);
      refuse(parentId);
    }
    // It would go back into what was put inside it since.
    for (const id of back.keys()) if (isInsideItself(id, then)) refuse(id);
    if (refused.size === 0) return { changes, back, then };
    changes = changes.filter(({ group }) => !refused.has(group));
  }
};

const isInsideItself = (
  id: string,
  nodes: ReadonlyMap<string, Pick<DesignNode, "parentId">>,
): boolean => {
  const seen = new Set<string>();
  for (let at = nodes.get(id)?.parentId; at != null && !seen.has(at);) {
    if (at === id) return true;
    seen.add(at);
    at = nodes.get(at)?.parentId;
  }
  return false;
};

const isOnlyRekeyed = ({ place, props }: Was, node: DesignNode | undefined) =>
  place !== null &&
  props === undefined &&
  !place.deleted &&
  node?.deletedAt === null &&
  node.parentId === place.parentId;

/** The operations that take back what was done about these comments, and the batches they undo. */
export const planCommentUndo = Effect.fn("commentWork.planUndo")(function* (
  sql: SqlClient.SqlClient,
  input: {
    readonly fileId: string;
    readonly revision: number;
    readonly asked: ReadonlyArray<DesignCommentedElement>;
    readonly nodes: ReadonlyMap<string, DesignNode>;
  },
) {
  const { fileId, revision, nodes } = input;
  const rows = yield* sql<{
    readonly batchId: string;
    readonly group: string;
    readonly revision: number;
    readonly before: string | null;
  }>`
    SELECT mine.batch_id AS "batchId", json_array(mine.message_id, mine.element_id) AS "group",
      journal.revision, journal.before_json AS "before"
    FROM design_comment_changes AS mine
    JOIN design_changes AS journal ON journal.batch_id = mine.batch_id
    WHERE mine.file_id = ${fileId} AND mine.undone_by IS NULL AND mine.kept_at IS NULL
      AND (mine.message_id, mine.element_id) IN (
        SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]')
        FROM json_each(${asJson(input.asked)})
      )
    ORDER BY journal.revision, journal.seq
  `;
  const lost = new Set(rows.flatMap(({ group, before }) => (before === null ? [group] : [])));
  const known = yield* Effect.forEach(
    rows.filter(({ group }) => !lost.has(group)),
    ({ before, ...row }) =>
      Effect.map(decodeBefore(before!), (entries) => ({
        ...row,
        before: new Map(Object.entries(entries)),
      })),
  );
  const touched = [...new Set(known.flatMap(({ before }) => [...before.keys()]))];
  // What was taken back already, and what took it back, left each element as it was before both.
  const touches = yield* sql<{
    readonly batchId: string;
    readonly revision: number;
    readonly id: string;
  }>`
    SELECT journal.batch_id AS "batchId", journal.revision, entry.key AS "id"
    FROM design_changes AS journal, json_each(journal.before_json) AS entry
    WHERE journal.file_id = ${fileId} AND journal.revision > ${known[0]?.revision ?? revision}
      AND entry.key IN (SELECT value FROM json_each(${toJson(touched)}))
      AND journal.batch_id NOT IN (
        SELECT batch_id FROM design_comment_changes
        WHERE file_id = ${fileId} AND undone_by IS NOT NULL
        UNION SELECT undone_by FROM design_comment_changes
        WHERE file_id = ${fileId} AND undone_by IS NOT NULL
      )
  `;
  const { changes, back, then } = undoableComments({ changes: known, touches, nodes });

  const patches = new Map<string, DesignProps>();
  const present = yield* sql<{ readonly id: string; readonly props: string }>`
    SELECT element_id AS "id", props_json AS "props" FROM design_elements
    WHERE element_id IN (SELECT value FROM json_each(${toJson([...back.keys()])}))
  `;
  for (const { id, props } of present) {
    const settings = back.get(id)?.props;
    if (settings === undefined) continue;
    const patch = designPropsPatch(yield* decodeProps(props), settings);
    if (patch !== null) patches.set(id, patch);
  }
  const operations: ReadonlyArray<DesignOperation> =
    changes.length === 0
      ? []
      : designRestoreOperations({
          nodes,
          then: [...then.values()].map(({ id, parentId, order }) => ({
            id: DesignElementId.make(id),
            parentId: parentId === null ? null : DesignElementId.make(parentId),
            order,
          })),
          patches,
          revision,
        });
  return { operations, undone: changes.map(({ batchId }) => batchId) };
});

export const markUndone = (
  sql: SqlClient.SqlClient,
  undone: ReadonlyArray<string>,
  batchId: string,
) =>
  sql`
    UPDATE design_comment_changes SET undone_by = ${batchId}
    WHERE batch_id IN (SELECT value FROM json_each(${toJson(undone)}))
  `;

/** What goes with a file: its project keeps no review of another file's changes. */
export const COMMENT_TABLES = ["design_commented", "design_comment_changes"];
