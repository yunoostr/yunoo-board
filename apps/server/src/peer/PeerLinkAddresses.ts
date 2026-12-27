import * as NodeOS from "node:os";

import {
  isLocalLoopbackHost,
  isTailnetHost,
  isWildcardHost,
  normalizeHostname,
} from "@yunoo/shared/hostClassification";
import { readTailscaleServeRoutesTo, readTailscaleStatus } from "@yunoo/tailscale";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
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

// Each try, so that the linking side still waits when the second one ends.
const READ_TIMEOUT = Duration.seconds(2);
const READ_KEPT = Duration.seconds(60);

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

  /** This machine's Tailscale name, and the https ports whose root Tailscale Serve sends here. */
  const readTailnet = Effect.fn("PeerLinkAddresses.readTailnet")(
    function* (listening: NetAddress.InetAddress) {
      const [status, routes] = yield* Effect.all(
        [
          readTailscaleStatus,
          readTailscaleServeRoutesTo({
            host: normalizeHostname(loopbackUrlHostForAddress(listening)),
            port: listening.port,
          }),
        ],
        { concurrency: 2 },
      );
      if (status.running === false || status.magicDnsName === null) {
        return yield* Effect.fail("Tailscale is not up" as const);
      }
      const name = normalizeHostname(status.magicDnsName);
      return {
        name,
        addresses: status.tailnetIpv4Addresses,
        servedPorts: routes.flatMap((route) =>
          route.mount === "/" &&
          route.host !== undefined &&
          normalizeHostname(route.host) === name &&
          route.owner === undefined &&
          route.ambiguous === undefined
            ? [route.servePort]
            : [],
        ),
      };
    },
    Effect.timeout(READ_TIMEOUT),
    Effect.retry({ times: 1 }),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
  );
  // One read for everybody who asks meanwhile. A failed one is not kept: the next proof asks again.
  const tailnet = yield* Cache.makeWith(readTailnet, {
    capacity: 1,
    timeToLive: (exit) => (Exit.isSuccess(exit) ? READ_KEPT : Duration.zero),
  });

  const isOwnTailnetIpv6 = (host: string) =>
    Object.values(interfaces()).some((entries) =>
      entries?.some((entry) => entry.family === "IPv6" && entry.address === host),
    );

  /** Whether `signed`, the address a proof was made for, leads to this server. */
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
    const known = yield* Cache.get(tailnet, address).pipe(
      Effect.tapError((cause) =>
        Effect.logDebug("This machine's Tailscale addresses could not be read.", { cause }),
      ),
      Effect.option,
    );
    if (Option.isNone(known) || known.value.name !== host) return false;
    const { addresses, servedPorts } = known.value;
    return signed.protocol === "https:"
      ? servedPorts.includes(port)
      : port === address.port &&
          (isWildcardHost(bound) || addresses.includes(bound) || isOwnTailnetIpv6(bound));
  });

  return { isOwn };
});
