import {
  ConnectionCatalogDocument,
  type ConnectionCatalogDocument as ConnectionCatalogDocumentType,
  EMPTY_CONNECTION_CATALOG_DOCUMENT,
} from "@yunoo/client-runtime/platform";
import { ConnectionTransientError } from "@yunoo/client-runtime/connection";
import * as Effect from "effect/Effect";
import { msg } from "gt-react-native";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { m } from "../i18n/messages";
import * as MobileSecureStorage from "../persistence/mobile-secure-storage";
import {
  encodeUnread,
  forgetChangedMachines,
  hasUnread,
  mergeUnread,
  NO_UNREAD_CONNECTIONS,
  parseUnread,
  recoverCatalog,
  type UnreadConnections,
} from "./catalog-recovery";

export const CONNECTION_CATALOG_KEY = "yunoo.connection-catalog.v1";
export const UNREAD_CONNECTIONS_KEY = "yunoo.connection-catalog.unread.v1";

const CATALOG_ERROR_MESSAGES = {
  decode: ({ cause }: { cause: string }) =>
    msg`Could not decode the local connection catalog: ${{ cause }}`,
  encode: ({ cause }: { cause: string }) =>
    msg`Could not encode the local connection catalog: ${{ cause }}`,
  load: ({ cause }: { cause: string }) =>
    msg`Could not load the local connection catalog: ${{ cause }}`,
  save: ({ cause }: { cause: string }) =>
    msg`Could not save the local connection catalog: ${{ cause }}`,
  delete: ({ cause }: { cause: string }) =>
    msg`Could not delete the local connection catalog: ${{ cause }}`,
};

function catalogError(operation: keyof typeof CATALOG_ERROR_MESSAGES, cause: unknown) {
  return new ConnectionTransientError({
    reason: "remote-unavailable",
    detail: m(CATALOG_ERROR_MESSAGES[operation]({ cause: String(cause) })),
  });
}

const ConnectionCatalogDocumentJson = Schema.fromJsonString(ConnectionCatalogDocument);
const decodeConnectionCatalogDocument = Schema.decodeEffect(ConnectionCatalogDocumentJson);
const encodeConnectionCatalogDocument = Schema.encodeEffect(ConnectionCatalogDocumentJson);

const decodeCatalog = Effect.fn("mobile.connectionStorage.decodeCatalog")(function* (raw: string) {
  return yield* decodeConnectionCatalogDocument(raw).pipe(
    Effect.mapError((cause) => catalogError("decode", cause)),
  );
});

const encodeCatalog = Effect.fn("mobile.connectionStorage.encodeCatalog")(function* (
  catalog: ConnectionCatalogDocumentType,
) {
  return yield* encodeConnectionCatalogDocument(catalog).pipe(
    Effect.mapError((cause) => catalogError("encode", cause)),
  );
});

interface CatalogStore {
  readonly read: Effect.Effect<ConnectionCatalogDocumentType, ConnectionTransientError>;
  readonly update: (
    transform: (catalog: ConnectionCatalogDocumentType) => ConnectionCatalogDocumentType,
  ) => Effect.Effect<void, ConnectionTransientError>;
}

