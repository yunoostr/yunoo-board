import {
  type ConnectionCatalogDocument,
  EMPTY_CONNECTION_CATALOG_DOCUMENT,
  StoredConnectionCredential,
} from "@yunoo/client-runtime/platform";
import {
  ConnectionProfile,
  PersistedConnectionTarget,
  StoredPullRequestRoutingPermission,
} from "@yunoo/client-runtime/connection";
import { EnvironmentId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const StoredEntry = Schema.Record(Schema.String, Schema.Json);
type StoredEntry = typeof StoredEntry.Type;

const jsonArray = Schema.Array(Schema.Json).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed<ReadonlyArray<Schema.Json>>([])),
);
const entries = Schema.Array(StoredEntry).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed<ReadonlyArray<StoredEntry>>([])),
);

/** The machines this version of the app cannot read, exactly as they were stored. */
export const UnreadConnections = Schema.Struct({
  targets: entries,
  profiles: entries,
  credentials: entries,
});
export type UnreadConnections = typeof UnreadConnections.Type;

const StoredCatalog = Schema.Struct({
  ...UnreadConnections.fields,
  githubRoutingPermissions: jsonArray,
  disabledEnvironmentIds: jsonArray,
  pinnedEnvironmentIds: jsonArray,
});

const decodeStoredCatalog = Schema.decodeUnknownOption(Schema.fromJsonString(StoredCatalog));
const decodeUnread = Schema.decodeUnknownOption(Schema.fromJsonString(UnreadConnections));
export const encodeUnread = Schema.encodeEffect(Schema.fromJsonString(UnreadConnections));

export const NO_UNREAD_CONNECTIONS: UnreadConnections = {
  targets: [],
  profiles: [],
  credentials: [],
};

export const parseUnread = (raw: string | null): UnreadConnections =>
  raw === null
    ? NO_UNREAD_CONNECTIONS
    : Option.getOrElse(decodeUnread(raw), () => NO_UNREAD_CONNECTIONS);

export const hasUnread = (unread: UnreadConnections): boolean =>
  unread.targets.length + unread.profiles.length + unread.credentials.length > 0;

const connectionKey = (entry: StoredEntry): string => String(entry.connectionId);

const filterUnread = (
  unread: UnreadConnections,
  keep: (entry: StoredEntry) => boolean,
): UnreadConnections => ({
  targets: unread.targets.filter(keep),
  profiles: unread.profiles.filter(keep),
  credentials: unread.credentials.filter(keep),
});

/** Both, keeping the entries of `first` for a machine they share. */
export function mergeUnread(
  first: UnreadConnections,
  second: UnreadConnections,
): UnreadConnections {
  const known = new Set(
    [...first.targets, ...first.profiles, ...first.credentials].map(connectionKey),
  );
  const added = filterUnread(second, (entry) => !known.has(connectionKey(entry)));
  return {
    targets: [...first.targets, ...added.targets],
    profiles: [...first.profiles, ...added.profiles],
    credentials: [...first.credentials, ...added.credentials],
  };
}

const readable =
  <A, I>(schema: Schema.Codec<A, I>) =>
  (values: ReadonlyArray<Schema.Json>): ReadonlyArray<A> => {
    const decode = Schema.decodeUnknownOption(schema);
    return values.flatMap((value) => Option.toArray(decode(value)));
  };
const readTargets = readable(PersistedConnectionTarget);
const readProfiles = readable(ConnectionProfile);
const readCredentials = readable(StoredConnectionCredential);
const readPermissions = readable(StoredPullRequestRoutingPermission);
const readEnvironmentIds = readable(EnvironmentId);

/**
 * Reads the stored catalog machine by machine, with what an earlier launch set aside. An update of
 * the app, or a return to the previous one, can meet a machine written by another version: it is
 * set aside whole (target, profile and credential) until a version reads it again. `None` means
 * the text is no catalog at all.
 */
export function recoverCatalog(
  raw: string,
  setAside: UnreadConnections,
): Option.Option<{
  readonly catalog: ConnectionCatalogDocument;
  readonly unread: UnreadConnections;
}> {
  return Option.map(decodeStoredCatalog(raw), (stored) => {
    // A machine both hold was paired again since, so the catalog's copy wins.
    const all = mergeUnread(stored, setAside);
    const unreadKeys = new Set([
      ...all.targets.filter((entry) => readTargets([entry]).length === 0).map(connectionKey),
      ...all.profiles.filter((entry) => readProfiles([entry]).length === 0).map(connectionKey),
      ...all.credentials
        .filter((entry) => readCredentials([entry]).length === 0)
        .map(connectionKey),
    ]);
    const known = filterUnread(all, (entry) => !unreadKeys.has(connectionKey(entry)));
    return {
      catalog: {
        ...EMPTY_CONNECTION_CATALOG_DOCUMENT,
        targets: readTargets(known.targets),
        profiles: readProfiles(known.profiles),
        credentials: readCredentials(known.credentials),
        githubRoutingPermissions: readPermissions(stored.githubRoutingPermissions),
        disabledEnvironmentIds: readEnvironmentIds(stored.disabledEnvironmentIds),
        pinnedEnvironmentIds: readEnvironmentIds(stored.pinnedEnvironmentIds),
      },
      unread: filterUnread(all, (entry) => unreadKeys.has(connectionKey(entry))),
    };
  });
}

/** Forgets what was set aside for a machine that was removed, or paired again, since. */
export function forgetChangedMachines(
  unread: UnreadConnections,
  before: ConnectionCatalogDocument,
  after: ConnectionCatalogDocument,
): UnreadConnections {
  const routes = (document: ConnectionCatalogDocument, environmentId: string) =>
    document.targets
      .filter((target) => target.environmentId === environmentId)
      .map((target) => target.connectionId)
      .join("\n");
  const environments = new Set(
    [...before.targets, ...after.targets].map((target): string => target.environmentId),
  );
  const changed = new Set(
    [...environments].filter((id) => routes(before, id) !== routes(after, id)),
  );
  const connectionIds = new Set(
    [...unread.targets, ...unread.profiles]
      .filter((entry) => changed.has(String(entry.environmentId)))
      .map(connectionKey),
  );
  return filterUnread(unread, (entry) => !connectionIds.has(connectionKey(entry)));
}
