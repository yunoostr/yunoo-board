// @effect-diagnostics nodeBuiltinImport:off -- a request that picks its own Host needs node:http.
import * as NodeHttp from "node:http";

import { NodeHttpServer } from "@effect/platform-node";
import { PEER_LINK_IDENTITY_ROUTE, type EnvironmentId } from "@yunoo/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { HttpServer, HttpServerRequest } from "effect/http";
import * as NetAddress from "effect/net/NetAddress";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";

import { makeDpopKey } from "../auth/dpop.testkit.ts";
import * as PeerLinkAddresses from "./PeerLinkAddresses.ts";
import * as PeerLinks from "./PeerLinks.ts";
import {
  descriptorOf,
  layerLinkingEnvironment,
  makeTailscale,
  servePeer,
  type ServedPeer,
} from "./PeerLinks.testkit.ts";
import * as PeerNameLookup from "./PeerNameLookup.ts";

const BOX = "box.tail1234.ts.net";
const OTHER = "other.tail1234.ts.net";
const box = descriptorOf("environment-box", "Box", { linkRequester: true });
const other = descriptorOf("environment-other", "Other", { linkRequester: true });

/** Box's Tailscale: its name, and what Tailscale Serve sends to `port` or elsewhere. */
const boxTailscale = (port: number) => {
  const to = (proxy: string) => ({ Handlers: { "/": { Proxy: proxy } } });
  return {
    status: JSON.stringify({
      BackendState: "Running",
      Self: { DNSName: `${BOX}.`, TailscaleIPs: ["100.64.1.2"] },
    }),
    serve: JSON.stringify({
      TCP: { "443": { HTTPS: true }, "8443": { HTTPS: true }, "9443": { HTTPS: true } },
      Web: {
        [`${BOX}:443`]: to(`http://127.0.0.1:${port}`),
        [`${BOX}:8443`]: to(`http://127.0.0.1:${port + 1}`),
        [`${BOX}:9443`]: { Handlers: { "/app": { Proxy: `http://127.0.0.1:${port}` } } },
        "former.tail1234.ts.net:443": to(`http://127.0.0.1:${port}`),
      },
    }),
  };
};

/** Box as it runs, listening on every address, with nobody's app open on it. */
const serveBox = Effect.gen(function* () {
  const tailscale = makeTailscale();
  const peer = yield* servePeer(box, Layer.empty, Layer.empty, { tailscale, everywhere: true });
  const port = Number(new URL(peer.url).port);
  tailscale.state.answers = boxTailscale(port);
  return { peer, port, tailscale };
});

const apart = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Layer.build(Layer.fresh(NodeHttpServer.layerTest)).pipe(
    Effect.flatMap((server) => effect.pipe(Effect.provideContext(server))),
  );

const request = (
  port: number,
  method: string,
  path: string,
  headers: NodeHttp.OutgoingHttpHeaders,
  body: Buffer = Buffer.alloc(0),
) =>
  new Promise<{ status: number; headers: NodeHttp.IncomingHttpHeaders; body: string }>(
    (resolve, reject) => {
      const sent = NodeHttp.request(
        { host: "127.0.0.1", port, method, path, headers, agent: false },
        (response) => {
          const parts: Array<Buffer> = [];
          response.on("data", (part: Buffer) => parts.push(part));
          response.on("end", () =>
            resolve({
              status: response.statusCode ?? 0,
              headers: response.headers,
              body: Buffer.concat(parts).toString(),
            }),
          );
        },
      );
      sent.on("error", reject);
      sent.end(body);
    },
  );
const send = (...args: Parameters<typeof request>) => Effect.promise(() => request(...args));

const linkSession = (peer: ServedPeer) =>
  peer.auth.issueMcpClientSession({
    label: "yunoo · by hand",
    access: "auto",
    peerLink: true,
    client: { deviceType: "bot" },
  });

/** A proof made for `origin`, sent to the peer as `headers` say it came there. */
const prove = Effect.fnUntraced(function* (
  { peer, port }: { readonly peer: ServedPeer; readonly port: number },
  origin: string,
  headers: NodeHttp.OutgoingHttpHeaders = {},
  environmentId: string | undefined = box.environmentId,
) {
  const link = yield* linkSession(peer);
  const url = new URL(origin);
  const proof = makeDpopKey().sign({
    method: "POST",
    url: `${url.origin}${PEER_LINK_IDENTITY_ROUTE}`,
    token: link.token,
    iat: 0,
    ...(environmentId === undefined ? {} : { environmentId }),
  });
  const { status } = yield* send(port, "POST", PEER_LINK_IDENTITY_ROUTE, {
    host: url.host,
    authorization: `Bearer ${link.token}`,
    dpop: proof,
    ...headers,
  });
  return status;
});

