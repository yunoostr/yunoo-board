import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EnvironmentHttpApi,
  EnvironmentId,
  PEER_LINK_IDENTITY_ROUTE,
  type AuthMcpClientAccess,
  type ExecutionEnvironmentDescriptor,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { systemError } from "effect/PlatformError";
import * as NetAddress from "effect/net/NetAddress";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as AuthHttp from "../auth/http.ts";
import * as LinkRequesters from "../auth/LinkRequesters.ts";
import * as McpOAuth from "../auth/McpOAuth.ts";
import * as McpOAuthHttp from "../auth/mcpOAuthHttp.ts";
import type * as SqlClient from "effect/sql/SqlClient";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerHttp from "../http.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as PeerHttp from "./http.ts";
import * as PeerClientPairing from "./PeerClientPairing.ts";
import * as PeerLinks from "./PeerLinks.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as PeerMcpClient from "./PeerMcpClient.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";

class PeerTestApi extends HttpApi.make("environment")
  .add(EnvironmentHttpApi.groups.metadata)
  .add(EnvironmentHttpApi.groups.mcpOAuth)
  .add(EnvironmentHttpApi.groups.peerLink) {}

export const descriptorOf = (
  environmentId: string,
  label: string,
  capabilities: Partial<ExecutionEnvironmentDescriptor["capabilities"]> = {},
): ExecutionEnvironmentDescriptor => ({
  environmentId: EnvironmentId.make(environmentId),
  label,
  platform: { os: "linux", arch: "x64" },
  serverVersion: "0.0.0-test",
  capabilities: {
    repositoryIdentity: true,
    mcpModeLimitHeader: true,
    linkFence: true,
    ...capabilities,
  },
});

/** An environment's own sessions and pairing links, on a database and secret store of its own. */
export const layerEnvironmentAuth = (prefix: string) =>
  EnvironmentAuth.layer.pipe(
    Layer.provide(ManagedPolicy.layerTest()),
    Layer.provideMerge(ServerSettings.layerTest({ linkedEnvironmentsEnabled: true })),
    Layer.provide(Sqlite.layerMemory),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(ServerEnvironment.layerIdentity),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    Layer.fresh,
  );

/** What `tailscale status --json` and `tailscale serve status --json` print. */
interface TailscaleAnswers {
  readonly status: string;
  readonly serve: string;
}

/** How a `tailscale` command goes wrong: it cannot start, or ends with this instead of its answer. */
type TailscaleFailure =
  | { readonly start: "NotFound" | "PermissionDenied" }
  | { readonly code: number; readonly stderr?: string; readonly stdout?: string };

/** Stands for the `tailscale` command, so that no test runs the real one. Without answers it fails. */
export const makeTailscale = (answers?: TailscaleAnswers) => {
  const state = {
    answers,
    /** What `status` or `serve status` does instead of answering, for as long as it is set. */
    failing: {} as { status?: TailscaleFailure | undefined; serve?: TailscaleFailure | undefined },
    /** Holds every command until it is done. */
    held: Effect.void as Effect.Effect<void>,
    commands: [] as Array<string>,
  };
  const spawner = ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      const args = command._tag === "StandardCommand" ? command.args.join(" ") : "";
      state.commands.push(args);
      yield* state.held;
      const asked = args.startsWith("serve") ? "serve" : "status";
      const failure = state.failing[asked];
      if (failure !== undefined && "start" in failure) {
        return yield* systemError({
          _tag: failure.start,
          module: "ChildProcess",
          method: "spawn",
          pathOrDescriptor: "tailscale",
        });
      }
      const answer = state.answers?.[asked];
      const ended = failure ?? { code: answer === undefined ? 1 : 0, stdout: answer };
      const code = ChildProcessSpawner.ExitCode(ended.code);
      const print = (text = "") => Stream.make(new TextEncoder().encode(text));
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.succeed(code),
        exitStatus: Effect.succeed({ _tag: "Exited", code }),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout: print(ended.stdout),
        stderr: print(failure?.stderr),
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      });
    }),
  );
  return { state, spawner };
};
type FakeTailscale = ReturnType<typeof makeTailscale>;

