import { EnvironmentQueryStore } from "@yunoo/client-runtime/state/query-persistence";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { MobileDatabase } from "../persistence/mobile-database";

/** The bots and the designs have kinds of their own: pull requests must not evict them. */
const kindOf = (key: string) =>
  key.startsWith('["environment-data:bots:')
    ? ("bots" as const)
    : key.startsWith('["environment-data:design:')
      ? ("design" as const)
      : ("pull-request" as const);

export const layer = Layer.effect(
  EnvironmentQueryStore,
  Effect.gen(function* () {
    const database = yield* MobileDatabase;
    return {
      load: (environmentId, key) =>
        database
          .loadCache(environmentId, kindOf(key), `v1:${key}`)
          .pipe(Effect.catch(() => Effect.succeedNone)),
      save: (environmentId, key, payload) =>
        database
          .saveCache(environmentId, kindOf(key), `v1:${key}`, 1, payload)
          .pipe(Effect.catch(() => Effect.logWarning("Offline query database save failed"))),
    } satisfies NonNullable<typeof EnvironmentQueryStore.Service>;
  }),
);
