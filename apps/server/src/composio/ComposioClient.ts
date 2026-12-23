import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ComposioKeyStore from "./ComposioKeyStore.ts";

const BASE_URL = "https://backend.composio.dev/api/v3.1";
// Yunoo connects these itself (Versions et tickets): their Composio copy stays hidden.
const YUNOO_OWNED = new Set(["linear", "github", "jira"]);
const CATALOG_LIFETIME = Duration.days(1);
const POLL_INTERVAL = Duration.seconds(2);
const PAGE_SIZE = 500;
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

/** How an app connects: Composio's own app, the user's app, an API key, or nothing. */
export type ComposioConnection = "managed" | "own-app" | "key" | "none";

export const ComposioApp = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  description: Schema.String,
  logo: Schema.String,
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
  /** The name Composio shows for the account, when it has one. */
  label: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
});
export type ComposioAccount = typeof ComposioAccount.Type;

export interface ComposioLink {
  readonly accountId: string;
  /** Opened in the user's browser; it expires at `expiresAt`. */
  readonly url: string;
  readonly expiresAt: number;
}

export class ComposioError extends Schema.TaggedError<ComposioError>()("ComposioError", {
  reason: Schema.Literals([
    "no-key",
    "rejected-key",
    "missing-permission",
    "not-found",
    "abandoned",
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
      case "not-found":
        return "Composio has no such item.";
      case "abandoned":
        return "The connection was not finished in time.";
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
    /** Starts connecting an account of an app Composio has its own app for. */
    readonly connect: (
      app: string,
      callbackUrl: string,
    ) => Effect.Effect<ComposioLink, ComposioError>;
    /**
     * Follows a started connection until it settles. One still pending when its link expires, or
     * whose wait is interrupted, is deleted at Composio.
     */
    readonly awaitConnected: (link: ComposioLink) => Effect.Effect<ComposioAccount, ComposioError>;
    readonly disconnect: (accountId: string) => Effect.Effect<void, ComposioError>;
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
const ApiError = Schema.Struct({
  error: Schema.Struct({ code: Schema.Number, status: Schema.Number }),
});

// What survives a restart, so known apps and accounts show without network.
const Saved = Schema.Struct({
  apps: Schema.Array(ComposioApp),
  appsReadAt: Schema.Number,
  accounts: Schema.Array(ComposioAccount),
});
const SavedJson = Schema.fromJsonString(Saved);
const decodeSaved = Schema.decodeEffect(SavedJson);
const encodeSaved = Schema.encodeEffect(SavedJson);
const isComposioError = Schema.is(ComposioError);

const OAUTH = new Set(["OAUTH1", "OAUTH2"]);
const connectionOf = (toolkit: typeof Toolkit.Type): ComposioConnection => {
  if (toolkit.no_auth === true) return "none";
  if ((toolkit.composio_managed_auth_schemes ?? []).length > 0) return "managed";
  return (toolkit.auth_schemes ?? []).some((scheme) => OAUTH.has(scheme)) ? "own-app" : "key";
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
  label: remote.alias ?? null,
  createdAt: remote.created_at,
});

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const keys = yield* ComposioKeyStore.ComposioKeyStore;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  // Composio groups accounts by user: here, one per Yunoo environment.
  const userId = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  const savedPath = path.join(stateDir, "composio.json");

  const unavailable = <E>(cause: E) => new ComposioError({ reason: "unavailable", cause });

  let saved = yield* fileSystem.readFileString(savedPath).pipe(
    Effect.flatMap(decodeSaved),
    Effect.orElseSucceed(() => ({ apps: [], appsReadAt: 0, accounts: [] })),
  );
  const save = (next: typeof Saved.Type) =>
    Effect.sync(() => {
      saved = next;
    }).pipe(
      Effect.andThen(encodeSaved(next)),
      Effect.flatMap((json) => fileSystem.writeFileString(savedPath, json, { mode: 0o600 })),
      // Only a cache: a failed write keeps the memory copy.
      Effect.ignore,
    );

  const send = Effect.fn("ComposioClient.send")(function* (
    request: HttpClientRequest.HttpClientRequest,
  ) {
    const key = yield* keys.read.pipe(Effect.mapError(unavailable));
    if (Option.isNone(key)) return yield* new ComposioError({ reason: "no-key" });
    const response = yield* http
      .execute(HttpClientRequest.setHeader(request, "x-api-key", key.value))
      .pipe(
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.mapError(unavailable),
      );
    if (response.status < 400) return response;
    const code = yield* HttpClientResponse.schemaBodyJson(ApiError)(response).pipe(
      Effect.map((body) => body.error.code),
      Effect.orElseSucceed(() => undefined),
    );
    return yield* new ComposioError({
      reason:
        response.status === 401 || code === 801
          ? "rejected-key"
          : code === 812
            ? "missing-permission"
            : response.status === 404
              ? "not-found"
              : "unavailable",
      status: response.status,
    });
  });

  const read = <S extends Schema.Top>(schema: S, request: HttpClientRequest.HttpClientRequest) =>
    send(request).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)),
      // A decoding failure quotes the body, which can hold an account's tokens: keep none of it.
      Effect.mapError((error) =>
        isComposioError(error) ? error : new ComposioError({ reason: "unavailable" }),
      ),
    );

  const readAll = Effect.fn("ComposioClient.readAll")(function* <S extends Schema.Top>(
    item: S,
    url: string,
    params: Record<string, string>,
  ) {
    const items: Array<S["Type"]> = [];
    let cursor: string | null = null;
    do {
      const next: {
        readonly items: ReadonlyArray<S["Type"]>;
        readonly next_cursor: string | null;
      } = yield* read(
        page(item),
        HttpClientRequest.get(`${BASE_URL}${url}`, {
          urlParams: { ...params, limit: String(PAGE_SIZE), ...(cursor ? { cursor } : {}) },
        }),
      );
      items.push(...next.items);
      cursor = next.next_cursor;
    } while (cursor !== null);
    return items;
  });

  const fetchApps = readAll(Toolkit, "/toolkits", { sort_by: "usage" }).pipe(
    Effect.map((toolkits) =>
      toolkits
        .filter((toolkit) => !YUNOO_OWNED.has(toolkit.slug))
        .map((toolkit, rank): ComposioApp => ({
          slug: toolkit.slug,
          name: toolkit.name,
          description: toolkit.meta.description,
          logo: toolkit.meta.logo,
          darkLogo: DARK_LOGOS.has(toolkit.slug),
          categories: toolkit.meta.categories.map((category) => category.name),
          rank,
          connection: connectionOf(toolkit),
        })),
    ),
  );

  const apps = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (saved.apps.length > 0 && now - saved.appsReadAt < Duration.toMillis(CATALOG_LIFETIME)) {
      return saved.apps;
    }
    return yield* fetchApps.pipe(
      Effect.tap((fresh) => save({ ...saved, apps: fresh, appsReadAt: now })),
      Effect.catchIf(
        (error) => error.reason === "unavailable" && saved.apps.length > 0,
        () => Effect.succeed(saved.apps),
      ),
    );
  });

  const accounts = readAll(RemoteAccount, "/connected_accounts", { user_ids: userId }).pipe(
    Effect.map((remote) =>
      remote.filter((account) => !YUNOO_OWNED.has(account.toolkit.slug)).map(toAccount),
    ),
    Effect.tap((fresh) => save({ ...saved, accounts: fresh })),
    Effect.map((fresh) => ({ accounts: fresh, stale: false })),
    Effect.catchIf(
      (error) => error.reason === "unavailable",
      () => Effect.succeed({ accounts: saved.accounts, stale: true }),
    ),
  );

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

  const connect = Effect.fn("ComposioClient.connect")(function* (app: string, callbackUrl: string) {
    const authConfigId = yield* managedAuthConfig(app);
    const link = yield* read(
      Link,
      HttpClientRequest.post(`${BASE_URL}/connected_accounts/link`).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          auth_config_id: authConfigId,
          user_id: userId,
          callback_url: callbackUrl,
        }),
      ),
    );
    return {
      accountId: link.connected_account_id,
      url: link.redirect_url,
      expiresAt: Date.parse(link.expires_at),
    };
  });

  const disconnect = (accountId: string) =>
    send(
      HttpClientRequest.delete(`${BASE_URL}/connected_accounts/${encodeURIComponent(accountId)}`),
    ).pipe(
      Effect.asVoid,
      Effect.catchIf(
        (error) => error.reason === "not-found",
        () => Effect.void,
      ),
    );

  const awaitConnected = Effect.fn("ComposioClient.awaitConnected")(
    function* (link: ComposioLink) {
      while (true) {
        const account = toAccount(
          yield* read(
            RemoteAccount,
            HttpClientRequest.get(
              `${BASE_URL}/connected_accounts/${encodeURIComponent(link.accountId)}`,
            ),
          ),
        );
        if (account.status !== "connecting") return account;
        if ((yield* Clock.currentTimeMillis) >= link.expiresAt) {
          yield* disconnect(link.accountId);
          return yield* new ComposioError({ reason: "abandoned" });
        }
        yield* Effect.sleep(POLL_INTERVAL);
      }
    },
    // A wait the user gave up on leaves no pending account behind.
    (effect, link) =>
      effect.pipe(Effect.onInterrupt(() => Effect.ignore(disconnect(link.accountId)))),
  );

  return ComposioClient.of({ apps, accounts, connect, awaitConnected, disconnect });
});

export const layer = Layer.effect(ComposioClient, make);
