import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ComposioKeyStore from "./ComposioKeyStore.ts";

const BASE_URL = "https://backend.composio.dev/api/v3.1";
// Yunoo connects these itself (Versions et tickets): their Composio copy stays hidden and is never
// deleted from here.
const YUNOO_OWNED = new Set(["linear", "github", "jira"]);
const CATALOG_LIFETIME = Duration.days(1);
const POLL_INTERVAL = Duration.seconds(2);
// How often pending connections past their link are looked at, and when to give up on one.
const SWEEP_INTERVAL = Duration.minutes(1);
const FORGET_AFTER = Duration.days(3);
// The most a stop waits on Composio to clean up a pending connection.
const STOP_TIMEOUT = Duration.seconds(3);
// No call to Composio may hold a caller longer than this.
const CALL_TIMEOUT = Duration.seconds(20);
// Composio's links last ten minutes; this stands in when its date cannot be read.
const LINK_LIFETIME = Duration.minutes(10);
// However a link's date reads, nobody waits on a connection longer than this.
const MAX_WAIT = Duration.minutes(15);
const PAGE_SIZE = 500;
const MAX_PAGES = 20;
// Links open in the user's browser and logos load in the app: only Composio's own hosts, in https.
const LINK_HOSTS = new Set(["connect.composio.dev"]);
const LOGO_HOSTS = new Set(["logos.composio.dev"]);
// Logos drawn in black only, unreadable on the dark theme, from a scan of the 300 most used on
// 23 December 2026. Brands forbid recoloring their mark, so these sit on a light tile instead.
const DARK_LOGOS = new Set([
  "retellai",
  "launch_darkly",
  "more_trees",
  "apaleo",
  "_8x8_connect",
  "agent37",
  "agentql",
]);

const TOOLS_LIFETIME = Duration.days(1);
// A tool's answer handed to a bot is read up to this many bytes.
const MAX_RESULT_BYTES = 100_000;
// Never handed to a bot: Composio's own tools (proxy, remote workbench and shell, connection
// management) and any tool that runs code.
const FORBIDDEN_TOOL =
  /^COMPOSIO_|(^|_)(PROXY|BASH|SHELL|WORKBENCH|SANDBOX)(_|$)|_(RUN|EXECUTE)_(CODE|SCRIPT|COMMAND)/;
const WRITE_HINTS = ["createHint", "updateHint", "destructiveHint"];

/** How an app connects: Composio's own app, the user's app, an API key, or nothing. */
export type ComposioConnection = "managed" | "own-app" | "key" | "none";

export const ComposioApp = Schema.Struct({
  slug: Schema.String,
  /** Plain text, as every text from Composio. */
  name: Schema.String,
  description: Schema.String,
  /** An https URL on Composio's logo host, or null. */
  logo: Schema.NullOr(Schema.String),
  /** Black only: show it on a light tile in the dark theme. */
  darkLogo: Schema.Boolean,
  categories: Schema.Array(Schema.String),
  /** 0 for the most used app. */
  rank: Schema.Number,
  connection: Schema.Literals(["managed", "own-app", "key", "none"]),
});
export type ComposioApp = typeof ComposioApp.Type;

export const ComposioAccountStatus = Schema.Literals([
  "connecting",
  "connected",
  "expired",
  "failed",
  "revoked",
  "disabled",
]);
export type ComposioAccountStatus = typeof ComposioAccountStatus.Type;

export const ComposioAccount = Schema.Struct({
  id: Schema.String,
  app: Schema.String,
  status: ComposioAccountStatus,
  /** The name Composio shows for the account, when it has one. Plain text. */
  label: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
});
export type ComposioAccount = typeof ComposioAccount.Type;

/** One tool of an app, as a bot sees it: whether it only reads, and the shape of its arguments. */
export interface ComposioTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly kind: "read" | "write";
  readonly parameters: Schema.Json;
}

/** What an app answered to a tool. `failed` when it says itself that the tool did not work. */
export interface ComposioAnswer {
  readonly data: Schema.Json;
  readonly failed: boolean;
}

export interface ComposioLink {
  readonly accountId: string;
  /** Opened in the user's browser; an https link on Composio's host. */
  readonly url: string;
  readonly expiresAt: number;
}

export class ComposioError extends Schema.TaggedError<ComposioError>()("ComposioError", {
  reason: Schema.Literals([
    "no-key",
    "rejected-key",
    "missing-permission",
    "limit",
    "not-found",
    "not-ours",
    "not-connectable",
    "abandoned",
    "refused",
    "unavailable",
  ]),
  status: Schema.optional(Schema.Number),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    switch (this.reason) {
      case "no-key":
        return "No Composio key is set.";
      case "rejected-key":
        return "Composio does not accept this key.";
      case "missing-permission":
        return "The Composio key lacks a permission this needs.";
      case "limit":
        return "Composio's limit is reached.";
      case "not-found":
        return "Composio has no such item.";
      case "not-ours":
        return "This account does not belong to this Yunoo.";
      case "not-connectable":
        return "This app cannot be connected through Composio's own app.";
      case "abandoned":
        return "The connection was not finished in time.";
      case "refused":
        return "Composio refused this tool for this account.";
      case "unavailable":
        return `Composio could not be reached${this.status === undefined ? "" : ` (HTTP ${this.status})`}.`;
    }
  }
}

