import { Bot, BotLayout, type EnvironmentId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";

import * as Runtime from "../lib/runtime";
import * as MobileDatabase from "../persistence/mobile-database";

const CACHE_KEY = "snapshot";
const CACHE_SCHEMA_VERSION = 1;

const BotCacheRecord = Schema.Struct({
  bots: Schema.Array(Bot),
  layout: Schema.NullOr(BotLayout),
});
export type BotCacheRecord = typeof BotCacheRecord.Type;

const codec = Schema.fromJsonString(Schema.toCodecJson(BotCacheRecord));
const decodeRecord = Schema.decodeEffect(codec);
const encodeRecord = Schema.encodeEffect(codec);

const botCacheRuntime = Atom.runtime(Runtime.layer);

/** What an earlier run saved of one environment's bots, for a start while it does not answer. */
export const cachedBotsAtom = Atom.family((environmentId: EnvironmentId) =>
  botCacheRuntime
    .atom(
      MobileDatabase.MobileDatabase.pipe(
        Effect.flatMap((database) => database.loadCache(environmentId, "bots", CACHE_KEY)),
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.succeed<BotCacheRecord | null>(null),
            onSome: (raw) => decodeRecord(raw),
          }),
        ),
        Effect.orElseSucceed((): BotCacheRecord | null => null),
      ),
    )
    .pipe(Atom.withLabel(`mobile:bot-cache:${environmentId}`)),
);

export const saveBotCache = Effect.fn("saveBotCache")(
  function* (environmentId: EnvironmentId, record: BotCacheRecord) {
    const database = yield* MobileDatabase.MobileDatabase;
    yield* database.saveCache(
      environmentId,
      "bots",
      CACHE_KEY,
      CACHE_SCHEMA_VERSION,
      yield* encodeRecord(record),
    );
  },
  Effect.catch(() => Effect.logWarning("Could not save the bots of an environment.")),
);
