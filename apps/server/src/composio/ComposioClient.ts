import { APP_SIGN_IN_HOSTS, type AppOwnApp } from "@yunoo/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ComposioKeyStore from "./ComposioKeyStore.ts";

const BASE_URL = "https://backend.composio.dev/api/v3.1";
// Yunoo connects these itself (Versions et tickets): their Composio copy stays hidden and is never
// deleted from here.
const YUNOO_OWNED = new Set(["linear", "github", "jira"]);
const CATALOG_LIFETIME = Duration.days(1);
// No call to Composio may hold a caller longer than this.
const CALL_TIMEOUT = Duration.seconds(20);
// Composio's links last ten minutes; this stands in when its date cannot be read.
const LINK_LIFETIME = Duration.minutes(10);
// However a link's date reads, nobody waits on a sign-in longer than this.
const MAX_WAIT = Duration.minutes(15);
// How long a name that another account has is tried again.
const NAME_WAIT = Duration.hours(1);
// Composio says neither when a used-up plan starts again nor that it did: while it is, one call goes
// through this often to see. A plan counts by the month, so an older pause is over.
const PAUSE_RETRY = Duration.minutes(15);
const MAX_PAUSE = Duration.days(31);
// Composio answers 402 when the plan has no calls left: the free ones are used up (5509), or the
// spending limit is reached (5510). An empty prepaid balance stops only the tools it pays for.
const EMPTY_BALANCE = 5508;
const PAGE_SIZE = 500;
const MAX_PAGES = 20;
// Where a provider sends the person back, when Composio names no other for the app.
const CALLBACK_URL = "https://backend.composio.dev/api/v3/toolkits/auth/callback";
const CALLBACK_HOSTS = new Set(["backend.composio.dev"]);
const CALLBACK_FIELD = "oauth_redirect_uri";
const MAX_CODE_LENGTH = 4_000;
const USUAL_CODES = [
  { name: "client_id", label: "Client ID" },
  { name: "client_secret", label: "Client secret" },
];
// Logos load in the app: only from Composio's own host, in https.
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
  /** When this server first saw it lost, in epoch milliseconds. Only on what this client returns. */
  lostAt: Schema.optionalKey(Schema.Number),
});
export type ComposioAccount = typeof ComposioAccount.Type;

/** Whether an account worked and no longer does, until someone signs in again. */
export const isLost = ({ status }: Pick<ComposioAccount, "status">) =>
  status === "expired" || status === "revoked" || status === "disabled";

/** What stops bots from using accounts they have. It survives a restart. */
export interface ComposioTroubles {
  /** The accounts to sign in again, each with when this server first saw it (epoch milliseconds). */
  readonly lost: ReadonlyArray<{ readonly id: string; readonly seenAt: number }>;
  /** The plan has no calls left, since when, and whether the person put that message away. */
  readonly pause: { readonly at: number; readonly seen: boolean } | null;
}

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
  /** The call did not work, and the account then asked for a new sign-in, or was stopped. */
  readonly accountLost?: true;
}

/** A sign-in the server started and has not seen the end of. It survives a restart. */
export const PendingSignIn = Schema.Struct({
  /** The account's id, once it is connected. */
  accountId: Schema.String,
  expiresAt: Schema.Number,
  app: Schema.optionalKey(Schema.String),
  /** Opened in the user's browser; an https link on Composio's host. */
  url: Schema.optionalKey(Schema.String),
  /** The account it takes the place of. */
  replaces: Schema.optionalKey(Schema.String),
  /** The person gave up on it: deleted as soon as Composio answers, unless it was finished. */
  canceled: Schema.optionalKey(Schema.Literal(true)),
  /** Connected; the account it replaces is still to delete at Composio, and no longer shows. */
  done: Schema.optionalKey(Schema.Literal(true)),
  /** The name the account it replaced had at Composio, still to give to this one. */
  alias: Schema.optionalKey(Schema.String),
});
export type PendingSignIn = typeof PendingSignIn.Type;

