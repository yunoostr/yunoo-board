import type { BotId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Moves bots to a space, made if it isn't there, or back to the default one for null. */
export const moveBots = Effect.fnUntraced(function* (
  space: string | null,
  ...bots: ReadonlyArray<BotId>
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM space_bots WHERE ${sql.in("bot_id", bots)}`;
  if (space === null) return;
  yield* sql`
    INSERT OR IGNORE INTO spaces (space_id, name, color, position, created_at, updated_at)
    VALUES (${space}, ${space}, '#3fb8a1', 1, '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z')
  `;
  for (const bot of bots) {
    yield* sql`INSERT INTO space_bots (bot_id, space_id) VALUES (${bot}, ${space})`;
  }
});
