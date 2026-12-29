import { NodeHttpServer } from "@effect/platform-node";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ExecutionEnvironmentDescriptor } from "@yunoo/contracts";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { Tool, Toolkit } from "effect/ai";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as PeerLinks from "./PeerLinks.ts";
import {
  descriptorOf,
  layerLinkingEnvironment,
  linkTo,
  servePeer,
  type ServedPeer,
} from "./PeerLinks.testkit.ts";
import * as PeerMcpClient from "./PeerMcpClient.ts";

const Caller = Schema.Struct({ sessionId: Schema.String });
const CallerToolkit = Toolkit.make(
  Tool.make("caller", {
    description: "Reports the session a call came over.",
    success: Caller,
    dependencies: [McpInvocationContext.McpInvocationContext],
  }),
  Tool.make("hold", {
    description: "Reports the session a call came over, once it is let go.",
    success: Caller,
    dependencies: [McpInvocationContext.McpInvocationContext],
  }),
);

const box = descriptorOf("environment-box", "Box", { linkRequester: true });
const olderBox = descriptorOf("environment-box", "Box");

const serveBox = (descriptor: ExecutionEnvironmentDescriptor = box) =>
  Effect.gen(function* () {
    const held = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const caller = Effect.map(McpInvocationContext.McpInvocationContext, (scope) => ({
      sessionId: scope.client?.sessionId ?? "none",
    }));
    const peer = yield* servePeer(
      descriptor,
      McpHttpServer.toolkitRegistration(
        CallerToolkit,
        McpToolAccess.toLayer(CallerToolkit, {
          caller: McpToolAccess.reads(() => caller),
          hold: McpToolAccess.reads(() =>
            Deferred.succeed(held, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(caller),
            ),
          ),
        }),
      ),
    );
    return { ...peer, held, release };
  });

/** Started again when given what an earlier one kept. */
const makeLaptop = (kept?: {
  readonly secrets: ServerSecretStore.ServerSecretStore["Service"];
  readonly sql: SqlClient.SqlClient;
}) => {
  const laptop = descriptorOf("environment-laptop", "Laptop");
  return (
    kept === undefined
      ? layerLinkingEnvironment(laptop)
      : layerLinkingEnvironment(
          laptop,
          Layer.succeed(ServerSecretStore.ServerSecretStore, kept.secrets),
          Layer.succeed(SqlClient.SqlClient, kept.sql),
        )
  ).pipe(
    Layer.build,
    Effect.map((context) => {
      const client = Context.get(context, PeerMcpClient.PeerMcpClient);
      const secrets = Context.get(context, ServerSecretStore.ServerSecretStore);
      const sql = Context.get(context, SqlClient.SqlClient);
      const call = (tool: "caller" | "hold") =>
        client.call({
          environmentId: box.environmentId,
          tool,
          arguments: {},
          limits: { runtimeMode: "full-access", interactionMode: "default" },
          success: Caller,
        });
      return {
        links: Context.get(context, PeerLinks.PeerLinks),
        secrets,
        sql,
        caller: call("caller"),
        hold: call("hold"),
        /** The accesses this side still keeps to close, and whether it holds their tokens. */
        toClose: sql<{ secret_name: string }>`SELECT secret_name FROM peer_links_to_close`.pipe(
          Effect.flatMap(
            Effect.forEach(({ secret_name }) =>
              Effect.map(secrets.get(secret_name), (token) => Option.isSome(token)),
            ),
          ),
        ),
      };
    }),
  );
};

const sessionIds = (peer: ServedPeer) =>
  peer.linkedSessions.pipe(
    Effect.map((sessions) => sessions.map((session): string => session.sessionId)),
  );

