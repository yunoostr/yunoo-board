// @effect-diagnostics nodeBuiltinImport:off
/**
 * The versions of a design file. A version is a place in the journal, not a copy: what it looked like
 * is the file as it is now, with what `design_changes` replaced since put back. So the present
 * drawing is never part of what is forgotten, and forgetting starts with the oldest.
 */
import * as NodeCrypto from "node:crypto";

import {
  DesignElementId,
  type DesignElement,
  type DesignOperation,
  type DesignProps,
} from "@yunoo/contracts";
import { withLineEnds } from "@yunoo/shared/designArrows";
import { componentLook, DESIGN_COPY, readCopyPart } from "@yunoo/shared/designCopies";
import {
  DESIGN_KEPT,
  DESIGN_LIBRARY,
  designLinksOf,
  isDesignShelf,
  isSavedDesign,
  resolveDesign,
  unlinkedDesignProps,
} from "@yunoo/shared/designLibrary";
import { compareDesignSiblings, placeDesignElements } from "@yunoo/shared/designOrder";
import { relinkedDesignProps } from "@yunoo/shared/designScreens";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import type { DesignNode } from "./designBatch.ts";

/** What a batch replaced is kept this long, and always for this many batches, within the limits. */
const KEPT_DAYS = 30;
const KEPT_REVISIONS = 1000;
export const DESIGN_HISTORY_LIMITS = {
  /**
   * What a file's history holds, in bytes: what batches replaced, and deleted elements. Twice the
   * largest file, so the version before the present one always fits.
   */
  bytes: 64 * 1024 * 1024,
  versions: 500,
};

/** A series of changes by hand ends after this long without one, */
const HAND_PAUSE_MS = 5 * 60 * 1000;
/** or once it has lasted this long, */
const HAND_LENGTH_MS = 30 * 60 * 1000;
// or as soon as any other version begins (`recordDesignVersion`).

/** What a batch is part of. */
export interface DesignWork {
  readonly kind: "drawn" | "restored" | "copied" | "undone";
  /** Batches of one series make one version. */
  readonly series: string;
  /** Whether the series is one request to a bot, which lasts as long as the bot works on it. */
  readonly isRequest: boolean;
  /** Read only for a new version. */
  readonly title: Effect.Effect<string | null>;
  readonly sourceAt: string | null;
}

export const HAND_WORK: DesignWork = {
  kind: "drawn",
  series: "hand",
  isRequest: false,
  title: Effect.succeed(null),
  sourceAt: null,
};

const KEPT_TRACK = "kept:";
/** One track is kept, and the others deleted: a version of its own, which nothing goes on over. */
export const keptTrackWork = (batchId: string): DesignWork => ({
  ...HAND_WORK,
  series: `${KEPT_TRACK}${batchId}`,
});

interface VersionRow {
  readonly id: string;
  readonly kind: string;
  readonly first: number;
  readonly last: number;
  readonly startedAt: string;
  readonly endedAt: string;
}

const versionIdOf = (fileId: string, revision: number) => `${fileId}-${revision}`;

/** Adds the version a new series starts with, or a version that stands on its own. */
export const insertDesignVersion = Effect.fn("designVersions.insert")(function* (
  sql: SqlClient.SqlClient,
  input: {
    readonly fileId: string;
    readonly revision: number;
    readonly kind: DesignWork["kind"] | "joined";
    readonly series: string;
    readonly actorJson: string;
    readonly title: string | null;
    readonly sourceAt: string | null;
    readonly now: string;
  },
) {
  yield* sql`
    INSERT INTO design_versions (
      version_id, file_id, kind, series, actor_json, title, source_at, first_revision,
      last_revision, changes, started_at, ended_at
    ) VALUES (
      ${versionIdOf(input.fileId, input.revision)}, ${input.fileId}, ${input.kind},
      ${input.series}, ${input.actorJson}, ${input.title}, ${input.sourceAt}, ${input.revision},
      ${input.revision}, 1, ${input.now}, ${input.now}
    )
  `;
});

/**
 * Names what the versions do not cover up to `revision`: a file drawn in before versions were kept,
 * or by an older server since. Without it, the first change after would hide what was there.
 */
