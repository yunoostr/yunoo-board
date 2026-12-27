// @effect-diagnostics nodeBuiltinImport:off -- the limits of the public server are Node's own.
import * as NodeHttp from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as AutomationHooks from "../automations/AutomationHooks.ts";
import { guardHttpResponseWriteErrors } from "../httpResponseErrorGuard.ts";
import { answerAutomationCall, intakeRefused } from "../scheduledTasks/webhookRoute.ts";
import * as WebhookIntake from "../scheduledTasks/WebhookIntake.ts";

/** All the Internet may ask for, and what Tailscale forwards. */
export const PUBLIC_PATH = "/api/hooks";

// Read as it was sent, but for a host in front: no path is decoded or resolved to get here.
const HOOK_URL = /^\/api\/hooks\/([^/?#\\]+)\/([^/?#\\]+)(?:\?[^#]*)?$/;
const METHODS: ReadonlySet<string> = new Set(["GET", "POST", "PUT", "PATCH"]);

export interface PublicLimits {
  /** Connections open at once, whatever they do. The next ones are closed. */
  readonly connections: number;
  /** Calls of one address at once, so one that is slow leaves room for the others. */
  readonly callsPerAddress: number;
  readonly headersWithinMs: number;
  /** The whole request: longer than its body has, which is told why it is turned away. */
  readonly requestWithinMs: number;
}

export const PUBLIC_LIMITS: PublicLimits = {
  connections: 256,
  callsPerAddress: 16,
  headersWithinMs: 10_000,
  requestWithinMs: 40_000,
};

/** The address a request names, or none when it is not written as one. */
export const publicAddressOf = (method: string, url: string) => {
  const [, hookId, token] = HOOK_URL.exec(url) ?? [];
  if (hookId === undefined || token === undefined || !METHODS.has(method)) return undefined;
  try {
    return { hookId: decodeURIComponent(hookId), token: decodeURIComponent(token) };
  } catch {
    return undefined;
  }
};

/** The same for any path, and for an address that is unknown, closed or not open to the Internet. */
const nothingHere = HttpServerResponse.empty({ status: 404 });

/**
 * Serves the addresses open to the Internet, and nothing else, on a loopback port of its own. It
 * shares neither its connections nor what it counts with the server the owner's devices use.
 */
export const listenPublicly = Effect.fn("publicDoor.listen")(function* (limits: PublicLimits) {
  const hooks = yield* AutomationHooks.AutomationHooks;
  const intake = yield* WebhookIntake.make("internet");
  const underWay = new Map<string, number>();

  /** `response`, unless the automation is off: it then says the same as any other path. */
  const unlessOff = (hookId: string, response: HttpServerResponse.HttpServerResponse) =>
    hooks.takesFromInternet(hookId).pipe(
      Effect.map((takes) => (takes ? response : nothingHere)),
      Effect.catch((error) =>
        Effect.logWarning("Whether an address takes calls is not known", { error }).pipe(
          Effect.andThen(intakeRefused("error")),
        ),
      ),
    );
  /** What is turned away before anything looked whether the automation is on. */
  const refused = Effect.fn("publicDoor.refused")(function* (
    hookId: string,
    why: WebhookIntake.IntakeRefusal,
  ) {
    const response = yield* intakeRefused(why);
    return why === "error" ? response : yield* unlessOff(hookId, response);
  });

  const answer = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const address = publicAddressOf(request.method, request.url);
    if (address === undefined || request.headers["upgrade"] !== undefined) return nothingHere;
    // Before it is counted: an unknown address says the same however many ask for it.
    const known = yield* intake.knows(address).pipe(Effect.result, Effect.interruptible);
    if (Result.isFailure(known)) {
      return known.failure === "error" ? yield* intakeRefused("error") : nothingHere;
    }
    const before = underWay.get(address.hookId) ?? 0;
    if (before >= limits.callsPerAddress) return yield* refused(address.hookId, "rate_limited");
    underWay.set(address.hookId, before + 1);
    const answered = Effect.gen(function* () {
      const read = yield* intake.read(address, request).pipe(Effect.result, Effect.interruptible);
      if (Result.isFailure(read)) return yield* refused(address.hookId, read.failure);
      const answer = yield* answerAutomationCall(hooks, address, request, read.success, true);
      return answer.status === 429 ? yield* unlessOff(address.hookId, answer) : answer;
    });
    const response = yield* answered.pipe(
      Effect.ensuring(
        Effect.sync(() => {
          const left = (underWay.get(address.hookId) ?? 1) - 1;
          if (left === 0) underWay.delete(address.hookId);
          else underWay.set(address.hookId, left);
        }),
      ),
    );
    // Off (409) or unknown, it says the same as any other path.
    return response.status === 404 || response.status === 409 ? nothingHere : response;
  }).pipe(
    // Closed once answered: no connection stays idle, nor waits for the rest of a refused body.
    Effect.map(HttpServerResponse.setHeader("connection", "close")),
  );

  const server = yield* NodeHttpServer.make(
    () => {
      const node = guardHttpResponseWriteErrors(
        NodeHttp.createServer({
          headersTimeout: limits.headersWithinMs,
          requestTimeout: limits.requestWithinMs,
          connectionsCheckingInterval: Math.min(1_000, limits.headersWithinMs),
        }),
      );
      node.maxConnections = limits.connections;
      return node;
    },
    { host: "127.0.0.1", port: 0, gracefulShutdownTimeout: "1 second" },
  );
  // The address in a request's URL is a secret: no span of it is made.
  yield* server
    .serve(answer)
    .pipe(Effect.provideService(HttpMiddleware.TracerDisabledWhen, () => true));
  const { address } = server;
  if (!("port" in address)) return yield* Effect.die("A loopback server has a port");
  return address.port;
});
