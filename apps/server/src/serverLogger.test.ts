import * as NodePath from "@effect/platform-node/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as NodeOS from "node:os";
import * as NodeUtil from "node:util";

import { ExternalLauncherBrowserSpawnError } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Tracer from "effect/Tracer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestConsole from "effect/testing/TestConsole";

import { DEFAULT_SIGNAL_EXPORT } from "@yunoo/shared/observability";
import * as OtelEnvironment from "@yunoo/shared/otelEnvironment";

import * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import * as ServerConfig from "./config.ts";
import * as ExternalLauncher from "./process/externalLauncher.ts";
import * as LogMask from "./observability/LogMask.ts";
import * as ServerLogger from "./serverLogger.ts";
import {
  announceStartupPairingUrl,
  logBrowserAutoOpenUnavailable,
  maybeOpenBrowser,
  openStartupBrowser,
} from "./serverRuntimeStartup.ts";

interface ExportedRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

const layerCollector = (requests: Array<ExportedRequest>) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        requests.push({
          url: request.url,
          headers: request.headers,
          body:
            request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "",
        });
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 200 }));
      }),
    ),
  );

const layerConfig = (overrides: Partial<ServerConfig.ServerConfig["Service"]>) =>
  Layer.effect(
    ServerConfig.ServerConfig,
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const baseDir = path.join(NodeOS.tmpdir(), "yunoo-server-logger-test");
      const derivedPaths = yield* ServerConfig.deriveServerPaths(baseDir, undefined);
      return ServerConfig.make({
        logLevel: "Info",
        traceMinLevel: "Info",
        traceTimingEnabled: false,
        traceBatchWindowMs: 200,
        traceMaxBytes: 1024,
        traceMaxFiles: 1,
        otlpTracesUrl: undefined,
        otlpMetricsUrl: undefined,
        otlpLogsUrl: undefined,
        otlpTracesExport: DEFAULT_SIGNAL_EXPORT,
        otlpMetricsExport: DEFAULT_SIGNAL_EXPORT,
        otlpLogsExport: DEFAULT_SIGNAL_EXPORT,
        otelEnvironment: OtelEnvironment.none,
        cwd: baseDir,
        baseDir,
        ...derivedPaths,
        mode: "web",
        autoBootstrapProjectFromCwd: false,
        logWebSocketEvents: false,
        tailscaleServeEnabled: false,
        tailscaleServePort: 443,
        port: 0,
        host: undefined,
        desktopBootstrapToken: undefined,
        desktopTelemetryFd: undefined,
        desktopTelemetryControlFd: undefined,
        resourceMonitorPath: undefined,
        staticDir: undefined,
        devUrl: undefined,
        devAllowedOrigins: [],
        noBrowser: false,
        startupPresentation: "browser",
        ...overrides,
      });
    }),
  ).pipe(Layer.provide(NodePath.layer));

/**
 * Runs `program` (one log line by default) inside a span so the tracer logger
 * has somewhere to attach an event, then reports both what the collector
 * received and what landed on the span.
 */
const logInSpanThrough = (
  overrides: Partial<ServerConfig.ServerConfig["Service"]>,
  program: Effect.Effect<void> = Effect.log("server logger under test"),
  secret?: string,
) =>
  Effect.gen(function* () {
    const requests: Array<ExportedRequest> = [];
    const spans: Array<Tracer.NativeSpan> = [];
    const layerTracer = Layer.succeed(
      Tracer.Tracer,
      Tracer.make({
        span: (spanOptions) => {
          const span = new Tracer.NativeSpan(spanOptions);
          spans.push(span);
          return span;
        },
      }),
    );
    yield* program.pipe(
      Effect.withSpan("server-logger-test"),
      Effect.provide(
        Layer.mergeAll(
          ServerLogger.layer.pipe(
            Layer.provide(layerConfig(overrides)),
            Layer.provide(layerCollector(requests)),
            Layer.provide(
              Layer.effect(
                LogMask.LogMask,
                Effect.tap(LogMask.LogMask, (mask) =>
                  Effect.sync(() =>
                    mask.set(
                      (text) =>
                        secret === undefined ? text : text.replaceAll(secret, "[withheld]"),
                      true,
                    ),
                  ),
                ),
              ).pipe(Layer.provide(LogMask.layer)),
            ),
          ),
          layerTracer,
        ),
      ),
    );
    return { requests, spans };
  });