export const coverEarlierDesign = Effect.fn("designVersions.coverEarlier")(function* (
  sql: SqlClient.SqlClient,
  fileId: string,
  revision: number,
) {
  yield* sql`
    INSERT INTO design_versions (
      version_id, file_id, kind, series, actor_json, first_revision, last_revision, changes,
      started_at, ended_at
    )
    SELECT ${versionIdOf(fileId, revision)}, file_id, 'earlier', 'earlier', actor_json, revision,
      revision, 1, created_at, created_at
    FROM design_changes
    WHERE file_id = ${fileId} AND revision = ${revision} AND NOT EXISTS (
      SELECT 1 FROM design_versions WHERE file_id = ${fileId} AND last_revision >= ${revision}
    )
    ORDER BY seq DESC LIMIT 1
  `;
});

/** Puts a batch that was just saved in its version. */
export const recordDesignVersion = Effect.fn("designVersions.record")(function* (
  sql: SqlClient.SqlClient,
  input: {
    readonly fileId: string;
    readonly revision: number;
    readonly actorJson: string;
    readonly work: DesignWork;
    readonly now: string;
  },
) {
  const { fileId, revision, work, now } = input;
  if (work.kind === "drawn") {
    const [last] = yield* sql<VersionRow>`
      SELECT version_id AS "id", kind, first_revision AS "first", last_revision AS "last",
        started_at AS "startedAt", ended_at AS "endedAt"
      FROM design_versions
      WHERE file_id = ${fileId} AND series = ${work.series} AND kind = 'drawn'
      ORDER BY last_revision DESC LIMIT 1
    `;
    if (last !== undefined) {
      const at = Date.parse(now);
      const isOver =
        !work.isRequest &&
        (at - Date.parse(last.endedAt) > HAND_PAUSE_MS ||
          at - Date.parse(last.startedAt) > HAND_LENGTH_MS);
      // A request stays one version while others draw too, but nothing goes on over a restored
      // version or a kept track: what was there before it must stay in the list.
      const since = yield* sql`
        SELECT 1 FROM design_versions
        WHERE file_id = ${fileId} AND first_revision > ${last.last}
          AND (
            ${work.isRequest ? 0 : 1} = 1 OR kind <> 'drawn' OR series LIKE ${`${KEPT_TRACK}%`}
          )
        LIMIT 1
      `;
      if (!isOver && since.length === 0) {
        yield* sql`
          UPDATE design_versions
          SET last_revision = ${revision}, changes = changes + 1, ended_at = ${now}
          WHERE version_id = ${last.id}
        `;
        return;
      }
    }
  }
  yield* insertDesignVersion(sql, {
    fileId,
    revision,
    kind: work.kind,
    series: work.series,
    actorJson: input.actorJson,
    title: yield* work.title,
    sourceAt: work.sourceAt,
    now,
  });
});

/**
 * Forgets the oldest of what batches replaced, with the deleted elements and the versions that need
 * it. One revision decides for the three: what is kept is always all there.
 */
export const forgetOldDesign = Effect.fn("designVersions.forgetOld")(function* (
  sql: SqlClient.SqlClient,
  fileId: string,
  revision: number,
  now: string,
) {
  const oldest = DateTime.formatIso(
    DateTime.subtract(DateTime.makeUnsafe(now), { days: KEPT_DAYS }),
  );
  const [row] = yield* sql<{ readonly forgotten: number }>`
    SELECT MAX(
      COALESCE((
        SELECT MIN(revision) - 1 FROM design_changes
        WHERE file_id = ${fileId} AND before_json IS NOT NULL
          AND (created_at >= ${oldest} OR revision > ${revision - KEPT_REVISIONS})
      ), 0),
      COALESCE((
        SELECT MAX(revision) FROM (
          SELECT revision, SUM(bytes) OVER (ORDER BY revision DESC) AS held FROM (
            SELECT revision, octet_length(before_json) AS bytes FROM design_changes
            WHERE file_id = ${fileId} AND before_json IS NOT NULL
            UNION ALL
            SELECT revision, bytes FROM design_elements
            WHERE file_id = ${fileId} AND deleted_at IS NOT NULL
          )
        ) WHERE held > ${DESIGN_HISTORY_LIMITS.bytes} AND revision < ${revision}
      ), 0),
      COALESCE((
        SELECT last_revision + 1 FROM design_versions WHERE file_id = ${fileId}
        ORDER BY last_revision DESC LIMIT 1 OFFSET ${DESIGN_HISTORY_LIMITS.versions}
      ), 0)
    ) AS "forgotten"
  `;
  const forgotten = row?.forgotten ?? 0;
  if (forgotten <= 0) return;
  yield* sql`
    UPDATE design_changes SET before_json = NULL
    WHERE file_id = ${fileId} AND before_json IS NOT NULL AND revision <= ${forgotten}
  `;
  yield* sql`
    DELETE FROM design_elements
    WHERE file_id = ${fileId} AND deleted_at IS NOT NULL AND revision <= ${forgotten}
  `;
  yield* sql`
    DELETE FROM design_versions WHERE file_id = ${fileId} AND last_revision < ${forgotten}
  `;
});

