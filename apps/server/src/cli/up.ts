import { AuthStandardClientScopes } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as NetService from "@yunoo/shared/Net";
import {
  buildTailscaleHttpsBaseUrl,
  DEFAULT_TAILSCALE_SERVE_PORT,
  disableTailscaleServe,
  holdsTailscaleServeRoot,
  readTailscaleOperatorUser,
  readTailscaleServeRootHolder,
  readTailscaleStatus,
} from "@yunoo/tailscale";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Console from "effect/Console";
import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schedule from "effect/Schedule";
import { Command, Flag, GlobalFlag, Prompt } from "effect/cli";
import * as CliError from "effect/cli/CliError";
import { FetchHttpClient, HttpClient } from "effect/http";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import {
  type VendorCliInstallDriver,
  vendorCliBinary,
  vendorCliInstallCommand,
  vendorCliInstallDirectories,
} from "@yunoo/shared/vendorCliInstall";

import packageJson from "../../package.json" with { type: "json" };
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as BootService from "../cloud/bootService.ts";
import { compareExactServiceVersions } from "../cloud/serviceProtocol.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { readPersistedServerRuntimeState } from "../serverRuntimeState.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import { resolveHostCliCommand } from "./invocation.ts";
import {
  checkPairProtocol,
  directPairingNotes,
  type DiscoveredPairTarget,
  discoverPairTarget,
  formatPairingLink,
  formatPairingNotes,
  issuePairingLink,
  MagicDnsNameMissingError,
  resolveDirectPairingBaseUrl,
  resolveTailscalePairingBase,
  TailscaleOperatorRequiredError,
  TailscaleServeNotEnabledError,
} from "./pair.ts";
import * as CliService from "./service.ts";

type Access = "tailscale" | "ssh" | "lan";

/** How other devices reach this machine now. */
interface Setup {
  readonly service: BootService.BootServiceStatus;
  readonly access: Access;
  readonly lan: boolean;
  /** An installed service with no YUNOO_LAN or YUNOO_HOST keeps the old default: on. */
  readonly lanFromOldDefault: boolean;
  readonly host: string | undefined;
  readonly tailscaleServe: boolean;
  readonly tailscaleServePort: number;
  readonly tailscaleUrl: string | null;
}

/** The access settings in `service.env` entries, parsed as the server parses them. */
export const readAccessEnv = (entries: Readonly<Record<string, string>>) =>
  Config.all({
    lan: Config.Boolean("YUNOO_LAN").pipe(Config.option),
    tailscaleServe: Config.Boolean("YUNOO_TAILSCALE_SERVE").pipe(Config.withDefault(false)),
    tailscaleServePort: Config.Port("YUNOO_TAILSCALE_SERVE_PORT").pipe(
      Config.withDefault(DEFAULT_TAILSCALE_SERVE_PORT),
    ),
  }).parse(ConfigProvider.fromEnv({ env: entries }));

const readTailscaleUrl = (servePort: number) =>
  readTailscaleStatus.pipe(
    Effect.map((status) =>
      status.magicDnsName === null
        ? null
        : buildTailscaleHttpsBaseUrl({ magicDnsName: status.magicDnsName, servePort }).replace(
            /\/$/u,
            "",
          ),
    ),
    Effect.orElseSucceed(() => null),
  );

const readSetup = Effect.fn("cli.up.read_setup")(function* () {
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const service = yield* (yield* BootService.BootService).status;
  const { entries } = yield* CliService.readServiceEnv(baseDir);
  const env = yield* readAccessEnv(entries);
  // Another home's service doesn't read this home's service.env.
  const servesThisHome = service.installed && service.otherBaseDir === undefined;
  const lan = Option.getOrElse(env.lan, () => servesThisHome);
  return {
    service,
    access: lan ? "lan" : env.tailscaleServe ? "tailscale" : "ssh",
    lan,
    lanFromOldDefault: Option.isNone(env.lan) && servesThisHome && entries.YUNOO_HOST === undefined,
    host: entries.YUNOO_HOST,
    tailscaleServe: env.tailscaleServe,
    tailscaleServePort: env.tailscaleServePort,
    tailscaleUrl: env.tailscaleServe ? yield* readTailscaleUrl(env.tailscaleServePort) : null,
  } satisfies Setup;
});

const accessEnv = (access: Access) => ({
  YUNOO_LAN: String(access === "lan"),
  YUNOO_TAILSCALE_SERVE: String(access === "tailscale"),
});

