// @effect-diagnostics nodeBuiltinImport:off -- what is on trial is how real processes end.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodePlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, expect, it } from "@effect/vitest";
import { AutomationId, AutomationStorageError, type ManagedPolicyDocument } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as TestClock from "effect/testing/TestClock";

import * as AutomationHooks from "../automations/AutomationHooks.ts";
import * as Automations from "../automations/Automations.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { endLaunched, processIdentity } from "../process/launchedProcess.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as PublicDoor from "./PublicDoor.ts";
import { type FakeState, makeFakeTailscale, READY } from "./testing/fakeTailscale.ts";

const PLATFORM = HostProcess.Platform.defaultValue();
const BIN = NodePath.join(import.meta.dirname, "..", "bin.ts");
const ID = AutomationId.make("one");
const OTHER = AutomationId.make("two");
const FUNNEL = (port: number) => [
  "funnel",
  `--https=${port}`,
  "--set-path=/api/hooks",
  `http://127.0.0.1:PORT/api/hooks`,
];

/** What the addresses are in one database. */
interface Addresses {
  isOpen: boolean;
  takesCalls: boolean;
  allowsUnsigned?: boolean;
  /** Another automation's address is open too. */
  isOtherOpen?: boolean;
  /** The database does not answer. */
  isLost?: boolean;
}