export class ComposioError extends Schema.TaggedError<ComposioError>()("ComposioError", {
  reason: Schema.Literals([
    "no-key",
    "rejected-key",
    "missing-permission",
    /** Too many calls at once: it passes within a minute or so. */
    "limit",
    /** The plan has no calls left. */
    "used-up",
    /** The account asks for a new sign-in, or was stopped: nothing was sent. */
    "signed-out",
    "not-found",
    "not-ours",
    "not-connectable",
    "codes-needed",
    "refused-codes",
    "abandoned",
    "refused",
    "unavailable",
  ]),
  status: Schema.optional(Schema.Number),
  /** As a `ComposioAnswer`'s. */
  accountLost: Schema.optionalKey(Schema.Literal(true)),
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
        return "Composio gets too many calls at once.";
      case "used-up":
        return "The Composio plan has no calls left.";
      case "signed-out":
        return "This account must be signed in again.";
      case "not-found":
        return "Composio has no such item.";
      case "not-ours":
        return "This account does not belong to this Yunoo.";
      case "not-connectable":
        return "This app cannot be connected through Composio's own app.";
      case "codes-needed":
        return "This app needs the codes of the user's own app.";
      case "refused-codes":
        return "Composio did not take the codes of the user's own app.";
      case "abandoned":
        return "The connection was not finished in time.";
      case "refused":
        return "Composio refused this tool for this account.";
      case "unavailable":
        return `Composio could not be reached${this.status === undefined ? "" : ` (HTTP ${this.status})`}.`;
    }
  }
}

type Codes = Readonly<Record<string, Redacted.Redacted<string>>>;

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
    /**
     * Starts connecting an account, or connecting again the account `replaces` with its settings.
     * Where Composio has no app of its own, `codes` are those of the user's: given to Composio,
     * kept nowhere here; without them, it uses the ones it has. The caller follows with `look`: it
     * stays in `pending` until forgotten.
     */
    readonly connect: (
      app: string,
      options?: {
        readonly replaces?: string | undefined;
        readonly codes?: Codes | undefined;
      },
    ) => Effect.Effect<PendingSignIn, ComposioError>;
    /** What the user's own app at the provider takes, for an app Composio has none for. */
    readonly ownApp: (app: string) => Effect.Effect<AppOwnApp, ComposioError>;
    /**
     * Deletes every set of codes Yunoo gave Composio for an app, now that its last account here is
     * gone. One that anything else at Composio uses, or may use, stays, and stays known.
     */
    readonly forgetOwnApp: (app: string, lastAccountId: string) => Effect.Effect<void>;
    /**
     * Whether `forgetOwnApp` would delete the codes this account uses, once the accounts `leaving`
     * with it are gone. False as well when Composio does not say.
     */
    readonly codesGoWith: (
      app: string,
      accountId: string,
      leaving: ReadonlyArray<string>,
    ) => Effect.Effect<boolean>;
    /** The sign-ins not over yet, those a stopped server left included. */
    readonly pending: Effect.Effect<ReadonlyArray<PendingSignIn>>;
    /** One of this environment's accounts as Composio has it now; none when it is not there. */
    readonly look: (
      accountId: string,
    ) => Effect.Effect<Option.Option<ComposioAccount>, ComposioError>;
    readonly cancelPending: (accountId: string) => Effect.Effect<void>;
    /**
     * The account is connected: it shows from now on, in place of the one `entry` still says it
     * replaces.
     */
    readonly settlePending: (entry: PendingSignIn, account: ComposioAccount) => Effect.Effect<void>;
    readonly forgetPending: (accountId: string) => Effect.Effect<void>;
    /**
     * Notes for good that an account takes the place of another, and fails when that could not be
     * written down: a page may still show the former one long after the sign-in is over.
     */
    readonly replace: (fromId: string, toId: string) => Effect.Effect<void, ComposioError>;
    /** An account, then those that took its place in turn; the last one has its rights. */
    readonly successors: (accountId: string) => Effect.Effect<ReadonlyArray<string>>;
    /**
     * Ends a settled sign-in at Composio: the account it replaces is deleted, and its name goes to
     * the new one. It can be done again after a failure or a stop.
     */
    readonly takeOver: (entry: PendingSignIn) => Effect.Effect<void, ComposioError>;
    /**
     * Deletes one of this environment's accounts, read again at Composio first. The sets of codes
     * given before the one in use go once unused, unless it `keepsCodes`.
     */
    readonly disconnect: (
      accountId: string,
      options?: { readonly keepsCodes: boolean },
    ) => Effect.Effect<void, ComposioError>;
    /** An app's tools a bot may ever call, read once a day. Never Composio's own or code-running ones. */
    readonly tools: (app: string) => Effect.Effect<ReadonlyArray<ComposioTool>, ComposioError>;
    /**
     * Runs one tool in a session limited to that app and account, and, for `read`, to tools that
     * change nothing. Yunoo's own check, `stillAllowed`, runs last: nothing waits between it and the
     * request that sends the tool, and when it fails nothing is sent. Nothing is sent either while
     * the plan is used up, but for one call now and then that finds out whether it still is.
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
    /** Now, then again after anything changed here; the same may come twice in a row. */
    readonly troubles: Stream.Stream<ComposioTroubles>;
    readonly pause: Effect.Effect<ComposioTroubles["pause"]>;
    /** Whether a call would be refused here, unsent, because the plan is used up. */
    readonly isPaused: Effect.Effect<boolean>;
    /** The person read that the plan is used up, for the pause that began `at` that time. */
    readonly dismissPause: (at: number) => Effect.Effect<void, ComposioError>;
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
  auth_config: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        id: Schema.String,
        is_disabled: Schema.optional(Schema.NullOr(Schema.Boolean)),
      }),
    ),
  ),
  alias: Schema.optional(Schema.NullOr(Schema.String)),
  created_at: Schema.String,
});
const AuthConfig = Schema.Struct({
  id: Schema.String,
  is_composio_managed: Schema.optional(Schema.NullOr(Schema.Boolean)),
});
const page = <S extends Schema.Top>(item: S) =>
  Schema.Struct({ items: Schema.Array(item), next_cursor: Schema.NullOr(Schema.String) });
