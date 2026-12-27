// @effect-diagnostics nodeBuiltinImport:off
import * as NodeHttp from "node:http";

import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as HostedForge from "./testing/hostedForge.ts";
import { HOSTS, projectId, TITLE } from "./testing/hostedForge.ts";
import * as WorkflowForge from "./WorkflowForge.ts";

/** `host`'s API on a local port, where the item 8 of `me/app` is now at `movedTo`. */
const serve = (host: HostedForge.Host, movedTo: string | null) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{ readonly origin: string; readonly server: NodeHttp.Server }>((resolve) => {
          const answer = HostedForge.answers(host, (below) => {
            const old = /^\/(?:issues|pulls)\/8(\/.*)?$/u.exec(below);
            return old === null || movedTo === null ? null : `${movedTo}${old[1] ?? ""}`;
          });
          const server = NodeHttp.createServer((request, response) => {
            const { status, location, body } = answer(
              new URL(request.url ?? "/", "http://localhost").pathname,
            );
            response.writeHead(status, {
              "content-type": "application/json",
              ...(location === undefined ? {} : { location }),
            });
            response.end(JSON.stringify(body ?? {}));
          });
          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            const port = typeof address === "object" && address !== null ? address.port : 0;
            resolve({ origin: `http://127.0.0.1:${port}`, server });
          });
        }),
    ),
    ({ server }) =>
      Effect.sync(() => {
        server.close();
        server.closeAllConnections();
      }),
  );

/** The forge a bot reads with, over HTTP. */
const readingOwn = Effect.fnUntraced(function* (host: HostedForge.Host, movedTo: string | null) {
  const { origin } = yield* serve(host, movedTo);
  const client = Layer.effect(
    HttpClient.HttpClient,
    Effect.map(
      HttpClient.HttpClient,
      HttpClient.mapRequest((request) =>
        HttpClientRequest.setUrl(request, request.url.replace(`https://${host.host}`, origin)),
      ),
    ),
  ).pipe(Layer.provide(FetchHttpClient.layer));
  const { forge } = yield* HostedForge.hostedForge(host, client);
  return WorkflowForge.readingOwn(forge);
});

const CASES = HOSTS.flatMap((host) =>
  (["issues", "pulls"] as const).map((what) => ({ host, what, name: `${host.kind} ${what}` })),
);

/** What a bot is shown of the item 8, or why it is not. */
const read = Effect.fnUntraced(function* (
  { host, what }: (typeof CASES)[number],
  movedTo: string | null,
) {
  const { issues, pullRequests } = yield* readingOwn(host, movedTo);
  const address = { project: projectId, url: `https://${host.host}${host.address[what]}8` };
  const shown: Effect.Effect<
    { readonly title: string; readonly url: string },
    WorkflowForge.WorkflowForgeError
  > = what === "issues" ? issues.read(address) : pullRequests.read(address);
  return yield* shown.pipe(
    Effect.map(({ title, url }) => ({ title, url, refused: null })),
    Effect.catch((error) => Effect.succeed({ title: null, url: null, refused: error.reason })),
  );
});

it.effect.each(CASES)("shows a bot an item of the project: $name", (item) =>
  Effect.gen(function* () {
    const url = `https://${item.host.host}${item.host.address[item.what]}8`;
    assert.deepStrictEqual(yield* read(item, null), { title: TITLE, url, refused: null });
  }),
);

it.effect.each(CASES)("still shows one renumbered in its own repository: $name", (item) =>
  Effect.gen(function* () {
    const url = `https://${item.host.host}${item.host.address[item.what]}9`;
    assert.deepStrictEqual(yield* read(item, `/repos/me/app/${item.what}/9`), {
      title: TITLE,
      url,
      refused: null,
    });
  }),
);

it.effect.each(CASES)("does not show one its host moved to another repository: $name", (item) =>
  Effect.gen(function* () {
    const { title, refused } = yield* read(item, `/repos/private/vault/${item.what}/3`);
    assert.isNull(title);
    assert.include(refused, "is not in ");
    assert.notInclude(refused, "vault");
  }),
);

it.effect.each(CASES)("does not show one whose new address says no repository: $name", (item) =>
  Effect.gen(function* () {
    const { title, refused } = yield* read(item, `/repositories/12/${item.what}/3`);
    assert.isNull(title);
    assert.include(refused, "Could not read");
  }),
);
