import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- the recorded Composio responses.
import * as NodeFS from "node:fs";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ComposioClient from "./ComposioClient.ts";
import * as ComposioKeyStore from "./ComposioKeyStore.ts";

// Responses recorded from a test project on 23 December 2026, ids and links replaced.
const files = new Map<string, string>();
const recorded = (name: string) => {
  const text =
    files.get(name) ??
    NodeFS.readFileSync(new URL(`./testdata/${name}.json`, import.meta.url), "utf8");
  files.set(name, text);
  return text;
};
// Outside of Effect code: a fake that cannot read its own recordings is a broken test.
const parse = (text: string) => JSON.parse(text);
const json = (value: object) => JSON.stringify(value);

export const KEY = "fake-composio-key";

interface RemoteAccount {
  readonly id: string;
  status: string;
  readonly user_id: string;
  readonly toolkit: { readonly slug: string };
  auth_config?: { readonly id: string; readonly is_disabled: boolean };
  /** Left out of a list that does not ask for shared accounts. */
  readonly shared?: true;
  alias?: string;
}

/** A Composio that answers from the recorded responses, and records what it was asked. */
export class FakeComposio {
  online = true;
  key: string | null = KEY;
  /** Answer every call with this HTTP status and Composio code. */
  failure: { readonly status: number; readonly code: number } | null = null;
  /** What running a tool answers in place of its usual answer. */
  executes: { readonly status: number; readonly body: object } | null = null;
  /** Calls that never answer: all of them, or those whose route starts with this. */
  hang: boolean | string = false;
  /** A name Composio would send for the first app. */
  firstName: string | null = null;
  linkExpiry: string = parse(recorded("link")).expires_at;
  linkUrl: string = parse(recorded("link")).redirect_url;
  authConfigs: Array<string> = [];
  requests: Array<string> = [];
  /** The auth config each link was made with. */
  linkedWith: Array<string> = [];
  /** The codes given with each auth config of the user's own app. */
  ownConfigs = new Map<string, Record<string, string>>();
  /** Where the accounts that use an auth config go on, past the first page. */
  moreUsers: string | null = null;
  /** Each link starts an account of its own, still to finish. */
  opensAccounts = false;
  /** Runs right before a call is answered. */
  before: (route: string) => void = () => {};
  /** Holds a call back before it reaches Composio, or its answer on the way back. */
  through: <A, E>(route: string, answer: Effect.Effect<A, E>) => Effect.Effect<A, E> = (
    _route,
    answer,
  ) => answer;
  deleted: Array<string> = [];
  sessions: Array<object> = [];
  accounts: Array<RemoteAccount> = [
    { id: "ca_fake000001", status: "INITIALIZING", user_id: "env-a", toolkit: { slug: "notion" } },
    { id: "ca_fake000002", status: "ACTIVE", user_id: "env-a", toolkit: { slug: "github" } },
    { id: "ca_fake000003", status: "EXPIRED", user_id: "env-a", toolkit: { slug: "notion" } },
    { id: "ca_fake000004", status: "ACTIVE", user_id: "env-b", toolkit: { slug: "gmail" } },
  ];

  account(id: string) {
    const remote = this.accounts.find((account) => account.id === id);
    return remote && { ...parse(recorded("account-initializing")), ...remote };
  }

