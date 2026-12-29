import { NodeHttpServer } from "@effect/platform-node";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { PEER_LINK_IDENTITY_ROUTE } from "@yunoo/contracts";
import { storedSecretsOf } from "@yunoo/shared/heldSecrets";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { Tool, Toolkit } from "effect/ai";
import { FetchHttpClient, HttpClient, HttpServerRequest } from "effect/http";

import { verifyRequestDpopProof } from "../auth/dpop.ts";
import { makeDpopKey } from "../auth/dpop.testkit.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as PeerLinks from "./PeerLinks.ts";
import {
  descriptorOf,
  layerLinkingEnvironment,
  linkTo,
  makeTailscale,
  servePeer,
  type ServedPeer,
} from "./PeerLinks.testkit.ts";
import * as PeerMcpClient from "./PeerMcpClient.ts";
import * as PeerNameLookup from "./PeerNameLookup.ts";

/** Under which name the peer takes a call, and the sessions it counts as the same requester's. */
const Asked = Schema.Struct({ namespace: Schema.String, proven: Schema.Array(Schema.String) });
const AskedToolkit = Toolkit.make(
  Tool.make("asked", {
    description: "Reports who the call is taken to come from.",
    parameters: Schema.Struct({ clientRequestId: Schema.optional(Schema.String) }),
    success: Asked,
    dependencies: [McpInvocationContext.McpInvocationContext],
  }),
);
/** `calls` gets the name each call was taken under. */
const askedHandlers = (calls: Array<string>) =>
  McpToolAccess.toLayer(AskedToolkit, {
    asked: McpToolAccess.reads(() =>
      Effect.map(McpInvocationContext.McpInvocationContext, (scope) => {
        calls.push(scope.requestNamespace);
        return {
          namespace: scope.requestNamespace,
          proven: scope.client?.provenSessions ?? [],
        };
      }),
    ),
  });

const box = descriptorOf("environment-box", "Box", { linkRequester: true });
const olderBox = descriptorOf("environment-box", "Box");
const serveBox = (descriptor = box, calls: Array<string> = []) =>
  servePeer(descriptor, McpHttpServer.toolkitRegistration(AskedToolkit, askedHandlers(calls)));

/** Every Tailscale name in these tests is served on this machine, for linking and for tool calls. */
const thisMachine: PeerNameLookup.PeerNameResolver = {
  lookup: () => Promise.resolve([{ address: "127.0.0.1", family: 4 }]),
  concurrent: 1,
};
const layerNames = Layer.merge(
  Layer.succeed(PeerNameLookup.Resolver, thisMachine),
  Layer.effect(
    FetchHttpClient.Fetch,
    Effect.acquireRelease(
      Effect.sync(() => PeerNameLookup.makeFetch(PeerNameLookup.make(thisMachine, () => 0).lookup)),
      (made) => Effect.promise(() => made.close()),
    ).pipe(Effect.map((made) => made.fetch)),
  ),
);
const serveNamedBox = Effect.gen(function* () {
  const calls: Array<string> = [];
  const tailscale = makeTailscale({
    status: JSON.stringify({ BackendState: "Running", Self: { DNSName: "box.tail1234.ts.net." } }),
    serve: "null",
  });
  const peer = yield* servePeer(
    box,
    McpHttpServer.toolkitRegistration(AskedToolkit, askedHandlers(calls)),
    Layer.empty,
    { tailscale, everywhere: true },
  );
  const url = `http://box.tail1234.ts.net:${new URL(peer.url).port}`;
  return { peer: { ...peer, url }, calls, tailscale: tailscale.state };
});