/**
 * The live elements of a file as they were at `revision`, `props` still in JSON; null once some of
 * what was replaced since is forgotten. SQLite does the work, off the event loop for a reader.
 */
export const readDesignAt = Effect.fn("designVersions.readAt")(function* (
  sql: SqlClient.SqlClient,
  fileId: string,
  revision: number,
  current: number,
) {
  const [journal] = yield* sql<{ readonly kept: number; readonly lost: number }>`
    SELECT COUNT(DISTINCT revision) AS "kept", COUNT(*) - COUNT(before_json) AS "lost"
    FROM design_changes WHERE file_id = ${fileId} AND revision > ${revision}
  `;
  if (journal === undefined || journal.lost > 0 || journal.kept !== current - revision) return null;
  // The oldest change since says how an element was; the oldest that touched its settings, these.
  return yield* sql<{
    readonly id: string;
    readonly parentId: string | null;
    readonly order: string;
    readonly type: string;
    readonly version: number;
    readonly props: string;
  }>`
    WITH replaced AS MATERIALIZED (
      SELECT entry.key AS id, entry.value AS was, change.revision, change.seq,
        entry.type = 'object' AND json_type(entry.value, '$.props') IS NOT NULL AS has_props
      FROM design_changes AS change, json_each(change.before_json) AS entry
      WHERE change.file_id = ${fileId} AND change.revision > ${revision}
    ),
    place AS MATERIALIZED (
      SELECT id, was FROM (
        SELECT id, was, ROW_NUMBER() OVER (PARTITION BY id ORDER BY revision, seq) AS nth
        FROM replaced
      ) WHERE nth = 1
    ),
    settings AS MATERIALIZED (
      SELECT id, json_extract(was, '$.props') AS props FROM (
        SELECT id, was, ROW_NUMBER() OVER (PARTITION BY id ORDER BY revision, seq) AS nth
        FROM replaced WHERE has_props
      ) WHERE nth = 1
    )
    SELECT element.element_id AS "id",
      CASE WHEN place.id IS NULL THEN element.parent_id
        ELSE json_extract(place.was, '$.parentId') END AS "parentId",
      CASE WHEN place.id IS NULL THEN element.order_key
        ELSE json_extract(place.was, '$.order') END AS "order",
      element.type, element.version, COALESCE(settings.props, element.props_json) AS "props"
    FROM design_elements AS element
    LEFT JOIN place ON place.id = element.element_id
    LEFT JOIN settings ON settings.id = element.element_id
    WHERE element.file_id = ${fileId}
      AND CASE WHEN place.id IS NULL THEN element.deleted_at IS NULL
        ELSE place.was IS NOT NULL AND NOT json_extract(place.was, '$.deleted') END
    ORDER BY element.element_id
  `;
});

type Json = DesignProps[string];
const isObject = (value: Json | undefined): value is DesignProps =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The patch that makes `now` equal to `then`; null when they are the same. */
export const designPropsPatch = (now: DesignProps, then: DesignProps): DesignProps | null => {
  const patch: Record<string, Json> = {};
  for (const key of Object.keys(now)) if (!Object.hasOwn(then, key)) patch[key] = null;
  for (const [key, value] of Object.entries(then)) {
    const current = Object.hasOwn(now, key) ? now[key] : undefined;
    if (isObject(value) && isObject(current)) {
      const inside = designPropsPatch(current, value);
      if (inside !== null) patch[key] = inside;
    } else if (JSON.stringify(value) !== JSON.stringify(current)) patch[key] = value;
  }
  return Object.keys(patch).length === 0 ? null : patch;
};

