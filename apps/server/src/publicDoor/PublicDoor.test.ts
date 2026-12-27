// @effect-diagnostics nodeBuiltinImport:off -- what is on trial is how real processes end.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodePlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, expect, it } from "@effect/vitest";
import { AutomationId, type ManagedPolicyDocument } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as SqlClient from "effect/sql/SqlClient";

import * as AutomationHooks from "../automations/AutomationHooks.ts";
import * as Automations from "../automations/Automations.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { endLaunched, processIdentity } from "../process/launchedProcess.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as PublicDoor from "./PublicDoor.ts";
import { type FakeState, makeFakeTailscale, READY } from "./testing/fakeTailscale.ts";

const PLATFORM = HostProcess.Platform.defaultValue();
const BIN = NodePath.join(import.meta.dirname, "..", "bin.ts");
const ID = AutomationId.make("one");
const FUNNEL = (port: number) => [
  "funnel",
  `--https=${port}`,
  "--set-path=/api/hooks",
  `http://127.0.0.1:PORT/api/hooks`,
];

/** One machine: its Tailscale, its database, and the servers a test starts on them. */
const machine = Effect.gen(function* () {
  const directory = yield* Effect.acquireRelease(
    Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-door-"))),
    (path) => Effect.sync(() => NodeFS.rmSync(path, { recursive: true, force: true })),
  );
  const tailscale = makeFakeTailscale(directory);
  const database = yield* Layer.build(SqlitePersistence.layerMemory);
  yield* runMigrations().pipe(Effect.provideContext(database));
  const sql = Context.get(database, SqlClient.SqlClient);
  const address = { isOpen: false, takesCalls: false };
  let reads = 0;
  const start = Effect.fnUntraced(function* (policy?: ManagedPolicyDocument) {
    const readsBefore = reads;
    const touches = yield* PubSub.unbounded<void>();
    const set = (next: Partial<typeof address>) =>
      Effect.sync(() => Object.assign(address, next)).pipe(
        Effect.andThen(PubSub.publish(touches, undefined)),
        Effect.asVoid,
      );
    const context = yield* Layer.build(
      PublicDoor.layer.pipe(
        Layer.provide(
          Layer.mock(AutomationHooks.AutomationHooks)({
            internet: Effect.sync(() => {
              reads++;
              return { ...address };
            }),
            internetChanges: Stream.fromPubSub(touches),
            setInternet: ({ isOpen }) =>
              Effect.as(set({ isOpen, takesCalls: isOpen }), {
                path: "/api/hooks/auto-one/secret",
                hasKey: true,
                internet: { isOpen, allowsUnsigned: false },
              }),
          }),
        ),
        Layer.provide(
          Layer.mock(Automations.Automations)({
            touches: Stream.make(undefined, undefined),
          }),
        ),
        Layer.provide(ServerSettings.layerTest({ automationsEnabled: true })),
        Layer.provide(ManagedPolicy.layerTest(policy)),
        Layer.provide(tailscale.layerSpawner),
        Layer.provideMerge(NodeHttpServer.layerTest),
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodePlatformCrypto.layer)),
        Layer.provide(Layer.succeedContext(database)),
      ),
    );
    const door = Context.get(context, PublicDoor.PublicDoor);
    const { address: listens } = Context.get(context, HttpServer.HttpServer);
    const becomes = (state: string, problem?: string) =>
      door.changes.pipe(
        Stream.filter((each) => each.state === state && each.problem === problem),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
        Effect.timeout("20 seconds"),
      );
    /** It read the addresses as it was made, acted on them, and then read them again. */
    const settled = until(() => reads >= readsBefore + 3);
    return { door, set, becomes, settled, port: "port" in listens ? listens.port : 0 };
  });
  return { tailscale, sql, address, start };
});

const until = (check: () => boolean) =>
  Effect.promise(() => expect.poll(check, { timeout: 10_000 }).toBe(true));
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const withoutPort = (commands: ReadonlyArray<ReadonlyArray<string>>) =>
  commands.map((args) => args.map((each) => each.replace(/127\.0\.0\.1:\d+/, "127.0.0.1:PORT")));
/** The guard: whoever started the command. */
const parentOf = (pid: number) =>
  Number(NodeFS.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]?.split(" ")[1]);
const served = (port: number, target: string, isOpen: boolean) => ({
  TCP: { [port]: { HTTPS: true } },
  Web: { [`box.tail1234.ts.net:${port}`]: { Handlers: { "/": { Proxy: target } } } },
  ...(isOpen ? { AllowFunnel: { [`box.tail1234.ts.net:${port}`]: true } } : {}),
});
const refusal = (door: PublicDoor.PublicDoor["Service"]) =>
  Effect.map(Effect.flip(door.setHook({ id: ID, isOpen: true })), (error) =>
    error._tag === "AutomationInternetError" ? error.problem : error._tag,
  );

