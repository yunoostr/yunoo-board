// Who a bot may write to: the bots of its own space. Read again for each message, so a bot that
// moved follows the rule at once. The owner writes to all of them, and never goes through here.
import { BotId, SpaceId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodePlaces = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ spaceId: SpaceId, botId: Schema.NullOr(BotId) })),
);

export type IsMate = (other: string) => boolean;

/**
 * Tells the bots in the same space as `bot`. Null is a bot of a linked environment: it is in no
 * space here, so it has no mate as soon as there is more than one.
 */
export const spaceMates = Effect.fn("spaceMates")(function* (bot: BotId | null) {
  const sql = yield* SqlClient.SqlClient;
  const places = yield* sql`
    SELECT spaces.space_id AS "spaceId", space_bots.bot_id AS "botId"
    FROM spaces LEFT JOIN space_bots ON space_bots.space_id = spaces.space_id
    WHERE spaces.is_default = 0
  `.pipe(Effect.flatMap(decodePlaces));
  // A bot that is not there is in the default space, as in `Spaces`.
  const spaceOf = new Map<string | null, SpaceId>(
    places.map(({ botId, spaceId }) => [botId, spaceId]),
  );
  const isMate: IsMate =
    bot === null
      ? () => places.length === 0
      : (other) => other === bot || spaceOf.get(other) === spaceOf.get(bot);
  return isMate;
});
