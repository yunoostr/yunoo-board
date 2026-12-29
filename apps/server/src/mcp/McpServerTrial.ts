/**
 * One try of an MCP server before it is saved: it opens a session, counts the tools and closes it.
 * A command runs in a process group of its own, stopped whatever ends the try: an answer, a
 * failure, the time limit, or the person closing the window.
 */
import {
  isManagedSettingPath,
  McpServerName,
  mcpServerVariableRecord,
  type McpServerTransport,
  type McpServerTryInput,
  type McpServerTryResult,
  type ResolvedMcpServer,
  ServerSettingsError,
} from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import { resolveSpawnCommand } from "@yunoo/shared/shell";
import { holdsHidden, restoreShownTransport } from "@yunoo/shared/shownMcpServer";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import { McpClient, type McpClientError, McpProtocol } from "effect/ai";
import { FetchHttpClient, HttpClient } from "effect/http";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { readLoginShellVariables } from "../os-jank.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as McpClientOAuth from "./McpClientOAuth.ts";
import {
  environmentReferenceNames,
  expandEnvironmentReferences,
} from "./mcpEnvironmentReferences.ts";

/** A first run may download the server's package. */
const TRY_TIMEOUT = "45 seconds";
const STOP_GRACE = "2 seconds";
/** A second window may try too; more would only pile processes up. */
const TRIES_AT_ONCE = 2;
/** The name a server that isn't saved yet is tried under; no sign-in is ever kept under it. */
const UNSAVED = McpServerName.make("not-saved-yet");

type Failure = Extract<McpServerTryResult, { outcome: "failed" }>["reason"];

const failed = (reason: Failure): McpServerTryResult => ({ outcome: "failed", reason });

export class McpServerTrial extends Context.Service<
  McpServerTrial,
  {
    readonly run: (
      input: McpServerTryInput,
    ) => Effect.Effect<McpServerTryResult, ServerSettingsError>;
  }
>()("yunoo/mcp/McpServerTrial") {}

const countTools = Effect.gen(function* () {
  const client = yield* McpClient.make({ name: "yunoo", version: "1.0.0", timeout: TRY_TIMEOUT });
  return client.capabilities.tools === undefined ? 0 : (yield* client.listTools()).length;
});