/**
 * The loopback address Tailscale Serve forwards to for this home's server. Its last runtime state
 * names the port; a clean stop clears that state, and the server then took its route down itself.
 */
const serveTarget = (serverRuntimeStatePath: string) =>
  readPersistedServerRuntimeState(serverRuntimeStatePath).pipe(
    Effect.orElseSucceed(() => Option.none()),
    Effect.map((state) => ({
      host: "127.0.0.1",
      port: Option.match(state, {
        onNone: () => ServerConfig.DEFAULT_PORT,
        onSome: (value) => value.port,
      }),
    })),
  );

/** Whether Tailscale Serve still holds the root route `yunoo up` made on `servePort` for this home's server. */
export const holdsOwnTailscaleServe = Effect.fn("cli.up.holds_own_tailscale_serve")(
  function* (input: { readonly serverRuntimeStatePath: string; readonly servePort: number }) {
    const target = yield* serveTarget(input.serverRuntimeStatePath);
    return yield* holdsTailscaleServeRoot(input.servePort, target).pipe(
      Effect.orElseSucceed(() => false),
    );
  },
);

/** Turns off the route `holdsOwnTailscaleServe` finds, and no other. */
export const removeOwnTailscaleServe = Effect.fn("cli.up.remove_own_tailscale_serve")(
  function* (input: { readonly serverRuntimeStatePath: string; readonly servePort: number }) {
    if (!(yield* holdsOwnTailscaleServe(input))) return false;
    yield* disableTailscaleServe({ servePort: input.servePort });
    return true;
  },
);

const SUDO_GROUPS = ["sudo", "wheel", "admin"];

/** The `yunoo` user the install creates has no sudo; root needs none. Unknown counts as having it. */
const tailscaleUpCommand = Effect.fn("cli.up.tailscale_up_command")(function* () {
  if ((yield* HostProcess.UserId) === 0) return "tailscale up";
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const groups = yield* spawner
    .string(ChildProcess.make("id", ["-nG"], { stdin: "ignore", stderr: "ignore" }))
    .pipe(Effect.option);
  const hasSudo =
    Option.isNone(groups) || groups.value.split(/\s+/).some((group) => SUDO_GROUPS.includes(group));
  return hasSudo ? "sudo tailscale up" : null;
});

const tailscaleNotInstalled = (upCommand: string | null, user: string) =>
  upCommand === null
    ? `Tailscale is not installed. As root, run these, then run yunoo up again as ${user}:\n    curl -fsSL https://tailscale.com/install.sh | sh\n    tailscale up\n    tailscale set --operator=${user}`
    : `Tailscale is not installed. Run these, then run yunoo up again:\n    curl -fsSL https://tailscale.com/install.sh | sh\n    ${upCommand}`;
const tailscaleNotConnected = (upCommand: string | null, user: string) =>
  upCommand === null
    ? `Tailscale is not connected. As root, run tailscale up and tailscale set --operator=${user}, then run yunoo up again as ${user}.`
    : `Tailscale is not connected. Run ${upCommand}, then run yunoo up again.`;

const tailscaleRefused = (userMessage: string) =>
  new CliError.UserError({ cause: "tailscale", userMessage });

const servePortTaken = (servePort: number, serviceEnvPath: string) =>
  tailscaleRefused(
    `HTTPS port ${String(servePort)} on the tailnet already serves something else. Set YUNOO_TAILSCALE_SERVE_PORT in ${serviceEnvPath} to publish yunoo on another port, then run yunoo up again.`,
  );

