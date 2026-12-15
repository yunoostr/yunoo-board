import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthSessionId,
  type AuthEnvironmentScope,
  EnvironmentAuthenticatedAuth,
  EnvironmentAuthenticatedPrincipal,
  EnvironmentHttpApi,
} from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { FetchHttpClient } from "effect/http";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import packageJson from "../../package.json" with { type: "json" };
import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerUpdateHttp from "./serverUpdateHttp.ts";
import * as ServiceLauncherClient from "./serviceLauncherClient.ts";

class ServerUpdateTestApi extends HttpApi.make("environment").add(
  EnvironmentHttpApi.groups.serverUpdate,
) {}

const nextVersion = (() => {
  const [major, minor, patch] = packageJson.version.split(/[.+-]/).map(Number);
  return `${major}.${minor}.${(patch ?? 0) + 1}`;
})();

const serve = (input: {
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly mode?: "web" | "desktop";
  readonly managed: boolean;
  readonly runs: Array<ReadonlyArray<string>>;
  /** systemd-run's answer per call, success when missing. */
  readonly results?: ReadonlyArray<{ readonly code: number; readonly stderr: string }>;
  /** Holds the first systemd-run until it succeeds; `started` says it was called. */
  readonly firstRun?: {
    readonly started: Deferred.Deferred<void>;
    readonly gate: Deferred.Deferred<void>;
  };
}) =>
  Effect.gen(function* () {
    const routes = HttpApiBuilder.layer(ServerUpdateTestApi).pipe(
      Layer.provide(ServerUpdateHttp.layer),
      Layer.provide(
        Layer.mock(ServiceLauncherClient.ServiceLauncherClient)({
          managed: input.managed,
          protocol: undefined,
        }),
      ),
      Layer.provide(
        Layer.mock(ProcessRunner.ProcessRunner)({
          run: (run) =>
            Effect.gen(function* () {
              input.runs.push([run.command, ...run.args]);
              const result = input.results?.[input.runs.length - 1];
              if (input.firstRun !== undefined && input.runs.length === 1) {
                yield* Deferred.succeed(input.firstRun.started, undefined);
                yield* Deferred.await(input.firstRun.gate);
              }
              return {
                stdout: "",
                stderr: result?.stderr ?? "",
                code: ChildProcessSpawner.ExitCode(result?.code ?? 0),
                timedOut: false,
                stdoutTruncated: false,
                stderrTruncated: false,
                stdoutInvalidUtf8: false,
                stderrInvalidUtf8: false,
              };
            }),
        }),
      ),
      Layer.provide(
        Layer.effect(
          ServerConfig.ServerConfig,
          ServerConfig.ServerConfig.pipe(
            Effect.map((config) => ({ ...config, mode: input.mode ?? "web" })),
          ),
        ).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "server-update-" }))),
      ),
      Layer.provide(
        Layer.succeed(EnvironmentAuthenticatedAuth, (effect) =>
          effect.pipe(
            Effect.provideService(EnvironmentAuthenticatedPrincipal, {
              sessionId: AuthSessionId.make("test-session"),
              subject: "test",
              method: "bearer-access-token",
              scopes: new Set(input.scopes),
            }),
          ),
        ),
      ),
      Layer.provide(FetchHttpClient.layer),
      Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
      Layer.provide(HttpPlatform.layer),
      Layer.provide(Etag.layerWeak),
      Layer.provide(NodeServices.layer),
    );
    const { handler, dispose } = HttpRouter.toWebHandler(routes, { disableLogger: true });
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    return (method: "GET" | "POST", body?: object) =>
      Effect.promise(async () => {
        const response = await handler(
          new Request("http://localhost/api/server/update", {
            method,
            headers: { "content-type": "application/json" },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          }),
        );
        const text = await response.text();
        return { status: response.status, body: text === "" ? null : JSON.parse(text) };
      });
  });