/** Started again when given what an earlier one kept. */
const makeLinking = (
  id: string,
  kept?: {
    readonly secrets: ServerSecretStore.ServerSecretStore["Service"];
    readonly sql: SqlClient.SqlClient;
  },
) =>
  (kept === undefined
    ? layerLinkingEnvironment(descriptorOf(`environment-${id}`, id))
    : layerLinkingEnvironment(
        descriptorOf(`environment-${id}`, id),
        Layer.succeed(ServerSecretStore.ServerSecretStore, kept.secrets),
        Layer.succeed(SqlClient.SqlClient, kept.sql),
      )
  ).pipe(
    Layer.build,
    Effect.map((context) => {
      const peer = Context.get(context, PeerMcpClient.PeerMcpClient);
      const ask = (workflowEngine: boolean, args: Record<string, unknown> = {}) =>
        peer.call({
          environmentId: box.environmentId,
          tool: "asked",
          arguments: args,
          limits: { runtimeMode: "full-access", interactionMode: "default" },
          ...(workflowEngine ? { workflowEngine } : {}),
          success: Asked,
        });
      return {
        links: Context.get(context, PeerLinks.PeerLinks),
        secrets: Context.get(context, ServerSecretStore.ServerSecretStore),
        sql: Context.get(context, SqlClient.SqlClient),
        asEngine: ask(true),
        asAgent: ask(false),
        /** An agent's request that may have been sent before. */
        asAgentAgain: ask(false, { clientRequestId: "again" }),
        /** Another one, never sent before. */
        asAgentOnce: ask(false, { clientRequestId: "once" }),
      };
    }),
  );

const sessionIds = (peer: ServedPeer) =>
  peer.linkedSessions.pipe(
    Effect.map((sessions) => new Set<string>(sessions.map((session) => session.sessionId))),
  );

/** A link's session on `peer`, held by hand. */
const linkSession = (peer: ServedPeer, peerLink = true) =>
  peer.auth.issueMcpClientSession({
    label: "yunoo · by hand",
    access: "auto",
    peerLink,
    client: { deviceType: "bot" },
  });

/** To the one peer a test serves, whose address the test client already holds. */
const proveWith = (token: string, proof: string) =>
  HttpClient.post(PEER_LINK_IDENTITY_ROUTE, {
    headers: { authorization: `Bearer ${token}`, dpop: proof },
  }).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.text, (body) => ({ status: response.status, body })),
    ),
  );
const proofFor = (peer: ServedPeer, key: ReturnType<typeof makeDpopKey>, token: string, iat = 0) =>
  key.sign({
    method: "POST",
    url: `${peer.url}${PEER_LINK_IDENTITY_ROUTE}`,
    token,
    iat,
    environmentId: box.environmentId,
  });

