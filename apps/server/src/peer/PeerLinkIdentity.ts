import { dpopKeyFrom, type DpopKey } from "@yunoo/shared/dpop";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

const KEY_NAME = "peer-link-identity";

const keyIn = (stored: Uint8Array) => {
  const bytes = Base64Url.decode(new TextDecoder().decode(stored));
  return Result.isFailure(bytes) ? null : dpopKeyFrom(bytes.success);
};

/**
 * This environment's own key: it tells the ones it links to that a new link is still it. Kept as
 * text, because the log mask looks for the text of each secret. One that is gone or damaged is
 * replaced. One that cannot be read may be intact: it stays, and who asks for it fails.
 */
export const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;
  const permit = yield* Semaphore.make(1);
  let held: DpopKey | undefined;

  const load = Effect.gen(function* () {
    while (held === undefined) {
      const stored = yield* secrets
        .get(KEY_NAME)
        .pipe(
          Effect.retry({ times: 3, schedule: Schedule.spaced("200 millis") }),
          Effect.map(Option.getOrUndefined),
        );
      const found = stored === undefined ? null : keyIn(stored);
      if (found !== null) return (held = found);
      if (stored !== undefined) {
        yield* Effect.logWarning("This environment's link key is damaged, so it gets a new one.");
      }
      const bytes = yield* random.randomBytes(32).pipe(Effect.orDie);
      const made = dpopKeyFrom(bytes);
      // About one draw in four billion is no key on this curve.
      if (made === null) continue;
      const text = new TextEncoder().encode(Base64Url.encode(bytes));
      if (stored !== undefined) {
        yield* secrets.set(KEY_NAME, text);
        return (held = made);
      }
      // The CLI can make it at the same time: the first one stays, read on the next turn.
      yield* secrets
        .create(KEY_NAME, text)
        .pipe(
          Effect.catchIf(ServerSecretStore.isSecretStoreError, (error) =>
            ServerSecretStore.isSecretAlreadyExistsError(error) ? Effect.void : Effect.fail(error),
          ),
        );
    }
    return held;
  });

  return { key: permit.withPermits(1)(load) };
});