export const make = Effect.fn("mobile.connectionStorage.makeCatalogStore")(function* () {
  const storage = yield* MobileSecureStorage.MobileSecureStorage;
  const getItem = (key: string) =>
    storage.getItem(key).pipe(Effect.mapError((cause) => catalogError("load", cause)));
  const setItem = (key: string, value: string) =>
    storage.setItem(key, value).pipe(Effect.mapError((cause) => catalogError("save", cause)));
  const deleteItem = (key: string) =>
    storage.removeItem(key).pipe(Effect.mapError((cause) => catalogError("delete", cause)));
  const state = yield* Ref.make<
    Option.Option<{
      readonly catalog: ConnectionCatalogDocumentType;
      readonly unread: UnreadConnections;
    }>
  >(Option.none());
  const lock = yield* Semaphore.make(1);

  const saveCatalog = Effect.fn("mobile.connectionStorage.saveCatalog")(function* (
    catalog: ConnectionCatalogDocumentType,
  ) {
    yield* setItem(CONNECTION_CATALOG_KEY, yield* encodeCatalog(catalog));
  });
  const saveUnread = Effect.fn("mobile.connectionStorage.saveUnread")(function* (
    unread: UnreadConnections,
  ) {
    if (!hasUnread(unread)) return yield* deleteItem(UNREAD_CONNECTIONS_KEY);
    const encoded = yield* encodeUnread(unread).pipe(
      Effect.mapError((cause) => catalogError("encode", cause)),
    );
    yield* setItem(UNREAD_CONNECTIONS_KEY, encoded);
  });

  const readStored = Effect.fn("mobile.connectionStorage.readStoredCatalog")(function* () {
    const stored = yield* getItem(CONNECTION_CATALOG_KEY);
    const raw = stored === null || stored.trim() === "" ? null : stored;
    const storedUnread = yield* getItem(UNREAD_CONNECTIONS_KEY);
    if (storedUnread === null) {
      if (raw === null) {
        return {
          catalog: EMPTY_CONNECTION_CATALOG_DOCUMENT,
          unread: NO_UNREAD_CONNECTIONS,
          save: Effect.void,
        };
      }
      const decoded = yield* Effect.option(decodeCatalog(raw));
      if (Option.isSome(decoded)) {
        return { catalog: decoded.value, unread: NO_UNREAD_CONNECTIONS, save: Effect.void };
      }
    }
    const setAside = parseUnread(storedUnread);
    const recovered = recoverCatalog(raw ?? "{}", setAside);
    if (Option.isNone(recovered)) {
      yield* Effect.logWarning("Discarding a mobile connection catalog that is not a catalog");
      yield* deleteItem(CONNECTION_CATALOG_KEY);
      return { catalog: EMPTY_CONNECTION_CATALOG_DOCUMENT, unread: setAside, save: Effect.void };
    }
    const { catalog, unread } = recovered.value;
    // Every machine stays in at least one of the two items if the app stops between two writes.
    const save = Effect.gen(function* () {
      if (hasUnread(unread)) {
        yield* Effect.logWarning("Setting aside connections this version cannot read");
        yield* saveUnread(mergeUnread(unread, setAside));
      }
      yield* saveCatalog(catalog);
      yield* saveUnread(unread);
    });
    return { catalog, unread, save };
  });

  const loadUnlocked = Effect.fn("mobile.connectionStorage.loadCatalog")(function* () {
    const cached = yield* Ref.get(state);
    if (Option.isSome(cached)) {
      return cached.value;
    }
    const { save, ...loaded } = yield* readStored();
    yield* save;
    yield* Ref.set(state, Option.some(loaded));
    return loaded;
  });

  // Machines stay usable when the phone cannot save what was set aside; a change then waits.
  const read = lock.withPermits(1)(
    loadUnlocked().pipe(
      Effect.catch((error) =>
        readStored().pipe(
          Effect.tap(() => Effect.logWarning("Could not save the connection catalog", error)),
        ),
      ),
      Effect.map(({ catalog }) => catalog),
    ),
  );
  const update: CatalogStore["update"] = Effect.fn("mobile.connectionStorage.updateCatalog")(
    function* (transform) {
      yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const loaded = yield* loadUnlocked();
          const catalog = transform(loaded.catalog);
          yield* saveCatalog(catalog);
          yield* Ref.set(state, Option.some({ catalog, unread: loaded.unread }));
          if (!hasUnread(loaded.unread)) return;
          const unread = forgetChangedMachines(loaded.unread, loaded.catalog, catalog);
          yield* saveUnread(unread);
          yield* Ref.set(state, Option.some({ catalog, unread }));
        }),
      );
    },
  );

  return { read, update } satisfies CatalogStore;
});