export class ComposioClient extends Context.Service<
  ComposioClient,
  {
    /** The catalog by popularity, read once a day; the last known one when Composio is out of reach. */
    readonly apps: Effect.Effect<ReadonlyArray<ComposioApp>, ComposioError>;
    /** This environment's accounts, or the last known ones (`stale`) when Composio is out of reach. */
    readonly accounts: Effect.Effect<
      { readonly accounts: ReadonlyArray<ComposioAccount>; readonly stale: boolean },
      ComposioError
    >;
    /** Starts connecting an account of a catalog app Composio has its own app for. */
    readonly connect: (app: string) => Effect.Effect<ComposioLink, ComposioError>;
    /**
     * Follows a started connection until it settles. One still pending when its link expires, or
     * whose wait is interrupted, is deleted at Composio; one connected by then is kept.
     */
    readonly awaitConnected: (link: ComposioLink) => Effect.Effect<ComposioAccount, ComposioError>;
    /** Deletes one of this environment's accounts, read again at Composio first. */
    readonly disconnect: (accountId: string) => Effect.Effect<void, ComposioError>;
    /** An app's tools a bot may ever call, read once a day. Never Composio's own or code-running ones. */
    readonly tools: (app: string) => Effect.Effect<ReadonlyArray<ComposioTool>, ComposioError>;
    /**
     * Runs one tool in a session limited to that app and account, and, for `read`, to tools that
     * change nothing. Yunoo's own check, `stillAllowed`, runs last: nothing waits between it and the
     * request that sends the tool, and when it fails nothing is sent.
     */
    readonly execute: <E, R>(input: {
      readonly accountId: string;
      readonly app: string;
      readonly tool: string;
      readonly arguments: Schema.Json;
      readonly access: "read" | "write";
      readonly stillAllowed: Effect.Effect<void, E, R>;
    }) => Effect.Effect<ComposioAnswer, ComposioError | E, R>;
    /**
     * Whether a Composio key works here, as last seen. Synchronous, for tool listing: bots see the
     * app tools only then, so a user without Composio pays nothing for them.
     */
    readonly connected: () => boolean;
    /** What was last read with the key in use, without asking Composio. */
    readonly lastKnown: Effect.Effect<
      {
        readonly apps: ReadonlyArray<ComposioApp>;
        readonly accounts: ReadonlyArray<ComposioAccount>;
        /** Epoch milliseconds, when this server knows it. */
        readonly keySavedAt: number | null;
      },
      ComposioError
    >;
    /** This environment's accounts as another key sees them. Nothing is saved, nothing changes. */
    readonly check: (key: string) => Effect.Effect<ReadonlyArray<ComposioAccount>, ComposioError>;
    /** The catalog as another key reads it. Nothing is saved, nothing changes. */
    readonly checkApps: (key: string) => Effect.Effect<ReadonlyArray<ComposioApp>, ComposioError>;
    /**
     * Saves a key `check` accepted, with the accounts it returned and the catalog, when it was
     * read. An interruption never stops it halfway.
     */
    readonly adopt: (
      key: string,
      read: {
        readonly accounts: ReadonlyArray<ComposioAccount>;
        readonly apps: ReadonlyArray<ComposioApp> | null;
      },
    ) => Effect.Effect<void, ComposioKeyStore.ComposioKeyStoreError>;
    /** Removes the key and what was read with it. The accounts stay at Composio. */
    readonly forget: Effect.Effect<void, ComposioKeyStore.ComposioKeyStoreError>;
  }
>()("yunoo/composio/ComposioClient") {}

const Category = Schema.Struct({ name: Schema.String });
const Toolkit = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  no_auth: Schema.NullOr(Schema.Boolean),
  auth_schemes: Schema.NullOr(Schema.Array(Schema.String)),
  composio_managed_auth_schemes: Schema.NullOr(Schema.Array(Schema.String)),
  meta: Schema.Struct({
    description: Schema.String,
    logo: Schema.String,
    categories: Schema.Array(Category),
  }),
});
const RemoteAccount = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  user_id: Schema.String,
  toolkit: Schema.Struct({ slug: Schema.String }),
  alias: Schema.optional(Schema.NullOr(Schema.String)),
  created_at: Schema.String,
});
const AuthConfig = Schema.Struct({
  id: Schema.String,
  is_composio_managed: Schema.optional(Schema.NullOr(Schema.Boolean)),
});
const page = <S extends Schema.Top>(item: S) =>
  Schema.Struct({ items: Schema.Array(item), next_cursor: Schema.NullOr(Schema.String) });