/**
 * The environment a link points at, as it runs: its descriptor, MCP OAuth,
 * and `/mcp` with `tools` behind the real client authenticator, on a real
 * socket. The descriptor can be swapped, as when its address comes to answer
 * as another environment, and every bearer it receives is recorded.
 */
export const servePeer = <E, R, E2 = never, R2 = never>(
  initial: ExecutionEnvironmentDescriptor,
  tools: Layer.Layer<never, E, R>,
  /** More of its HTTP routes, whose handlers get the same auth and settings. */
  routes: Layer.Layer<never, E2, R2> = Layer.empty,
  /** Its `tailscale`, and whether it takes itself to listen on every address of its machine. */
  machine: { readonly tailscale?: FakeTailscale; readonly everywhere?: boolean } = {},
) =>
  Effect.gen(function* () {
    const descriptor = yield* Ref.make(initial);
    const bearers = yield* Ref.make<ReadonlyArray<string>>([]);
    const probes = yield* Ref.make(0);
    const asleep = yield* Ref.make(false);
    const identityDown = yield* Ref.make(false);
    const revokeDown = yield* Ref.make(false);
    const refusingCalls = yield* Ref.make(false);
    const beforeCall = yield* Ref.make<Effect.Effect<void>>(Effect.void);
    const unanswered = yield* Queue.unbounded<void>();
    const wake = yield* Deferred.make<void>();
    const layerEnvironment = Layer.succeed(ServerEnvironment.ServerEnvironment, {
      getEnvironmentId: Ref.get(descriptor).pipe(Effect.map((current) => current.environmentId)),
      getDescriptor: Ref.get(descriptor),
    });
    const authContext = yield* Layer.build(layerEnvironmentAuth("yunoo-peer-link-peer-"));
    const layerRecordBearers = HttpRouter.middleware(
      (httpEffect) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          if (request.url.startsWith("/.well-known/yunoo/environment")) {
            yield* Ref.update(probes, (count) => count + 1);
            if (yield* Ref.get(asleep)) {
              yield* Queue.offer(unanswered, undefined);
              yield* Deferred.await(wake);
              return yield* Effect.die("the peer was closed while asleep");
            }
          }
          if (request.url === PEER_LINK_IDENTITY_ROUTE && (yield* Ref.get(identityDown))) {
            return HttpServerResponse.empty({ status: 500 });
          }
          if (request.url === "/oauth/mcp/revoke" && (yield* Ref.get(revokeDown))) {
            return HttpServerResponse.empty({ status: 404 });
          }
          if (request.url === "/mcp") {
            yield* Effect.flatten(Ref.get(beforeCall));
            if (yield* Ref.get(refusingCalls)) return HttpServerResponse.empty({ status: 503 });
          }
          const authorization = request.headers.authorization;
          if (authorization !== undefined) {
            yield* Ref.update(bearers, (seen) => [...seen, authorization]);
          }
          return yield* httpEffect;
        }),
      { global: true },
    );
    const server = yield* HttpServer.HttpServer;
    const { address } = server;
    if (address._tag === "UnixPathAddress") return yield* Effect.die("expected a TCP address");
    const layerMachine = Layer.mergeAll(
      Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        (machine.tailscale ?? makeTailscale()).spawner,
      ),
      Layer.succeed(HttpServer.HttpServer, {
        ...server,
        address: machine.everywhere
          ? NetAddress.inetAddressFromStringUnsafe(`0.0.0.0:${address.port}`)
          : address,
      }),
    );
    const layerRoutes = Layer.mergeAll(
      HttpApiBuilder.layer(PeerTestApi).pipe(
        Layer.provide(McpOAuthHttp.layer.pipe(Layer.provide(McpOAuth.layer))),
        Layer.provide(
          PeerHttp.layer.pipe(Layer.provide([PeerClientPairing.layerIssuer, layerMachine])),
        ),
        Layer.provide(ServerHttp.layerServerEnvironmentHttpApi),
        Layer.provide(AuthHttp.layerAuthenticatedAuth),
      ),
      McpHttpServer.layerMcpTransport(tools).pipe(
        Layer.provide(
          Layer.mock(McpSessionRegistry.McpSessionRegistry)({
            resolve: () => Effect.undefined,
          }),
        ),
        Layer.provide(McpOAuth.layerMcpClientAuthenticator),
      ),
      routes,
    ).pipe(
      Layer.provide(layerRecordBearers),
      Layer.provide(layerEnvironment),
      Layer.provide(Layer.succeedContext(authContext)),
    );
    // Fresh, so the peer never shares a toolkit or MCP server with the
    // environment that links to it in the same test.
    yield* HttpRouter.serve(layerRoutes, { disableListenLog: true, disableLogger: true }).pipe(
      Layer.provide(Layer.succeedContext(authContext)),
      Layer.fresh,
      Layer.build,
    );
    // An unanswered request would hold the server open past the test.
    yield* Effect.addFinalizer(() => Deferred.succeed(wake, undefined));
    const url = `http://127.0.0.1:${address.port}`;
    const auth = Context.get(authContext, EnvironmentAuth.EnvironmentAuth);
    return {
      url,
      auth,
      /** Its settings, as for turning its Linked environments beta off. */
      settings: Context.get(authContext, ServerSettings.ServerSettingsService),
      requesters: Context.get(authContext, LinkRequesters.LinkRequesters),
      config: Context.get(authContext, ServerConfig.ServerConfig),
      descriptor,
      bearers,
      /** How often its descriptor was asked for, as a probe of whether it answers. */
      probes,
      /** While set, its descriptor never answers, as a machine that is asleep. */
      asleep,
      /** While set, it answers for everything but a linked environment's key. */
      identityDown,
      /** While set, it knows no way to end a session on request, as an older or cut-off machine. */
      revokeDown,
      /** While set, `/mcp` answers as a proxy whose machine is down. */
      refusingCalls,
      /** Runs as each request reaches `/mcp`, before its credentials are read. */
      beforeCall,
      /** One entry per descriptor request it left unanswered while asleep. */
      unanswered,
      /** The sessions linking created there, which its Connections lists. */
      linkedSessions: auth
        .listSessions()
        .pipe(
          Effect.map((sessions) =>
            sessions.filter((session) => session.client.label?.startsWith("yunoo · ")),
          ),
        ),
    };
  });

