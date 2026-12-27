// @effect-diagnostics nodeBuiltinImport:off -- resolves this program's own entry point.
import * as NodeURL from "node:url";

import {
  type AutomationHook,
  type AutomationInternetDoor,
  AutomationInternetError,
  AutomationStorageError,
  type AutomationSetHookInternetInput,
} from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import {
  readTailscaleFunnelAccess,
  readTailscalePorts,
  type TailscaleCommandError,
  tailscaleDiagnosticOf,
  tailscaleFunnelCommand,
  type TailscalePorts,
  type TailscaleStatusParseError,
} from "@yunoo/tailscale";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Fiber from "effect/Fiber";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as Digest from "effect/crypto/Digest";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as SqlClient from "effect/sql/SqlClient";

import * as AutomationHooks from "../automations/AutomationHooks.ts";
import * as Automations from "../automations/Automations.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { endLaunched, type LaunchedProcess, processIdentity } from "../process/launchedProcess.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { loopbackUrlHostForAddress } from "../startupAccess.ts";
import { makeDoorLedger } from "./doorLedger.ts";
import { listenPublicly, PUBLIC_LIMITS, PUBLIC_PATH } from "./publicListener.ts";

/** Why the door does not open, as `AutomationInternetDoor` names it. */
type Problem =
  | "tailscaleMissing"
  | "tailscaleStopped"
  | "tailscaleTooOld"
  | "httpsOff"
  | "funnelNotAllowed"
  | "notPermitted"
  | "portsTaken"
  | "portLost"
  | "alreadyPublic"
  | "failed";

/**
 * The way from the Internet to the automations whose owner opened their address: a server that
 * knows only those, and Tailscale Funnel in front of it for as long as one can take a call.
 */
export class PublicDoor extends Context.Service<
  PublicDoor,
  {
    /** Opens an automation's address to the Internet, or closes it. */
    readonly setHook: (
      input: AutomationSetHookInternetInput,
    ) => Effect.Effect<AutomationHook, Automations.AutomationError | AutomationInternetError>;
    /** What it is now, then on each change. */
    readonly changes: Stream.Stream<AutomationInternetDoor>;
    /**
     * Whether `request`, which came to the server the owner's devices use, came from the Internet
     * while an address is open to it. Then this server is to answer as if it had nothing.
     */
    readonly turnsAway: (request: HttpServerRequest.HttpServerRequest) => boolean;
  }
>()("yunoo/publicDoor/PublicDoor") {}

/** Funnel's ports but 443, where Yunoo itself is served to the owner's devices. */
const SERVE_PORTS = [8443, 10_000];
/** Set by Tailscale on what comes from the Internet, and taken off anything else that has it. */
const FUNNEL_HEADER = "tailscale-funnel-request";
/** Tailscale asks its control plane before it opens a port. */
const OPENS_WITHIN = Duration.seconds(30);
const LOOK_EVERY = Duration.seconds(30);
const RETRY_FIRST = Duration.seconds(5);
const RETRY_AT_MOST = Duration.minutes(1);
/** What the command says is kept to know why it failed, up to here. */
const SAID_AT_MOST = 16 * 1024;
/** Where Tailscale sends whoever has to allow Funnel first. The command then waits. */
const ASKS_TO_ALLOW = /https:\/\/login\.tailscale\.com\//;

const fromTailscale = (error: TailscaleCommandError | TailscaleStatusParseError): Problem => {
  if (error._tag === "TailscaleCommandSpawnError") return "tailscaleMissing";
  if (error._tag !== "TailscaleCommandExitError") return "failed";
  switch (error.stderrDiagnostic) {
    case "not-running":
    case "not-logged-in":
      return "tailscaleStopped";
    case "permission-denied":
      return "notPermitted";
    default:
      return "failed";
  }
};

const fromCommand = (said: string): Problem => {
  if (ASKS_TO_ALLOW.test(said)) return "funnelNotAllowed";
  switch (tailscaleDiagnosticOf(said)) {
    case "not-running":
    case "not-logged-in":
      return "tailscaleStopped";
    case "permission-denied":
      return "notPermitted";
    default:
      return /listener already exists/i.test(said) ? "portLost" : "failed";
  }
};

const readPorts = readTailscalePorts.pipe(Effect.mapError(fromTailscale));