/** One machine: its Tailscale, the folders of its servers, and those a test starts on them. */
const machine = Effect.gen(function* () {
  const directory = yield* Effect.acquireRelease(
    Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-door-"))),
    (path) => Effect.sync(() => NodeFS.rmSync(path, { recursive: true, force: true })),
  );
  const tailscale = makeFakeTailscale(directory);
  const home = NodePath.join(directory, "home");
  const address: Addresses = { isOpen: false, takesCalls: false };
  let reads = 0;
  const start = Effect.fnUntraced(function* (
    options: {
      readonly policy?: ManagedPolicyDocument;
      readonly home?: string;
      readonly address?: Addresses;
    } = {},
  ) {
    const its = options.address ?? address;
    const readsBefore = reads;
    const touches = yield* PubSub.unbounded<void>();
    const set = (next: Partial<Addresses>) =>
      Effect.sync(() => Object.assign(its, next)).pipe(
        Effect.andThen(PubSub.publish(touches, undefined)),
        Effect.asVoid,
      );
    const context = yield* Layer.build(
      PublicDoor.layer.pipe(
        Layer.provide(
          Layer.mock(AutomationHooks.AutomationHooks)({
            internet: Effect.suspend(() => {
              reads++;
              return its.isLost === true
                ? Effect.fail(new AutomationStorageError({ operation: "read", cause: "lost" }))
                : Effect.succeed({
                    open: [
                      ...(its.isOpen
                        ? [{ id: ID, allowsUnsigned: its.allowsUnsigned === true }]
                        : []),
                      ...(its.isOtherOpen === true ? [{ id: OTHER, allowsUnsigned: false }] : []),
                    ],
                    takesCalls: its.takesCalls,
                  });
            }),
            internetChanges: Stream.fromPubSub(touches),
            // What is unagreed here is not signed either.
            closeCopied: () => set({ isOpen: false, takesCalls: false, allowsUnsigned: false }),
            setInternet: ({ isOpen, allowsUnsigned = false }) =>
              Effect.as(set({ isOpen, takesCalls: isOpen, allowsUnsigned }), {
                path: "/api/hooks/auto-one/secret",
                hasKey: true,
                internet: { isOpen, allowsUnsigned },
              }),
          }),
        ),
        Layer.provide(
          Layer.mock(Automations.Automations)({
            touches: Stream.make(undefined, undefined),
            tasks: {} as never,
          }),
        ),
        Layer.provide(ServerSettings.layerTest({ automationsEnabled: true })),
        Layer.provide(ManagedPolicy.layerTest(options.policy)),
        Layer.provide(tailscale.layerSpawner),
        Layer.provideMerge(NodeHttpServer.layerTest),
        Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
        Layer.provide(ServerConfig.layerTest(directory, options.home ?? home)),
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodePlatformCrypto.layer)),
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
    /** It read the addresses as it was made and to claim them, acted on them, and read them again. */
    const settled = until(() => reads >= readsBefore + 4);
    return { door, set, becomes, settled, port: "port" in listens ? listens.port : 0 };
  });
  const ledger = NodePath.join(home, "userdata", "public-door.json");
  const readLedger = Effect.sync(() => JSON.parse(NodeFS.readFileSync(ledger, "utf8")).door);
  const rewriteLedger = (change: object) => {
    const written = JSON.parse(NodeFS.readFileSync(ledger, "utf8"));
    Object.assign(written.door, change);
    NodeFS.writeFileSync(ledger, JSON.stringify(written));
  };
  /** Opens the address as its owner does, on a server that then stops. */
  const openedOnce = Effect.gen(function* () {
    const { door, becomes } = yield* start();
    yield* door.setHook({ id: ID, isOpen: true });
    return yield* becomes("open");
  }).pipe(Effect.scoped);
  return {
    tailscale,
    address,
    home,
    directory,
    ledger,
    readLedger,
    rewriteLedger,
    openedOnce,
    start,
    /** How many times its servers read the addresses. */
    readCount: () => reads,
  };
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

/** All a server keeps, as `cp -r` leaves it elsewhere. */
const copied = (from: string, to: string) => {
  NodeFS.cpSync(from, to, { recursive: true });
  return to;
};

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
      const { tailscale, readLedger, openedOnce, start } = yield* machine;
      tailscale.become({ status: READY, serve: served(8443, "http://127.0.0.1:9", false) });
      assert.strictEqual((yield* openedOnce).origin, "https://box.tail1234.ts.net:10000");
      assert.lengthOf(tailscale.running(), 0);
      assert.deepStrictEqual(yield* readLedger, {
        open: [{ id: ID, allowsUnsigned: false }],
        servePort: 10_000,
        process: null,
      });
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
        const { tailscale, start } = yield* machine;
        const { door, becomes } = yield* start();
        yield* door.setHook({ id: ID, isOpen: true });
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
      const { rewriteLedger, readLedger, openedOnce, start } = yield* machine;
      yield* openedOnce;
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
      rewriteLedger({ process: { pid, identity } });
      yield* Effect.flatMap(start(), ({ becomes }) => becomes("open")).pipe(Effect.scoped);
      assert.strictEqual(left.signalCode, "SIGTERM");
      assert.isNull((yield* readLedger).process);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("a copy of its data leaves the first server's door alone, and opens none", () =>
    Effect.gen(function* () {
      const { tailscale, address, home, directory, start } = yield* machine;
      const first = yield* start();
      yield* first.door.setHook({ id: ID, isOpen: true });
      yield* first.becomes("open");
      NodeFS.writeFileSync(NodePath.join(home, "userdata", "statev2.sqlite"), "");
      const [command = 0] = tailscale.running();
      const all = copied(home, NodePath.join(directory, "all"));
      const alone = NodePath.join(directory, "alone", "userdata");
      NodeFS.mkdirSync(alone, { recursive: true });
      for (const name of NodeFS.readdirSync(NodePath.join(home, "userdata"))) {
        if (name.startsWith("statev2.sqlite")) {
          NodeFS.copyFileSync(NodePath.join(home, "userdata", name), NodePath.join(alone, name));
        }
      }
      for (const copy of [all, NodePath.dirname(alone)]) {
        const its = { ...address };
        yield* Effect.gen(function* () {
          const second = yield* start({ home: copy, address: its });
          yield* second.settled;
          yield* second.becomes("closed");
          assert.isFalse(its.isOpen);
        }).pipe(Effect.scoped);
        assert.deepStrictEqual(tailscale.running(), [command]);
      }
      assert.lengthOf(tailscale.changes(), 1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("opens nothing its owner did not open here, whatever the database says", () =>
    Effect.gen(function* () {
      const { tailscale, address, ledger, readLedger, openedOnce, start } = yield* machine;
      const staysShut = Effect.gen(function* () {
        const { becomes, settled } = yield* start();
        yield* settled;
        yield* becomes("closed");
        assert.isFalse(address.isOpen);
      }).pipe(Effect.scoped);
      yield* openedOnce;
      NodeFS.writeFileSync(ledger, "{");
      yield* staysShut;
      yield* openedOnce;
      yield* Effect.gen(function* () {
        const { door, becomes } = yield* start();
        yield* becomes("open");
        yield* door.setHook({ id: ID, isOpen: false });
        yield* becomes("closed");
      }).pipe(Effect.scoped);
      assert.deepStrictEqual((yield* readLedger).open, []);
      const opened = tailscale.changes().length;
      // An older backup of the database is put back, from when it was open.
      Object.assign(address, { isOpen: true, takesCalls: true });
      yield* staysShut;
      // Not read is not empty: nothing opens, and nothing closes for good either.
      Object.assign(address, { isOpen: true, takesCalls: true });
      NodeFS.rmSync(ledger);
      NodeFS.mkdirSync(ledger);
      yield* Effect.gen(function* () {
        const { door, becomes } = yield* start();
        assert.strictEqual(yield* refusal(door), "AutomationStorageError");
        assert.isTrue(address.isOpen);
        assert.lengthOf(tailscale.changes(), opened);
        // Read again at last, it opens for the next address without waiting.
        NodeFS.rmdirSync(ledger);
        yield* door.setHook({ id: ID, isOpen: true });
        yield* becomes("open");
      }).pipe(Effect.scoped);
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

  it.live("opens nothing in a folder put in place of the one it was opened in", () =>
    Effect.gen(function* () {
      const { tailscale, address, home, directory, openedOnce, start } = yield* machine;
      yield* openedOnce;
      // Kept, so that its inode is not given again.
      const data = NodePath.join(home, "userdata");
      NodeFS.renameSync(data, NodePath.join(directory, "before"));
      copied(NodePath.join(directory, "before"), data);
      const { becomes, settled } = yield* start();
      yield* settled;
      yield* becomes("closed");
      assert.isFalse(address.isOpen);
      assert.lengthOf(tailscale.changes(), 1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("takes back an agreement to unsigned calls that an older backup brings", () =>
    Effect.gen(function* () {
      const { address, readLedger, openedOnce, start } = yield* machine;
      const agreement = Effect.map(readLedger, ({ open }) => open);
      yield* Effect.gen(function* () {
        const { door, set, becomes } = yield* start();
        yield* door.setHook({ id: ID, isOpen: true, allowsUnsigned: true });
        yield* becomes("open");
        assert.deepStrictEqual(yield* agreement, [{ id: ID, allowsUnsigned: true }]);
        yield* set({ isOpen: false, takesCalls: false });
        yield* becomes("closed");
      }).pipe(Effect.scoped);
      // Its calls are signed now, and the agreement is gone.
      yield* openedOnce;
      assert.deepStrictEqual(yield* agreement, [{ id: ID, allowsUnsigned: false }]);
      address.allowsUnsigned = true;
      const { becomes, settled } = yield* start();
      yield* settled;
      yield* becomes("closed");
      assert.isFalse(address.isOpen);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("closes once it can read again that no address is open, though nothing else moves", () =>
    Effect.gen(function* () {
      const { tailscale, address, start } = yield* machine;
      const { door, set, becomes } = yield* start();
      yield* door.setHook({ id: ID, isOpen: true });
      yield* becomes("open");
      yield* set({ isOpen: false, takesCalls: false, isLost: true });
      address.isLost = false;
      yield* becomes("closed");
      assert.lengthOf(tailscale.running(), 0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("says which addresses are open, though another already keeps the door open", () =>
    Effect.gen(function* () {
      const { start } = yield* machine;
      const { door, set, becomes } = yield* start();
      const lists = (...addresses: ReadonlyArray<object>) =>
        door.changes.pipe(
          Stream.filter((each) => Equal.equals(each.addresses, addresses)),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
          Effect.timeout("20 seconds"),
        );
      const one = { id: ID, allowsUnsigned: false };
      const other = { id: OTHER, allowsUnsigned: false };
      yield* lists();
      yield* door.setHook({ id: ID, isOpen: true });
      const { addresses } = yield* becomes("open");
      assert.deepStrictEqual(addresses, [one]);
      yield* set({ isOtherOpen: true });
      assert.strictEqual((yield* lists(one, other)).state, "open");
      yield* set({ isOpen: false });
      assert.strictEqual((yield* lists(other)).state, "open");
      // Its automation is off: the address stays open, and nothing reaches it.
      yield* set({ takesCalls: false });
      assert.deepStrictEqual((yield* becomes("closed")).addresses, [other]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("tries less and less often to read them, and says once why it cannot", () => {
    const said: Array<string> = [];
    const logger = Logger.make(({ message }) => void said.push(String(message)));
    return Effect.gen(function* () {
      const { address, readCount, start } = yield* machine;
      address.isLost = true;
      yield* start();
      // As it is made, then on each of the two touches a start brings.
      yield* until(() => readCount() === 3);
      const triesIn = Effect.fnUntraced(function* (seconds: number) {
        const before = readCount();
        yield* TestClock.adjust(Duration.seconds(seconds));
        return readCount() - before;
      });
      const tries: Array<number> = [];
      for (const seconds of [5, 10, 20, 40, 59, 1, 60]) tries.push(yield* triesIn(seconds));
      assert.deepStrictEqual(tries, [1, 1, 1, 1, 0, 1, 1]);
      assert.lengthOf(
        said.filter((each) => each.includes("is not known")),
        1,
      );
    }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, Logger.layer([logger])]));
  });

  it.live("does not open while all of this server is public", () =>
    Effect.gen(function* () {
      const { tailscale, start } = yield* machine;
      const { set, becomes, settled, port } = yield* start();
      yield* settled;
      tailscale.become({ status: READY, serve: served(443, `http://127.0.0.1:${port}`, true) });
      yield* set({ isOpen: true, takesCalls: true });
      yield* becomes("blocked", "alreadyPublic");
      assert.deepStrictEqual(tailscale.changes(), []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("says why it stays closed once Tailscale refuses, and takes no port in use", () =>
    Effect.gen(function* () {
      const { tailscale, rewriteLedger, openedOnce, start } = yield* machine;
      yield* openedOnce;
      const taken = [8443, 10_000].map((port) => served(port, "http://127.0.0.1:9", false));
      const both = { TCP: Object.assign({}, ...taken.map((each) => each.TCP)) };
      for (const [state, problem] of [
        [{ status: READY, serve: both }, "portsTaken"],
        [{ status: READY, down: true }, "tailscaleStopped"],
        [{ status: READY, asks: true }, "funnelNotAllowed"],
      ] as const) {
        tailscale.become(state);
        rewriteLedger({ servePort: null });
        yield* Effect.flatMap(start(), ({ becomes }) => becomes("blocked", problem)).pipe(
          Effect.scoped,
        );
      }
      assert.lengthOf(tailscale.running(), 0);
      assert.deepStrictEqual(withoutPort(tailscale.changes()), [FUNNEL(8443), FUNNEL(8443)]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("stays closed where an organization forbids webhooks", () =>
    Effect.gen(function* () {
      const { tailscale, openedOnce, start } = yield* machine;
      yield* openedOnce;
      const { door, becomes, settled } = yield* start({
        policy: { schemaVersion: 1, organization: "Acme", limits: { webhookTasks: false } },
      });
      const refused = yield* Effect.flip(door.setHook({ id: ID, isOpen: true }));
      assert.deepInclude(refused, { problem: "blockedByPolicy", organization: "Acme" });
      yield* settled;
      const forbidden = yield* becomes("blocked", "blockedByPolicy");
      assert.strictEqual(forbidden.organization, "Acme");
      assert.lengthOf(tailscale.changes(), 1);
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