  readonly client = HttpClient.make((request, url) => {
    const route = `${request.method} ${url.pathname.replace("/api/v3.1", "")}`;
    const answer = Effect.suspend(() => {
      this.requests.push(`${route}${url.search}`);
      if (this.hang === true || (typeof this.hang === "string" && route.startsWith(this.hang))) {
        return Effect.never;
      }
      this.before(route);
      if (!this.online) {
        return Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request }),
          }),
        );
      }
      const reply = (status: number, body: string) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(body, { status, headers: { "content-type": "application/json" } }),
          ),
        );
      const error = (status: number, code: number) =>
        reply(status, json({ error: { code, status } }));
      if (request.headers["x-api-key"] !== KEY) return error(401, 801);
      if (this.failure) return error(this.failure.status, this.failure.code);
      if (route === "GET /toolkits") {
        const toolkits = parse(recorded("toolkits"));
        if (this.firstName !== null) toolkits.items[0].name = this.firstName;
        return reply(200, json(toolkits));
      }
      if (route === "GET /connected_accounts") {
        const users = url.searchParams.get("user_ids")?.split(",");
        const configs = url.searchParams.get("auth_config_ids")?.split(",");
        const all = url.searchParams.get("account_type") === "ALL";
        const items = this.accounts
          .filter(
            (account) =>
              (users?.includes(account.user_id) ?? true) &&
              (configs?.includes(account.auth_config?.id ?? "") ?? true) &&
              (all || account.shared !== true),
          )
          .map((account) => this.account(account.id));
        return reply(200, json({ items, next_cursor: configs ? this.moreUsers : null }));
      }
      if (route === "GET /toolkits/twitter") return reply(200, recorded("toolkit-twitter"));
      if (route === "GET /auth_configs") {
        const items = this.authConfigs.map((id) => ({ id, is_composio_managed: true }));
        return reply(200, json({ items, next_cursor: null }));
      }
      if (route === "POST /auth_configs") {
        const raw = "body" in request.body ? request.body.body : undefined;
        const asked = parse(raw instanceof Uint8Array ? new TextDecoder().decode(raw) : "{}");
        if (asked.auth_config?.type === "use_custom_auth") {
          // As Composio does, the refusal quotes what it refuses.
          if (asked.auth_config.credentials.client_id === "refused") {
            return reply(400, json({ error: { code: 400, message: json(asked) } }));
          }
          const id = `ac_own${this.requests.filter((each) => each === route).length}`;
          this.ownConfigs.set(id, asked.auth_config.credentials);
          return reply(201, json({ auth_config: { id, is_composio_managed: false } }));
        }
        this.authConfigs.push("ac_fake000001");
        return reply(201, recorded("auth-config-created"));
      }
      if (route === "POST /connected_accounts/link") {
        const raw = "body" in request.body ? request.body.body : undefined;
        const asked = parse(raw instanceof Uint8Array ? new TextDecoder().decode(raw) : "{}");
        if (/^ac_own\d/.test(asked.auth_config_id) && !this.ownConfigs.has(asked.auth_config_id)) {
          return reply(404, recorded("error-not-found"));
        }
        this.linkedWith.push(asked.auth_config_id);
        const body = parse(recorded("link"));
        if (this.opensAccounts) {
          body.connected_account_id = `ca_new${this.linkedWith.length}`;
          this.accounts.push({
            id: body.connected_account_id,
            status: "INITIATED",
            user_id: asked.user_id,
            toolkit: { slug: this.ownConfigs.has(asked.auth_config_id) ? "twitter" : "notion" },
            auth_config: { id: asked.auth_config_id, is_disabled: false },
          });
        }
        return reply(
          201,
          json({ ...body, expires_at: this.linkExpiry, redirect_url: this.linkUrl }),
        );
      }
      if (route === "GET /tools") {
        const recordedTools = parse(recorded("tools-gmail"));
        // Not from the recording: one of Composio's own tools, and one with no clear tag.
        recordedTools.items.push(
          { ...recordedTools.items[0], slug: "COMPOSIO_REMOTE_BASH_TOOL", tags: ["readOnlyHint"] },
          { ...recordedTools.items[0], slug: "GMAIL_UNTAGGED", tags: ["important"] },
        );
        return reply(200, json(recordedTools));
      }
      if (route === "POST /tool_router/session") {
        const raw = "body" in request.body ? request.body.body : undefined;
        if (raw instanceof Uint8Array) this.sessions.push(parse(new TextDecoder().decode(raw)));
        return reply(201, json({ session_id: "trs_fake" }));
      }
      if (route === "POST /tool_router/session/trs_fake/execute") {
        if (this.executes) return reply(this.executes.status, json(this.executes.body));
        // Reconstructed from Composio's documentation: no recording of a successful call yet.
        return reply(200, json({ data: { labels: ["INBOX"] }, successful: true, error: null }));
      }
      if (route === "DELETE /tool_router/session/trs_fake") {
        this.deleted.push("trs_fake");
        return reply(200, json({ session_id: "trs_fake", deleted: true }));
      }
      const config = /^DELETE \/auth_configs\/(.+)$/.exec(route)?.[1];
      if (config !== undefined && this.ownConfigs.delete(config)) {
        this.deleted.push(config);
        return reply(200, json({ success: true }));
      }
      const match = /^(GET|DELETE|PATCH) \/connected_accounts\/(.+)$/.exec(route);
      const found = match ? this.account(decodeURIComponent(match[2] ?? "")) : undefined;
      if (match && found) {
        if (match[1] === "GET") return reply(200, json(found));
        if (match[1] === "PATCH") {
          const raw = "body" in request.body ? request.body.body : undefined;
          const { alias } = parse(raw instanceof Uint8Array ? new TextDecoder().decode(raw) : "{}");
          // As documented: one name for one account, per user and app.
          if (
            this.accounts.some(
              (each) =>
                each.alias === alias &&
                each.user_id === found.user_id &&
                each.toolkit.slug === found.toolkit.slug,
            )
          ) {
            return error(409, 0);
          }
          this.accounts.find((account) => account.id === found.id)!.alias = alias;
          return reply(200, json({ success: true, id: found.id }));
        }
        this.deleted.push(found.id);
        this.accounts = this.accounts.filter((account) => account.id !== found.id);
        return reply(200, json({ success: true }));
      }
      return reply(404, recorded("error-not-found"));
    });
    return this.through(route, answer);
  });

  readonly keys = ComposioKeyStore.ComposioKeyStore.of({
    read: Effect.sync(() => Option.fromNullishOr(this.key)),
    write: () => Effect.void,
    remove: Effect.void,
  });
}

const environment = (id: string) =>
  Layer.succeed(
    ServerEnvironment.ServerEnvironment,
    ServerEnvironment.ServerEnvironment.of({
      getEnvironmentId: Effect.succeed(EnvironmentId.make(id)),
      getDescriptor: Effect.die("unused"),
    }),
  );

export const services = (fake: FakeComposio) =>
  ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-composio-" }).pipe(
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    Layer.merge(Layer.succeed(HttpClient.HttpClient, fake.client)),
    Layer.merge(Layer.succeed(ComposioKeyStore.ComposioKeyStore, fake.keys)),
  );
/** A client for environment `id`, over shared services: one data directory, one Composio. */
export const client = (id = "env-a") => ComposioClient.layer.pipe(Layer.provide(environment(id)));
export const layer = (fake: FakeComposio) => client().pipe(Layer.provideMerge(services(fake)));