describe("ServerLoggerLive", () => {
  it.effect("exports logged request failures without their connection tickets", () =>
    Effect.gen(function* () {
      const { requests } = yield* logInSpanThrough(
        { otlpLogsUrl: "https://collector.example.com/v1/logs" },
        Effect.logError(
          Cause.die(
            new Error("RequestParseError (GET /ws?wsTicket=ticket-secret&dpop=proof-secret)"),
          ),
        ),
      );

      const body = requests.map((request) => request.body).join("\n");
      assert.include(body, "wsTicket=<redacted>&dpop=<redacted>");
      assert.notInclude(body, "ticket-secret");
      assert.notInclude(body, "proof-secret");
    }),
  );

  it.effect("withholds a secret in all a line says, printed or exported, and keeps the line", () =>
    Effect.gen(function* () {
      const secret = "planted-9f27c1d4";
      const refused = Object.assign(new Error(`error ${secret}`), {
        answer: { deep: [{ said: `body ${secret}` }] },
      });
      const program = Effect.logError(
        `message ${secret}`,
        { "a field": [`value ${secret}`], [secret]: 1 },
        refused,
        new Map([["entry", `mapped ${secret}`]]),
        Cause.fail(new Error(`cause ${secret}`)),
        { untouched: "a sentence that stays" },
        // Says what no field of it holds, only once it is sent.
        Object.defineProperty({}, "toJSON", { value: () => ({ sent: `made ${secret}` }) }),
      ).pipe(Effect.annotateLogs({ "a note": `annotation ${secret}` }));
      const { requests } = yield* logInSpanThrough(
        { otlpLogsUrl: "https://collector.example.com/v1/logs" },
        program,
        secret,
      );
      const exported = requests.map((request) => request.body).join("\n");
      const printed = NodeUtil.inspect(yield* TestConsole.logLines, { depth: null });
      for (const text of [exported, printed]) {
        assert.notInclude(text, secret);
        for (const kept of [
          "message [withheld]",
          "value [withheld]",
          "error [withheld]",
          "body [withheld]",
          "mapped [withheld]",
          "cause [withheld]",
          "annotation [withheld]",
          "made [withheld]",
          "a sentence that stays",
        ]) {
          assert.include(text, kept);
        }
      }
    }).pipe(Effect.provide(TestConsole.layer)),
  );

  it.effect("writes a line whose object has a field that cannot be read", () =>
    Effect.gen(function* () {
      const broken = {
        kept: "a field that stays",
        get lost(): string {
          throw new Error("no longer there");
        },
      };
      const { requests } = yield* logInSpanThrough(
        { otlpLogsUrl: "https://collector.example.com/v1/logs" },
        Effect.logInfo("a line that stays", broken).pipe(Effect.annotateLogs({ broken })),
      );
      const exported = requests.map((request) => request.body).join("\n");
      const printed = NodeUtil.inspect(yield* TestConsole.logLines, { depth: null });
      for (const text of [exported, printed]) {
        assert.include(text, "a line that stays");
        assert.include(text, "a field that stays");
        assert.include(text, "[unreadable]");
      }
    }).pipe(Effect.provide(TestConsole.layer)),
  );

  it.effect("prints an error that cannot be sent as it is, without its secrets", () =>
    Effect.gen(function* () {
      const secret = "planted-9f27c1d4";
      const refusing = (said: string, fields: object) =>
        Object.assign(new Error(`${said} ${secret}`), fields, {
          toJSON() {
            return { ...this };
          },
        });
      const looped = refusing("looped", {});
      Object.assign(looped, { itself: looped });
      const { requests } = yield* logInSpanThrough(
        { otlpLogsUrl: "https://collector.example.com/v1/logs" },
        Effect.logError("a line that stays", looped, refusing("counted", { count: 12n })),
        secret,
      );
      const exported = requests.map((request) => request.body).join("\n");
      const printed = NodeUtil.inspect(yield* TestConsole.logLines, { depth: null });
      for (const text of [exported, printed]) {
        assert.include(text, "looped [withheld]");
        assert.include(text, "counted [withheld]");
        assert.notInclude(text, secret);
        assert.notInclude(text, "[unreadable]");
      }
    }).pipe(Effect.provide(TestConsole.layer)),
  );

  it.effect("writes a line with an object that refuses to be read at all", () =>
    Effect.gen(function* () {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();
      const { requests } = yield* logInSpanThrough(
        { otlpLogsUrl: "https://collector.example.com/v1/logs" },
        Effect.logInfo("a line that stays", { kept: "a field that stays", lost: proxy }),
      );
      const exported = requests.map((request) => request.body).join("\n");
      const printed = NodeUtil.inspect(yield* TestConsole.logLines, { depth: null });
      for (const text of [exported, printed]) {
        assert.include(text, "a line that stays");
        assert.include(text, "a field that stays");
        assert.include(text, "[unreadable]");
      }
    }).pipe(Effect.provide(TestConsole.layer)),
  );

  describe("startup pairing URL", () => {
    const pairingToken = "PAIRTOKEN7Q4K9";
    const pairingUrl = `http://localhost:3773/pair#token=${pairingToken}`;
    const announce = announceStartupPairingUrl(pairingUrl).pipe(
      Effect.andThen(logBrowserAutoOpenUnavailable),
    );

    it.effect("prints the full URL but keeps its token out of exported log records", () =>
      Effect.gen(function* () {
        const { requests } = yield* logInSpanThrough(
          { otlpLogsUrl: "https://collector.example.com/v1/logs" },
          announce,
        );

        const body = requests.map((request) => request.body).join("\n");
        assert.include(body, "Authentication required");
        assert.notInclude(body, pairingToken);
        const printed = (yield* TestConsole.logLines).map((line) =>
          Array.isArray(line) ? line.join(" ") : String(line),
        );
        assert.isTrue(printed.some((line) => line.includes(`pairingUrl: ${pairingUrl}`)));
      }).pipe(Effect.provide(TestConsole.layer)),
    );

    it.effect("prints the pairing URL and opens the browser on the server's own URL", () =>
      Effect.gen(function* () {
        const launched: Array<string> = [];
        yield* openStartupBrowser.pipe(
          Effect.provide(
            Layer.mergeAll(
              layerConfig({ host: "localhost", port: 3773 }),
              Layer.mock(EnvironmentAuth.EnvironmentAuth)({
                issueStartupPairingUrl: (baseUrl) =>
                  Effect.succeed(`${baseUrl}/pair#token=${pairingToken}`),
              }),
              Layer.mock(ExternalLauncher.ExternalLauncher)({
                launchBrowser: (target) => Effect.sync(() => void launched.push(target)),
              }),
            ),
          ),
        );

        // Another OS account can read a launcher's command line, so the token stays off it.
        assert.deepStrictEqual(launched, ["http://localhost:3773"]);
        const printed = (yield* TestConsole.logLines).map((line) =>
          Array.isArray(line) ? line.join(" ") : String(line),
        );
        assert.isTrue(printed.some((line) => line.includes(`pairingUrl: ${pairingUrl}`)));
      }).pipe(Effect.provide(TestConsole.layer)),
    );

    it.effect("keeps the token out of traces when the browser fails to open", () =>
      Effect.gen(function* () {
        const failingLaunch = maybeOpenBrowser(pairingUrl).pipe(
          Effect.provide(
            Layer.mergeAll(
              layerConfig({ noBrowser: false }),
              Layer.mock(ExternalLauncher.ExternalLauncher)({
                launchBrowser: (target) =>
                  Effect.fail(
                    new ExternalLauncherBrowserSpawnError({
                      target,
                      command: "xdg-open",
                      args: [target],
                      cause: new Error("spawn xdg-open ENOENT"),
                    }),
                  ).pipe(Effect.withSpan("externalLauncher.launchBrowser")),
              }),
            ),
          ),
        );
        const { spans } = yield* logInSpanThrough({}, failingLaunch);

        const recorded = JSON.stringify(
          spans.map((span) => ({
            name: span.name,
            events: span.events.map(([name, , attributes]) => [name, attributes]),
            exit:
              span.status._tag === "Ended" && Exit.isFailure(span.status.exit)
                ? Cause.pretty(span.status.exit.cause)
                : null,
          })),
        );
        assert.include(recorded, "browser auto-open unavailable");
        assert.notInclude(recorded, pairingToken);
      }),
    );
  });
});