/** What Tailscale Serve needs, checked before anything changes or restarts. */
const checkTailscale = Effect.fn("cli.up.check_tailscale")(function* (input: {
  readonly serverRuntimeStatePath: string;
  readonly servePort: number;
  readonly serviceEnvPath: string;
}) {
  const upCommand = yield* tailscaleUpCommand();
  const user = (yield* HostProcess.Username) ?? "yunoo";
  const status = yield* readTailscaleStatus.pipe(
    Effect.mapError((error) =>
      tailscaleRefused(
        error._tag === "TailscaleCommandSpawnError"
          ? tailscaleNotInstalled(upCommand, user)
          : tailscaleNotConnected(upCommand, user),
      ),
    ),
  );
  if (status.running === false)
    return yield* tailscaleRefused(tailscaleNotConnected(upCommand, user));
  if (status.magicDnsName === null) {
    return yield* tailscaleRefused(new MagicDnsNameMissingError().message);
  }
  if (status.httpsServeEnabled === false) {
    return yield* tailscaleRefused(new TailscaleServeNotEnabledError().message);
  }
  // Only Linux tailscaled has an operator, and root needs none.
  if ((yield* HostProcess.Platform) === "linux" && (yield* HostProcess.UserId) !== 0) {
    const operator = yield* readTailscaleOperatorUser.pipe(Effect.option);
    if (Option.isSome(operator) && operator.value !== (yield* HostProcess.Username)) {
      return yield* tailscaleRefused(
        upCommand === null
          ? `Tailscale refused the Serve config because ${user} is not its operator. As root, run tailscale set --operator=${user}, then run yunoo up again as ${user}.`
          : new TailscaleOperatorRequiredError({ cause: "no operator" }).message,
      );
    }
  }
  const holder = yield* readTailscaleServeRootHolder(
    input.servePort,
    yield* serveTarget(input.serverRuntimeStatePath),
  ).pipe(Effect.orElseSucceed(() => "none" as const));
  if (holder === "other") return yield* servePortTaken(input.servePort, input.serviceEnvPath);
});

const ACCESS_CHOICES: ReadonlyArray<{ readonly title: string; readonly value: Access }> = [
  {
    title:
      "Tailscale (recommended): private HTTPS on your tailnet, for the desktop app and the web",
    value: "tailscale",
  },
  {
    title: "SSH from the desktop app: nothing is opened, the app connects over SSH",
    value: "ssh",
  },
  {
    title: "Local network: plain HTTP on your LAN and tailnet, a pairing code is the only lock",
    value: "lan",
  },
];

/** The commands hints name, run with the caller's --base-dir and launcher. */
const resolveHints = Effect.fn("cli.up.resolve_hints")(function* (baseDir: Option.Option<string>) {
  const baseDirArgs = Option.match(baseDir, {
    onNone: () => [],
    onSome: (dir) => ["--base-dir", dir],
  });
  const command = (subcommand: string, args: ReadonlyArray<string> = []) =>
    Effect.map(resolveHostCliCommand(subcommand, [...baseDirArgs, ...args]), (r) => r.command);
  return {
    pair: yield* command("pair"),
    up: yield* command("up"),
    upNoLan: yield* command("up", ["--no-lan"]),
  };
});
type Hints = Effect.Success<ReturnType<typeof resolveHints>>;

const formatSetup = (setup: Setup, hints: Hints) => {
  const { service } = setup;
  // This home's access settings reach no service, so only the service is shown.
  if (service.otherBaseDir !== undefined) {
    return [
      `  ${"Service".padEnd(15)}installed for another yunoo home · ${service.otherBaseDir}`,
      "",
      `Pass \`${BootService.formatBootServiceBaseDirOption(service.otherBaseDir)}\` to manage it.`,
    ].join("\n");
  }
  const rows: ReadonlyArray<readonly [string, string]> = [
    [
      "Service",
      !service.supported
        ? "unavailable"
        : service.installed
          ? `installed · yunoo@${service.installedVersion ?? packageJson.version}`
          : "not installed",
    ],
    [
      "Access",
      setup.host !== undefined
        ? `overridden · YUNOO_HOST=${setup.host}`
        : setup.access === "tailscale"
          ? `Tailscale · ${setup.tailscaleUrl ?? "not connected"}`
          : setup.access === "ssh"
            ? "SSH from the desktop app"
            : setup.lanFromOldDefault
              ? "local network · kept from an older install"
              : "local network · pairing code only",
    ],
  ];
  const notes = [
    ...(setup.host === undefined && setup.lan
      ? ["Anyone on your LAN or tailnet can reach the port. A pairing code is the only lock."]
      : []),
    ...(setup.lanFromOldDefault
      ? [`Older installs keep LAN access on. Turn it off: \`${hints.upNoLan}\`.`]
      : []),
  ];
  return [
    ...rows.map(([label, value]) => `  ${label.padEnd(15)}${value}`),
    ...(notes.length === 0 ? [] : ["", ...notes]),
  ].join("\n");
};