const answered = (tools: number): McpServerTryResult => ({ outcome: "answered", tools });

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const oauth = yield* McpClientOAuth.McpClientOAuth;
  const http = yield* HttpClient.HttpClient;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const tries = yield* Semaphore.make(TRIES_AT_ONCE);

  /** Each `${NAME}` filled in as an agent's session fills it, or the names that aren't set. */
  const expand = Effect.fn("McpServerTrial.expand")(function* (server: ResolvedMcpServer) {
    const environment = yield* HostProcess.Environment;
    const unset = environmentReferenceNames([server]).filter(
      (name) => environment[name] === undefined,
    );
    const shell: Partial<Record<string, string>> =
      unset.length === 0
        ? {}
        : yield* readLoginShellVariables(unset).pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          );
    const lookup = (name: string) => environment[name] ?? shell[name];
    const [expanded] = expandEnvironmentReferences([server], lookup).servers;
    return expanded ?? { missing: unset.filter((name) => shell[name] === undefined) };
  });

  const tryHttp = Effect.fn("McpServerTrial.http")(function* (
    server: ResolvedMcpServer,
    transport: Extract<McpServerTransport, { type: "http" }>,
  ) {
    if (!URL.canParse(transport.url) || !/^https?:$/.test(new URL(transport.url).protocol)) {
      return failed("unreachable");
    }
    const written = mcpServerVariableRecord(transport.headers);
    // A refresh it starts must finish and save, or a rotated token could be lost.
    const token = (yield* oauth.holdsToken(server))
      ? yield* oauth.accessToken(server).pipe(Effect.uninterruptible)
      : undefined;
    const headers =
      token === undefined
        ? written
        : {
            ...Object.fromEntries(
              Object.entries(written).filter(([name]) => name.toLowerCase() !== "authorization"),
            ),
            authorization: `Bearer ${token}`,
          };
    const hasKey = Object.keys(headers).length > 0;
    return yield* countTools.pipe(
      Effect.provideServiceEffect(
        McpClient.Transport,
        McpClient.http({ url: transport.url, protocol: McpProtocol.v2025_11_25, headers }),
      ),
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
      Effect.map(answered),
      Effect.catch(({ reason }: McpClientError.McpClientError) => {
        if (reason._tag === "TimeoutError") return Effect.succeed(failed("timed-out"));
        if (reason._tag === "TransportError") return Effect.succeed(failed("unreachable"));
        if (reason._tag !== "HttpError") return Effect.succeed(failed("not-a-server"));
        if (reason.status >= 500) return Effect.succeed(failed("unreachable"));
        if (reason.status !== 401 && reason.status !== 403) {
          return Effect.succeed(failed("not-a-server"));
        }
        // A key that was typed is what the server refused, even when it also offers a sign-in.
        if (hasKey) return Effect.succeed(failed("key-refused"));
        return oauth
          .status(server)
          .pipe(
            Effect.map((status) =>
              status === "signedOut" || status === "signedIn"
                ? ({ outcome: "sign-in" } as const)
                : failed("key-missing"),
            ),
          );
      }),
      Effect.scoped,
    );
  });

  const tryCommand = Effect.fn("McpServerTrial.command")(function* (
    transport: Extract<McpServerTransport, { type: "stdio" }>,
  ) {
    const host = yield* HostProcess.Environment;
    const env = {
      // This server's own variables, its keys among them, are none of the command's business.
      ...Object.fromEntries(Object.entries(host).filter(([name]) => !name.startsWith("YUNOO_"))),
      ...mcpServerVariableRecord(transport.env),
    };
    const resolved = yield* resolveSpawnCommand(transport.command, transport.args, { env });
    let running: ChildProcessSpawner.ChildProcessHandle | undefined;
    let missing = false;
    const watched = ChildProcessSpawner.make((command) =>
      spawner.spawn(command).pipe(
        Effect.tap((handle) => Effect.sync(() => void (running = handle))),
        Effect.tapError((error) =>
          Effect.sync(() => {
            missing = error.reason._tag === "NotFound";
          }),
        ),
      ),
    );
    // The client ends a command by closing its input and waiting for it. This finalizer comes after
    // the client's, so it runs first: the whole group is told to stop at once.
    const stop = Effect.suspend(() =>
      running === undefined
        ? Effect.void
        : running.kill({ killSignal: "SIGTERM", forceKillAfter: STOP_GRACE }).pipe(Effect.ignore),
    );
    return yield* Effect.addFinalizer(() => stop).pipe(
      Effect.andThen(countTools),
      Effect.provideServiceEffect(
        McpClient.Transport,
        McpClient.stdio({
          command: ChildProcess.make(resolved.command, resolved.args, {
            env,
            extendEnv: false,
            cwd: yield* HostProcess.HomeDirectory,
            shell: resolved.shell,
            detached: true,
            forceKillAfter: STOP_GRACE,
          }),
          protocol: McpProtocol.v2025_11_25,
        }),
      ),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, watched),
      Effect.map(answered),
      Effect.catch(({ reason }: McpClientError.McpClientError) =>
        Effect.succeed(
          failed(
            reason._tag === "TimeoutError"
              ? "timed-out"
              : running === undefined
                ? missing
                  ? "command-not-found"
                  : "command-stopped"
                : reason._tag === "TransportError"
                  ? "command-stopped"
                  : "not-a-server",
          ),
        ),
      ),
      Effect.scoped,
    );
  });

  const run = Effect.fn("McpServerTrial.run")(
    function* (input: McpServerTryInput) {
      const name = input.server;
      const path = name === undefined ? "mcpServers" : `mcpServers.${name}`;
      // An administrator who set the servers decides what runs here, a try included.
      const locked =
        name === undefined
          ? settings.managedPolicy?.lockedSettings.includes(path) === true
          : isManagedSettingPath(settings.managedPolicy, path);
      if (locked) {
        return yield* new ServerSettingsError({
          settingsPath: "settings.json",
          operation: "write-managed-setting",
          managedSetting: path,
          managedBy: settings.managedPolicy?.organization,
        });
      }
      const { mcpServers } = yield* settings.getSettings;
      const saved =
        name !== undefined && Object.hasOwn(mcpServers, name) ? mcpServers[name] : undefined;
      const transport = restoreShownTransport(input.transport, saved?.transport, {
        // A variable given a new name keeps its value, as a save does: this server's own only.
        serverSaved: (server) => (server === name ? saved?.transport : undefined),
        secrets: true,
      });
      if (holdsHidden(transport)) return failed("hidden-value");
      const server = yield* expand({ name: name ?? UNSAVED, transport });
      if ("missing" in server) {
        return { ...failed("variable-missing"), variables: server.missing };
      }
      return yield* tries.withPermits(1)(
        server.transport.type === "http"
          ? tryHttp(server, server.transport)
          : tryCommand(server.transport),
      );
    },
    Effect.timeoutOption(TRY_TIMEOUT),
    Effect.map(Option.getOrElse(() => failed("timed-out"))),
  );

  return McpServerTrial.of({ run });
});

export const layer = Layer.effect(McpServerTrial, make);