type Placed = Pick<DesignElement, "id" | "parentId" | "order">;
const byParent = <Element extends Placed>(elements: ReadonlyArray<Element>) => {
  const held = new Map<string | null, Array<Element>>();
  for (const element of elements) {
    const siblings = held.get(element.parentId);
    if (siblings === undefined) held.set(element.parentId, [element]);
    else siblings.push(element);
  }
  return held;
};
/** `from` and all that is under it, each parent before what it holds. */
const downwards = <Element extends Placed>(
  held: ReadonlyMap<string | null, ReadonlyArray<Element>>,
  from: ReadonlyArray<Element>,
) => {
  const found = [...from];
  for (const element of found) found.push(...(held.get(element.id) ?? []));
  return found;
};

/** The operations that make the file what it was, on the same elements. */
export const designRestoreOperations = (input: {
  /** Every element of the file, deleted ones included. */
  readonly nodes: ReadonlyMap<string, DesignNode>;
  readonly then: ReadonlyArray<Placed>;
  /** The settings that go back, by element. */
  readonly patches: ReadonlyMap<string, DesignProps>;
  readonly revision: number;
}): ReadonlyArray<DesignOperation> => {
  const { nodes, patches, revision } = input;
  const then = new Map<string, Placed>(input.then.map((element) => [element.id, element]));
  const operations: Array<DesignOperation> = [];
  const expected = (id: string) => ({
    id: DesignElementId.make(id),
    expectedVersion: nodes.get(id)!.version,
  });

  // A deleted element comes back with all that went with it, after what held it.
  const restored = new Set<string>();
  const restore = (id: string) => {
    const pending: Array<string> = [];
    for (let at: string | null = id; at !== null;) {
      const node = nodes.get(at);
      if (node === undefined || node.deletedAt === null || node.deletedWith === null) break;
      if (restored.has(node.deletedWith)) break;
      restored.add(node.deletedWith);
      pending.push(node.deletedWith);
      at = nodes.get(node.deletedWith)?.parentId ?? null;
    }
    for (const root of pending.toReversed()) {
      operations.push({ type: "restore", ...expected(root) });
    }
  };
  for (const id of then.keys()) restore(id);

  // From the top down, so nothing ever goes inside itself.
  const held = byParent(input.then);
  const tops = [null, DESIGN_LIBRARY, DESIGN_KEPT].flatMap((holder) => held.get(holder) ?? []);
  for (const { id, parentId, order } of downwards(held, tops)) {
    const node = nodes.get(id)!;
    const props = patches.get(id);
    const changes: Array<DesignOperation> = [];
    if (node.parentId !== parentId || node.order !== order) {
      changes.push({ type: "move", ...expected(id), parentId, order });
    }
    if (props !== undefined) changes.push({ type: "update", ...expected(id), props });
    // Only a component is kept there, so the frame is one again before it goes.
    operations.push(...(parentId === DESIGN_KEPT ? changes.toReversed() : changes));
  }

  // What was not there goes last, once all that stays has left it.
  const leaving = [...nodes.values()];
  // Copies before the components they show, which would else stay for them.
  for (const node of [
    ...leaving.filter(({ type }) => type === DESIGN_COPY),
    ...leaving.filter(({ type }) => type !== DESIGN_COPY),
  ]) {
    const isThere =
      node.deletedAt === null || (node.deletedWith !== null && restored.has(node.deletedWith));
    if (!isThere || then.has(node.id)) continue;
    const isInWhatGoes = node.parentId !== null && !isDesignShelf(node.parentId);
    if (isInWhatGoes && !then.has(node.parentId)) continue;
    // Out of the library already, it is seen nowhere, and what is drawn next may bring it back.
    if (node.parentId === DESIGN_KEPT) continue;
    operations.push({ type: "delete", ...expected(node.id), seenRevision: revision });
  }
  return operations;
};