it.effect("a link made again closes the access it replaces, and no other", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const a = yield* makeLaptop();
      const other = yield* makeLaptop();
      yield* linkTo(a.links, b);
      const [first] = yield* sessionIds(b);
      yield* linkTo(other.links, b);
      const [theirs] = (yield* sessionIds(b)).filter((id) => id !== first);
      // An outside agent, and a phone paired by hand.
      yield* b.auth.issueMcpClientSession({
        label: "Outside agent",
        access: "auto",
        peerLink: false,
        client: { deviceType: "bot" },
      });
      yield* b.auth.issueSession({ label: "Phone" });
      const before = (yield* b.auth.listSessions()).map((session) => session.sessionId);
      expect(before).toHaveLength(4);

      yield* linkTo(a.links, b);
      const after = (yield* b.auth.listSessions()).map((session) => session.sessionId);
      expect(after).not.toContain(first);
      expect(before.filter((id) => !after.includes(id))).toEqual([first]);
      expect(after).toHaveLength(4);
      const second = (yield* a.caller).sessionId;
      expect(before).not.toContain(second);
      expect((yield* other.caller).sessionId).toBe(theirs);
      expect(yield* a.toClose).toEqual([]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("a link that is not made again leaves the one that worked", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const a = yield* makeLaptop();
      yield* linkTo(a.links, b);
      const [first] = yield* sessionIds(b);

      const wrongCode = yield* a.links
        .link({ url: b.url, pairingCode: "WRONG-CODE", access: "auto" })
        .pipe(Effect.flip);
      expect(wrongCode.reason).toBe("pairing_rejected");
      expect((yield* a.caller).sessionId).toBe(first);

      // It signs in, then its calls are refused: the new link does not work.
      yield* Ref.set(b.refusingCalls, true);
      const refused = yield* linkTo(a.links, b).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "PeerLinkError", reason: "unreachable" });
      yield* Ref.set(b.refusingCalls, false);
      expect((yield* a.caller).sessionId).toBe(first);
      // The access it was given is not left behind either.
      yield* a.links.closeReplaced;
      expect(yield* sessionIds(b)).toEqual([first]);
      expect(yield* a.toClose).toEqual([]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("a link stopped halfway leaves the one that worked, and no other access", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const a = yield* makeLaptop();
      yield* linkTo(a.links, b);
      const [first] = yield* sessionIds(b);

      const reached = yield* Deferred.make<void>();
      const answer = yield* Deferred.make<void>();
      yield* Ref.set(
        b.beforeCall,
        Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(answer))),
      );
      const linking = yield* linkTo(a.links, b).pipe(Effect.forkScoped);
      yield* Deferred.await(reached);
      expect(yield* sessionIds(b)).toHaveLength(2);
      yield* Ref.set(b.beforeCall, Effect.void);
      yield* Fiber.interrupt(linking);
      yield* Deferred.succeed(answer, undefined);

      expect((yield* a.caller).sessionId).toBe(first);
      yield* a.links.closeReplaced;
      expect(yield* sessionIds(b)).toEqual([first]);
      expect(yield* a.toClose).toEqual([]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

/** A laptop on a real database file, whose next transaction can be cut short. */
const makeLaptopOnFile = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-link-renewal-" });
  const database = yield* Layer.build(Sqlite.layerFromPath(path.join(directory, "state.sqlite")));
  const file = Context.get(database, SqlClient.SqlClient);
  const cut = { at: undefined as "BEGIN" | "COMMIT" | undefined, before: Effect.void };
  const withTransaction: typeof file.withTransaction = (body) =>
    Effect.withFiber((fiber) => {
      const { at, before } = cut;
      if (at === undefined) return file.withTransaction(body);
      cut.at = undefined;
      const stop = before.pipe(Effect.andThen(Effect.sync(() => fiber.interruptUnsafe())));
      return file.withTransaction(
        at === "BEGIN"
          ? Effect.andThen(stop, body)
          : // It has left by then, so the interrupt can no longer undo it.
            Effect.andThen(file.afterCommit(stop), body),
      );
    });
  const sql = new Proxy(file, {
    get: (target, key) =>
      key === "withTransaction" ? withTransaction : Reflect.get(target, key, target),
  });
  const { secrets } = yield* makeLaptop();
  return { ...(yield* makeLaptop({ secrets, sql })), cut };
}).pipe(Effect.provide(NodeServices.layer));