const CreatedAuthConfig = Schema.Struct({ auth_config: AuthConfig });
const Link = Schema.Struct({
  redirect_url: Schema.String,
  expires_at: Schema.String,
  connected_account_id: Schema.String,
});
const RemoteTool = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  description: Schema.String,
  tags: Schema.Array(Schema.String),
  input_parameters: Schema.Json,
});
const Session = Schema.Struct({ session_id: Schema.String });
const Executed = Schema.Struct({
  data: Schema.optional(Schema.Json),
  /** Null or empty when the tool worked. */
  error: Schema.optional(Schema.Json),
  successful: Schema.optional(Schema.Json),
});

const ApiError = Schema.Struct({
  error: Schema.Struct({ code: Schema.Number, status: Schema.Number }),
});

// What survives a restart: known apps and accounts show without network, but only for the key
// they were read with, and a connection left pending is cleaned up.
const Saved = Schema.Struct({
  keyHash: Schema.String,
  keySavedAt: Schema.optionalKey(Schema.Number),
  apps: Schema.Array(ComposioApp),
  appsReadAt: Schema.Number,
  accounts: Schema.Array(ComposioAccount),
  pending: Schema.Array(Schema.Struct({ accountId: Schema.String, expiresAt: Schema.Number })),
});
type Saved = typeof Saved.Type;
const SavedJson = Schema.fromJsonString(Saved);
const decodeSaved = Schema.decodeEffect(SavedJson);
const encodeSaved = Schema.encodeEffect(SavedJson);
const isComposioError = Schema.is(ComposioError);
const decodeExecuted = Schema.decodeEffect(Schema.fromJsonString(Executed));
const concat = (parts: ReadonlyArray<Uint8Array>) => {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
};
const EMPTY: Saved = { keyHash: "", apps: [], appsReadAt: 0, accounts: [], pending: [] };
/** The saved state for this key: another key's apps and accounts are dropped, pending ones kept. */
const forKey = (current: Saved, keyHash: string): Saved =>
  current.keyHash === keyHash ? current : { ...EMPTY, keyHash, pending: current.pending };

// Verbs of effect. Nouns that are rarely verbs here (comment, post, report, draft) are left out;
// the tools that start with a lookup and hold one of them were read by hand.
const EFFECT_VERBS = (
  "ACCEPT ADD APPEND APPROVE ARCHIVE ASSIGN BAN BLOCK BOOK CANCEL CHARGE CLEAR CLOSE COMPLETE " +
  "COPY CREATE DECLINE DELETE DISABLE DISMISS DOWNLOAD DUPLICATE EDIT EMPTY ENABLE EXECUTE " +
  "EXPORT FOLLOW FORWARD GENERATE GRANT IMPORT INSERT INVITE JOIN KICK LEAVE LIKE LINK LOCK " +
  "MARK MERGE MODIFY MOVE MUTE PATCH PAY PIN PUBLISH PURCHASE PUT REACT REFUND REJECT REMOVE " +
  "RENAME REOPEN REPLY RESET RESOLVE RESTORE REVOKE RUN RSVP SEND SET SHARE SHARING SNOOZE STAR " +
  "START STOP SUBMIT SUBSCRIBE SYNC TRANSFER TRASH TRIGGER UNARCHIVE UNBLOCK UNFOLLOW UNLOCK " +
  "UNMUTE UNPIN UNSTAR UNSUBSCRIBE UNTRASH UPDATE UPLOAD UPSERT VOTE WRITE " +
  "REPLACE CHANGE NOTIFY SCHEDULE LABEL TAG APPLY ATTACH DETACH REGISTER CALL ENROLL REVERT " +
  "ROLLBACK UNDO RETRY"
).replaceAll(" ", "|");
const EFFECT_WORD = new RegExp(`(^|_)(${EFFECT_VERBS})(_|$)`);
const ADDED_EFFECT = new RegExp(`_(AND|THEN|OR)_(${EFFECT_VERBS})(_|$)`);
const READ_VERBS = new Set(
  "GET LIST FETCH RETRIEVE SEARCH FIND READ LOOKUP COUNT DESCRIBE CHECK QUERY VIEW DOWNLOAD EXPORT".split(
    " ",
  ),
);
// Tools that make something, even when they start like a lookup: a link, a file, a text.
const MAKES = /(^|_)(CREATE|GENERATE|SIGNED)(_|$)/;
// Useful reads whose names say otherwise, each checked against its description in Composio's
// catalog on 23 December 2026.
const READ_BY_NAME = new Set([
  "GMAIL_SETTINGS_SEND_AS_GET",
  "GITHUB_ACTIONS_DOWNLOAD_STEP_LOGS_FOR_WORKFLOW_RUN_JOB",
  "GITHUB_ACTIONS_DOWNLOAD_WORKFLOW_RUN_ATTEMPT_LOGS",
  "SUPABASE_RUN_READ_ONLY_QUERY",
  "SALESFORCE_RUN_SOQL_QUERY",
  "SALESFORCE_EXECUTE_SOQL_QUERY",
  "SALESFORCE_RUN_REPORT",
  "SALESFORCE_EXECUTE_SOSL_SEARCH",
  "SALESFORCE_GET_UI_API_CREATE_DEFAULTS",
  "SALESFORCE_GET_UI_API_CREATE_TEMPLATE",
  "JIRA_GET_ISSUE_CREATE_METADATA",
  "JIRA_GET_CREATE_METADATA_ISSUE_TYPE_FIELDS",
  "GOOGLECALENDAR_SYNC_EVENTS",
]);