export type ServedPeer = Effect.Success<ReturnType<typeof servePeer>>;

/**
 * The environment that links: its own database and secret store, reaching
 * peers over plain HTTP. Provide it to anything built on its links.
 */
export const layerLinkingEnvironment = <E = never>(
  descriptor: ExecutionEnvironmentDescriptor,
  secrets: typeof ServerSecretStore.layer = ServerSecretStore.layer,
  database: Layer.Layer<
    SqlClient.SqlClient,
    E | Layer.Error<typeof Sqlite.layerMemory>
  > = Sqlite.layerMemory,
  settings = ServerSettings.layerTest({ linkedEnvironmentsEnabled: true }),
) =>
  PeerMcpClient.layer.pipe(
    Layer.provideMerge(PeerLinks.layer),
    Layer.provideMerge(settings),
    Layer.provideMerge(database),
    Layer.provideMerge(secrets),
    Layer.provide(FetchHttpClient.layer),
    // Peers here are served on 127.0.0.1, so only `localhost` stands for this machine.
    Layer.provide(Layer.succeed(PeerLinks.LoopbackHost, (host) => host === "localhost")),
    // Services that act for this environment, such as delegation, name it too.
    Layer.provideMerge(
      Layer.succeed(ServerEnvironment.ServerEnvironment, {
        getEnvironmentId: Effect.succeed(descriptor.environmentId),
        getDescriptor: Effect.succeed(descriptor),
      }),
    ),
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-peer-link-here-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    Layer.fresh,
  );

/** Links `links` to `peer` with a fresh pairing code from it. */
export const linkTo = (
  links: PeerLinks.PeerLinks["Service"],
  peer: ServedPeer,
  access: AuthMcpClientAccess = "auto",
) =>
  peer.auth
    .issuePairingCredential()
    .pipe(
      Effect.flatMap((pairing) =>
        links.link({ url: peer.url, pairingCode: pairing.credential, access }),
      ),
    );