/** What Tailscale is ready for, or the first thing it lacks. */
const readAccess = Effect.gen(function* () {
  const access = yield* readTailscaleFunnelAccess.pipe(Effect.mapError(fromTailscale));
  if (!access.running) return yield* Effect.fail<Problem>("tailscaleStopped");
  if (!access.recentEnough) return yield* Effect.fail<Problem>("tailscaleTooOld");
  if (access.host === null) return yield* Effect.fail<Problem>("httpsOff");
  if (!SERVE_PORTS.some(access.allowsPort)) return yield* Effect.fail<Problem>("funnelNotAllowed");
  return { host: access.host, allowsPort: access.allowsPort };
});

/** The port services were given stays theirs: when another app took it, no other replaces it. */
const portFor = (
  given: number | null,
  allowsPort: (port: number) => boolean,
  { inUse }: TailscalePorts,
): Effect.Effect<number, Problem> => {
  if (given !== null) {
    if (inUse.has(given)) return Effect.fail("portLost");
    return allowsPort(given) ? Effect.succeed(given) : Effect.fail("funnelNotAllowed");
  }
  const free = SERVE_PORTS.find((port) => allowsPort(port) && !inUse.has(port));
  return free === undefined ? Effect.fail("portsTaken") : Effect.succeed(free);
};

/** In front of the server the owner's devices use: it has nothing to say to the Internet. */
export const keepsInternetOut = Effect.fnUntraced(function* <E, R>(
  // Hot path: every request goes through it, and has its own span.
  answer: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) {
  const door = yield* PublicDoor;
  const request = yield* HttpServerRequest.HttpServerRequest;
  return door.turnsAway(request) ? HttpServerResponse.empty({ status: 404 }) : yield* answer;
});

interface DoorOptions {
  /** What starts the guard, before the command it is to run. */
  readonly guard: ReadonlyArray<string>;
}