it.effect("refuses a device without environment:maintain", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const runs: Array<ReadonlyArray<string>> = [];
      const request = yield* serve({ scopes: ["orchestration:operate"], managed: true, runs });
      expect(yield* request("POST", { version: nextVersion })).toEqual({
        status: 403,
        body: { error: "forbidden" },
      });
      expect(yield* request("GET")).toEqual({ status: 403, body: { error: "forbidden" } });
      expect(runs).toEqual([]);
    }),
  ),
);

it.effect("updates only a server that runs as a service", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const runs: Array<ReadonlyArray<string>> = [];
      const byHand = yield* serve({ scopes: ["environment:maintain"], managed: false, runs });
      expect(yield* byHand("POST", { version: nextVersion })).toEqual({
        status: 409,
        body: { error: "not-a-service" },
      });
      const desktop = yield* serve({
        scopes: ["environment:maintain"],
        mode: "desktop",
        managed: true,
        runs,
      });
      expect(yield* desktop("POST", { version: nextVersion })).toEqual({
        status: 409,
        body: { error: "desktop-managed" },
      });
      expect(runs).toEqual([]);
    }),
  ),
);

it.effect("starts yunoo update outside the service once, and answers the versions", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const runs: Array<ReadonlyArray<string>> = [];
      const request = yield* serve({ scopes: ["environment:maintain"], managed: true, runs });
      expect(yield* request("POST", { version: packageJson.version })).toEqual({
        status: 409,
        body: { error: "up-to-date" },
      });
      expect(yield* request("POST", { version: "--help" })).toMatchObject({ status: 400 });

      expect(yield* request("POST", { version: nextVersion })).toEqual({
        status: 202,
        body: { from: packageJson.version, to: nextVersion },
      });
      expect(yield* request("POST", { version: nextVersion })).toEqual({
        status: 409,
        body: { error: "in-progress" },
      });
      expect(runs).toHaveLength(1);
      expect(runs[0]!.slice(0, 2)).toEqual(["systemd-run", "--user"]);
      expect(runs[0]).toContain("--setenv=YUNOO_BOOT_SERVICE_UNIT=");
      expect(runs[0]!.slice(-5, -2)).toEqual(["update", nextVersion, "--yes"]);

      expect(yield* request("GET")).toEqual({
        status: 200,
        body: { version: packageJson.version, lastUpdate: null },
      });
    }),
  ),
);

it.effect("answers a typed error when systemd-run fails, and lets the next request retry", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const runs: Array<ReadonlyArray<string>> = [];
      const request = yield* serve({
        scopes: ["environment:maintain"],
        managed: true,
        runs,
        results: [{ code: 1, stderr: "Failed to connect to bus: No medium found\nmore detail\n" }],
      });
      expect(yield* request("POST", { version: nextVersion })).toEqual({
        status: 500,
        body: {
          error: "launch-failed",
          message: "systemd-run exited with 1: Failed to connect to bus: No medium found",
        },
      });
      expect(yield* request("POST", { version: nextVersion })).toEqual({
        status: 202,
        body: { from: packageJson.version, to: nextVersion },
      });
      expect(runs).toHaveLength(2);
    }),
  ),
);

it.effect("starts one update when two requests arrive together", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const runs: Array<ReadonlyArray<string>> = [];
      const firstRun = {
        started: yield* Deferred.make<void>(),
        gate: yield* Deferred.make<void>(),
      };
      const request = yield* serve({
        scopes: ["environment:maintain"],
        managed: true,
        runs,
        firstRun,
      });
      const first = yield* Effect.forkChild(request("POST", { version: nextVersion }));
      yield* Deferred.await(firstRun.started);
      expect(yield* request("POST", { version: nextVersion })).toEqual({
        status: 409,
        body: { error: "in-progress" },
      });
      yield* Deferred.succeed(firstRun.gate, undefined);
      expect((yield* Fiber.join(first)).status).toBe(202);
      expect(runs).toHaveLength(1);
    }),
  ),
);