/** The operations that add one page of a version as a new page, after the others. */
export const designCopyOperations = (input: {
  readonly batchId: string;
  readonly then: ReadonlyArray<DesignElement>;
  readonly pageId: string;
  readonly name: string;
  readonly nodes: ReadonlyMap<string, DesignNode>;
  /** The file as it is now: the page follows what it followed then, where that is still the same. */
  readonly present: ReadonlyArray<DesignElement>;
}): ReadonlyArray<DesignOperation> => {
  const page = input.then.find(({ id, type }) => id === input.pageId && type === "page");
  if (page === undefined) return [];
  const copyId = (id: string) =>
    DesignElementId.make(
      NodeCrypto.createHash("sha256").update(`${input.batchId}:${id}`).digest("hex").slice(0, 32),
    );
  const pages = [...input.nodes.values()]
    .filter((node) => node.type === "page" && node.deletedAt === null)
    .toSorted(compareDesignSiblings);
  const then = new Map<string, DesignElement>(input.then.map((element) => [element.id, element]));
  const present = new Map<string, DesignElement>(
    input.present.map((element) => [element.id, element]),
  );
  /** The page looks as it did then, whatever became of what it followed. */
  const isKnown = (id: string) => {
    const [was, is] = [then.get(id), present.get(id)];
    return (
      was !== undefined &&
      is !== undefined &&
      isSavedDesign(is.type) &&
      JSON.stringify(is.props) === JSON.stringify(was.props)
    );
  };
  const looks = new Map<string, boolean>();
  const isSameComponent = (id: string) => {
    const known = looks.get(id);
    if (known !== undefined) return known;
    const was = componentLook(then, id);
    const isSame = was !== null && was === componentLook(present, id);
    looks.set(id, isSame);
    return isSame;
  };
  const seen = resolveDesign(then);
  const copyOf = (id: string) => readCopyPart(id)?.copy ?? id;
  // A copy that would no longer look as it did becomes the frame that it showed.
  const changed = new Set<string>();
  for (const element of seen.values()) {
    const source = then.get(copyOf(element.id))!;
    if (source.type !== DESIGN_COPY) continue;
    const isSame =
      isSameComponent(String(source.props.component)) && designLinksOf(element).every(isKnown);
    if (!isSame) changed.add(source.id);
  }
  const drawn = [...seen.values()].flatMap((element) => {
    const source = then.get(copyOf(element.id))!;
    if (source.type !== DESIGN_COPY || changed.has(source.id)) return element;
    return source.id === element.id ? source : [];
  });
  const all = downwards(byParent(drawn), [seen.get(page.id)!]);
  const copied = new Set<string>(all.map(({ id }) => id));
  // The screens of the new page open each other, not those of the page it was made from.
  const screens = new Set(
    drawn.filter(({ parentId }) => parentId === page.id).map(({ id }) => id as string),
  );
  const screenOf = (id: string) => (screens.has(id) ? copyId(id) : null);
  const { start, ...pageProps } = page.props;
  const newStart = typeof start === "string" ? screenOf(start) : null;
  const propsOf = (element: DesignElement) => {
    const props = withLineEnds(element, (id) => (copied.has(id) ? copyId(id) : null));
    // The component is the one that is on its page.
    const {
      role: _role,
      part: _part,
      component,
      ...rest
    } = relinkedDesignProps(unlinkedDesignProps(props, isKnown), screenOf);
    return element.type === DESIGN_COPY ? { ...rest, component: component! } : rest;
  };
  return all.map((element) => ({
    type: "create",
    id: copyId(element.id),
    parentId: element.id === page.id ? null : copyId(element.parentId!),
    order:
      element.id === page.id ? placeDesignElements(pages, pages.length).orders[0]! : element.order,
    elementType: element.type,
    props:
      element.id === page.id
        ? { ...pageProps, name: input.name, ...(newStart !== null && { start: newStart }) }
        : propsOf(element),
  }));
};

/** What a request to a bot is called: its subject when another bot wrote it, else its first line. */
export const designRequestTitle = (text: string): string | null => {
  const lines = text
    .split(/[\r\n\u2028\u2029]/, 20)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const subject = /^(?:Handoff|Question|Reply) from /.test(lines[0] ?? "")
    ? lines.find((line) => line.startsWith("Subject: "))?.slice("Subject: ".length)
    : undefined;
  return subject ?? lines[0] ?? null;
};