const formatNextSteps = Effect.fn("cli.up.format_next_steps")(function* (
  setup: Setup,
  hints: Hints,
  printedServeCommand: boolean,
  pairing: string | undefined,
) {
  if (setup.access === "ssh") {
    const user = (yield* HostProcess.Username) ?? "<user>";
    return `In the desktop app, open Settings → Environments → Add environment → SSH, or choose Connect to a yunoo server on the welcome screen of a new app, and enter ${user}@<this server>.`;
  }
  const tailscale =
    setup.access === "tailscale" && setup.tailscaleUrl !== null
      ? [
          printedServeCommand
            ? `Tailscale: ${setup.tailscaleUrl} once the serve command above runs.`
            : `Tailscale: ${setup.tailscaleUrl}`,
        ]
      : [];
  return [...tailscale, pairing ?? `Run \`${hints.pair}\` on this server to pair a device.`].join(
    "\n\n",
  );
});

const SERVER_DID_NOT_START = "The server did not start. Run `yunoo service status` to see why.";
const PAIRING_TTL_MINUTES = 5;

/** A restarted or new service needs a moment before it answers. */
const awaitServer = (baseDir: string) =>
  discoverPairTarget(baseDir).pipe(
    Effect.retry({ schedule: Schedule.spaced("1 second"), times: 30 }),
  );

interface TailscalePairingBase {
  readonly target: DiscoveredPairTarget;
  readonly baseUrl: string;
  readonly notes: ReadonlyArray<string>;
}

/** A one-time pairing link for the running service, why there is none, or nothing to fall back to `yunoo pair`. */
const formatPairing = Effect.fn("cli.up.format_pairing")(function* (input: {
  readonly baseDir: string;
  readonly explicitBaseDir: string | undefined;
  readonly tailscale: TailscalePairingBase | undefined;
  readonly hints: Hints;
}) {
  const target =
    input.tailscale?.target ??
    Option.getOrUndefined(yield* Effect.option(awaitServer(input.baseDir)));
  if (target === undefined) return SERVER_DID_NOT_START;
  return yield* Effect.gen(function* () {
    yield* checkPairProtocol(target, input.explicitBaseDir);
    const pairingBaseUrl =
      input.tailscale?.baseUrl ??
      resolveDirectPairingBaseUrl(target.state, yield* HostProcess.Platform);
    const issued = yield* issuePairingLink({
      target,
      pairingBaseUrl,
      logLevel: (yield* ServerConfig.ServerConfig).logLevel,
      scopes: AuthStandardClientScopes,
      ttl: Option.some(Duration.minutes(PAIRING_TTL_MINUTES)),
      label: Option.some("yunoo up"),
    });
    return [
      formatPairingLink(issued.pairingUrl),
      ...formatPairingNotes(input.tailscale?.notes ?? directPairingNotes(target, pairingBaseUrl)),
      "",
      `In the desktop app, open Settings → Environments → Add environment, or choose Connect to a yunoo server on the welcome screen of a new app, and paste the pairing URL. It works once and expires in ${String(PAIRING_TTL_MINUTES)} minutes. Run \`${input.hints.pair}\` for a new one.`,
    ].join("\n");
  }).pipe(
    Effect.catchTags({
      IncompatibleServerProtocolError: (error) => Effect.succeed(error.message),
    }),
    // The service is already set up, so a missing link only sends the user to `yunoo pair`.
    Effect.catch((error) =>
      Console.warn(`Could not create a pairing link: ${error.message}`).pipe(Effect.as(undefined)),
    ),
  );
});

const AGENTS: ReadonlyArray<{
  readonly name: string;
  readonly binary: string;
  readonly driver?: VendorCliInstallDriver;
}> = [
  { name: "Claude Code", binary: vendorCliBinary("claudeAgent"), driver: "claudeAgent" },
  { name: "Codex", binary: vendorCliBinary("codex"), driver: "codex" },
  { name: "Antigravity", binary: vendorCliBinary("antigravity"), driver: "antigravity" },
  { name: "OpenCode", binary: "opencode" },
];

const AGENT_LOOKUP_TIMEOUT = "5 seconds";

/**
 * Which binaries a login shell finds, on its own PATH and not this terminal's, plus the vendor
 * install folders: the service gets both when it launches an agent. A slow or stuck profile ends
 * the lookup and finds nothing.
 */