it.effect("knows an environment again over a new link, and no other", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const a = yield* makeLinking("laptop");
      yield* linkTo(a.links, b);
      const [first] = yield* sessionIds(b);
      expect(yield* a.asEngine).toEqual({ namespace: `client:${first}`, proven: [first] });

      yield* linkTo(a.links, b, "approval-required");
      const [second] = [...(yield* sessionIds(b))].filter((id) => id !== first);
      const again = yield* a.asEngine;
      expect(again.namespace).toBe(`client:${first}`);
      expect(new Set(again.proven)).toEqual(new Set([first, second]));
      // An agent's own calls too, so a request sent again there is the same one.
      expect(yield* a.asAgent).toEqual(again);

      // Forgotten here and ended there, then linked with a new code.
      yield* a.links.unlink(box.environmentId);
      yield* linkTo(a.links, b);
      expect((yield* a.asEngine).namespace).toBe(`client:${first}`);

      // Another machine that calls itself the same has a key of its own.
      const other = yield* makeLinking("laptop");
      yield* linkTo(other.links, b);
      const theirs = yield* other.asEngine;
      expect(theirs.namespace).not.toBe(`client:${first}`);
      expect(theirs.proven).toHaveLength(1);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("finds what a link from before keys started, once both sides know them", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox(olderBox);
      const a = yield* makeLinking("laptop");
      yield* linkTo(a.links, b);
      const [first] = yield* sessionIds(b);
      expect(yield* a.asEngine).toEqual({ namespace: `client:${first}`, proven: [] });

      yield* Ref.set(b.descriptor, box);
      yield* linkTo(a.links, b);
      expect((yield* a.asEngine).namespace).toBe(`client:${first}`);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect(
  "proves an older link's key where that link goes, never at the address of a new one",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const b = yield* serveBox(olderBox);
        const a = yield* makeLinking("laptop");
        yield* linkTo(a.links, b);
        yield* a.asEngine;
        const held = [...new Set(yield* Ref.get(b.bearers))];
        const [first] = yield* sessionIds(b);
        expect(held).toHaveLength(1);

        yield* Ref.set(b.descriptor, box);
        // Anything can say it is this machine, so a move to it must not hand over the older token.
        const claims = yield* Layer.build(Layer.fresh(NodeHttpServer.layerTest)).pipe(
          Effect.flatMap((server) => serveBox().pipe(Effect.provideContext(server))),
        );
        const pairing = yield* claims.auth.issuePairingCredential();
        yield* a.links.link({
          url: claims.url,
          pairingCode: pairing.credential,
          access: "auto",
          expectedEnvironmentId: box.environmentId,
        });
        expect(yield* Ref.get(claims.bearers)).not.toContain(held[0]);
        expect((yield* b.requesters.of(first!)).provenSessions).toEqual([first]);
        // The replaced access is closed there, where that link went.
        expect(yield* sessionIds(b)).toEqual(new Set());
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("treats a link with no key as before: each one is somebody else", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox(olderBox);
      const a = yield* makeLinking("laptop");
      yield* linkTo(a.links, b);
      const before = yield* a.asEngine;
      yield* linkTo(a.links, b);
      const after = yield* a.asEngine;
      expect(after.namespace).not.toBe(before.namespace);
      expect(after.proven).toEqual([]);
      // The key it proves in the end changes no name.
      yield* Ref.set(b.descriptor, box);
      expect((yield* a.asEngine).namespace).toBe(after.namespace);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("sends no workflow call before the peer has answered about the key", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const a = yield* makeLinking("laptop");
      yield* linkTo(a.links, b);
      yield* a.sql`UPDATE peer_environment_links SET requester_id = NULL`;
      // The replay marker cannot be written there, so the proof is neither taken nor refused.
      yield* Ref.set(b.identityDown, true);
      expect((yield* Effect.flip(a.asEngine)).code).toBe("orchestration_error");
      // An agent's calls go on without it.
      expect((yield* a.asAgent).namespace).toMatch(/^client:/);
      expect((yield* a.asAgentAgain).namespace).toMatch(/^client:/);
      yield* Ref.set(b.identityDown, false);
      expect((yield* a.asEngine).proven).toHaveLength(1);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("keeps the name an agent's request was first sent under, and that request's only", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const a = yield* makeLinking("laptop");
      yield* linkTo(a.links, b);
      const [first] = yield* sessionIds(b);
      yield* Ref.set(b.identityDown, true);
      yield* linkTo(a.links, b);
      const [second] = yield* sessionIds(b);
      expect(second).not.toBe(first);
      expect(yield* a.asAgentAgain).toEqual({ namespace: `client:${second}`, proven: [] });

      // Its later calls and the engine's find what the earlier link started all the same.
      yield* Ref.set(b.identityDown, false);
      expect((yield* a.asEngine).namespace).toBe(`client:${first}`);
      expect((yield* a.asAgent).namespace).toBe(`client:${first}`);
      expect((yield* a.asAgentOnce).namespace).toBe(`client:${first}`);
      const again = yield* a.asAgentAgain;
      expect(again.namespace).toBe(`client:${second}`);
      expect(new Set(again.proven)).toEqual(new Set([first, second]));

      // Another machine's request of the same id is its own.
      const other = yield* makeLinking("laptop");
      yield* linkTo(other.links, b);
      const theirs = yield* other.asAgentAgain;
      expect(theirs.proven).toHaveLength(1);
      expect(theirs.namespace).toBe(`client:${theirs.proven[0]}`);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("waits only a moment for a key check that does not end, before an agent's request", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { peer, tailscale } = yield* serveNamedBox;
      const a = yield* makeLinking("laptop");
      yield* linkTo(a.links, peer);
      yield* TestClock.adjust("2 minutes");
      tailscale.failing = { status: { code: 1 } };
      yield* linkTo(a.links, peer);

      const asked = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined));
      tailscale.held = Deferred.succeed(asked, undefined).pipe(
        Effect.andThen(Deferred.await(release)),
      );
      const sent = yield* a.asAgentAgain.pipe(Effect.forkScoped);
      yield* Deferred.await(asked);
      yield* TestClock.adjust("3 seconds");
      expect((yield* Fiber.join(sent)).proven).toEqual([]);
    }),
  ).pipe(Effect.provide([NodeHttpServer.layerTest, layerNames])),
);

it.effect("sends no workflow call while the peer cannot tell whether the address is its own", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { peer, calls, tailscale } = yield* serveNamedBox;
      const a = yield* makeLinking("laptop");
      yield* linkTo(a.links, peer);
      const first = yield* a.asEngine;
      expect(first.proven).toHaveLength(1);

      yield* TestClock.adjust("2 minutes");
      tailscale.failing = { status: { code: 1 } };
      calls.length = 0;
      // Linking goes on without the proof, which the first call asks for again.
      yield* linkTo(a.links, peer);
      for (let tries = 0; tries < 4; tries++) {
        // It answers, so it is not said to be off.
        expect(yield* Effect.flip(a.asEngine)).toEqual(
          PeerMcpClient.transportFailure.keyNotChecked,
        );
      }
      expect(calls).toEqual([]);

      tailscale.failing = {};
      const again = yield* a.asEngine;
      expect(again.namespace).toBe(first.namespace);
      expect(again.proven).toHaveLength(2);
      expect(calls).toEqual([first.namespace]);
    }),
  ).pipe(Effect.provide([NodeHttpServer.layerTest, layerNames])),
);

