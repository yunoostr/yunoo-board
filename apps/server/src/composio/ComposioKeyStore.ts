import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as HostProcess from "@yunoo/shared/HostProcess";
import * as PlatformError from "effect/PlatformError";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

export class ComposioKeyStoreError extends Schema.TaggedError<ComposioKeyStoreError>()(
  "ComposioKeyStoreError",
  {
    reason: Schema.Literals(["busy", "unavailable"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "busy":
        return "Another program holds the Composio key file. The previous key stays.";
      case "unavailable":
        return "The Composio key could not be read or stored.";
    }
  }
}

/**
 * The Composio key, in the server's secret files on every system. A system vault would hand it to
 * any program of the session all the same; separating agents from the user is what protects it.
 */
export class ComposioKeyStore extends Context.Service<
  ComposioKeyStore,
  {
    readonly read: Effect.Effect<Option.Option<string>, ComposioKeyStoreError>;
    readonly write: (key: string) => Effect.Effect<void, ComposioKeyStoreError>;
    readonly remove: Effect.Effect<void, ComposioKeyStoreError>;
  }
>()("yunoo/composio/ComposioKeyStore") {}

const SECRET_NAME = "composio-api-key";

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const failed = <E>(cause: E) => new ComposioKeyStoreError({ reason: "unavailable", cause });
  const windows = (yield* HostProcess.Platform) === "win32";
  // On Windows, a file another program holds open cannot be replaced: say so.
  const held = (error: ServerSecretStore.SecretStoreError) =>
    error._tag === "SecretStorePersistError" &&
    PlatformError.isPlatformError(error.cause) &&
    (error.cause.reason._tag === "Busy" ||
      (windows && error.cause.reason._tag === "PermissionDenied"));
  // One operation at a time, so a removal and a new key never cross.
  const lock = yield* Semaphore.make(1);
  return ComposioKeyStore.of({
    read: lock.withPermits(1)(
      secrets.get(SECRET_NAME).pipe(
        Effect.map(Option.map((bytes) => new TextDecoder().decode(bytes))),
        // An empty file holds no key.
        Effect.map(Option.filter((key) => key !== "")),
        Effect.mapError(failed),
      ),
    ),
    write: Effect.fn("ComposioKeyStore.write")(function* (key: string) {
      return yield* lock.withPermits(1)(
        secrets
          .set(SECRET_NAME, new TextEncoder().encode(key))
          .pipe(
            Effect.mapError((error) =>
              held(error)
                ? new ComposioKeyStoreError({ reason: "busy", cause: error })
                : failed(error),
            ),
          ),
      );
    }),
    remove: lock.withPermits(1)(secrets.remove(SECRET_NAME).pipe(Effect.mapError(failed))),
  });
});

export const layer = Layer.effect(ComposioKeyStore, make);