const binariesOnLoginPath = Effect.fn("cli.up.binaries_on_login_path")(function* (
  binaries: ReadonlyArray<string>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const platform = yield* HostProcess.Platform;
  const options = { stdin: "ignore", stderr: "ignore" } as const;
  const lookup =
    platform === "win32"
      ? Effect.forEach(binaries, (binary) =>
          spawner
            .exitCode(ChildProcess.make("where.exe", [binary], { ...options, stdout: "ignore" }))
            .pipe(Effect.map((code) => (code === 0 ? [binary] : []))),
        ).pipe(Effect.map((found) => found.flat()))
      : Effect.gen(function* () {
          const folders = vendorCliInstallDirectories({
            platform,
            home: yield* HostProcess.HomeDirectory,
            env: yield* HostProcess.Environment,
          }).join(":");
          const output = yield* spawner.string(
            ChildProcess.make(
              "sh",
              [
                "-lc",
                'PATH="$PATH:$1"; shift; for b; do command -v "$b" >/dev/null && echo "$b"; done',
                "sh",
                folders,
                ...binaries,
              ],
              options,
            ),
          );
          return output.split("\n").map((line) => line.trim());
        });
  const found = yield* lookup.pipe(
    Effect.timeout(AGENT_LOOKUP_TIMEOUT),
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
  );
  return new Set(found);
});

const SIGN_IN_COMMANDS: ReadonlyArray<{ readonly binary: string; readonly command: string }> = [
  { binary: vendorCliBinary("claudeAgent"), command: "claude auth login" },
  { binary: vendorCliBinary("codex"), command: "codex login" },
];

const signInHere = (
  agents: ReadonlyArray<{ readonly binary: string; readonly found: boolean }>,
) => {
  const commands = SIGN_IN_COMMANDS.filter(({ binary }) =>
    agents.some((agent) => agent.binary === binary && agent.found),
  ).map(({ command }) => command);
  return commands.length === 0
    ? "To sign in here, install an agent first."
    : `Or here: ${commands.join(", ")}.`;
};

const formatAgents = Effect.fn("cli.up.format_agents")(function* () {
  const hostPlatform = yield* HostProcess.Platform;
  const platform =
    hostPlatform === "win32" ? "windows" : hostPlatform === "darwin" ? "darwin" : "linux";
  const onPath = yield* binariesOnLoginPath(AGENTS.map((agent) => agent.binary));
  const agents = AGENTS.map((agent) => ({ ...agent, found: onPath.has(agent.binary) }));
  const missing = agents.filter((agent) => !agent.found);
  return [
    ...(missing.length === AGENTS.length
      ? ["No coding agent found. yunoo needs at least one to run threads.", ""]
      : []),
    "Agents on this server",
    ...agents.flatMap((agent) => [
      `  ${agent.name.padEnd(15)}${agent.found ? "found" : "not installed"}`,
      ...(!agent.found && agent.driver !== undefined
        ? [`    ${vendorCliInstallCommand(agent.driver, platform)}`]
        : []),
    ]),
    "",
    `Sign in after pairing, from the app: Settings → Providers. ${signInHere(agents)}`,
  ].join("\n");
});

const interactiveTerminal = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