/** As Tailscale Serve passes a request on. */
const throughServe = {
  "x-forwarded-proto": "https",
  "x-forwarded-for": "100.64.9.9",
  "x-forwarded-host": BOX,
};

describe("a proof is for an address the server knows as its own", () => {
  it.effect.each([
    ["its Tailscale Serve address", () => `https://${BOX}`, throughServe],
    ["its Tailscale name", (port: number) => `http://${BOX}:${port}`, {}],
    ["its loopback address", (port: number) => `http://127.0.0.1:${port}`, {}],
    ["a tunnel's local port", () => "http://localhost:9", {}],
    ["an IPv6 loopback address", () => "http://[::1]:9", {}],
  ] as const)("takes one for %s", ([, origin, headers]) =>
    Effect.scoped(
      Effect.gen(function* () {
        const served = yield* serveBox;
        expect(yield* prove(served, origin(served.port), headers)).toBe(200);
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );

  it.effect.each([
    ["another machine", () => `http://${OTHER}:4000`, {}],
    ["another machine's https", () => `https://${OTHER}`, throughServe],
    [
      "another machine, with other names around it",
      () => `https://${OTHER}`,
      { ...throughServe, forwarded: `host=${BOX};proto=https`, "x-forwarded-port": "443" },
    ],
    ["its name on another port", (port: number) => `http://${BOX}:${port + 1}`, {}],
    ["a port that leads to something else", () => `https://${BOX}:8443`, throughServe],
    ["a port that leads to it under a path", () => `https://${BOX}:9443`, throughServe],
    ["a port that leads nowhere", () => `https://${BOX}:7443`, throughServe],
    ["a name it no longer has", () => "https://former.tail1234.ts.net", throughServe],
    ["a proxy it does not know", () => "https://yunoo.example.com", throughServe],
    ["a private address", (port: number) => `http://192.168.1.10:${port}`, {}],
    ["a Tailscale IPv6 address it does not have", () => "http://[fd7a:115c:a1e0::99]:4000", {}],
  ] as const)("refuses one for %s", ([, origin, headers]) =>
    Effect.scoped(
      Effect.gen(function* () {
        const served = yield* serveBox;
        expect(yield* prove(served, origin(served.port), headers)).toBe(401);
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );

  it.effect.each([
    "forwarded",
    "via",
    "x-forwarded-for",
    "x-forwarded-host",
    "x-forwarded-proto",
    "x-forwarded-server",
    "x-real-ip",
    "tailscale-user-login",
    "tailscale-headers-info",
    "cf-connecting-ip",
    "true-client-ip",
  ])("refuses one for a local address that came with %s", (header) =>
    Effect.scoped(
      Effect.gen(function* () {
        const served = yield* serveBox;
        expect(yield* prove(served, "http://127.0.0.1:9", { [header]: "127.0.0.1" })).toBe(401);
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );

  const failed = { code: 1, stderr: "something went wrong" };
  const notUp = { code: 1, stderr: "failed to connect to local tailscaled: connection refused" };
  const starting = { code: 0, stdout: JSON.stringify({ BackendState: "Starting" }) };
  it.effect.each([
    ["status fails", { status: failed }, 500],
    ["Tailscale does not run yet", { status: notUp, serve: notUp }, 500],
    ["Tailscale is starting", { status: starting }, 500],
    ["status cannot be understood", { status: { code: 0, stdout: "{" } }, 500],
    ["serve status fails", { serve: failed }, 500],
    ["serve status cannot be understood", { serve: { code: 0, stdout: "{" } }, 500],
    ["there is no command", { status: { start: "NotFound" }, serve: { start: "NotFound" } }, 401],
    ["it may not run the command", { status: { start: "PermissionDenied" } }, 401],
    ["the command is not allowed", { status: { code: 1, stderr: "Access denied: status" } }, 401],
    ["serve status is not allowed", { serve: { code: 1, stderr: "Access denied: serve" } }, 401],
  ] as const)("when %s, answers for its Serve address with what it knows", ([, failing, status]) =>
    Effect.scoped(
      Effect.gen(function* () {
        const served = yield* serveBox;
        served.tailscale.state.failing = failing;
        expect(yield* prove(served, `https://${BOX}`, throughServe)).toBe(status);
        served.tailscale.state.failing = {};
        expect(yield* prove(served, `https://${BOX}`, throughServe)).toBe(200);
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );

  it.effect("needs no serve status for its name on the port it listens on", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const served = yield* serveBox;
        served.tailscale.state.failing = { serve: failed };
        expect(yield* prove(served, `http://${BOX}:${served.port}`)).toBe(200);
        expect(served.tailscale.state.commands).toEqual(["status --json"]);
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );

  it.effect("refuses one that names another environment, or none", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const served = yield* serveBox;
        const own = `http://127.0.0.1:${served.port}`;
        expect(yield* prove(served, own, {}, other.environmentId)).toBe(401);
        const link = yield* linkSession(served.peer);
        const unnamed = makeDpopKey().sign({
          method: "POST",
          url: `${own}${PEER_LINK_IDENTITY_ROUTE}`,
          token: link.token,
          iat: 0,
        });
        const answer = yield* send(served.port, "POST", PEER_LINK_IDENTITY_ROUTE, {
          authorization: `Bearer ${link.token}`,
          dpop: unnamed,
        });
        expect(answer.status).toBe(401);
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );
});

/**
 * A machine that links as `real` does, but gives its own session on `to` for a token and passes
 * what comes for a key on to it. With `calls`, tool calls too, so its link works.
 */
const servePassingOn = Effect.fnUntraced(function* (
  real: ServedPeer,
  to: { readonly port: number; readonly token: string },
  calls: boolean,
) {
  const answers: Array<number> = [];
  /** All it was sent, where a token can be in a header or in the body. */
  const received: Array<string> = [];
  const realPort = Number(new URL(real.url).port);
  const server = yield* Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<NodeHttp.Server>((resolve) => {
          const made = NodeHttp.createServer((incoming, response) => {
            const parts: Array<Buffer> = [];
            incoming.on("data", (part: Buffer) => parts.push(part));
            incoming.on("end", () => {
              const path = incoming.url ?? "/";
              const forKey = path === PEER_LINK_IDENTITY_ROUTE;
              const { "content-length": _, ...headers } = incoming.headers;
              const body = Buffer.concat(parts);
              received.push(`${path} ${JSON.stringify(incoming.headers)} ${body.toString()}`);
              void request(
                forKey || (calls && path === "/mcp") ? to.port : realPort,
                incoming.method ?? "GET",
                path,
                { ...headers, "accept-encoding": "identity", "content-length": body.length },
                body,
              ).then(
                (answer) => {
                  if (forKey) answers.push(answer.status);
                  const text =
                    path === "/oauth/mcp/token"
                      ? JSON.stringify({ ...JSON.parse(answer.body), access_token: to.token })
                      : answer.body;
                  response.writeHead(answer.status, {
                    "content-type": answer.headers["content-type"] ?? "application/json",
                  });
                  response.end(text);
                },
                // Closing a refused link can still be on its way when the test ends.
                () => response.destroy(),
              );
            });
          });
          made.listen(0, "127.0.0.1", () => resolve(made));
        }),
    ),
    (made) =>
      Effect.sync(() => {
        made.close();
        made.closeAllConnections();
      }),
  );
  const address = server.address();
  if (address === null || typeof address === "string") return yield* Effect.die("no TCP address");
  return { url: `http://${OTHER}:${address.port}`, answers, received };
});

/** The tokens `peer` was called with so far. */
const tokensTo = (peer: ServedPeer) =>
  Ref.get(peer.bearers).pipe(
    Effect.map((bearers) => {
      const tokens = [...new Set(bearers.map((bearer) => bearer.replace(/^Bearer /, "")))];
      expect(tokens).not.toEqual([]);
      return tokens;
    }),
  );

/** Every Tailscale name in these tests is served on this machine. */
const layerNames = Layer.succeed(PeerNameLookup.Resolver, {
  lookup: () => Promise.resolve([{ address: "127.0.0.1", family: 4 }]),
  concurrent: 1,
});

describe("a machine that passes a proof on gains nothing by it", () => {
  const link = Effect.fnUntraced(function* (
    links: PeerLinks.PeerLinks["Service"],
    peer: ServedPeer,
    url: string,
    expectedEnvironmentId?: EnvironmentId,
  ) {
    const pairing = yield* peer.auth.issuePairingCredential();
    return yield* links.link({
      url,
      pairingCode: pairing.credential,
      access: "auto",
      ...(expectedEnvironmentId === undefined ? {} : { expectedEnvironmentId }),
    });
  });

  it.effect.each([
    ["says it is itself", other, "live", false],
    ["says it is itself and was picked", other, "live", true],
    ["says it is the other one, while the link there lives", box, "live", true],
    ["says it is the other one, whose link was forgotten", box, "forgotten", false],
    ["says it is the other one, whose link was forgotten, and was picked", box, "forgotten", true],
    ["says it is the other one, whose link expired", box, "expired", false],
  ] as const)("when it %s", ([, announced, earlier, picked]) =>
    Effect.scoped(
      Effect.gen(function* () {
        const served = yield* serveBox;
        const context = yield* Layer.build(
          layerLinkingEnvironment(descriptorOf("environment-laptop", "Laptop")),
        );
        const links = Context.get(context, PeerLinks.PeerLinks);
        yield* link(links, served.peer, `http://${BOX}:${served.port}`);
        const [own] = yield* served.peer.linkedSessions;
        const held = yield* tokensTo(served.peer);
        const proven = yield* served.peer.requesters.of(own!.sessionId);
        // Its real link proves its key, or the rest would show nothing.
        expect(proven.provenSessions).toEqual([own!.sessionId]);

        if (earlier === "forgotten") yield* links.unlink(box.environmentId);
        if (earlier === "expired") yield* TestClock.adjust(Duration.days(31));

        const session = yield* linkSession(served.peer);
        const real = yield* apart(servePeer(announced, Layer.empty));
        const to = { port: served.port, token: session.token };
        const passing = yield* servePassingOn(real, to, true);
        yield* link(links, real, passing.url, picked ? announced.environmentId : undefined);

        expect(passing.answers).toEqual([401]);
        const after = yield* served.peer.requesters.of(session.sessionId);
        expect(after.provenSessions).toEqual([]);
        expect(after.requesterId).not.toBe(proven.requesterId);
        // Nor does it ever get the token of the link before it.
        yield* links.closeReplaced;
        expect(
          passing.received.filter((sent) => held.some((token) => sent.includes(token))),
        ).toEqual([]);
      }),
    ).pipe(Effect.provide([NodeHttpServer.layerTest, layerNames])),
  );

  it.effect("when it takes no calls, the link there stays and it is sent no proof", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const served = yield* serveBox;
        const context = yield* Layer.build(
          layerLinkingEnvironment(descriptorOf("environment-laptop", "Laptop")),
        );
        const links = Context.get(context, PeerLinks.PeerLinks);
        yield* link(links, served.peer, `http://${BOX}:${served.port}`);
        const [own] = yield* served.peer.linkedSessions;
        const held = yield* tokensTo(served.peer);
        const before = yield* links.resolve(box.environmentId);

        const session = yield* linkSession(served.peer);
        const real = yield* apart(servePeer(box, Layer.empty));
        const to = { port: served.port, token: session.token };
        const passing = yield* servePassingOn(real, to, false);
        const refused = yield* link(links, real, passing.url, box.environmentId).pipe(Effect.flip);
        expect(refused).toMatchObject({ _tag: "PeerLinkError", reason: "unreachable" });

        const kept = yield* links.resolve(box.environmentId);
        expect([kept.url, kept.token]).toEqual([before.url, before.token]);
        const live = (yield* served.peer.linkedSessions).map((each) => each.sessionId);
        expect(live).toContain(own!.sessionId);
        expect(passing.answers).toEqual([]);
        expect((yield* served.peer.requesters.of(session.sessionId)).provenSessions).toEqual([]);
        yield* links.closeReplaced;
        expect(
          passing.received.filter((sent) => held.some((token) => sent.includes(token))),
        ).toEqual([]);
      }),
    ).pipe(Effect.provide([NodeHttpServer.layerTest, layerNames])),
  );
});

/** The check alone, for a server bound to `bound` on port 3773 of a machine with this IPv6 address. */
const checking = (bound: string, tailscale = makeTailscale(boxTailscale(3773))) =>
  Effect.gen(function* () {
    const server = yield* HttpServer.HttpServer;
    const { isOwn } = yield* PeerLinkAddresses.make.pipe(
      Effect.provideService(HttpServer.HttpServer, {
        ...server,
        address: NetAddress.inetAddressFromIpStringUnsafe(bound, 3773),
      }),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, tailscale.spawner),
      Effect.provideService(PeerLinkAddresses.NetworkInterfaces, () => ({
        tailscale0: [
          {
            address: "fd7a:115c:a1e0::12",
            family: "IPv6",
            netmask: "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
            mac: "00:00:00:00:00:00",
            internal: false,
            cidr: null,
            scopeid: 0,
          },
        ],
      })),
    );
    return (origin: string) =>
      isOwn(new URL(origin), HttpServerRequest.fromWeb(new Request(origin))).pipe(
        Effect.orElseSucceed(() => "not read" as const),
      );
  });

describe("what the server knows of its own addresses", () => {
  it.effect.each([
    ["::", `http://${BOX}:3773`, true],
    ["100.64.1.2", `http://${BOX}:3773`, true],
    ["fd7a:115c:a1e0::12", `http://${BOX}:3773`, true],
    ["127.0.0.1", `http://${BOX}:3773`, false],
    ["192.168.1.10", `http://${BOX}:3773`, false],
    ["127.0.0.1", `https://${BOX}`, true],
    ["::", "http://[fd7a:115c:a1e0::12]:3773", true],
    ["fd7a:115c:a1e0::12", "http://[fd7a:115c:a1e0:0:0:0:0:12]:3773", true],
    ["::", "http://[fd7a:115c:a1e0::12]:3774", false],
    ["::", "http://[fd7a:115c:a1e0::13]:3773", false],
    ["0.0.0.0", "http://[fd7a:115c:a1e0::12]:3773", false],
    // The request has no socket here, so nothing says it came from this machine.
    ["0.0.0.0", "http://127.0.0.1:3773", false],
  ] as const)("bound to %s, %s is its own: %s", ([bound, origin, own]) =>
    Effect.gen(function* () {
      const isOwn = yield* checking(bound);
      expect(yield* isOwn(origin)).toBe(own);
    }).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );

  it.effect("asks Tailscale once for proofs that come together, and again after a minute", () =>
    Effect.gen(function* () {
      const tailscale = makeTailscale(boxTailscale(3773));
      const isOwn = yield* checking("0.0.0.0", tailscale);
      const { commands } = tailscale.state;
      // Nothing to ask for an address that is not on a tailnet.
      expect(yield* isOwn("https://yunoo.example.com")).toBe(false);
      expect(commands).toEqual([]);

      const origins = Array.from({ length: 10 }, (_, at) => (at % 2 === 0 ? BOX : OTHER));
      expect(
        yield* Effect.forEach(origins, (host) => isOwn(`https://${host}`), {
          concurrency: "unbounded",
        }),
      ).toEqual(origins.map((host) => host === BOX));
      expect(commands.toSorted()).toEqual(["serve status --json", "status --json"]);
      yield* TestClock.adjust("59 seconds");
      yield* isOwn(`https://${BOX}`);
      expect(commands).toHaveLength(2);
      yield* TestClock.adjust("2 seconds");
      yield* isOwn(`https://${BOX}`);
      expect(commands).toHaveLength(4);
    }).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );

  it.effect("keeps no failed read, and takes none for an answer", () =>
    Effect.gen(function* () {
      const tailscale = makeTailscale(boxTailscale(3773));
      const isOwn = yield* checking("0.0.0.0", tailscale);
      tailscale.state.failing = { status: { code: 1 } };
      expect(yield* isOwn(`https://${BOX}`)).toBe("not read");
      expect(yield* isOwn(`https://${OTHER}`)).toBe("not read");
      // Nothing to read for these.
      expect(yield* isOwn(`http://${BOX}:3774`)).toBe(false);
      expect(yield* isOwn("https://yunoo.example.com")).toBe(false);
      // The routes read for the first one above are old by then.
      tailscale.state.failing = { serve: { code: 1 } };
      yield* TestClock.adjust("2 minutes");
      expect(yield* isOwn(`https://${BOX}`)).toBe("not read");
      expect(yield* isOwn(`https://${OTHER}`)).toBe(false);
      tailscale.state.failing = {};
      expect(yield* isOwn(`https://${BOX}`)).toBe(true);
    }).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );

  it.effect("waits for a slow Tailscale, but not for one that does not answer", () =>
    Effect.gen(function* () {
      const tailscale = makeTailscale(boxTailscale(3773));
      const isOwn = yield* checking("0.0.0.0", tailscale);
      // What `tailscale status` was measured at on Windows.
      tailscale.state.held = Effect.sleep("2600 millis");
      const slow = yield* Effect.forkChild(isOwn(`https://${BOX}`));
      yield* TestClock.adjust("2600 millis");
      expect(yield* Fiber.join(slow)).toBe(true);

      yield* TestClock.adjust("2 minutes");
      tailscale.state.held = Effect.never;
      const silent = yield* Effect.forkChild(isOwn(`https://${BOX}`));
      yield* TestClock.adjust("4 seconds");
      expect(yield* Fiber.join(silent)).toBe("not read");
      tailscale.state.held = Effect.void;
      expect(yield* isOwn(`https://${BOX}`)).toBe(true);
    }).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );
});
