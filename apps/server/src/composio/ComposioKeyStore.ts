import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Koffi from "koffi";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";

export const ComposioKeyStoreFailure = Schema.Literals(["locked", "denied", "unavailable"]);
export type ComposioKeyStoreFailure = typeof ComposioKeyStoreFailure.Type;

export class ComposioKeyStoreError extends Schema.TaggedError<ComposioKeyStoreError>()(
  "ComposioKeyStoreError",
  {
    reason: ComposioKeyStoreFailure,
    status: Schema.optional(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "locked":
        return "The keychain is locked. Unlock it to remove the Composio key.";
      case "denied":
        return "The keychain refused access to the Composio key.";
      case "unavailable":
        return `The Composio key could not be stored${this.status === undefined ? "" : ` (keychain status ${this.status})`}.`;
    }
  }
}

export class ComposioKeyStore extends Context.Service<
  ComposioKeyStore,
  {
    readonly read: Effect.Effect<Option.Option<string>, ComposioKeyStoreError>;
    readonly write: (key: string) => Effect.Effect<void, ComposioKeyStoreError>;
    readonly remove: Effect.Effect<void, ComposioKeyStoreError>;
  }
>()("yunoo/composio/ComposioKeyStore") {}

const SERVICE = "Yunoo Composio";
// Where the key lives when the keychain cannot take it: the server's secret files.
const SECRET_NAME = "composio-api-key";
const NOT_FOUND = -25300;
const DUPLICATE = -25299;
const INTERACTION_NOT_ALLOWED = -25308;
const AUTH_FAILED = -25293;
const USER_CANCELED = -128;
const NOT_AVAILABLE = -25291;
const NO_SUCH_KEYCHAIN = -25294;
const NO_DEFAULT_KEYCHAIN = -25307;
// A locked or missing keychain, as on a server nobody is logged in to: the file takes the key.
const NO_KEYCHAIN = new Set([
  INTERACTION_NOT_ALLOWED,
  NOT_AVAILABLE,
  NO_SUCH_KEYCHAIN,
  NO_DEFAULT_KEYCHAIN,
]);

const failure = (status: number) =>
  new ComposioKeyStoreError({
    reason:
      status === INTERACTION_NOT_ALLOWED
        ? "locked"
        : status === AUTH_FAILED || status === USER_CANCELED
          ? "denied"
          : "unavailable",
    status,
  });

// The legacy keychain ties the item to the code signature of the program that created it: the
// signed app keeps access across its updates, and another program needs the user's consent.
const bindKeychain = (koffi: Pick<typeof Koffi, "load" | "decode" | "array">) => {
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

  const lookup = <A>(
    account: string,
    use: (status: number, item: object | null, secret: () => Buffer) => A,
  ): A => {
    const length = [0];
    const data: Array<object | null> = [null];
    const item: Array<object | null> = [null];
    const status: number = find(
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
      return use(status, item[0] ?? null, () =>
        Buffer.from(koffi.decode(data[0], koffi.array("uint8", length[0]!))),
      );
    } finally {
      if (data[0]) freeContent(null, data[0]);
      if (item[0]) release(item[0]);
    }
  };

  return {
    read: (account: string): number | string =>
      lookup(account, (status, _item, secret) => (status === 0 ? secret().toString() : status)),
    write: (account: string, key: string): number => {
      const value = Buffer.from(key);
      const status: number = add(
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
        found === 0 ? modify(item, null, value.byteLength, value) : found,
      );
    },
    remove: (account: string): number =>
      lookup(account, (status, item) => (status === 0 ? remove(item) : status)),
  };
};

const make = Effect.gen(function* () {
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
  // Windows and Linux vaults hand the key to any program of the session, so a file only the
  // owner reads protects it as well. Only the macOS keychain refuses another program.
  if ((yield* HostProcess.Platform) !== "darwin") return ComposioKeyStore.of(file);

  // One item per data directory, so a dev or staging server never touches the app's key.
  const account = (yield* ServerConfig.ServerConfig).baseDir;
  const keychain = yield* Effect.cached(
    Effect.tryPromise({
      try: () => import("koffi").then((module) => bindKeychain(module.default)),
      catch: unavailable,
    }),
  );
  const call = <A>(run: (bound: ReturnType<typeof bindKeychain>) => A) =>
    keychain.pipe(
      Effect.flatMap((bound) => Effect.try({ try: () => run(bound), catch: unavailable })),
    );

  // The file holds a key only while the keychain could not take it, so it is the newer one.
  const write = (key: string) =>
    call((bound) => bound.write(account, key)).pipe(
      Effect.flatMap((status) =>
        status === 0
          ? file.remove
          : NO_KEYCHAIN.has(status)
            ? file.write(key)
            : Effect.fail(failure(status)),
      ),
    );

  return ComposioKeyStore.of({
    read: file.read.pipe(
      Effect.flatMap(
        Option.match({
          onSome: (key) => write(key).pipe(Effect.as(Option.some(key))),
          onNone: () =>
            call((bound) => bound.read(account)).pipe(
              Effect.flatMap((result) =>
                typeof result === "string"
                  ? Effect.succeedSome(result)
                  : result === NOT_FOUND || NO_KEYCHAIN.has(result)
                    ? Effect.succeedNone
                    : Effect.fail(failure(result)),
              ),
            ),
        }),
      ),
    ),
    write,
    remove: file.remove.pipe(
      Effect.andThen(call((bound) => bound.remove(account))),
      Effect.flatMap((status) =>
        // A locked keychain still holds the key: say so rather than report it gone.
        status === 0 ||
        status === NOT_FOUND ||
        (NO_KEYCHAIN.has(status) && status !== INTERACTION_NOT_ALLOWED)
          ? Effect.void
          : Effect.fail(failure(status)),
      ),
    ),
  });
});

export const layer = Layer.effect(ComposioKeyStore, make);