it.effect("keeps a key that cannot be read, and sends no workflow call meanwhile", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const b = yield* serveBox(box, calls);
      const a = yield* makeLinking("laptop");
      yield* linkTo(a.links, b);
      const before = yield* a.asEngine;
      calls.length = 0;

      const disk = { fails: true };
      const written: Array<string> = [];
      const restarted = yield* makeLinking("laptop", {
        ...a,
        secrets: {
          ...a.secrets,
          get: (name) =>
            disk.fails && name === "peer-link-identity"
              ? Effect.fail(
                  new ServerSecretStore.SecretStoreReadError({ resource: name, cause: "busy" }),
                )
              : a.secrets.get(name),
          set: (name, value) => {
            written.push(name);
            return a.secrets.set(name, value);
          },
        },
      });
      const hurried = <A, E>(effect: Effect.Effect<A, E>) =>
        effect.pipe(Effect.raceFirst(Effect.forever(TestClock.adjust("200 millis"))));
      yield* hurried(linkTo(restarted.links, b));
      expect((yield* hurried(Effect.flip(restarted.asEngine))).code).toBe("orchestration_error");
      expect(calls).toEqual([]);
      expect(written).not.toContain("peer-link-identity");

      disk.fails = false;
      expect((yield* restarted.asEngine).namespace).toBe(before.namespace);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("goes on without a key where the peer has no Tailscale command", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { peer, calls, tailscale } = yield* serveNamedBox;
      tailscale.failing = { status: { start: "NotFound" }, serve: { start: "NotFound" } };
      const a = yield* makeLinking("laptop");
      yield* linkTo(a.links, peer);
      expect((yield* a.asEngine).proven).toEqual([]);
      expect(calls).toHaveLength(1);
    }),
  ).pipe(Effect.provide([NodeHttpServer.layerTest, layerNames])),
);

