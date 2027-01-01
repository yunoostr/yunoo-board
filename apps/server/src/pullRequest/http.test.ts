import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthSessionId,
  type AuthEnvironmentScope,
  EnvironmentAuthenticatedAuth,
  EnvironmentAuthenticatedPrincipal,
  EnvironmentHttpApi,
  PullRequestDiffResult,
} from "@yunoo/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as PullRequestHttp from "./http.ts";
import * as PullRequestService from "./PullRequestService.ts";

class PullRequestTestApi extends HttpApi.make("environment").add(
  EnvironmentHttpApi.groups.pullRequests,
) {}

const decodeDiff = Schema.decodeUnknownSync(Schema.toCodecJson(PullRequestDiffResult));

it.effect("returns 200 JSON without 304 on POST pull request diffs and enforces read scope", () =>
  Effect.scoped(
    Effect.gen(function* () {
      let allowed = true;
      let operates = false;
      const currentDiff: PullRequestDiffResult = {
        patch: "diff --git a/a.ts b/a.ts\n+export const x = 1;\n",
        truncated: false,
        nextCursor: null,
      };
      const routes = HttpApiBuilder.layer(PullRequestTestApi).pipe(
        Layer.provide(PullRequestHttp.layer),
        Layer.provide(
          Layer.mock(PullRequestService.PullRequestService)({
            diff: () => Effect.succeed(currentDiff),
            isProjectRepository: (_host, repository) => Effect.succeed(repository === "owner/repo"),
          }),
        ),
        Layer.provide(
          Layer.succeed(EnvironmentAuthenticatedAuth, (effect) =>
            Effect.suspend(() =>
              effect.pipe(
                Effect.provideService(EnvironmentAuthenticatedPrincipal, {
                  sessionId: AuthSessionId.make("test-session"),
                  subject: "test",
                  method: "bearer-access-token",
                  scopes: new Set<AuthEnvironmentScope>([
                    ...(allowed ? (["orchestration:read"] as const) : []),
                    ...(operates ? (["orchestration:operate"] as const) : []),
                  ]),
                }),
              ),
            ),
          ),
        ),
        Layer.provide(HttpPlatform.layer),
        Layer.provide(Etag.layerWeak),
        Layer.provide(NodeServices.layer),
      );
      const { handler, dispose } = HttpRouter.toWebHandler(routes, { disableLogger: true });
      yield* Effect.addFinalizer(() => Effect.promise(dispose));

      const postDiff = (headers?: Record<string, string>, repository = "owner/repo") =>
        Effect.promise(() =>
          handler(
            new Request("http://localhost/api/pull-requests/diff", {
              method: "POST",
              headers: { "content-type": "application/json", ...headers },
              body: JSON.stringify({
                projectId: "project-1",
                host: "github.com",
                repository,
                number: 42,
              }),
            }),
          ),
        );

      const initial = yield* postDiff();
      expect(initial.status).toBe(200);
      expect(initial.headers.get("content-type")).toBe("application/json");
      expect(decodeDiff(yield* Effect.promise(() => initial.json()))).toEqual(currentDiff);

      // RFC 9110 §13.1.2 forbids 304 Not Modified responses to POST requests.
      for (const ifNoneMatch of ['"stale"', "*"]) {
        const response = yield* postDiff({ "if-none-match": ifNoneMatch });
        expect(response.status).toBe(200);
        expect(decodeDiff(yield* Effect.promise(() => response.json()))).toEqual(currentDiff);
      }

      // A session that only reads stays within the projects' repositories.
      const outside = yield* postDiff({}, "owner/other");
      expect(outside.status).toBe(503);
      expect(yield* Effect.promise(() => outside.text())).toContain("repository-without-project");
      operates = true;
      expect((yield* postDiff({}, "owner/other")).status).toBe(200);
      operates = false;

      allowed = false;
      const forbidden = yield* postDiff();
      expect(forbidden.status).toBe(403);
    }),
  ),
);