// What Composio asks for to use someone's own app, by way of sign-in.
const OwnAppField = Schema.Struct({
  name: Schema.String,
  displayName: Schema.String,
  default: Schema.optional(Schema.NullOr(Schema.String)),
});
const OwnAppFields = Schema.Struct({
  required: Schema.optional(Schema.Array(OwnAppField)),
  optional: Schema.optional(Schema.Array(OwnAppField)),
});
const ToolkitDetails = Schema.Struct({
  slug: Schema.String,
  auth_config_details: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          mode: Schema.String,
          fields: Schema.Struct({ auth_config_creation: Schema.optional(OwnAppFields) }),
        }),
      ),
    ),
  ),
});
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
// they were read with, and a sign-in goes on.
const Saved = Schema.Struct({
  keyHash: Schema.String,
  keySavedAt: Schema.optionalKey(Schema.Number),
  apps: Schema.Array(ComposioApp),
  appsReadAt: Schema.Number,
  accounts: Schema.Array(ComposioAccount),
  pending: Schema.Array(PendingSignIn),
  /** Where Composio keeps the codes in use of the user's own apps, by app: ids, never the codes. */
  ownApps: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  /** Every set of codes Yunoo gave Composio and has not deleted, whatever the key. No other goes. */
  ownConfigs: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
  /** The accounts connected again, each with the one that took its place, whatever the key. */
  replaced: Schema.optionalKey(Schema.Array(Schema.Tuple([Schema.String, Schema.String]))),
  /** `ComposioTroubles`, for this key. */
  lost: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: Schema.String, seenAt: Schema.Number })),
  ),
  pause: Schema.optionalKey(Schema.Struct({ at: Schema.Number, seen: Schema.Boolean })),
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
/**
 * What outlives a key: the sign-ins to finish, the codes Yunoo made, and the accounts that took
 * another's place.
 */
const withoutKey = ({ pending, ownConfigs, replaced }: Saved): Saved => ({
  ...EMPTY,
  pending,
  ...(ownConfigs === undefined ? {} : { ownConfigs }),
  ...(replaced === undefined ? {} : { replaced }),
});
/** The saved state for this key: another key's apps and accounts are dropped. */
const forKey = (current: Saved, keyHash: string): Saved =>
  current.keyHash === keyHash ? current : { ...withoutKey(current), keyHash };

/** Dates each account lost since the last change, and forgets the ones back or gone. */
const withTroubles = ({ lost, pause, ...next }: Saved, now: number): Saved => {
  const replaced = new Set(next.replaced?.map(([from]) => from));
  const seen = new Map(lost?.map((entry) => [entry.id, entry.seenAt]));
  const still = next.accounts
    .filter((account) => isLost(account) && !replaced.has(account.id))
    .map(({ id }) => ({ id, seenAt: seen.get(id) ?? now }));
  return {
    ...next,
    ...(still.length === 0 ? {} : { lost: still }),
    ...(pause === undefined || now - pause.at >= Duration.toMillis(MAX_PAUSE) ? {} : { pause }),
  };
};
const troublesOf = ({ lost, pause }: Saved): ComposioTroubles => ({
  lost: lost ?? [],
  pause: pause ?? null,
});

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