it.effect("takes a proof once, for its own live link only", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const key = makeDpopKey();
      const link = yield* linkSession(b);
      const proof = proofFor(b, key, link.token);
      const taken = yield* proveWith(link.token, proof);
      expect(taken).toMatchObject({ status: 200 });
      expect(taken.body).toContain(`client:${link.sessionId}`);

      const replayed = yield* proveWith(link.token, proof);
      expect(replayed).toMatchObject({ status: 401 });
      expect(replayed.body).toContain("replay");
      // A server started again on the same folder still knows it was used.
      const restarted = yield* Layer.build(
        Layer.fresh(ServerSecretStore.layer).pipe(
          Layer.provide(Layer.succeed(ServerConfig.ServerConfig, b.config)),
        ),
      );
      const afterRestart = yield* verifyRequestDpopProof({
        request: HttpServerRequest.fromWeb(
          new Request(`${b.url}${PEER_LINK_IDENTITY_ROUTE}`, {
            method: "POST",
            headers: { host: new URL(b.url).host },
          }),
        ),
        proof,
        expectedAccessToken: link.token,
      }).pipe(Effect.provideContext(restarted), Effect.flip);
      expect(afterRestart).toMatchObject({ dpopFailureReason: "replay" });

      // Made for one link, it says nothing about another.
      const other = yield* linkSession(b);
      const lent = yield* proveWith(other.token, proofFor(b, key, link.token));
      expect(lent).toMatchObject({ status: 401 });
      expect(lent.body).toContain("token_mismatch");

      // Nor does an agent approved by OAuth, or a link that ended.
      const agent = yield* linkSession(b, false);
      expect(yield* proveWith(agent.token, proofFor(b, key, agent.token))).toMatchObject({
        status: 403,
      });
      const revoked = yield* linkSession(b);
      yield* b.auth.revokeSession(revoked.sessionId);
      expect(yield* proveWith(revoked.token, proofFor(b, key, revoked.token))).toMatchObject({
        status: 401,
      });
      // Let in, then revoked before it was recorded.
      expect(yield* b.requesters.bind(revoked.sessionId, key.thumbprint)).toBeNull();
      const expiring = yield* linkSession(b);
      yield* TestClock.adjust(Duration.days(31));
      const late = Duration.toSeconds(Duration.days(31));
      expect(
        yield* proveWith(expiring.token, proofFor(b, key, expiring.token, late)),
      ).toMatchObject({ status: 401 });
      expect(yield* b.requesters.bind(expiring.sessionId, key.thumbprint)).toBeNull();
    }),
  ).pipe(Effect.provide([NodeHttpServer.layerTest, NodeCrypto.layer])),
);