// The command and its guard are POSIX here. Windows ends them by the same calls, not tried.
describe.skipIf(PLATFORM === "win32")("PublicDoor", () => {
  it.live("opens for the first address, closes with the last, and stays so after a restart", () =>
    Effect.gen(function* () {
      const { tailscale, start } = yield* machine;
      yield* Effect.gen(function* () {
        const { door, set, becomes } = yield* start();
        const asked = (headers: Record<string, string>) =>
          door.turnsAway(
            HttpServerRequest.fromWeb(new Request("http://127.0.0.1/ws", { headers })),
          );
        const internet = { "Tailscale-Funnel-Request": "?1" };
        yield* becomes("closed");
        assert.isFalse(asked(internet));
        yield* door.setHook({ id: ID, isOpen: true });
        const open = yield* becomes("open");
        assert.strictEqual(open.origin, "https://box.tail1234.ts.net:8443");
        assert.lengthOf(tailscale.running(), 1);
        assert.isTrue(asked(internet));
        assert.isFalse(asked({}));
        // Paused by a person: nothing is left open, and its address keeps the lock on.
        yield* set({ takesCalls: false });
        yield* becomes("closed");
        assert.lengthOf(tailscale.running(), 0);
        assert.isTrue(asked(internet));
        yield* set({ isOpen: false });
        yield* until(() => !asked(internet));
      }).pipe(Effect.scoped);
      yield* Effect.gen(function* () {
        const { becomes, settled } = yield* start();
        yield* settled;
        yield* becomes("closed");
        assert.lengthOf(tailscale.running(), 0);
      }).pipe(Effect.scoped);
      // One command in all, and none that takes away what others set.
      assert.deepStrictEqual(withoutPort(tailscale.changes()), [FUNNEL(8443)]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("closes with its server, and opens again with the next on the same port", () =>
    Effect.gen(function* () {
      const { tailscale, address, sql, start } = yield* machine;
      Object.assign(address, { isOpen: true, takesCalls: true });
      tailscale.become({ status: READY, serve: served(8443, "http://127.0.0.1:9", false) });
      yield* Effect.gen(function* () {
        const { becomes } = yield* start();
        assert.strictEqual((yield* becomes("open")).origin, "https://box.tail1234.ts.net:10000");
      }).pipe(Effect.scoped);
      assert.lengthOf(tailscale.running(), 0);
      assert.deepStrictEqual(yield* sql`SELECT * FROM public_door`, [
        { id: 1, serve_port: 10_000, process_id: null, process_identity: null },
      ]);
      // 8443 is free now, but services know the address with the other.
      tailscale.become({ status: READY });
      yield* Effect.gen(function* () {
        const { becomes } = yield* start();
        assert.strictEqual((yield* becomes("open")).origin, "https://box.tail1234.ts.net:10000");
      }).pipe(Effect.scoped);
      tailscale.become({ status: READY, serve: served(10_000, "http://127.0.0.1:9", false) });
      yield* Effect.gen(function* () {
        const { becomes } = yield* start();
        yield* becomes("blocked", "portLost");
      }).pipe(Effect.scoped);
      assert.deepStrictEqual(withoutPort(tailscale.changes()), [FUNNEL(10_000), FUNNEL(10_000)]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live.skipIf(PLATFORM !== "linux")(
    "leaves no command behind when the guard is killed, and opens again",
    () =>
      Effect.gen(function* () {
        const { tailscale, address, start } = yield* machine;
        Object.assign(address, { isOpen: true, takesCalls: true });
        const { becomes } = yield* start();
        yield* becomes("open");
        const [first = 0] = tailscale.running();
        const guard = parentOf(first);
        assert.notStrictEqual(guard, process.pid);
        process.kill(guard, "SIGKILL");
        yield* until(() => !isAlive(first));
        yield* becomes("blocked", "failed");
        yield* becomes("open");
        assert.lengthOf(tailscale.running(), 1);
        assert.notInclude(tailscale.running(), first);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("closes when its server is killed at once", () =>
    Effect.gen(function* () {
      const { tailscale } = yield* machine;
      // Stands for the server: it holds the input of the guard, and nothing tells it that it ends.
      const program = `
        require("node:child_process").spawn(process.execPath, ${JSON.stringify([
          BIN,
          "__funnel-guard",
          tailscale.command,
          "funnel",
          "--https=8443",
          "--set-path=/api/hooks",
          "http://127.0.0.1:9/api/hooks",
        ])}, { detached: true, stdio: ["pipe", "ignore", "ignore"] });
        setInterval(() => {}, 1000);`;
      const server = NodeChildProcess.spawn(process.execPath, ["-e", program], { stdio: "ignore" });
      yield* until(() => tailscale.running().length === 1);
      server.kill("SIGKILL");
      yield* until(() => tailscale.running().length === 0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("ends the command a server left with its guard, and no other with its PID", () =>
    Effect.gen(function* () {
      const { sql, start } = yield* machine;
      const left = yield* Effect.acquireRelease(
        Effect.sync(() =>
          NodeChildProcess.spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]),
        ),
        (child) => Effect.sync(() => child.kill("SIGKILL")),
      );
      const pid = left.pid ?? 0;
      const identity = (yield* processIdentity(pid)) ?? "";
      assert.notStrictEqual(identity, "");
      assert.isTrue(yield* endLaunched({ pid, identity: `${identity}0` }));
      assert.isTrue(isAlive(pid));
      yield* sql`UPDATE public_door SET process_id = ${pid}, process_identity = ${identity}`;
      yield* Effect.andThen(
        start(),
        until(() => left.signalCode !== null),
      ).pipe(Effect.scoped);
      assert.strictEqual(left.signalCode, "SIGTERM");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("says what Tailscale lacks before it opens an address, and changes nothing", () =>
    Effect.gen(function* () {
      const { tailscale, address, start } = yield* machine;
      const { door, port } = yield* start();
      const { CapMap, ...self } = READY.Self;
      const capabilities = (left: string) => ({
        ...READY,
        Self: {
          ...self,
          CapMap: Object.fromEntries(Object.entries(CapMap).filter(([name]) => name !== left)),
        },
      });
      const states: ReadonlyArray<readonly [FakeState, string]> = [
        [{ status: READY, down: true }, "tailscaleStopped"],
        [{ status: { ...READY, BackendState: "Stopped" } }, "tailscaleStopped"],
        [{ status: { ...READY, Version: "1.100.3" } }, "tailscaleTooOld"],
        [{ status: capabilities("https") }, "httpsOff"],
        [{ status: capabilities("funnel") }, "funnelNotAllowed"],
        [{ status: READY, serve: served(443, `http://127.0.0.1:${port}`, true) }, "alreadyPublic"],
      ];
      for (const [state, problem] of states) {
        tailscale.become(state);
        assert.strictEqual(yield* refusal(door), problem);
      }
      assert.isFalse(address.isOpen);
      assert.deepStrictEqual(tailscale.changes(), []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("says why it stays closed once Tailscale refuses, and takes no port in use", () =>
    Effect.gen(function* () {
      const { tailscale, address, sql, start } = yield* machine;
      Object.assign(address, { isOpen: true, takesCalls: true });
      const taken = [8443, 10_000].map((port) => served(port, "http://127.0.0.1:9", false));
      const both = { TCP: Object.assign({}, ...taken.map((each) => each.TCP)) };
      for (const [state, problem] of [
        [{ status: READY, serve: both }, "portsTaken"],
        [{ status: READY, down: true }, "tailscaleStopped"],
        [{ status: READY, asks: true }, "funnelNotAllowed"],
      ] as const) {
        tailscale.become(state);
        yield* Effect.flatMap(start(), ({ becomes }) => becomes("blocked", problem)).pipe(
          Effect.scoped,
        );
        yield* sql`UPDATE public_door SET serve_port = NULL`;
      }
      assert.lengthOf(tailscale.running(), 0);
      assert.deepStrictEqual(withoutPort(tailscale.changes()), [FUNNEL(8443)]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("stays closed where an organization forbids webhooks", () =>
    Effect.gen(function* () {
      const { tailscale, address, start } = yield* machine;
      Object.assign(address, { isOpen: true, takesCalls: true });
      const { door, becomes, settled } = yield* start({
        schemaVersion: 1,
        organization: "Acme",
        limits: { webhookTasks: false },
      });
      const refused = yield* Effect.flip(door.setHook({ id: ID, isOpen: true }));
      assert.deepInclude(refused, { problem: "blockedByPolicy", organization: "Acme" });
      yield* settled;
      yield* becomes("closed");
      assert.deepStrictEqual(tailscale.changes(), []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

it.effect("the server the owner's devices use has nothing for the Internet", () =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const ask = (path: string, headers: Record<string, string>) =>
      client
        .get(path, { headers })
        .pipe(Effect.flatMap((answer) => Effect.map(answer.text, (text) => [answer.status, text])));
    assert.deepStrictEqual(yield* ask("/here", {}), [200, "home"]);
    for (const path of ["/here", "/nowhere"]) {
      assert.deepStrictEqual(yield* ask(path, { "Tailscale-Funnel-Request": "?1" }), [404, ""]);
    }
  }).pipe(
    Effect.provide(
      HttpRouter.serve(HttpRouter.add("GET", "/here", HttpServerResponse.text("home")), {
        disableListenLog: true,
        disableLogger: true,
        middleware: PublicDoor.keepsInternetOut,
      }).pipe(
        Layer.provide(
          Layer.mock(PublicDoor.PublicDoor)({
            turnsAway: ({ headers }) => headers["tailscale-funnel-request"] !== undefined,
          }),
        ),
        Layer.provideMerge(NodeHttpServer.layerTest),
      ),
    ),
  ),
);