// Tools that start like a lookup but act, found by reading the descriptions of every read-only
// tool of the 50 most used apps that holds a verb of effect: they start a job, mail someone or
// spend credits.
const WRITE_BY_NAME = new Set([
  "APOLLO_EXPORT_CONVERSATIONS",
  "CANVAS_EXPORT_CONTENT",
  "CANVAS_EXPORT_GROUP_CONTENT",
  "CANVAS_EXPORT_USER_CONTENT",
  "FIRECRAWL_ORIANE_INSTAGRAM_POST_LOOKUP",
  "MEM0_EXPORT_DATA_BASED_ON_FILTERS",
]);

/**
 * Read only when Composio says so, says nothing of a change, and the name agrees. A name whose
 * first verb after the app is a lookup reads, unless it adds an effect (`_AND_DELETE`) or makes
 * something; any other name writes when it holds a verb of effect anywhere.
 */
export const kindOf = (
  tool: { readonly slug: string; readonly tags: ReadonlyArray<string> },
  app: string,
): "read" | "write" => {
  if (!tool.tags.includes("readOnlyHint") || tool.tags.some((tag) => WRITE_HINTS.includes(tag)))
    return "write";
  if (WRITE_BY_NAME.has(tool.slug)) return "write";
  if (READ_BY_NAME.has(tool.slug)) return "read";
  const prefix = `${app.toUpperCase()}_`;
  const name = tool.slug.startsWith(prefix) ? tool.slug.slice(prefix.length) : tool.slug;
  const writes = READ_VERBS.has(name.split("_")[0]!)
    ? MAKES.test(name) || ADDED_EFFECT.test(name)
    : EFFECT_WORD.test(name);
  return writes ? "write" : "read";
};

const OAUTH = new Set(["OAUTH1", "OAUTH2"]);
const connectionOf = (toolkit: typeof Toolkit.Type): ComposioConnection => {
  if (toolkit.no_auth === true) return "none";
  if ((toolkit.composio_managed_auth_schemes ?? []).length > 0) return "managed";
  return (toolkit.auth_schemes ?? []).some((scheme) => OAUTH.has(scheme)) ? "own-app" : "key";
};