/** Cuts a call that takes too long, also in a step that nothing else may interrupt. */
const inTime = <A, E, R>(call: Effect.Effect<A, E, R>) =>
  call.pipe(Effect.interruptible, Effect.timeout(CALL_TIMEOUT));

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
const labelOf = (alias: string | null | undefined) => (alias ? plain(alias, 200) : null);
const toAccount = (remote: typeof RemoteAccount.Type): ComposioAccount => ({
  id: remote.id,
  app: remote.toolkit.slug,
  status: STATUS[remote.status] ?? "failed",
  label: labelOf(remote.alias),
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
  const troubled = yield* SubscriptionRef.make(troublesOf(saved));
  const write = (change: (current: Saved) => Saved) =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) => {
        saved = withTroubles(change(saved), now);
        return SubscriptionRef.set(troubled, troublesOf(saved));
      }),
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
      // An interrupted write goes on behind its caller, over the next one's file.
      Effect.uninterruptible,
    );
  // Only a cache: a failed write keeps the memory copy.
  const save = (change: (current: Saved) => Saved) => write(change).pipe(Effect.ignore);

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
        inTime,
        Effect.mapError(unavailable),
      );
    if (response.status < 400) return response;
    const code = yield* HttpClientResponse.schemaBodyJson(ApiError)(response).pipe(
      Effect.map((body) => body.error.code),
      inTime,
      Effect.orElseSucceed(() => undefined),
    );
    return yield* new ComposioError({
      reason:
        response.status === 401 || code === 801
          ? "rejected-key"
          : code === 4328 || code === EMPTY_BALANCE
            ? "refused"
            : code === 812
              ? "missing-permission"
              : response.status === 402
                ? "used-up"
                : response.status === 429
                  ? "limit"
                  : response.status === 404
                    ? "not-found"
                    : "unavailable",
      status: response.status,
    });
  });

  // When a call last found the plan used up, or was let through to see.
  let pauseTriedAt = saved.pause?.at ?? 0;
  const isHeld = (now: number) =>
    saved.pause !== undefined && now - pauseTriedAt < Duration.toMillis(PAUSE_RETRY);
  const isPaused = Effect.map(Clock.currentTimeMillis, isHeld);
  const pauseDuring = (turn: number) =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) => {
        if (turn === keyTurn) pauseTriedAt = now;
        return saveDuring(turn, (current) => ({
          ...current,
          pause: current.pause ?? { at: now, seen: false },
        }));
      }),
    );
  /** Composio ran a call: the plan has some again. */
  const resumeDuring = (turn: number) =>
    Effect.suspend(() =>
      saved.pause === undefined
        ? Effect.void
        : saveDuring(turn, ({ pause: _, ...current }) => current),
    );
  const dismissPause = (at: number) =>
    write((current) =>
      current.pause?.at === at ? { ...current, pause: { at, seen: true } } : current,
    ).pipe(Effect.mapError(unavailable));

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
        Effect.tapError((error) =>
          error.reason === "rejected-key"
            ? seen(false)
            : error.reason === "used-up"
              ? pauseDuring(turn)
              : Effect.void,
        ),
      );
    });

  const read = <S extends Schema.Top>(
    schema: S,
    request: HttpClientRequest.HttpClientRequest,
    via: Send = send,
  ) =>
    via(request).pipe(
      Effect.flatMap((response) =>
        HttpClientResponse.schemaBodyJson(schema)(response).pipe(inTime),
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

  /**
   * Without the accounts another one took the place of, still to delete at Composio. That one has
   * their name already. Each lost one says since when.
   */
  const withoutReplaced = (list: ReadonlyArray<ComposioAccount>) => {
    const done = saved.pending.filter((entry) => entry.done === true);
    const nameOf = (id: string) => {
      const entry = done.find((each) => each.accountId === id);
      if (entry?.replaces === undefined) return null;
      const former = list.find((account) => account.id === entry.replaces);
      return labelOf(entry.alias) ?? former?.label ?? null;
    };
    const replaced = new Set(done.map((entry) => entry.replaces));
    const lostAt = new Map(saved.lost?.map((entry) => [entry.id, entry.seenAt]));
    return list
      .filter((account) => !replaced.has(account.id))
      .map((account): ComposioAccount => {
        const seenAt = isLost(account) ? lostAt.get(account.id) : undefined;
        return {
          ...account,
          label: account.label ?? nameOf(account.id),
          ...(seenAt === undefined ? {} : { lostAt: seenAt }),
        };
      });
  };

  const accounts = Effect.gen(function* () {
    const { turn, keyHash } = yield* known;
    return yield* fetchAccounts(send).pipe(
      Effect.tap((fresh) =>
        saveDuring(turn, (current) => ({ ...forKey(current, keyHash), accounts: fresh })),
      ),
      Effect.map((fresh) => ({ accounts: withoutReplaced(fresh), stale: false })),
      Effect.catchIf(
        (error) => error.reason === "unavailable" || error.reason === "limit",
        // As it is now: an account may have been connected or deleted meanwhile.
        () =>
          Effect.sync(() => ({
            accounts: withoutReplaced(forKey(saved, keyHash).accounts),
            stale: true,
          })),
      ),
    );
  });

  const lastKnown = known.pipe(
    Effect.map(({ saved: mine }) => ({
      apps: mine.apps,
      accounts: withoutReplaced(mine.accounts),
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
    yield* save(withoutKey);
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

  const disconnect = Effect.fn("ComposioClient.disconnect")(function* (
    accountId: string,
    options?: { readonly keepsCodes: boolean },
  ) {
    const remote = yield* ours(accountId).pipe(
      Effect.tap(() => remove(accountId)),
      Effect.catchIf(
        (error) => error.reason === "not-found",
        () => Effect.undefined,
      ),
    );
    yield* save((current) => ({
      ...current,
      accounts: current.accounts.filter((account) => account.id !== accountId),
    }));
    const app = remote?.toolkit.slug;
    const made = app === undefined ? undefined : saved.ownConfigs?.[app];
    if (app === undefined || made === undefined) return;
    // After a change of key, which codes are in use is only known from the account.
    const inUse = saved.ownApps?.[app] ?? remote?.auth_config?.id;
    if (options?.keepsCodes === true) {
      if (inUse === undefined || !made.includes(inUse)) return;
      return yield* save((current) => ({
        ...current,
        ownApps: { [app]: inUse, ...current.ownApps },
      }));
    }
    // Codes given before the ones in use now: nothing else deletes them.
    yield* connecting.withPermits(1)(cleanOwnConfigs(app, { spared: inUse, besides: [accountId] }));
  });

  /** Gives a name to an account that has none; fails only when it is worth trying again. */
  const rename = Effect.fn("ComposioClient.rename")(
    function* (entry: PendingSignIn, alias: string) {
      const { accountId } = entry;
      if ((yield* ours(accountId)).alias) return;
      yield* send(
        HttpClientRequest.patch(
          `${BASE_URL}/connected_accounts/${encodeURIComponent(accountId)}`,
        ).pipe(HttpClientRequest.bodyJsonUnsafe({ alias })),
      );
      yield* save((current) => ({
        ...current,
        accounts: current.accounts.map((account) =>
          account.id === accountId ? { ...account, label: labelOf(alias) } : account,
        ),
      }));
    },
    (effect, entry) =>
      effect.pipe(
        Effect.catchTags({
          ComposioError: Effect.fnUntraced(function* (error) {
            if (error.reason === "not-found" || error.reason === "not-ours") return;
            const now = yield* Clock.currentTimeMillis;
            // The former account may hold its name a little longer; another one may have it for good.
            const isTaken =
              error.status === 409 && now - entry.expiresAt > Duration.toMillis(NAME_WAIT);
            const isRefused = error.status === 400 || error.reason === "missing-permission";
            if (!isTaken && !isRefused) return yield* error;
            yield* Effect.logWarning("Could not give an account its former name.", {
              cause: error,
            });
          }),
        }),
      ),
  );

  const takeOver = Effect.fn("ComposioClient.takeOver")(function* (entry: PendingSignIn) {
    const { accountId, replaces } = entry;
    if (replaces === undefined) return;
    const aliasOf = (id: string) => saved.pending.find((each) => each.accountId === id)?.alias;
    const former = yield* ours(replaces).pipe(
      Effect.catchIf(
        (error) => error.reason === "not-found" || error.reason === "not-ours",
        () => Effect.undefined,
      ),
    );
    if (former !== undefined) {
      const alias = former.alias || aliasOf(replaces);
      // Two accounts cannot have one name: it is written down, for a stop, before it is free.
      if (alias) {
        yield* write((current) => ({
          ...current,
          pending: current.pending.map((each) =>
            each.accountId === accountId ? { ...each, alias } : each,
          ),
        })).pipe(Effect.mapError(unavailable));
      }
      yield* disconnect(replaces);
    }
    const alias = aliasOf(accountId);
    if (alias !== undefined) yield* rename(entry, alias);
  });

  const look = (accountId: string) =>
    ours(accountId).pipe(
      Effect.map((remote) => Option.some(toAccount(remote))),
      Effect.catchIf(
        (error) => error.reason === "not-found" || error.reason === "not-ours",
        () => Effect.succeedNone,
      ),
    );

  const cancelPending = (accountId: string) =>
    save((current) => ({
      ...current,
      pending: current.pending.map((entry) =>
        entry.accountId === accountId ? { ...entry, canceled: true as const } : entry,
      ),
    }));
  const settlePending = (settled: PendingSignIn, account: ComposioAccount) =>
    save((current) => ({
      ...current,
      pending: current.pending.map((entry) =>
        entry.accountId === account.id ? { ...settled, done: true as const } : entry,
      ),
      accounts: [...current.accounts.filter((each) => each.id !== account.id), account],
    }));
  const forgetPending = (accountId: string) =>
    save(({ replaced, ...current }) => {
      const entry = current.pending.find((each) => each.accountId === accountId);
      // Over without being connected: it took no one's place.
      const kept = entry?.done === true ? replaced : replaced?.filter(([, to]) => to !== accountId);
      return {
        ...current,
        pending: current.pending.filter((each) => each !== entry),
        ...(kept === undefined ? {} : { replaced: kept }),
      };
    });

  const replace = (fromId: string, toId: string) =>
    write((current) => ({
      ...current,
      replaced: [
        ...(current.replaced ?? []).filter(([from]) => from !== fromId),
        [fromId, toId] as const,
      ],
    })).pipe(Effect.mapError(unavailable));
  const successors = (accountId: string) =>
    Effect.sync(() => {
      const next = new Map(saved.replaced);
      const line = [accountId];
      for (let id = next.get(accountId); id !== undefined; id = next.get(id)) {
        if (line.includes(id)) break;
        line.push(id);
      }
      return line;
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

  /** How the user's own app signs in, and what Composio asks for it. */
  const ownAppDetails = Effect.fn("ComposioClient.ownAppDetails")(function* (app: string) {
    const entry = (yield* apps).find((candidate) => candidate.slug === app);
    if (entry?.connection !== "own-app") {
      return yield* new ComposioError({ reason: "not-connectable" });
    }
    const toolkit = yield* read(
      ToolkitDetails,
      HttpClientRequest.get(`${BASE_URL}/toolkits/${encodeURIComponent(app)}`),
    );
    const details = toolkit.auth_config_details ?? [];
    const scheme =
      details.find((each) => each.mode === "OAUTH2") ??
      details.find((each) => each.mode === "OAUTH1");
    if (scheme === undefined) return yield* new ComposioError({ reason: "not-connectable" });
    const { required = [], optional = [] } = scheme.fields.auth_config_creation ?? {};
    const callback = [...required, ...optional].find((field) => field.name === CALLBACK_FIELD);
    // Composio fills in what has a default.
    const asked = required
      .filter((field) => field.name !== CALLBACK_FIELD && !field.default)
      .map((field) => ({
        name: field.name,
        label: plain(field.displayName, 60) || plain(field.name, 60),
      }));
    return {
      mode: scheme.mode,
      callbackUrl: onHost(CALLBACK_HOSTS, callback?.default ?? "") ?? CALLBACK_URL,
      fields: asked.length === 0 ? USUAL_CODES : asked,
    };
  });

  const ownApp = Effect.fn("ComposioClient.ownApp")(function* (app: string) {
    const { fields, callbackUrl } = yield* ownAppDetails(app);
    return { fields, callbackUrl, ready: (yield* ownConfigOf(app)) !== undefined };
  });

  /** Where Composio has the codes for an app: those given last, else those of a connected account. */
  const ownConfigOf = Effect.fn("ComposioClient.ownConfigOf")(function* (app: string) {
    const { saved: mine } = yield* known;
    const given = mine.ownApps?.[app];
    if (given !== undefined) return given;
    const account = mine.accounts.find((each) => each.app === app && each.status === "connected");
    if (account === undefined) return undefined;
    const config = (yield* ours(account.id)).auth_config;
    return config && config.is_disabled !== true ? config.id : undefined;
  });

  /** Hands the codes to Composio. Its answer and the request go no further: both can hold them. */
  const createOwnConfig = Effect.fn("ComposioClient.createOwnConfig")(function* (
    app: string,
    codes: Codes,
  ) {
    const { mode, fields, callbackUrl } = yield* ownAppDetails(app);
    const credentials: Record<string, string> = { [CALLBACK_FIELD]: callbackUrl };
    for (const { name } of fields) {
      const code = codes[name] === undefined ? "" : Redacted.value(codes[name]).trim();
      if (code === "" || code.length > MAX_CODE_LENGTH) {
        return yield* new ComposioError({ reason: "refused-codes" });
      }
      credentials[name] = code;
    }
    const created = yield* read(
      CreatedAuthConfig,
      HttpClientRequest.post(`${BASE_URL}/auth_configs`).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          toolkit: { slug: app },
          auth_config: { type: "use_custom_auth", authScheme: mode, name: "Yunoo", credentials },
        }),
      ),
    ).pipe(
      Effect.mapError(
        ({ reason, status }) =>
          new ComposioError({
            reason: status === 400 || status === 422 ? "refused-codes" : reason,
            ...(status === undefined ? {} : { status }),
          }),
      ),
    );
    return created.auth_config.id;
  });

  /**
   * Whether no account of the whole Composio project uses a set of codes, `besides` those that go:
   * those of other environments and shared ones, which Composio leaves out by default, count too.
   */
  const isUnused = (authConfigId: string, besides: ReadonlyArray<string>) =>
    read(
      page(Schema.Struct({ id: Schema.String })),
      HttpClientRequest.get(`${BASE_URL}/connected_accounts`, {
        urlParams: { auth_config_ids: authConfigId, account_type: "ALL", limit: "10" },
      }),
    ).pipe(
      Effect.map(
        (users) =>
          users.next_cursor === null && users.items.every(({ id }) => besides.includes(id)),
      ),
    );

  const setOwnConfig = (turn: number, app: string, authConfigId: string | undefined) =>
    saveDuring(turn, (current) => {
      const { [app]: _, ...others } = current.ownApps ?? {};
      if (authConfigId === undefined) return { ...current, ownApps: others };
      const made = [...(current.ownConfigs?.[app] ?? []), authConfigId];
      return {
        ...current,
        ownApps: { ...others, [app]: authConfigId },
        ownConfigs: { ...current.ownConfigs, [app]: made },
      };
    });
  const dropOwnConfig = (turn: number, app: string, authConfigId: string) =>
    saveDuring(turn, (current) => {
      const { [app]: made = [], ...others } = current.ownConfigs ?? {};
      const { [app]: inUse, ...otherApps } = current.ownApps ?? {};
      const left = made.filter((id) => id !== authConfigId);
      return {
        ...current,
        ownConfigs: left.length === 0 ? others : { ...others, [app]: left },
        ...(inUse === authConfigId ? { ownApps: otherApps } : {}),
      };
    });

  /**
   * Deletes at Composio, for good, the sets of codes Yunoo made for an app, but the `spared` one.
   * One that is used, or that Composio says nothing sure about, stays there and stays known.
   */
  const cleanOwnConfigs = Effect.fn("ComposioClient.cleanOwnConfigs")(function* (
    app: string,
    options: { readonly spared?: string | undefined; readonly besides?: ReadonlyArray<string> },
  ) {
    const turn = keyTurn;
    for (const id of saved.ownConfigs?.[app] ?? []) {
      if (id === options.spared) continue;
      const isGone = yield* isUnused(id, options.besides ?? []).pipe(
        Effect.tap((unused) =>
          unused
            ? send(
                HttpClientRequest.delete(`${BASE_URL}/auth_configs/${encodeURIComponent(id)}`),
              ).pipe(
                Effect.catchIf(
                  (error) => error.reason === "not-found",
                  () => Effect.void,
                ),
              )
            : Effect.void,
        ),
        Effect.catchTags({
          ComposioError: (cause) =>
            Effect.logWarning("Could not delete an app's codes at Composio.", { cause }).pipe(
              Effect.as(false),
            ),
        }),
      );
      if (isGone) yield* dropOwnConfig(turn, app, id);
    }
  });

  const forgetOwnApp = Effect.fn("ComposioClient.forgetOwnApp")(function* (
    app: string,
    lastAccountId: string,
  ) {
    if (saved.ownConfigs?.[app] === undefined) return;
    // No account may start with these codes between the look and the deletion.
    yield* connecting.withPermits(1)(cleanOwnConfigs(app, { besides: [lastAccountId] }));
  });

  const codesGoWith = Effect.fn("ComposioClient.codesGoWith")(
    function* (app: string, accountId: string, leaving: ReadonlyArray<string>) {
      const made = saved.ownConfigs?.[app] ?? [];
      if (made.length === 0) return false;
      const used = (yield* ours(accountId)).auth_config?.id;
      if (used === undefined || !made.includes(used)) return false;
      return yield* isUnused(used, [accountId, ...leaving]);
    },
    Effect.orElseSucceed(() => false),
  );

  /**
   * What an account connects with: the user's own app when they give its codes, what the account it
   * replaces had, or Composio's own app.
   */
  const authConfigFor = Effect.fn("ComposioClient.authConfigFor")(function* (
    app: string,
    replaces: string | undefined,
    codes: Codes | undefined,
  ) {
    const replaced = replaces === undefined ? undefined : yield* ours(replaces);
    if (replaced !== undefined && replaced.toolkit.slug !== app) {
      return yield* new ComposioError({ reason: "not-ours" });
    }
    const entry = (yield* apps).find((candidate) => candidate.slug === app);
    const isOwn = entry?.connection === "own-app";
    if (isOwn && codes !== undefined) {
      const turn = keyTurn;
      const id = yield* createOwnConfig(app, codes);
      // Known before anything else can fail: the codes are then not to be given again.
      yield* setOwnConfig(turn, app, id);
      yield* cleanOwnConfigs(app, { spared: id });
      return { id, isOwn };
    }
    const config = replaced?.auth_config;
    if (config && config.is_disabled !== true) return { id: config.id, isOwn };
    if (isOwn) {
      const id = yield* ownConfigOf(app);
      if (id === undefined) return yield* new ComposioError({ reason: "codes-needed" });
      return { id, isOwn };
    }
    if (entry?.connection !== "managed") {
      return yield* new ComposioError({ reason: "not-connectable" });
    }
    return { id: yield* managedAuthConfig(app), isOwn };
  });

  const connect = Effect.fn("ComposioClient.connect")(function* (
    app: string,
    options?: {
      readonly replaces?: string | undefined;
      readonly codes?: Codes | undefined;
    },
  ) {
    const replaces = options?.replaces;
    // No return address: Composio shows its own last page, and the server follows the account.
    const link = yield* connecting.withPermits(1)(
      Effect.gen(function* () {
        const turn = keyTurn;
        const config = yield* authConfigFor(app, replaces, options?.codes);
        return yield* read(
          Link,
          HttpClientRequest.post(`${BASE_URL}/connected_accounts/link`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ auth_config_id: config.id, user_id: userId }),
          ),
        ).pipe(
          Effect.catchIf(
            (error) => config.isOwn && error.reason === "not-found",
            // Deleted from Composio's own site.
            () =>
              setOwnConfig(turn, app, undefined).pipe(
                Effect.andThen(Effect.fail(new ComposioError({ reason: "codes-needed" }))),
              ),
          ),
        );
      }),
    );
    const url = onHost(APP_SIGN_IN_HOSTS, link.redirect_url);
    if (url === null) {
      yield* Effect.ignore(remove(link.connected_account_id));
      return yield* new ComposioError({ reason: "unavailable" });
    }
    const now = yield* Clock.currentTimeMillis;
    const parsed = Date.parse(link.expires_at);
    const entry: PendingSignIn = {
      accountId: link.connected_account_id,
      expiresAt: Math.min(
        Number.isFinite(parsed) ? parsed : now + Duration.toMillis(LINK_LIFETIME),
        now + Duration.toMillis(MAX_WAIT),
      ),
      app,
      url,
      ...(replaces === undefined ? {} : { replaces }),
    };
    yield* save((current) => ({ ...current, pending: [...current.pending, entry] }));
    return entry;
  });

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
    if (yield* isPaused) return yield* new ComposioError({ reason: "used-up" });
    const accountTurn = keyTurn;
    /** The account as Composio has it now, noted for everyone when it must be signed in again. */
    const accountNow = ours(input.accountId).pipe(
      Effect.tap((remote) => {
        const { id, status } = toAccount(remote);
        if (!isLost({ status })) return Effect.void;
        return saveDuring(accountTurn, (known) => ({
          ...known,
          accounts: known.accounts.map((each) => (each.id === id ? { ...each, status } : each)),
        })).pipe(Effect.andThen(Effect.fail(new ComposioError({ reason: "signed-out" }))));
      }),
    );
    const account = yield* accountNow;
    /**
     * Composio often learns that a sign-in is over from the call itself. The call has left by then:
     * this is told next to its answer, never in place of it.
     */
    const lostSince = accountNow.pipe(
      Effect.as({}),
      Effect.catch(({ reason }) =>
        Effect.succeed(reason === "signed-out" ? { accountLost: true as const } : {}),
      ),
    );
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
      // Claimed here, without waiting, so that of several calls one alone tries a used-up plan.
      const now = yield* Clock.currentTimeMillis;
      if (isHeld(now)) return yield* new ComposioError({ reason: "used-up" });
      if (saved.pause !== undefined) pauseTriedAt = now;
      return yield* send(
        HttpClientRequest.post(`${sessionUrl}/execute`).pipe(
          HttpClientRequest.bodyJsonUnsafe({ tool_slug: input.tool, arguments: input.arguments }),
        ),
        Effect.succeed(key),
      ).pipe(
        Effect.tap(() => resumeDuring(turn)),
        Effect.catch((error) => {
          const { cause, reason, status = 0 } = error;
          return reason === "refused" || (reason === "unavailable" && status >= 400 && status < 500)
            ? Effect.flatMap(lostSince, (lost) =>
                Effect.fail(new ComposioError({ reason, status, cause, ...lost })),
              )
            : Effect.fail(error);
        }),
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
          inTime,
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
    const answer = yield* decodeExecuted(text).pipe(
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
    return answer.failed ? { ...answer, ...(yield* lostSince) } : answer;
  });

  return ComposioClient.of({
    apps,
    accounts,
    connect,
    ownApp,
    forgetOwnApp,
    codesGoWith,
    pending: Effect.sync(() => saved.pending),
    look,
    cancelPending,
    settlePending,
    forgetPending,
    replace,
    successors,
    takeOver,
    disconnect,
    tools,
    execute,
    connected: () => connected,
    troubles: SubscriptionRef.changes(troubled),
    pause: Effect.sync(() => saved.pause ?? null),
    isPaused,
    dismissPause,
    lastKnown,
    check,
    checkApps,
    adopt,
    forget,
  });
});

export const layer = Layer.effect(ComposioClient, make);