const setUp = Effect.fn("cli.up")(function* (flags: {
  readonly baseDir: Option.Option<string>;
  readonly tailscale: boolean;
  readonly ssh: boolean;
  readonly lan: Option.Option<boolean>;
  readonly yes: boolean;
}) {
  const { baseDir, serverRuntimeStatePath } = yield* ServerConfig.ServerConfig;
  const service = yield* BootService.BootService;
  const baseDirArgs = Option.match(flags.baseDir, {
    onNone: () => [],
    onSome: (dir) => ["--base-dir", dir],
  });
  const lanFlag = Option.getOrUndefined(flags.lan);
  const named = new Set<Access>([
    ...(flags.tailscale ? (["tailscale"] as const) : []),
    ...(flags.ssh || lanFlag === false ? (["ssh"] as const) : []),
    ...(lanFlag === true ? (["lan"] as const) : []),
  ]);
  if (named.size > 1) {
    return yield* new CliError.UserError({
      cause: "access",
      userMessage: "Choose one of --tailscale, --ssh and --lan.",
    });
  }
  const chosen: Access | undefined = [...named][0];
  const hints = yield* resolveHints(flags.baseDir);
  const before = yield* readSetup();
  // Before any question or write: install would refuse only after both.
  if (before.service.otherBaseDir !== undefined) {
    return yield* new BootService.BootServiceOtherBaseDirError({
      installedBaseDir: before.service.otherBaseDir,
      baseDir,
    });
  }
  const interactive = !flags.yes && interactiveTerminal();
  // A service.env left by an uninstall must not turn Tailscale Serve back on.
  let access: Access = chosen ?? (before.service.installed ? before.access : "ssh");
  if (chosen === undefined && interactive) {
    if (before.service.installed)
      yield* Console.log(`Current setup
${formatSetup(before, hints)}
`);
    const initial = before.service.installed ? before.access : "tailscale";
    const picked = yield* Prompt.run(
      Prompt.Select({
        message: "How will your apps reach this server?",
        choices: ACCESS_CHOICES.map((choice) => ({
          ...choice,
          selected: choice.value === initial,
        })),
      }),
    ).pipe(Effect.catchTags({ QuitError: () => Effect.succeed(null) }));
    if (picked === null) return yield* Console.log("Nothing changed.");
    access = picked;
  } else if (chosen === undefined && !flags.yes && !before.service.installed) {
    return yield* new CliError.UserError({
      cause: "access",
      userMessage:
        "No terminal. Choose access with --tailscale, --ssh or --lan, or use --yes for the default. See `yunoo up --help`.",
    });
  }
  if (access !== "ssh" && access !== before.access) {
    const policy = yield* ManagedPolicy.ManagedPolicy;
    if (!ManagedLimits.allowsRemoteClients(policy)) {
      return yield* ManagedLimits.refuseRemoteClients(
        policy,
        access === "tailscale" ? "so Tailscale Serve cannot be turned on" : undefined,
      );
    }
  }
  const serviceEnvPath = (yield* CliService.readServiceEnv(baseDir)).path;
  if (access === "tailscale") {
    yield* checkTailscale({
      serverRuntimeStatePath,
      servePort: before.tailscaleServePort,
      serviceEnvPath,
    });
  }
  const { installedVersion } = before.service;
  const newer =
    installedVersion !== undefined &&
    compareExactServiceVersions(installedVersion, packageJson.version) > 0;
  // A running service reads service.env only when it starts.
  const changed =
    before.lan !== (access === "lan") || before.tailscaleServe !== (access === "tailscale");
  // Asked before anything changes, so a declined restart leaves service.env
  // matching what the running service read when it started.
  // A stopped service of this version is not current, so reconcile starts it;
  // a newer one is left alone and needs this restart to start.
  const stopped = before.service.problems?.includes("service-stopped") === true;
  const restart =
    before.service.installed && (before.service.current || newer) && (changed || stopped);
  // An older or broken service is reinstalled, which restarts it too.
  const update = before.service.installed && !before.service.current && !newer && !stopped;
  if ((restart || update) && interactive && !stopped) {
    const confirmed = yield* Prompt.run(
      Prompt.Confirm({
        message: update
          ? "Update and restart yunoo? Running agent turns will stop."
          : "Apply changes and restart? Running agent turns will stop.",
        initial: true,
      }),
    ).pipe(Effect.catchTags({ QuitError: () => Effect.succeed(false) }));
    if (!confirmed) return yield* Console.log("Nothing changed.");
  }

  const { entries: previous } = yield* CliService.readServiceEnv(baseDir);
  // Also with no service manager: the file records the choice that `yunoo status` shows.
  yield* CliService.writeServiceEnv(baseDir, accessEnv(access));
  // When the service step fails, an installed service still runs with the old
  // values, so the file goes back to match it.
  const restoreServiceEnv = before.service.installed
    ? CliService.writeServiceEnv(baseDir, {
        YUNOO_LAN: previous.YUNOO_LAN,
        YUNOO_TAILSCALE_SERVE: previous.YUNOO_TAILSCALE_SERVE,
      })
    : Effect.void;
  // A failed update or restart may still have started the service with the new
  // settings, so restart it once more on the old ones.
  const rollBack = before.service.installed
    ? restoreServiceEnv.pipe(Effect.andThen(service.restart.pipe(Effect.ignore)))
    : Effect.void;
  // Publishing comes after the service runs on the new settings, so a refusal takes back a
  // service this run installed as well.
  const undoPublish = before.service.installed
    ? rollBack
    : CliService.writeServiceEnv(baseDir, {
        YUNOO_LAN: previous.YUNOO_LAN,
        YUNOO_TAILSCALE_SERVE: previous.YUNOO_TAILSCALE_SERVE,
      }).pipe(Effect.andThen(service.uninstall.pipe(Effect.ignore)));
  if (before.host !== undefined) {
    yield* Console.warn(
      `YUNOO_HOST=${before.host} in service.env overrides the network choice. Remove it to apply it.`,
    );
  }

  let printedServeCommand = false;
  const printServeCommand = Effect.fn(function* (reason: string) {
    printedServeCommand = true;
    const { command } = yield* resolveHostCliCommand("serve", [
      ...baseDirArgs,
      // Explicit either way, so the shell's YUNOO_LAN or YUNOO_TAILSCALE_SERVE cannot override the choice.
      access === "lan" ? "--lan" : "--no-lan",
      access === "tailscale" ? "--tailscale-serve" : "--no-tailscale-serve",
    ]);
    yield* Console.log(`${reason} Keep this command running:\n  ${command}`);
    // A host wins over --lan and --no-lan, as it does in service.env.
    const shellHost = (yield* HostProcess.Environment).YUNOO_HOST;
    if (shellHost !== undefined) {
      yield* Console.warn(
        `YUNOO_HOST=${shellHost} in this shell overrides that choice. Unset it before you run the command.`,
      );
    }
  });
  let serviceRuns = false;
  if (!before.service.supported) {
    yield* printServeCommand("Background service unavailable.");
  } else {
    if (newer) {
      yield* Console.log(`Keeping installed service version yunoo@${installedVersion}.`);
    }
    if (update && !interactive) {
      yield* Console.log("Updating yunoo. Running agent turns will stop.");
    }
    const result = newer
      ? ({ changed: false } as const)
      : yield* CliService.reconcileService().pipe(
          Effect.catchTags({
            BootServicePrerequisiteError: (error) => Effect.succeed({ failed: error.message }),
            BootServiceUnsupportedError: (error) => Effect.succeed({ failed: error.message }),
          }),
          Effect.tapError(() => rollBack),
        );
    serviceRuns = !("failed" in result);
    if ("failed" in result && before.service.installed) {
      // The old service still runs, so a foreground server would clash with it.
      yield* restoreServiceEnv;
      yield* Console.log(
        `Service setup failed: ${result.failed} Fix that, then run \`${hints.up}\` again.`,
      );
    } else if ("failed" in result) {
      yield* printServeCommand(`Service setup failed: ${result.failed}`);
    } else if (result.changed) {
      yield* Console.log(CliService.formatServiceChange(result));
    } else if (restart) {
      {
        if (!interactive && !stopped) {
          yield* Console.log("Restarting yunoo. Running agent turns will stop.");
        }
        const outcome = yield* service.restart.pipe(Effect.tapError(() => rollBack));
        if (outcome === "queued") {
          yield* Console.log("Restart queued. This session will disconnect.");
        }
        if (outcome === "skipped") {
          yield* Console.log(
            "The installed service was not restarted. Run `yunoo service status` to see why.",
          );
        }
      }
    }
  }

  let tailscale: TailscalePairingBase | undefined;
  if (serviceRuns && access === "tailscale") {
    const target = yield* awaitServer(baseDir).pipe(
      Effect.tapError(() => undoPublish),
      Effect.mapError(() => tailscaleRefused(SERVER_DID_NOT_START)),
    );
    const { baseUrl, notes } = yield* resolveTailscalePairingBase({
      target,
      servePort: before.tailscaleServePort,
    }).pipe(
      Effect.tapError(() => undoPublish),
      Effect.mapError((error) =>
        error._tag === "ServePortOccupiedError" || error._tag === "ServesOtherEnvironmentError"
          ? servePortTaken(before.tailscaleServePort, serviceEnvPath)
          : tailscaleRefused(error.message),
      ),
    );
    tailscale = { target, baseUrl, notes };
  }
  if (serviceRuns && before.tailscaleServe && access !== "tailscale") {
    yield* removeOwnTailscaleServe({
      serverRuntimeStatePath,
      servePort: before.tailscaleServePort,
    }).pipe(
      Effect.catch((error) =>
        Console.warn(`Tailscale Serve could not be turned off: ${error.message}`),
      ),
    );
  }

  // A link printed by a script would sit in its logs, still usable.
  const pairing =
    serviceRuns && interactive && access !== "ssh"
      ? yield* formatPairing({
          baseDir,
          explicitBaseDir: Option.getOrUndefined(flags.baseDir),
          tailscale,
          hints,
        })
      : undefined;
  const after = yield* readSetup();
  yield* Console.log(`\n${yield* formatAgents()}`);
  yield* Console.log(
    // From what took effect: a failed service step can undo a choice.
    `\nThis machine\n${formatSetup(after, hints)}\n\n${yield* formatNextSteps(after, hints, printedServeCommand, pairing)}`,
  );
});