const make = Effect.fn("PublicDoor.make")(function* (options: DoorOptions) {
  const ledger = yield* makeDoorLedger;
  const hooks = yield* AutomationHooks.AutomationHooks;
  const automations = yield* Automations.Automations;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const managedPolicy = yield* ManagedPolicy.ManagedPolicy;
  const server = yield* HttpServer.HttpServer;
  const platform = yield* HostProcess.Platform;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const services = yield* Effect.context<
    | AutomationHooks.AutomationHooks
    | SqlClient.SqlClient
    | Digest.Digest
    | FileSystem.FileSystem
    | ChildProcessSpawner.ChildProcessSpawner
  >();
  const forbiddenBy = ManagedPolicy.deniedBy(managedPolicy, "webhookTasks");

  const door = yield* SubscriptionRef.make<AutomationInternetDoor>({ state: "closed" });
  const say = (next: AutomationInternetDoor) =>
    SubscriptionRef.update(door, (last) => ({
      ...(last.origin === undefined || next.state === "closed" ? {} : { origin: last.origin }),
      ...(last.addresses === undefined ? {} : { addresses: last.addresses }),
      ...next,
    }));
  /** Said apart from the state, which stays the same when another address is open already. */
  const sayAddresses = (addresses: NonNullable<AutomationInternetDoor["addresses"]>) =>
    SubscriptionRef.updateSome(door, (last) =>
      Equal.equals(last.addresses, addresses) ? Option.none() : Option.some({ ...last, addresses }),
    );

  /** Ends the command a server that died left behind, and forgets it. */
  const endLeftBehind = Effect.gen(function* () {
    const left = ledger.state.process;
    if (left === null) return;
    const ended = yield* endLaunched(left);
    if (!ended) return yield* Effect.logWarning("Tailscale Funnel could not be ended", left);
    yield* ledger.update({ process: null });
  });

  /** Runs Funnel on `servePort` until the scope closes. Gives its end, which says why it came. */
  const launch = Effect.fnUntraced(function* (servePort: number, localPort: number) {
    let launched: LaunchedProcess | undefined;
    // Before the guard starts, so after it ended: it ends the command unless it was itself killed.
    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        if (launched !== undefined && !(yield* endLaunched(launched))) {
          return yield* Effect.logWarning("Tailscale Funnel could not be ended", launched);
        }
        yield* ledger.update({ process: null });
      }).pipe(Effect.ignore({ log: true })),
    );
    const [program = "", ...before] = options.guard;
    const guard = yield* spawner
      .spawn(
        ChildProcess.make(
          program,
          [
            ...before,
            ...tailscaleFunnelCommand({ platform, servePort, localPort, path: PUBLIC_PATH }),
          ],
          { env: { ELECTRON_RUN_AS_NODE: "1" }, extendEnv: true, forceKillAfter: "3 seconds" },
        ),
      )
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("The guard of Tailscale Funnel did not start", { error }).pipe(
            Effect.andThen(Effect.fail<Problem>("failed")),
          ),
        ),
      );
    let said = "";
    const asked = yield* Effect.forkScoped(
      guard.stderr.pipe(
        Stream.decodeText(),
        // Read to its end, or the command would wait for room to write.
        Stream.runForEach((text) =>
          Effect.sync(() => {
            if (said.length < SAID_AT_MOST) said += text;
          }),
        ),
        Effect.ignore,
      ),
    );
    const ended = Effect.gen(function* () {
      yield* guard.exitCode.pipe(Effect.ignore);
      yield* Fiber.join(asked).pipe(Effect.timeoutOption("1 second"));
      return yield* Effect.fail<Problem>(said === "" ? "failed" : fromCommand(said));
    });
    const pid = yield* guard.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runHead,
      Effect.map((line) => Number(Option.getOrElse(line, () => ""))),
      Effect.orElseSucceed(() => 0),
      Effect.timeoutOption(OPENS_WITHIN),
      Effect.map(Option.getOrElse(() => 0)),
    );
    if (!Number.isSafeInteger(pid) || pid <= 0) return yield* Effect.fail<Problem>("failed");
    const identity = yield* processIdentity(pid);
    // It ended at once, and says why; or it runs, and nobody could tell it from another later.
    if (identity === undefined) {
      return yield* ended.pipe(
        Effect.timeoutOrElse({
          duration: "2 seconds",
          orElse: () => Effect.fail<Problem>("failed"),
        }),
      );
    }
    launched = { pid, identity };
    yield* ledger.update({ process: launched });
    return { ended, asksToAllow: Effect.sync(() => ASKS_TO_ALLOW.test(said)) };
  });

  /** Whether Tailscale makes the server the owner's devices use public, and so all of Yunoo. */
  const isServerPublic = Effect.gen(function* () {
    const { address } = server;
    if (!("port" in address)) return false;
    const host = loopbackUrlHostForAddress(address).replace(/^\[|\]$/gu, "");
    return (yield* readPorts).isPublic({ host, port: address.port });
  });

  /** Opens the door and keeps it open. It only ends by failing, once it is closed again. */
  const holdOnce = Effect.gen(function* () {
    yield* endLeftBehind;
    const access = yield* readAccess;
    if (yield* isServerPublic) return yield* Effect.fail<Problem>("alreadyPublic");
    const given = ledger.state.servePort;
    const servePort = yield* portFor(given, access.allowsPort, yield* readPorts);
    const localPort = yield* listenPublicly(PUBLIC_LIMITS);
    yield* ledger.update({ servePort });
    const origin = `https://${access.host}:${servePort}`;
    const command = yield* launch(servePort, localPort);
    const isOurs = Effect.map(readPorts, (ports) =>
      ports.isFunnelTo(servePort, PUBLIC_PATH, { host: "127.0.0.1", port: localPort }),
    );
    const opened = Effect.gen(function* () {
      while (true) {
        if (yield* isOurs.pipe(Effect.orElseSucceed(() => false))) return;
        if (yield* command.asksToAllow) return yield* Effect.fail<Problem>("funnelNotAllowed");
        yield* Effect.sleep("500 millis");
      }
    }).pipe(
      Effect.timeoutOrElse({
        duration: OPENS_WITHIN,
        orElse: () => Effect.fail<Problem>("failed"),
      }),
    );
    yield* Effect.raceFirst(opened, command.ended);
    yield* say({ state: "open", origin });
    yield* Effect.logInfo("Automation addresses are open to the Internet", { servePort });
    const look = Effect.gen(function* () {
      yield* readAccess;
      if (yield* isServerPublic) return yield* Effect.fail<Problem>("alreadyPublic");
      // Someone else's service on this port would be public with ours.
      if (!(yield* isOurs)) return yield* Effect.fail<Problem>("portLost");
    }).pipe(
      // Tailscale that does not answer for once says nothing of the door.
      Effect.catchIf(
        (problem) => problem === "failed",
        () => Effect.void,
      ),
    );
    return yield* Effect.raceFirst(
      Effect.forever(Effect.andThen(Effect.sleep(LOOK_EVERY), look)),
      command.ended,
    );
  });

  /** Keeps the door open for as long as it runs, and tries again later when it cannot be. */
  const hold = Effect.gen(function* () {
    let wait = RETRY_FIRST;
    // Said once: a door that stays blocked says so until it opens, not in between two tries.
    yield* say({ state: "opening" });
    while (true) {
      const since = yield* Clock.currentTimeMillis;
      const end = yield* holdOnce.pipe(Effect.scoped, Effect.sandbox, Effect.flip);
      const failure = Option.getOrUndefined(Cause.findErrorOption(end));
      const problem = typeof failure === "string" ? failure : "failed";
      if (typeof failure !== "string") {
        yield* Effect.logWarning("Automation addresses could not be opened to the Internet", end);
      }
      yield* say({ state: "blocked", problem });
      yield* Effect.logInfo("Automation addresses are not open to the Internet", { problem });
      const lasted = (yield* Clock.currentTimeMillis) - since;
      if (lasted > Duration.toMillis(RETRY_AT_MOST)) wait = RETRY_FIRST;
      yield* Effect.sleep(wait);
      wait = Duration.min(Duration.times(wait, 2), RETRY_AT_MOST);
    }
  }).pipe(Effect.provideContext(services));

  /** Whether an address is open to the Internet, whatever becomes of the door. */
  let hasOpen = yield* hooks.internet.pipe(
    Effect.map(({ open }) => open.length > 0),
    // Not known yet: `settle` reads it again.
    Effect.orElseSucceed(() => true),
  );
  let holding: Fiber.Fiber<never> | undefined;
  const scope = yield* Effect.scope;

  /** One at a time: what reads the open addresses and the ledger, then changes one of them. */
  const inTurn = (yield* Semaphore.make(1)).withPermits(1);
  let isClaimed = false;
  /**
   * Takes up what the last server here left. An address that is open and that its owner did not
   * open here came with a copy or an older backup of the database: it closes. So does an agreement
   * to unsigned calls that its owner did not give here, or took back since.
   */
  const claim = Effect.gen(function* () {
    if (isClaimed) return;
    const { open } = yield* hooks.internet;
    yield* ledger.load;
    const here = new Map(ledger.state.open.map((each) => [each.id, each.allowsUnsigned]));
    const strangers = open.filter(({ id }) => !here.has(id)).map(({ id }) => id);
    const unagreed = open
      .filter(({ id, allowsUnsigned }) => allowsUnsigned && here.get(id) === false)
      .map(({ id }) => id);
    if (strangers.length + unagreed.length > 0) yield* hooks.closeCopied(strangers, unagreed);
    yield* endLeftBehind.pipe(Effect.ignore({ log: true }));
    isClaimed = true;
  }).pipe(Effect.provideContext(services));

  /** Reads what is open. One that closed would open again with an older backup, were it kept. */
  const readOpen = Effect.gen(function* () {
    const internet = yield* hooks.internet;
    const now = new Map(internet.open.map((each) => [each.id, each.allowsUnsigned]));
    const open = ledger.state.open
      .filter(({ id }) => now.has(id))
      .map(({ id, allowsUnsigned }) => ({
        id,
        allowsUnsigned: allowsUnsigned && now.get(id) === true,
      }));
    yield* ledger.update({ open }).pipe(Effect.ignore({ log: true }));
    return internet;
  });

  const retries = yield* PubSub.sliding<void>(1);
  let isRetrying = false;
  let retryIn = RETRY_FIRST;
  /** What went wrong the last time, until it goes well: said once, however long it lasts. */
  let lastWrong: string | undefined;
  const settle = Effect.gen(function* () {
    const takesCalls = yield* Effect.gen(function* () {
      yield* claim;
      const internet = yield* readOpen;
      // First: once the door opens, what comes to the other server from the Internet is turned away.
      hasOpen = internet.open.length > 0;
      yield* sayAddresses(internet.open);
      return internet.takesCalls;
    }).pipe(inTurn);
    retryIn = RETRY_FIRST;
    lastWrong = undefined;
    if (takesCalls && forbiddenBy === undefined) {
      if (holding === undefined) holding = yield* Effect.forkIn(hold, scope);
      return;
    }
    if (holding !== undefined) {
      yield* Fiber.interrupt(holding);
      holding = undefined;
      yield* Effect.logInfo("Automation addresses are closed to the Internet");
    }
    const next: AutomationInternetDoor =
      takesCalls && forbiddenBy !== undefined
        ? { state: "blocked", problem: "blockedByPolicy", organization: forbiddenBy }
        : { state: "closed" };
    if ((yield* SubscriptionRef.get(door)).state !== next.state) yield* say(next);
  }).pipe(
    Effect.catchCause(
      Effect.fnUntraced(function* (cause) {
        const wrong = Cause.pretty(cause);
        if (wrong !== lastWrong) {
          yield* Effect.logWarning(
            "Whether an address is open to the Internet is not known",
            cause,
          );
        }
        lastWrong = wrong;
        if (isRetrying) return;
        isRetrying = true;
        const wait = retryIn;
        retryIn = Duration.min(Duration.times(wait, 2), RETRY_AT_MOST);
        // Nothing else may touch it for long, and an address closed meanwhile would stay reachable.
        // Beside the rest: what does touch it meanwhile is acted on at once.
        yield* Effect.sleep(wait).pipe(
          Effect.andThen(Effect.sync(() => (isRetrying = false))),
          Effect.andThen(PubSub.publish(retries, undefined)),
          Effect.forkIn(scope),
        );
      }),
    ),
  );
  yield* forkParked(
    // The first touch comes at once: the last server may have left the door open.
    Stream.mergeAll(
      [
        automations.touches,
        hooks.internetChanges,
        serverSettings.streamChanges.pipe(Stream.map(() => undefined)),
        Stream.fromPubSub(retries),
      ],
      { concurrency: "unbounded" },
    ).pipe(Stream.runForEach(() => settle)),
  );

  /** Written before the address opens: one that is open and not in the ledger is a copy's. */
  const openHook = Effect.fnUntraced(
    function* (input: AutomationSetHookInternetInput) {
      yield* claim;
      const { open } = yield* hooks.internet;
      const { id } = input;
      const agreed = ledger.state.open.some((each) => each.id === id && each.allowsUnsigned);
      yield* ledger.update({
        open: [
          ...ledger.state.open.filter((each) => each.id !== id),
          { id, allowsUnsigned: agreed || input.allowsUnsigned === true },
        ],
        // The first one opened picks a port. Later ones share it: services were given its address.
        ...(open.length === 0 && holding === undefined ? { servePort: null } : {}),
      });
      return yield* hooks
        .setInternet(input)
        .pipe(Effect.onError(() => readOpen.pipe(Effect.ignore({ log: true }))));
    },
    inTurn,
    Effect.mapError((error) =>
      error._tag === "PlatformError" || error._tag === "SchemaError"
        ? new AutomationStorageError({ operation: "write", cause: error })
        : error,
    ),
  );

  return PublicDoor.of({
    setHook: Effect.fn("PublicDoor.setHook")(function* (input) {
      if (input.isOpen) {
        if (forbiddenBy !== undefined) {
          return yield* new AutomationInternetError({
            problem: "blockedByPolicy",
            organization: forbiddenBy,
          });
        }
        const isPublic = yield* Effect.andThen(readAccess, isServerPublic).pipe(
          Effect.mapError((problem) => new AutomationInternetError({ problem })),
        );
        if (isPublic) return yield* new AutomationInternetError({ problem: "alreadyPublic" });
        return yield* openHook(input);
      }
      return yield* hooks.setInternet(input);
    }, Effect.provideContext(services)),
    changes: SubscriptionRef.changes(door),
    turnsAway: (request) => hasOpen && request.headers[FUNNEL_HEADER] !== undefined,
  });
});

export const layer = Layer.effect(
  PublicDoor,
  Effect.gen(function* () {
    // In a bundle import.meta.url is bin.mjs; development and tests use this source module.
    const entry = NodeURL.fileURLToPath(
      new URL(import.meta.url.endsWith(".ts") ? "../bin.ts" : "./bin.mjs", import.meta.url),
    );
    return yield* make({
      guard: [
        yield* HostProcess.ExecutablePath,
        ...((yield* HostProcess.IsExecutable) ? [] : [entry]),
        "__funnel-guard",
      ],
    });
  }),
);
