import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type * as Koffi from "koffi";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";

export class ComposioKeyStoreError extends Schema.TaggedError<ComposioKeyStoreError>()(
  "ComposioKeyStoreError",
  {
    reason: Schema.Literals(["locked", "unavailable"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "locked":
        return "The keychain is locked. Unlock it to remove the Composio key.";
      case "unavailable":
        return "The Composio key could not be stored.";
    }
  }
}

/**
 * Where the macOS keychain stands: usable, locked, refusing Yunoo, absent (or its library failed to
 * load), or not answering in time. `none` off macOS, where the key always lives in a file.
 */
export const KeychainState = Schema.Literals([
  "ready",
  "locked",
  "denied",
  "missing",
  "unresponsive",
  "none",
]);
export type KeychainState = typeof KeychainState.Type;

export class ComposioKeyStore extends Context.Service<
  ComposioKeyStore,
  {
    readonly read: Effect.Effect<Option.Option<string>, ComposioKeyStoreError>;
    readonly write: (key: string) => Effect.Effect<void, ComposioKeyStoreError>;
    readonly remove: Effect.Effect<void, ComposioKeyStoreError>;
    readonly keychain: Effect.Effect<KeychainState>;
  }
>()("yunoo/composio/ComposioKeyStore") {}

/** The keychain's calls, which run off the main thread. Results are Security framework statuses. */
export interface Keychain {
  readonly read: (account: string) => Promise<number | string>;
  readonly write: (account: string, key: string) => Promise<number>;
  readonly remove: (account: string) => Promise<number>;
}

const SERVICE = "Yunoo Composio";
// Where the key lives when the keychain cannot take it: the server's secret files.
const SECRET_NAME = "composio-api-key";
// A keychain that hangs must not hold the server: past this, the file takes over.
const KEYCHAIN_TIMEOUT = Duration.seconds(5);
const NOT_FOUND = -25300;
const DUPLICATE = -25299;
const INTERACTION_NOT_ALLOWED = -25308;
const AUTH_FAILED = -25293;
const USER_CANCELED = -128;
// Not an OSStatus: the call failed, timed out, or the library did not load.
const NO_ANSWER = 1;

type Outcome = "ok" | "not-found" | Exclude<KeychainState, "ready" | "none">;
const outcomeOf = (status: number): Outcome =>
  status === 0
    ? "ok"
    : status === NOT_FOUND
      ? "not-found"
      : status === INTERACTION_NOT_ALLOWED
        ? "locked"
        : status === AUTH_FAILED || status === USER_CANCELED
          ? "denied"
          : status === NO_ANSWER
            ? "unresponsive"
            : "missing";

// The legacy keychain ties the item to the code signature of the program that created it: the
// signed app keeps access across its updates, and another program is refused.
const koffiKeychain = (koffi: Pick<typeof Koffi, "load" | "decode" | "array">): Keychain => {
  const security = koffi.load("/System/Library/Frameworks/Security.framework/Security");
  const core = koffi.load("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation");
  const setInteractionAllowed = security.func("int32 SecKeychainSetUserInteractionAllowed(bool)");
  const find = security.func(
    "int32 SecKeychainFindGenericPassword(void*, uint32, str, uint32, str, _Out_ uint32*, _Out_ void**, _Out_ void**)",
  );
  const add = security.func(
    "int32 SecKeychainAddGenericPassword(void*, uint32, str, uint32, str, uint32, const void*, void*)",
  );
  const modify = security.func(
    "int32 SecKeychainItemModifyAttributesAndData(void*, void*, uint32, const void*)",
  );
  const remove = security.func("int32 SecKeychainItemDelete(void*)");
  const freeContent = security.func("int32 SecKeychainItemFreeContent(void*, void*)");
  const release = core.func("void CFRelease(void*)");
  // A server has nobody in front of it to answer a prompt: fail at once instead of waiting.
  setInteractionAllowed(false);

  // Koffi runs `async` calls on its worker threads, so a slow keychain leaves the event loop free.
  type NativeArg = object | string | number | null;
  const off = (
    fn: {
      readonly async: (
        ...args: Array<NativeArg | ((error: Error | null, status: number) => void)>
      ) => void;
    },
    ...args: ReadonlyArray<NativeArg>
  ) =>
    new Promise<number>((resolve, reject) =>
      fn.async(...args, (error: Error | null, status: number) =>
        error ? reject(error) : resolve(status),
      ),
    );
  const lookup = async <A>(
    account: string,
    use: (status: number, item: object | null, secret: () => Buffer) => Promise<A> | A,
  ): Promise<A> => {
    const length = [0];
    const data: Array<object | null> = [null];
    const item: Array<object | null> = [null];
    const status = await off(
      find,
      null,
      Buffer.byteLength(SERVICE),
      SERVICE,
      Buffer.byteLength(account),
      account,
      length,
      data,
      item,
    );
    try {
      return await use(status, item[0] ?? null, () =>
        Buffer.from(koffi.decode(data[0], koffi.array("uint8", length[0]!))),
      );
    } finally {
      if (data[0]) freeContent(null, data[0]);
      if (item[0]) release(item[0]);
    }
  };

  return {
    read: (account) =>
      lookup(account, (status, _item, secret) => (status === 0 ? secret().toString() : status)),
    write: async (account, key) => {
      const value = Buffer.from(key);
      const status = await off(
        add,
        null,
        Buffer.byteLength(SERVICE),
        SERVICE,
        Buffer.byteLength(account),
        account,
        value.byteLength,
        value,
        null,
      );
      if (status !== DUPLICATE) return status;
      return lookup(account, (found, item) =>
        found === 0 && item ? off(modify, item, null, value.byteLength, value) : found,
      );
    },
    remove: (account) =>
      lookup(account, (status, item) => (status === 0 && item ? off(remove, item) : status)),
  };
};

export const makeWith = Effect.fn("ComposioKeyStore.make")(function* (
  loadKeychain: () => Promise<Keychain>,
) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const unavailable = <E>(cause: E) => new ComposioKeyStoreError({ reason: "unavailable", cause });
  const file = {
    read: secrets
      .get(SECRET_NAME)
      .pipe(
        Effect.map(Option.map((bytes) => new TextDecoder().decode(bytes))),
        Effect.mapError(unavailable),
      ),
    write: (key: string) =>
      secrets.set(SECRET_NAME, new TextEncoder().encode(key)).pipe(Effect.mapError(unavailable)),
    remove: secrets.remove(SECRET_NAME).pipe(Effect.mapError(unavailable)),
  };
  // One operation at a time: a read moving the key back into the keychain must not undo a removal
  // or overwrite a newer key.
  const lock = yield* Semaphore.make(1);

  // Windows and Linux vaults hand the key to any program of the session, so a file only the
  // owner reads protects it as well. Only the macOS keychain refuses another program.
  if ((yield* HostProcess.Platform) !== "darwin") {
    return ComposioKeyStore.of({
      read: lock.withPermits(1)(file.read),
      write: Effect.fn("ComposioKeyStore.write")(function* (key: string) {
        return yield* lock.withPermits(1)(file.write(key));
      }),
      remove: lock.withPermits(1)(file.remove),
      keychain: Effect.succeed("none"),
    });
  }

  // One item per data directory, however its path is spelled, so a dev or staging server never
  // touches the app's key.
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const account = yield* fileSystem.realPath(baseDir).pipe(Effect.orElseSucceed(() => baseDir));
  const keychain = yield* Effect.cached(
    Effect.tryPromise({ try: loadKeychain, catch: () => "keychain did not load" }).pipe(
      Effect.option,
    ),
  );
  // Never fails: a keychain that is absent, broken or slow answers NO_ANSWER.
  const call = <A extends number | string>(run: (bound: Keychain) => Promise<A>) =>
    keychain.pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.succeed<number | string>(NO_ANSWER),
          onSome: (bound) =>
            Effect.tryPromise({ try: () => run(bound), catch: () => NO_ANSWER }).pipe(
              Effect.timeout(KEYCHAIN_TIMEOUT),
              Effect.orElseSucceed(() => NO_ANSWER),
            ),
        }),
      ),
    );

  // The file holds a key only while the keychain could not take it, so it is the newer one. A
  // keychain that refuses Yunoo never blocks the user: the key stays in the file.
  const write = (key: string) =>
    call((bound) => bound.write(account, key)).pipe(
      Effect.flatMap((status) => (status === 0 ? file.remove : file.write(key))),
    );

  return ComposioKeyStore.of({
    read: lock.withPermits(1)(
      file.read.pipe(
        Effect.flatMap(
          Option.match({
            onSome: (key) => write(key).pipe(Effect.as(Option.some(key))),
            onNone: () =>
              call((bound) => bound.read(account)).pipe(
                Effect.map((result) =>
                  typeof result === "string" ? Option.some(result) : Option.none(),
                ),
              ),
          }),
        ),
      ),
    ),
    write: Effect.fn("ComposioKeyStore.write")(function* (key: string) {
      return yield* lock.withPermits(1)(write(key));
    }),
    remove: lock.withPermits(1)(
      file.remove.pipe(
        Effect.andThen(call((bound) => bound.remove(account))),
        Effect.flatMap((status) => {
          const outcome = typeof status === "string" ? "ok" : outcomeOf(status);
          // A locked or silent keychain may still hold the key: say so rather than report it gone.
          // One that refuses Yunoo keeps an item Yunoo can never read again.
          return outcome === "locked"
            ? Effect.fail(new ComposioKeyStoreError({ reason: "locked" }))
            : outcome === "unresponsive"
              ? Effect.fail(unavailable("keychain did not answer"))
              : Effect.void;
        }),
      ),
    ),
    keychain: call((bound) => bound.read(account)).pipe(
      Effect.map((result) => {
        if (typeof result === "string") return "ready";
        const outcome = outcomeOf(result);
        return outcome === "ok" || outcome === "not-found" ? "ready" : outcome;
      }),
    ),
  });
});

export const layer = Layer.effect(
  ComposioKeyStore,
  makeWith(() => import("koffi").then((module) => koffiKeychain(module.default))),
);