it.effect.each(["BEGIN", "COMMIT"] as const)(
  "a link stopped at its %s leaves one access that works, and no other",
  (at) =>
    Effect.scoped(
      Effect.gen(function* () {
        const b = yield* serveBox();
        const a = yield* makeLaptopOnFile;
        yield* linkTo(a.links, b);
        const [first] = yield* sessionIds(b);
        a.cut.at = at;
        const linking = yield* linkTo(a.links, b).pipe(Effect.forkScoped);
        expect((yield* Fiber.await(linking))._tag).toBe("Failure");
        expect(a.cut.at).toBeUndefined();

        yield* a.links.closeReplaced;
        const { sessionId } = yield* a.caller;
        expect(sessionId === first).toBe(at === "BEGIN");
        expect(yield* sessionIds(b)).toEqual([sessionId]);
        expect(yield* a.toClose).toEqual([]);
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("a link that was kept keeps its token, also when nothing more can be written", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const a = yield* makeLaptopOnFile;
      a.cut.at = "COMMIT";
      a.cut.before = a.sql`DROP TABLE peer_links_to_close`.pipe(Effect.asVoid, Effect.orDie);
      yield* linkTo(a.links, b).pipe(Effect.forkScoped, Effect.flatMap(Fiber.await));
      expect([(yield* a.caller).sessionId]).toEqual(yield* sessionIds(b));
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("an access noted to close is left alone while the link uses it", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const a = yield* makeLaptop();
      yield* linkTo(a.links, b);
      yield* a.sql`
        INSERT INTO peer_links_to_close (secret_name, environment_id, urls_json, expires_at)
        SELECT secret_name, environment_id, urls_json, expires_at FROM peer_environment_links
      `;
      const restarted = yield* makeLaptop(a);
      yield* restarted.links.closeReplaced;
      expect([(yield* restarted.caller).sessionId]).toEqual(yield* sessionIds(b));
      expect(yield* restarted.toClose).toEqual([]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("an access that could not be closed is closed once the machine is back", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const a = yield* makeLaptop();
      yield* linkTo(a.links, b);
      const [first] = yield* sessionIds(b);
      yield* Ref.set(b.revokeDown, true);
      yield* linkTo(a.links, b);
      // The new link works all the same.
      const second = (yield* a.caller).sessionId;
      expect(second).not.toBe(first);
      expect(yield* sessionIds(b)).toContain(first);
      expect(yield* a.toClose).toEqual([true]);

      // This side restarts meanwhile, and the link is even forgotten.
      const restarted = yield* makeLaptop(a);
      yield* restarted.links.closeReplaced;
      expect(yield* restarted.toClose).toEqual([true]);
      yield* Ref.set(b.revokeDown, false);
      yield* restarted.links.unlink(box.environmentId);
      yield* restarted.links.closeReplaced;
      expect(yield* sessionIds(b)).toEqual([]);
      expect(yield* restarted.toClose).toEqual([]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("the token to close goes only to the machine it is for", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const a = yield* makeLaptop();
      yield* linkTo(a.links, b);
      const [first] = yield* sessionIds(b);
      yield* Ref.set(b.revokeDown, true);
      yield* linkTo(a.links, b);

      yield* Ref.set(b.revokeDown, false);
      yield* Ref.set(b.descriptor, descriptorOf("environment-other", "Other"));
      yield* a.links.closeReplaced;
      expect(yield* sessionIds(b)).toContain(first);
      expect(yield* a.toClose).toEqual([true]);

      yield* Ref.set(b.descriptor, box);
      yield* a.links.closeReplaced;
      expect(yield* sessionIds(b)).not.toContain(first);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("an older machine that never closes an access keeps its link, until it expires", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox(olderBox);
      const a = yield* makeLaptop();
      yield* linkTo(a.links, b);
      yield* Ref.set(b.revokeDown, true);
      yield* TestClock.adjust("20 days");
      yield* linkTo(a.links, b);
      const second = (yield* a.caller).sessionId;
      yield* a.links.closeReplaced;
      expect(yield* a.toClose).toEqual([true]);

      // Ended there by itself: nothing is left to close, and its token goes.
      yield* TestClock.adjust("11 days");
      yield* a.links.closeReplaced;
      expect(yield* a.toClose).toEqual([]);
      expect((yield* a.caller).sessionId).toBe(second);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("a call on its way while the link is made again gets its answer", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const a = yield* makeLaptop();
      yield* linkTo(a.links, b);
      const [first] = yield* sessionIds(b);
      const held = yield* a.hold.pipe(Effect.forkScoped);
      yield* Deferred.await(b.held);
      yield* linkTo(a.links, b);
      expect(yield* sessionIds(b)).not.toContain(first);
      yield* Deferred.succeed(b.release, undefined);
      expect((yield* Fiber.join(held)).sessionId).toBe(first);
      expect((yield* a.caller).sessionId).not.toBe(first);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("a call that leaves with the closed access goes over the new link instead", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox();
      const a = yield* makeLaptop();
      yield* linkTo(a.links, b);
      const [first] = yield* sessionIds(b);
      expect((yield* a.caller).sessionId).toBe(first);
      // The call has read its link and is about to reach the machine when the link is replaced.
      yield* Ref.set(
        b.beforeCall,
        Ref.set(b.beforeCall, Effect.void).pipe(Effect.andThen(linkTo(a.links, b)), Effect.orDie),
      );
      const answered = (yield* a.caller).sessionId;
      expect(answered).not.toBe(first);
      expect(yield* sessionIds(b)).toEqual([answered]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);