const runUpCommand = Effect.fn("cli.up.run")(function* <A, E>(
  flags: { readonly baseDir: Option.Option<string> },
  run: Effect.Effect<
    A,
    E,
    | BootService.BootService
    | ManagedPolicy.ManagedPolicy
    | ServerConfig.ServerConfig
    | ServerSecretStore.ServerSecretStore
    | ChildProcessSpawner.ChildProcessSpawner
    | HttpClient.HttpClient
    | NetService.NetService
    | Prompt.Environment
    | Digest.Digest
    | Mac.Mac
    | SecureRandom.SecureRandom
  >,
) {
  const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
    quietLogs: true,
  });
  const layerRuntime = Layer.mergeAll(
    ServerSecretStore.layer,
    CliService.layer(config),
    ManagedPolicy.layer,
  ).pipe(
    Layer.provideMerge(FetchHttpClient.layer),
    Layer.provideMerge(ServerConfig.layer(config)),
    Layer.provide(Layer.succeed(References.MinimumLogLevel, "Error")),
  );
  return yield* run.pipe(Effect.provide(layerRuntime));
});

export const upCommand = Command.make("up", {
  ...projectLocationFlags,
  tailscale: Flag.Boolean("tailscale").pipe(
    Flag.withDescription(
      "Reach this server over private HTTPS on your tailnet, with Tailscale Serve.",
    ),
    Flag.withDefault(false),
  ),
  ssh: Flag.Boolean("ssh").pipe(
    Flag.withDescription("Open nothing: the desktop app connects over SSH. Same as --no-lan."),
    Flag.withDefault(false),
  ),
  lan: Flag.Boolean("lan").pipe(
    Flag.withDescription(
      "Allow plain HTTP on your LAN and tailnet. Anyone there can reach the port; a pairing code is the only lock.",
    ),
    Flag.optional,
  ),
  yes: Flag.Boolean("yes").pipe(
    Flag.withDescription(
      "Ask nothing. Keep the access settings. A restart stops running agent turns.",
    ),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withShortDescription("Set up remote access and the yunoo background service."),
  Command.withDescription(
    "Set up remote access and the yunoo background service. An access flag (--tailscale, --ssh or --lan) skips the question. Without a terminal, a needed restart runs without asking and stops running agent turns.",
  ),
  Command.withExamples([
    { command: "yunoo up", description: "Choose remote access." },
    { command: "yunoo up --tailscale", description: "Reach it over HTTPS on your tailnet." },
    { command: "yunoo up --ssh", description: "Reach it over SSH from the desktop app." },
    { command: "yunoo up --lan", description: "Allow LAN access with pairing codes." },
    { command: "yunoo up --yes", description: "Take the defaults with no questions." },
    { command: "yunoo status --json", description: "Read the settings from a script." },
  ]),
  Command.withHandler((flags) => runUpCommand(flags, setUp(flags))),
);

/** `yunoo status --json`, for scripts and agents. */
const setupJson = (setup: Setup) =>
  JSON.stringify(
    {
      service: {
        supported: setup.service.supported,
        installed: setup.service.installed,
        installedVersion: setup.service.installedVersion ?? null,
        otherBaseDir: setup.service.otherBaseDir ?? null,
      },
      lan: {
        enabled: setup.lan,
        inheritedDefault: setup.lanFromOldDefault,
        hostOverride: setup.host ?? null,
      },
      access: setup.access,
      tailscaleUrl: setup.tailscaleUrl,
    },
    null,
    2,
  );

export const statusCommand = Command.make("status", {
  ...projectLocationFlags,
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Print the settings as JSON. Does not test connections."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription("Show service setup and remote access settings."),
  Command.withExamples([
    { command: "yunoo status", description: "Show the settings." },
    { command: "yunoo status --json", description: "Print them for scripts and agents." },
  ]),
  Command.withHandler(
    Effect.fn("cli.status")(function* (flags) {
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
        quietLogs: flags.json,
      });
      // Only what readSetup reads: no database.
      const setup = yield* readSetup().pipe(
        Effect.provide(
          Layer.merge(CliService.layer(config), ServerSecretStore.layer).pipe(
            Layer.provideMerge(ServerConfig.layer(config)),
          ),
        ),
      );
      if (flags.json) return yield* Console.log(setupJson(setup));
      const hints = yield* resolveHints(flags.baseDir);
      yield* Console.log(
        setup.service.otherBaseDir !== undefined
          ? `This machine\n${formatSetup(setup, hints)}`
          : `This machine\n${formatSetup(setup, hints)}\n\nChange access: \`${hints.up}\`.`,
      );
    }),
  ),
);