/** Text from Composio, shown as plain text: no control, invisible or direction characters. */
const plain = (text: string, max: number) =>
  text
    .replace(/[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .trim()
    .slice(0, max);

const onHost = (hosts: ReadonlySet<string>, raw: string): string | null => {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && hosts.has(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
};

const STATUS: Record<string, ComposioAccountStatus> = {
  INITIALIZING: "connecting",
  INITIATED: "connecting",
  ACTIVE: "connected",
  EXPIRED: "expired",
  FAILED: "failed",
  REVOKED: "revoked",
  INACTIVE: "disabled",
};
const toAccount = (remote: typeof RemoteAccount.Type): ComposioAccount => ({
  id: remote.id,
  app: remote.toolkit.slug,
  status: STATUS[remote.status] ?? "failed",
  label: remote.alias ? plain(remote.alias, 200) : null,
  createdAt: remote.created_at,
});

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const keys = yield* ComposioKeyStore.ComposioKeyStore;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  // Composio groups accounts by user: here, one per Yunoo environment.
  const userId = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  const savedPath = path.join(stateDir, "composio.json");
  // Two connections to one app at once still find or create a single auth config.
  const connecting = yield* Semaphore.make(1);

  const unavailable = <E>(cause: E) => new ComposioError({ reason: "unavailable", cause });

  let saved: Saved = yield* fileSystem.readFileString(savedPath).pipe(
    Effect.flatMap(decodeSaved),
    Effect.orElseSucceed(() => EMPTY),
  );
  // Each change applies to the state as it is when saved, so one never drops another's.
  // One write at a time, of the latest state, under a temporary name then renamed: two saves
  // close together never cross, and a stop never leaves half a file.
  const writing = yield* Semaphore.make(1);
  const save = (change: (current: Saved) => Saved) =>
    Effect.sync(() => {
      saved = change(saved);
    }).pipe(
      Effect.andThen(
        writing.withPermits(1)(
          Effect.suspend(() => encodeSaved(saved)).pipe(
            Effect.flatMap((json) =>
              fileSystem.writeFileString(`${savedPath}.tmp`, json, { mode: 0o600 }),
            ),
            Effect.andThen(fileSystem.rename(`${savedPath}.tmp`, savedPath)),
          ),
        ),
      ),
      // Only a cache: a failed write keeps the memory copy.
      Effect.ignore,
    );

  const currentKey = keys.read.pipe(
    Effect.mapError(unavailable),
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.fail(new ComposioError({ reason: "no-key" })),
        onSome: Effect.succeed,
      }),
    ),
  );
  const hashOf = (key: string) =>
    digest.digest(Digest.sha256, new TextEncoder().encode(key)).pipe(
      Effect.map((bytes) =>
        Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(""),
      ),
      Effect.orDie,
    );
  // Counts the keys: a call that started under another one says nothing of the key in use, and
  // saves nothing over what was read with it.
  let keyTurn = 0;
  /** What was saved under the key in use; nothing for another key. */
  const known = Effect.suspend(() => {
    const turn = keyTurn;
    return currentKey.pipe(
      Effect.flatMap(hashOf),
      Effect.map((keyHash) => ({ turn, keyHash, saved: forKey(saved, keyHash) })),
    );
  });
  const saveDuring = (turn: number, change: (current: Saved) => Saved) =>
    Effect.suspend(() => (turn === keyTurn ? save(change) : Effect.void));

  // Whether a key works here, as last seen. Only a key that worked is saved, so one that is there
  // counts until it fails.
  let connected = yield* keys.read.pipe(
    Effect.map(Option.isSome),
    Effect.orElseSucceed(() => false),
  );

  const sendWith = Effect.fn("ComposioClient.send")(function* (
    key: string,
    request: HttpClientRequest.HttpClientRequest,
  ) {
    const response = yield* http
      .execute(HttpClientRequest.setHeader(request, "x-api-key", key))
      .pipe(
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.timeout(CALL_TIMEOUT),
        Effect.mapError(unavailable),
      );
    if (response.status < 400) return response;
    const code = yield* HttpClientResponse.schemaBodyJson(ApiError)(response).pipe(
      Effect.map((body) => body.error.code),
      Effect.timeout(CALL_TIMEOUT),
      Effect.orElseSucceed(() => undefined),
    );
    return yield* new ComposioError({
      reason:
        response.status === 401 || code === 801
          ? "rejected-key"
          : code === 4328
            ? "refused"
            : code === 812
              ? "missing-permission"
              : response.status === 429
                ? "limit"
                : response.status === 404
                  ? "not-found"
                  : "unavailable",
      status: response.status,
    });
  });

  type Send = (
    request: HttpClientRequest.HttpClientRequest,
  ) => Effect.Effect<HttpClientResponse.HttpClientResponse, ComposioError>;
  const send = (
    request: HttpClientRequest.HttpClientRequest,
    withKey: Effect.Effect<string, ComposioError> = currentKey,
  ): ReturnType<Send> =>
    Effect.suspend(() => {
      const turn = keyTurn;
      const seen = (works: boolean) =>
        Effect.sync(() => {
          if (turn === keyTurn) connected = works;
        });
      return withKey.pipe(
        Effect.tapError(() => seen(false)),
        Effect.flatMap((key) => sendWith(key, request)),
        Effect.tap(() => seen(true)),
        Effect.tapError((error) => (error.reason === "rejected-key" ? seen(false) : Effect.void)),
      );
    });

  const read = <S extends Schema.Top>(
    schema: S,
    request: HttpClientRequest.HttpClientRequest,
    via: Send = send,
  ) =>
    via(request).pipe(
      Effect.flatMap((response) =>
        HttpClientResponse.schemaBodyJson(schema)(response).pipe(Effect.timeout(CALL_TIMEOUT)),
      ),
      // A decoding failure quotes the body, which can hold an account's tokens: keep none of it.
      Effect.mapError((error) =>
        isComposioError(error) ? error : new ComposioError({ reason: "unavailable" }),
      ),
    );

  const readAll = Effect.fn("ComposioClient.readAll")(function* <S extends Schema.Top>(
    item: S,
    url: string,
    params: Record<string, string>,
    via: Send = send,
  ) {
    const items: Array<S["Type"]> = [];
    let cursor: string | null = null;
    for (let pages = 0; pages < MAX_PAGES; pages++) {
      const next: {
        readonly items: ReadonlyArray<S["Type"]>;
        readonly next_cursor: string | null;
      } = yield* read(
        page(item),
        HttpClientRequest.get(`${BASE_URL}${url}`, {
          urlParams: { ...params, limit: String(PAGE_SIZE), ...(cursor ? { cursor } : {}) },
        }),
        via,
      );
      items.push(...next.items);
      cursor = next.next_cursor;
      if (cursor === null) break;
    }
    return items;
  });

  const fetchApps = (via: Send) =>
    readAll(Toolkit, "/toolkits", { sort_by: "usage" }, via).pipe(
      Effect.map((toolkits) =>
        toolkits
          .filter((toolkit) => !YUNOO_OWNED.has(toolkit.slug))
          .map((toolkit, rank): ComposioApp => ({
            slug: toolkit.slug,
            name: plain(toolkit.name, 100),
            description: plain(toolkit.meta.description, 600),
            logo: onHost(LOGO_HOSTS, toolkit.meta.logo),
            darkLogo: DARK_LOGOS.has(toolkit.slug),
            categories: toolkit.meta.categories.map((category) => plain(category.name, 60)),
            rank,
            connection: connectionOf(toolkit),
          })),
      ),
    );

  const apps = Effect.gen(function* () {
    const { turn, keyHash, saved: mine } = yield* known;
    const now = yield* Clock.currentTimeMillis;
    if (mine.apps.length > 0 && now - mine.appsReadAt < Duration.toMillis(CATALOG_LIFETIME)) {
      return mine.apps;
    }
    return yield* fetchApps(send).pipe(
      Effect.tap((fresh) =>
        saveDuring(turn, (current) => ({
          ...forKey(current, keyHash),
          apps: fresh,
          appsReadAt: now,
        })),
      ),
      // Out of reach or out of calls: the last catalog this key saw.
      Effect.catchIf(
        (error) =>
          (error.reason === "unavailable" || error.reason === "limit") && mine.apps.length > 0,
        () => Effect.succeed(mine.apps),
      ),
    );
  });

  const fetchAccounts = (via: Send) =>
    readAll(RemoteAccount, "/connected_accounts", { user_ids: userId }, via).pipe(
      Effect.map((remote) =>
        remote
          .filter((account) => account.user_id === userId && !YUNOO_OWNED.has(account.toolkit.slug))
          .map(toAccount),
      ),
    );

  const accounts = Effect.gen(function* () {
    const { turn, keyHash, saved: mine } = yield* known;
    return yield* fetchAccounts(send).pipe(
      Effect.tap((fresh) =>
        saveDuring(turn, (current) => ({ ...forKey(current, keyHash), accounts: fresh })),
      ),
      Effect.map((fresh) => ({ accounts: fresh, stale: false })),
      Effect.catchIf(
        (error) => error.reason === "unavailable" || error.reason === "limit",
        () => Effect.succeed({ accounts: mine.accounts, stale: true }),
      ),
    );
  });

  const lastKnown = known.pipe(
    Effect.map(({ saved: mine }) => ({
      apps: mine.apps,
      accounts: mine.accounts,
      keySavedAt: mine.keySavedAt ?? null,
    })),
  );

  const check = (key: string) => fetchAccounts((request) => sendWith(key, request));
  const checkApps = (key: string) => fetchApps((request) => sendWith(key, request));

  const adopt = Effect.fn("ComposioClient.adopt")(function* (
    key: string,
    read: {
      readonly accounts: ReadonlyArray<ComposioAccount>;
      readonly apps: ReadonlyArray<ComposioApp> | null;
    },
  ) {
    const keyHash = yield* hashOf(key);
    const keySavedAt = yield* Clock.currentTimeMillis;
    yield* keys.write(key);
    keyTurn += 1;
    connected = true;
    yield* save((current) => ({
      ...forKey(current, keyHash),
      ...(read.apps === null ? {} : { apps: read.apps, appsReadAt: keySavedAt }),
      accounts: read.accounts,
      keySavedAt,
    }));
  }, Effect.uninterruptible);

  const forget = Effect.gen(function* () {
    yield* keys.remove;
    keyTurn += 1;
    connected = false;
    yield* save((current) => ({ ...EMPTY, pending: current.pending }));
  }).pipe(Effect.uninterruptible);

  /** One of this environment's accounts, read at Composio now; any other is refused. */
  const ours = (accountId: string) =>
    read(
      RemoteAccount,
      HttpClientRequest.get(`${BASE_URL}/connected_accounts/${encodeURIComponent(accountId)}`),
    ).pipe(
      Effect.filterOrFail(
        (account) => account.user_id === userId && !YUNOO_OWNED.has(account.toolkit.slug),
        () => new ComposioError({ reason: "not-ours" }),
      ),
    );

  const remove = (accountId: string) =>
    send(
      HttpClientRequest.delete(`${BASE_URL}/connected_accounts/${encodeURIComponent(accountId)}`),
    ).pipe(Effect.asVoid);

  const disconnect = Effect.fn("ComposioClient.disconnect")(function* (accountId: string) {
    yield* ours(accountId).pipe(
      Effect.flatMap(() => remove(accountId)),
      Effect.catchIf(
        (error) => error.reason === "not-found",
        () => Effect.void,
      ),
    );
  });

  const forgetPending = (accountId: string) =>
    save((current) => ({
      ...current,
      pending: current.pending.filter((entry) => entry.accountId !== accountId),
    }));

  /** Read again: a connected account is kept and returned, a pending one deleted. */
  const settle = (accountId: string) =>
    ours(accountId).pipe(
      Effect.flatMap((remote) => {
        const account = toAccount(remote);
        if (account.status !== "connecting") return Effect.succeedSome(account);
        return remove(accountId).pipe(Effect.as(Option.none<ComposioAccount>()));
      }),
      Effect.catchIf(
        (error) => error.reason === "not-found" || error.reason === "not-ours",
        () => Effect.succeedNone,
      ),
      // Forgotten only once Composio answered: after an outage, the next start tries again.
      Effect.tap(() => forgetPending(accountId)),
    );

  /** The end of a wait: a connection made by then is returned, a pending one deleted. */
  const lastLook = Effect.fn("ComposioClient.lastLook")(function* (accountId: string) {
    const settled = yield* settle(accountId);
    if (Option.isSome(settled)) return settled.value;
    return yield* new ComposioError({ reason: "abandoned" });
  });

  const managedAuthConfig = (app: string) =>
    readAll(AuthConfig, "/auth_configs", { toolkit_slug: app }).pipe(
      Effect.flatMap((configs) => {
        const managed = configs.find((config) => config.is_composio_managed === true);
        if (managed) return Effect.succeed(managed.id);
        return read(
          CreatedAuthConfig,
          HttpClientRequest.post(`${BASE_URL}/auth_configs`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              toolkit: { slug: app },
              auth_config: { type: "use_composio_managed_auth" },
            }),
          ),
        ).pipe(Effect.map((created) => created.auth_config.id));
      }),
    );

  const connect = Effect.fn("ComposioClient.connect")(function* (app: string) {
    const entry = (yield* apps).find((candidate) => candidate.slug === app);
    if (entry?.connection !== "managed") {
      return yield* new ComposioError({ reason: "not-connectable" });
    }
    // No return address: Composio shows its own last page, and the server follows the account.
    const link = yield* connecting.withPermits(1)(
      managedAuthConfig(app).pipe(
        Effect.flatMap((authConfigId) =>
          read(
            Link,
            HttpClientRequest.post(`${BASE_URL}/connected_accounts/link`).pipe(
              HttpClientRequest.bodyJsonUnsafe({ auth_config_id: authConfigId, user_id: userId }),
            ),
          ),
        ),
      ),
    );
    const url = onHost(LINK_HOSTS, link.redirect_url);
    if (url === null) {
      yield* Effect.ignore(remove(link.connected_account_id));
      return yield* new ComposioError({ reason: "unavailable" });
    }
    const now = yield* Clock.currentTimeMillis;
    const parsed = Date.parse(link.expires_at);
    const expiresAt = Math.min(
      Number.isFinite(parsed) ? parsed : now + Duration.toMillis(LINK_LIFETIME),
      now + Duration.toMillis(MAX_WAIT),
    );
    yield* save((current) => ({
      ...current,
      pending: [...current.pending, { accountId: link.connected_account_id, expiresAt }],
    }));
    return { accountId: link.connected_account_id, url, expiresAt };
  });

  const awaitConnected = Effect.fn("ComposioClient.awaitConnected")(
    function* (link: ComposioLink) {
      const deadline = Math.min(
        link.expiresAt,
        (yield* Clock.currentTimeMillis) + Duration.toMillis(MAX_WAIT),
      );
      while ((yield* Clock.currentTimeMillis) < deadline) {
        // A read that fails on the way does not end the wait; the next one may answer.
        const read = yield* ours(link.accountId).pipe(
          Effect.asSome,
          Effect.catchIf(
            (error) => error.reason === "unavailable" || error.reason === "limit",
            () => Effect.succeedNone,
          ),
        );
        if (Option.isNone(read)) {
          yield* Effect.sleep(POLL_INTERVAL);
          continue;
        }
        const account = toAccount(read.value);
        if (account.status !== "connecting") {
          yield* forgetPending(link.accountId);
          return account;
        }
        yield* Effect.sleep(POLL_INTERVAL);
      }
      // The link expired: one connected at the last moment is kept.
      return yield* lastLook(link.accountId);
    },
    (effect, link) =>
      effect.pipe(
        // A wait the user gave up on leaves no pending account behind, but keeps a connected one.
        // Bounded, so stopping the server never waits long on Composio.
        Effect.onInterrupt(() =>
          Effect.ignore(settle(link.accountId).pipe(Effect.timeout(STOP_TIMEOUT))),
        ),
        Effect.timeoutOrElse({
          duration: Duration.sum(MAX_WAIT, Duration.minutes(1)),
          orElse: () => lastLook(link.accountId),
        }),
      ),
  );

  // Pending connections whose link has expired, left by a stopped server or by a deletion that
  // failed: settled now and every minute after, until Composio answers. One whose key is gone is
  // forgotten after a few days.
  const sweep = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (const entry of saved.pending) {
      if (entry.expiresAt > now) continue;
      yield* settle(entry.accountId).pipe(
        Effect.catchIf(
          (error) =>
            (error.reason === "no-key" || error.reason === "rejected-key") &&
            now - entry.expiresAt > Duration.toMillis(FORGET_AFTER),
          () => forgetPending(entry.accountId),
        ),
        Effect.ignore,
      );
    }
  });
  yield* sweep.pipe(
    Effect.andThen(Effect.sleep(SWEEP_INTERVAL)),
    Effect.forever,
    Effect.forkScoped,
  );

  const toolLists = new Map<
    string,
    { readonly at: number; readonly tools: ReadonlyArray<ComposioTool> }
  >();
  const tools = Effect.fn("ComposioClient.tools")(function* (app: string) {
    const now = yield* Clock.currentTimeMillis;
    const cached = toolLists.get(app);
    if (cached && now - cached.at < Duration.toMillis(TOOLS_LIFETIME)) return cached.tools;
    const remote = yield* readAll(RemoteTool, "/tools", { toolkit_slug: app });
    const fresh = remote
      .filter((tool) => !FORBIDDEN_TOOL.test(tool.slug))
      .map((tool): ComposioTool => ({
        name: tool.slug,
        title: plain(tool.name, 100),
        description: plain(tool.description, 1000),
        kind: kindOf(tool, app),
        parameters: tool.input_parameters,
      }));
    toolLists.set(app, { at: now, tools: fresh });
    return fresh;
  });

  const execute = Effect.fn("ComposioClient.execute")(function* <E, R>(input: {
    readonly accountId: string;
    readonly app: string;
    readonly tool: string;
    readonly arguments: Schema.Json;
    readonly access: "read" | "write";
    readonly stillAllowed: Effect.Effect<void, E, R>;
  }) {
    if (FORBIDDEN_TOOL.test(input.tool)) return yield* new ComposioError({ reason: "refused" });
    const account = yield* ours(input.accountId);
    if (account.toolkit.slug !== input.app) return yield* new ComposioError({ reason: "not-ours" });
    // Only this app, only this account; no workbench, no connection management, no search; and
    // for reading, Composio itself refuses anything tagged as a change.
    const session = yield* read(
      Session,
      HttpClientRequest.post(`${BASE_URL}/tool_router/session`).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          user_id: userId,
          toolkits: { enable: [input.app] },
          connected_accounts: { [input.app]: input.accountId },
          workbench: { enable: false },
          manage_connections: { enable: false },
          search: { enable: false },
          ...(input.access === "read" ? { tags: { disable: WRITE_HINTS } } : {}),
        }),
      ),
    );
    const sessionUrl = `${BASE_URL}/tool_router/session/${encodeURIComponent(session.session_id)}`;
    // The answer is read only up to the limit, as it arrives: an app cannot flood the server.
    const received = yield* Effect.gen(function* () {
      // Read before the last check, so that nothing comes between that check and the request. A key
      // changed or removed meanwhile sends nothing.
      const turn = keyTurn;
      const key = yield* currentKey;
      yield* input.stillAllowed;
      if (turn !== keyTurn) return yield* new ComposioError({ reason: "no-key" });
      return yield* send(
        HttpClientRequest.post(`${sessionUrl}/execute`).pipe(
          HttpClientRequest.bodyJsonUnsafe({ tool_slug: input.tool, arguments: input.arguments }),
        ),
        Effect.succeed(key),
      );
    }).pipe(
      Effect.flatMap((response) => {
        const parts: Array<Uint8Array> = [];
        let size = 0;
        return response.stream.pipe(
          Stream.takeUntil((chunk) => {
            parts.push(chunk);
            size += chunk.byteLength;
            return size >= MAX_RESULT_BYTES;
          }),
          Stream.runDrain,
          Effect.timeout(CALL_TIMEOUT),
          Effect.mapError(unavailable),
          Effect.map(() => ({
            bytes: concat(parts).slice(0, MAX_RESULT_BYTES),
            cut: size >= MAX_RESULT_BYTES,
          })),
        );
      }),
      Effect.ensuring(Effect.ignore(send(HttpClientRequest.delete(sessionUrl)))),
    );
    const text = new TextDecoder().decode(received.bytes);
    if (received.cut) return { data: { truncated: true, text }, failed: false };
    return yield* decodeExecuted(text).pipe(
      Effect.map(({ data = null, error = null, successful }): ComposioAnswer =>
        successful === false || (error !== null && error !== "")
          ? { data: { error, data }, failed: true }
          : { data, failed: false },
      ),
      // An answer that is not JSON goes to the bot as plain text.
      Effect.orElseSucceed((): ComposioAnswer => ({
        data: { truncated: false, text },
        failed: false,
      })),
    );
  });

  return ComposioClient.of({
    apps,
    accounts,
    connect,
    awaitConnected,
    disconnect,
    tools,
    execute,
    connected: () => connected,
    lastKnown,
    check,
    checkApps,
    adopt,
    forget,
  });
});

export const layer = Layer.effect(ComposioClient, make);
