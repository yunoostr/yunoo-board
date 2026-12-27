import * as NodeOS from "node:os";

import {
  isLocalLoopbackHost,
  isTailnetHost,
  isWildcardHost,
  normalizeHostname,
} from "@yunoo/shared/hostClassification";
import {
  readTailscaleServeRoutesTo,
  readTailscaleStatus,
  type TailscaleCommandError,
  type TailscaleStatusParseError,
} from "@yunoo/tailscale";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { isPlatformError } from "effect/PlatformError";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServer from "effect/http/HttpServer";
import * as NetAddress from "effect/net/NetAddress";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { isLoopbackIpAddress, readRemoteAddress } from "../auth/utils.ts";
import { loopbackUrlHostForAddress } from "../startupAccess.ts";

/** Tests set it to give this machine other addresses. */
export const NetworkInterfaces = Context.Reference<
  () => ReturnType<typeof NodeOS.networkInterfaces>
>("yunoo/peer/PeerLinkAddresses/NetworkInterfaces", {
  defaultValue: () => NodeOS.networkInterfaces,
});

/**
 * Headers a relay adds, Tailscale Serve among them. A request that carries one did not start on
 * this machine, whatever its socket says. One too many here only refuses a proof.
 */
const RELAY_HEADER =
  /^(?:forwarded|via|cdn-loop|(?:x-)?real-ip|(?:x-|true-|fastly-|fly-)?client-ip|x-(?:forwarded|original|envoy|cluster|proxy|appengine|azure|arr)\b.*|(?:tailscale|cf|proxy|fly)-.*)$/u;

// `tailscale status` was measured at up to 2.6 s on Windows, and the linking side waits 10 s.
const READ_TIMEOUT = Duration.millis(3_500);
const READ_KEPT = Duration.seconds(60);

/** Tailscale did not say what this machine's addresses are, though it may a moment later. */
export class TailnetUnreadError extends Schema.TaggedError<TailnetUnreadError>()(
  "TailnetUnreadError",
  { cause: Schema.Defect() },
) {}

type TailscaleReadError = TailscaleCommandError | TailscaleStatusParseError | TailnetUnreadError;

/** Reading again gives the same until somebody changes this machine: no command, or no right to it. */
const isLasting = (error: TailscaleReadError) => {
  if (error._tag === "TailscaleCommandExitError") {
    return error.stderrDiagnostic === "permission-denied";
  }
  if (error._tag !== "TailscaleCommandSpawnError" || !isPlatformError(error.cause)) return false;
  const { _tag } = error.cause.reason;
  // The last one is a search path that ends on a file, with the command nowhere before it.
  return _tag === "NotFound" || _tag === "PermissionDenied" || _tag === "BadResource";
};

/**
 * Whether an address is this server's own, as far as the server itself can tell. The address a
 * request names in its headers is the caller's choice, so it is never enough.
 *
 * An address this server does not know, such as a proxy of the user's own, is not its own here.
 */
export const make = Effect.gen(function* () {
  const { address } = yield* HttpServer.HttpServer;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const interfaces = yield* NetworkInterfaces;

  /**
   * One read for everybody who asks meanwhile; null where Tailscale cannot be asked at all. Only an
   * answer is kept, so the next proof asks again. A failed read is not tried twice: who links does.
   */
  const keptRead = <A>(
    read: (
      listening: NetAddress.InetAddress,
    ) => Effect.Effect<A, TailscaleReadError, ChildProcessSpawner.ChildProcessSpawner>,
  ) =>
    Cache.makeWith(
      (listening: NetAddress.InetAddress) =>
        read(listening).pipe(
          Effect.catchIf(isLasting, () => Effect.succeed(null)),
          Effect.timeout(READ_TIMEOUT),
          Effect.mapError((cause) => new TailnetUnreadError({ cause })),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        ),
      {
        capacity: 1,
        timeToLive: (exit) =>
          Exit.isSuccess(exit) && exit.value !== null ? READ_KEPT : Duration.zero,
      },
    );
  const machine = yield* keptRead(() =>
    readTailscaleStatus.pipe(
      Effect.flatMap(({ running, magicDnsName, tailnetIpv4Addresses }) =>
        running === false || magicDnsName === null
          ? Effect.fail(new TailnetUnreadError({ cause: "Tailscale is not up" }))
          : Effect.succeed({
              name: normalizeHostname(magicDnsName),
              addresses: tailnetIpv4Addresses,
            }),
      ),
    ),
  );
  const routes = yield* keptRead((listening) =>
    readTailscaleServeRoutesTo({
      host: normalizeHostname(loopbackUrlHostForAddress(listening)),
      port: listening.port,
    }),
  );

  const isOwnTailnetIpv6 = (host: string) =>
    Object.values(interfaces()).some((entries) =>
      entries?.some((entry) => entry.family === "IPv6" && entry.address === host),
    );

  /** Whether `signed`, the address a proof was made for, leads to this server. Fails if unread. */
  const isOwn = Effect.fn("PeerLinkAddresses.isOwn")(function* (
    signed: URL,
    request: HttpServerRequest.HttpServerRequest,
  ) {
    const host = normalizeHostname(signed.hostname);
    if (isLocalLoopbackHost(host)) {
      // Any port: a tunnel ends on one of its own. So this trusts the machine and its tunnels.
      const from = readRemoteAddress(request);
      return (
        from !== undefined &&
        isLoopbackIpAddress(from) &&
        !Object.keys(request.headers).some((name) => RELAY_HEADER.test(name))
      );
    }
    if (!isTailnetHost(host) || address._tag === "UnixPathAddress") return false;
    const bound = NetAddress.formatIp(address.address);
    const port = Number(signed.port || (signed.protocol === "https:" ? 443 : 80));
    if (host.includes(":")) {
      return (
        signed.protocol === "http:" &&
        port === address.port &&
        (bound === "::" || bound === host) &&
        isOwnTailnetIpv6(host)
      );
    }
    const isServed = signed.protocol === "https:";
    if (!isServed && port !== address.port) return false;
    const [self, served] = yield* Effect.all(
      [
        Cache.get(machine, address).pipe(Effect.result),
        isServed
          ? Cache.get(routes, address).pipe(Effect.result)
          : Effect.succeed(Result.succeed([])),
      ],
      { concurrency: 2 },
    );
    // What one read rules out stays ruled out, whatever became of the other.
    if (Result.isSuccess(served) && served.success === null) return false;
    const known = yield* Effect.fromResult(self);
    if (known === null || known.name !== host) return false;
    if (!isServed) {
      return isWildcardHost(bound) || known.addresses.includes(bound) || isOwnTailnetIpv6(bound);
    }
    return ((yield* Effect.fromResult(served)) ?? []).some(
      (route) =>
        route.servePort === port &&
        route.mount === "/" &&
        route.host !== undefined &&
        normalizeHostname(route.host) === host &&
        route.owner === undefined &&
        route.ambiguous === undefined,
    );
  });

  return { isOwn };
});
