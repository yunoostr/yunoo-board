/** Which kept files a design holds, read and written inside the transactions of `DesignFiles`. */
import type { DesignOperation, DesignProps } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import type * as Path from "effect/Path";
import type * as SqlClient from "effect/sql/SqlClient";

/** Where the bytes are, one file for all the designs that hold them. */
export const designAssetsFolder = (stateDir: string, path: Path.Path) =>
  path.join(stateDir, "design-assets");

type Json = DesignProps[string];

/** Every setting that names a kept file is an `asset`, however deep it is. */
export function assetsNamedIn(value: Json | DesignProps, found = new Set<string>()): Set<string> {
  if (typeof value !== "object" || value === null) return found;
  for (const [key, inside] of Object.entries(value)) {
    if (key === "asset" && typeof inside === "string") found.add(inside);
    else assetsNamedIn(inside, found);
  }
  return found;
}

export const amongAssets = (sql: SqlClient.SqlClient, assets: Iterable<string>) =>
  sql`SELECT value FROM json_each(${JSON.stringify([...assets])})`;

/** The first file that `operations` name and the design does not hold. The others are in use. */
export const useDesignAssets = Effect.fn("designAssetRows.use")(function* (
  sql: SqlClient.SqlClient,
  fileId: string,
  operations: ReadonlyArray<DesignOperation>,
) {
  const named = new Set<string>();
  for (const operation of operations) {
    if ("props" in operation) assetsNamedIn(operation.props, named);
  }
  if (named.size === 0) return undefined;
  const among = amongAssets(sql, named);
  yield* sql`
    UPDATE design_assets SET unused_since = NULL
    WHERE file_id = ${fileId} AND unused_since IS NOT NULL AND asset IN (${among})
  `;
  const held = yield* sql<{ readonly asset: string }>`
    SELECT asset FROM design_assets WHERE file_id = ${fileId} AND asset IN (${among})
  `;
  for (const { asset } of held) named.delete(asset);
  return [...named][0];
});

/** For the pages of a thread that join a project: what they name goes with them. */
export const moveDesignAssets = Effect.fn("designAssetRows.move")(function* (
  sql: SqlClient.SqlClient,
  from: string,
  to: string,
) {
  // The project may hold the same file, unused for a while: it is in use again.
  yield* sql`
    INSERT INTO design_assets
    SELECT ${to}, asset, use, file_name, mime_type, bytes, width, height, added_at, unused_since
    FROM design_assets WHERE file_id = ${from}
    ON CONFLICT (file_id, asset) DO UPDATE SET unused_since = NULL
  `;
  yield* sql`DELETE FROM design_assets WHERE file_id = ${from}`;
});

/**
 * What the design still names: an element, a deleted one that an undo brings back, or a version.
 * SQLite does the work, off the event loop for a reader.
 */
export const assetsInUse = (sql: SqlClient.SqlClient, fileId: string) =>
  sql<{ readonly asset: string }>`
    SELECT DISTINCT setting.atom AS "asset"
    FROM design_elements AS element, json_tree(element.props_json) AS setting
    WHERE element.file_id = ${fileId} AND setting.key = 'asset' AND setting.type = 'text'
    UNION
    SELECT DISTINCT setting.atom AS "asset"
    FROM design_changes AS change, json_tree(change.before_json) AS setting
    WHERE change.file_id = ${fileId} AND setting.key = 'asset' AND setting.type = 'text'
  `.pipe(Effect.map((rows) => new Set(rows.map(({ asset }) => asset))));
