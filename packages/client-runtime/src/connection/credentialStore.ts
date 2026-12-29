import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import { msg } from "gt-i18n";

import { translatableDetail } from "../errors/translatable.ts";
import {
  type ConnectionCatalogDocument,
  removeCatalogValue,
  replaceCatalogValue,
} from "../platform/storageDocument.ts";
import { BearerConnectionCredential, type ConnectionCredential } from "./catalog.ts";
import { endedSessionCause } from "./errors.ts";
import { type ConnectionAttemptError, ConnectionTransientError } from "./model.ts";

export class ConnectionCredentialStore extends Context.Service<
  ConnectionCredentialStore,
  {
    readonly get: (
      connectionId: string,
    ) => Effect.Effect<Option.Option<ConnectionCredential>, ConnectionAttemptError>;
    readonly put: (
      connectionId: string,
      credential: ConnectionCredential,
    ) => Effect.Effect<void, ConnectionAttemptError>;
    /** Writes only over `expected`: false when the credential was replaced or removed meanwhile. */
    readonly replace: (
      connectionId: string,
      expected: ConnectionCredential,
      next: ConnectionCredential,
    ) => Effect.Effect<boolean, ConnectionAttemptError>;
    readonly remove: (connectionId: string) => Effect.Effect<void, ConnectionAttemptError>;
  }
>()("@yunoo/client-runtime/connection/credentialStore/ConnectionCredentialStore") {}

export const make = (service: ConnectionCredentialStore["Service"]) =>
  ConnectionCredentialStore.of(service);

/** A store that lives only as long as its layer, for tests and other throwaway runtimes. */
export const layerMemory = (initial: Iterable<readonly [string, ConnectionCredential]> = []) =>
  Layer.sync(ConnectionCredentialStore, () => {
    const stored = new Map(initial);
    return make({
      get: (connectionId) => Effect.sync(() => Option.fromNullishOr(stored.get(connectionId))),
      put: (connectionId, credential) =>
        Effect.sync(() => void stored.set(connectionId, credential)),
      replace: (connectionId, expected, next) =>
        Effect.sync(() => {
          if (!Equal.equals(stored.get(connectionId), expected)) return false;
          stored.set(connectionId, next);
          return true;
        }),
      remove: (connectionId) => Effect.sync(() => void stored.delete(connectionId)),
    });
  });

/** The credentials of a platform that keeps its whole catalog as one document. */
export const makeFromCatalog = (catalog: {
  readonly read: Effect.Effect<ConnectionCatalogDocument, ConnectionAttemptError>;
  /** Skips the copy that `read` keeps, where other tabs write the document too. */
  readonly readStored?: Effect.Effect<ConnectionCatalogDocument, ConnectionAttemptError>;
  readonly update: (
    transform: (document: ConnectionCatalogDocument) => ConnectionCatalogDocument,
  ) => Effect.Effect<void, ConnectionAttemptError>;
}) => {
  const find = (document: ConnectionCatalogDocument, connectionId: string) =>
    document.credentials.find((entry) => entry.connectionId === connectionId)?.credential;
  const withCredential = (
    document: ConnectionCatalogDocument,
    connectionId: string,
    credential: ConnectionCredential,
  ) => ({
    ...document,
    credentials: replaceCatalogValue(document.credentials, (value) => value.connectionId, {
      connectionId,
      credential,
    }),
  });
  return make({
    get: (connectionId) =>
      catalog.read.pipe(
        // Another tab can have paired again since the refusal that this copy records.
        Effect.filterOrElse(
          (document) => find(document, connectionId)?.ended === undefined,
          () => catalog.readStored ?? catalog.read,
        ),
        Effect.map((document) => Option.fromUndefinedOr(find(document, connectionId))),
      ),
    put: (connectionId, credential) =>
      catalog.update((document) => withCredential(document, connectionId, credential)),
    replace: (connectionId, expected, next) =>
      Effect.suspend(() => {
        let replaced = false;
        return catalog
          .update((document) => {
            replaced = Equal.equals(find(document, connectionId), expected);
            return replaced ? withCredential(document, connectionId, next) : document;
          })
          .pipe(Effect.map(() => replaced));
      }),
    remove: (connectionId) =>
      catalog.update((document) => ({
        ...document,
        credentials: removeCatalogValue(
          document.credentials,
          (value) => value.connectionId,
          connectionId,
        ),
      })),
  });
};

/**
 * Records that the server ended the session of `token`, and returns the failure to report. A
 * refusal can arrive once this device, or another tab, has paired again: it then ends nothing, and
 * the next attempt uses the new credential.
 */
export const recordRefusal = Effect.fn("clientRuntime.connection.recordRefusal")(function* (
  credentials: ConnectionCredentialStore["Service"],
  connectionId: string,
  token: string,
  error: ConnectionAttemptError,
) {
  const cause = endedSessionCause(error);
  if (cause === null) return error;
  const refused = new BearerConnectionCredential({ token });
  return yield* credentials
    .replace(connectionId, refused, new BearerConnectionCredential({ token, ended: cause }))
    .pipe(
      Effect.andThen(credentials.get(connectionId)),
      Effect.map((saved) =>
        Option.isSome(saved) && saved.value.token !== token && saved.value.ended === undefined
          ? new ConnectionTransientError({
              reason: "remote-unavailable",
              ...translatableDetail(msg("The environment could not authorize the connection.")),
              hop: "server",
            })
          : error,
      ),
      Effect.catch((cause) =>
        Effect.logWarning("Could not record that the environment session ended.", { cause }).pipe(
          Effect.as(error),
        ),
      ),
    );
});