it.effect("lets a new link stop what one worked at under its own name before its proof", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const key = makeDpopKey();
      const [first, second, third, fourth] = yield* Effect.all([
        linkSession(b),
        linkSession(b),
        linkSession(b),
        linkSession(b),
      ]);
      const name = yield* b.requesters.bind(first.sessionId, key.thumbprint);
      // Refused at first, the second one starts work under its own name, then proves the key.
      const own = yield* b.requesters.of(second.sessionId);
      expect(own.requesterId).not.toBe(name);
      expect(yield* b.requesters.bind(second.sessionId, key.thumbprint)).toBe(own.requesterId);
      expect(yield* b.requesters.bind(third.sessionId, key.thumbprint)).toBe(name);
      // An agent's call before the proof settles no name, so the engine still finds its steps.
      expect((yield* b.requesters.known(fourth.sessionId)).requesterId).not.toBe(name);
      expect(yield* b.requesters.bind(fourth.sessionId, key.thumbprint)).toBe(name);
      const all = new Set(
        [first, second, third, fourth].map((session): string => session.sessionId),
      );
      for (const session of [first, second, third]) {
        const { provenSessions } = yield* b.requesters.of(session.sessionId);
        expect(new Set(provenSessions)).toEqual(all);
      }
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("ties a link to one key and a key to one requester when proofs come together", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const key = makeDpopKey();
      const links = yield* Effect.all([linkSession(b), linkSession(b)]);
      const both = yield* Effect.forEach(
        links,
        (link) => proveWith(link.token, proofFor(b, key, link.token)),
        { concurrency: "unbounded" },
      );
      expect(both.map((answer) => answer.status)).toEqual([200, 200]);
      expect(both[0]!.body).toBe(both[1]!.body);

      const contested = yield* linkSession(b);
      const keys = [makeDpopKey(), makeDpopKey()];
      const answers = yield* Effect.forEach(
        keys,
        (each) => proveWith(contested.token, proofFor(b, each, contested.token)),
        { concurrency: "unbounded" },
      );
      expect(answers.map((answer) => answer.status).toSorted()).toEqual([200, 403]);

      // One that started work before its proof keeps its own name, or that work would be lost.
      const started = yield* linkSession(b);
      const own = yield* b.requesters.of(started.sessionId);
      expect(yield* b.requesters.bind(started.sessionId, key.thumbprint)).toBe(own.requesterId);
      const next = yield* linkSession(b);
      expect(both[0]!.body).toContain(yield* b.requesters.bind(next.sessionId, key.thumbprint));
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect(
  "keeps its key across a restart, and replaces a damaged one without ending the link",
  () =>
    Effect.gen(function* () {
      const logged: Array<string> = [];
      const logger = Logger.make((options) => void logged.push(Logger.formatJson.log(options)));
      const texts: Array<string> = [];
      yield* Effect.scoped(
        Effect.gen(function* () {
          const b = yield* serveBox();
          const a = yield* makeLinking("laptop");
          const keyText = a.secrets.get("peer-link-identity").pipe(
            Effect.map((bytes) => new TextDecoder().decode(Option.getOrThrow(bytes))),
            Effect.tap((text) => Effect.sync(() => texts.push(text))),
          );
          yield* linkTo(a.links, b);
          const before = yield* a.asEngine;
          // The mask of the logs looks for exactly this text.
          const original = yield* keyText;
          expect(storedSecretsOf(new TextEncoder().encode(original))).toEqual([original]);

          const restarted = yield* makeLinking("laptop", a);
          yield* linkTo(restarted.links, b);
          const known = yield* restarted.asEngine;
          expect(known.namespace).toBe(before.namespace);

          const damaged = `${original.slice(0, 20)}-damaged`;
          texts.push(damaged);
          yield* a.secrets.set("peer-link-identity", new TextEncoder().encode(damaged));
          const recovered = yield* makeLinking("laptop", a);
          // Asked again, the peer keeps the link to its first key: the link goes on all the same.
          yield* a.sql`UPDATE peer_environment_links SET requester_id = NULL`;
          expect(yield* recovered.asEngine).toEqual(known);
          expect(yield* recovered.asEngine).toEqual(known);
          yield* linkTo(recovered.links, b);
          const renamed = yield* recovered.asEngine;
          expect(renamed.namespace).not.toBe(before.namespace);
          expect(renamed.proven).toHaveLength(1);
          expect(yield* keyText).not.toBe(damaged);
        }),
      ).pipe(
        Effect.provide(
          Layer.merge(
            NodeHttpServer.layerTest,
            Logger.layer([logger], { mergeWithExisting: false }),
          ),
        ),
      );
      expect(logged.join()).toContain("link key is damaged");
      expect(logged.filter((line) => line.includes("did not take this one's key"))).toHaveLength(1);
      for (const text of texts) expect(logged.join()).not.toContain(text);
    }),
);
