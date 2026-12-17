import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as NetService from "@yunoo/shared/Net";
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Terminal from "effect/Terminal";
import * as TestClock from "effect/testing/TestClock";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";
import { FetchHttpClient } from "effect/http";
import { ChildProcessSpawner } from "effect/process";
import { afterEach, vi } from "vite-plus/test";

import packageJson from "../../package.json" with { type: "json" };
import * as BootService from "../cloud/bootService.ts";
import { ServerAuthPairingLinkCreationError } from "../auth/EnvironmentAuth.ts";
import * as Pair from "./pair.ts";
import { upsertServiceEnv } from "./service.ts";
import { statusCommand, upCommand } from "./up.ts";
import {
  makePersistedServerRuntimeState,
  persistServerRuntimeState,
} from "../serverRuntimeState.ts";
import { loginShell, serveStatus, TAILSCALE_STATUS } from "../testUtils/fakeSpawner.ts";

const DESCRIPTOR = {
  environmentId: "up-test-environment",
  label: "up-test",
  platform: { os: "linux", arch: "x64" },
  serverVersion: "0.0.1",
  orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
  capabilities: { repositoryIdentity: true },
};

const SERVICE = {
  supported: true,
  installed: true,
  current: true,
  unitPath: "/home/me/.config/systemd/user/yunoo.service",
  logPath: "/home/me/.yunoo/userdata/logs/boot-service.log",
} as const;

// Prompts run only when both streams are terminals.
const asTerminal = Effect.acquireRelease(
  Effect.sync(() =>
    [process.stdin, process.stdout].map((stream) => {
      const descriptor = Object.getOwnPropertyDescriptor(stream, "isTTY");
      Object.defineProperty(stream, "isTTY", { configurable: true, value: true });
      return { stream, descriptor };
    }),
  ),
  (saved) =>
    Effect.sync(() => {
      for (const { stream, descriptor } of saved) {
        if (descriptor === undefined) Reflect.deleteProperty(stream, "isTTY");
        else Object.defineProperty(stream, "isTTY", descriptor);
      }
    }),
);

/** Answers each question with `text`, or quits, as Escape does, when it is `"escape"`. */
const answering = (text: string) =>
  Terminal.make({
    columns: Effect.succeed(80),
    rows: Effect.succeed(24),
    size: Queue.unbounded<Terminal.Size, Cause.Done>(),
    readInput: Effect.gen(function* () {
      const input = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
      if (text === "escape") {
        yield* Queue.end(input);
        return input;
      }
      yield* Queue.offer(input, {
        input: Option.some(text),
        key: { name: text, ctrl: false, meta: false, shift: false },
      });
      return input;
    }),
    readLine: Effect.succeed(text),
    display: () => Effect.void,
  });

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer))(
  "yunoo up",
  (it) => {
    afterEach(() => vi.restoreAllMocks());

    it.effect.each<{
      readonly label: string;
      readonly installed: boolean;
      readonly status?: Partial<BootService.BootServiceStatus>;
      readonly installFails?: boolean;
      readonly restartFails?: boolean;
      readonly fails?: boolean;
      readonly reportStatus?: boolean;
      /** Runs as if in a terminal, answering each question with this text. */
      readonly answer?: string;
      /** Lines the run prints, with `<baseDir>` standing for the test's home. */
      readonly prints?: ReadonlyArray<string>;
      readonly omits?: string;
      /** Text in the warnings. */
      readonly warns?: string;
      /** Issuing the pairing link fails. */
      readonly pairingFails?: boolean;
      /** Binaries on the login shell's PATH. */
      readonly onPath?: ReadonlyArray<string> | "hangs";
      readonly json?: object;
      /** Tailscale's status and Serve status, or not installed when absent. */
      readonly tailscale?: {
        readonly status?: object;
        readonly serve?: object | null;
        readonly prefs?: object;
        readonly serveFails?: boolean;
      };
      /**
       * A yunoo server answers on 127.0.0.1:3773, and on the tailnet once Serve publishes it.
       * When false, none ever answers and the clock runs through the wait.
       */
      readonly serverRuns?: boolean;
      readonly platform?: NodeJS.Platform;
      /** The current user's groups, as `id -nG` prints them; unknown when absent. */
      readonly groups?: string;
      readonly uninstalls?: number;
      /** The Serve commands that ran, each as its arguments. */
      readonly serveChanges?: ReadonlyArray<ReadonlyArray<string>>;
      /** Text in the failure. */
      readonly error?: string;
      readonly env: string;
      readonly args: ReadonlyArray<string>;
      readonly installs: number;
      readonly restarts: number;
      readonly envAfter: string;
    }>([
      {
        label: "nothing changed",
        installed: true,
        env: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=false\n",
        args: ["--no-lan"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "the local network opens",
        prints: ["Run `yunoo pair --base-dir <baseDir>` on this server to pair a device."],
        omits: "Pairing URL",
        installed: true,
        env: "YUNOO_LAN=false\n",
        args: ["--lan"],
        installs: 0,
        restarts: 1,
        envAfter: "YUNOO_LAN=true\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "a new service starts with its settings",
        installed: false,
        env: "",
        args: ["--lan"],
        installs: 1,
        restarts: 0,
        envAfter: "YUNOO_LAN=true\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "SSH installs the service and names the desktop app's steps",
        prints: [
          "Access         SSH from the desktop app",
          "In the desktop app, open Settings → Environments → Add environment → SSH, or choose Connect to a Yunoo server on the welcome screen of a new app, and enter",
        ],
        installed: false,
        env: "",
        args: ["--ssh", "--yes"],
        installs: 1,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "two access flags",
        fails: true,
        error: "Choose one of --tailscale, --ssh and --lan.",
        installed: true,
        env: "YUNOO_LAN=false\n",
        args: ["--tailscale", "--lan"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\n",
      },
      {
        label: "no terminal and no flag",
        fails: true,
        error: "Choose access with --tailscale, --ssh or --lan",
        installed: false,
        env: "",
        args: [],
        installs: 0,
        restarts: 0,
        envAfter: "",
      },
      {
        label: "Escape at the question",
        answer: "escape",
        prints: ["Nothing changed."],
        installed: true,
        env: "YUNOO_LAN=true\n",
        args: [],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=true\n",
      },
      {
        label: "Tailscale is not installed",
        fails: true,
        error:
          "Tailscale is not installed. Run these, then run yunoo up again:\n    curl -fsSL https://tailscale.com/install.sh | sh\n    sudo tailscale up",
        installed: true,
        env: "YUNOO_LAN=true\n",
        args: ["--tailscale", "--yes"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=true\n",
      },
      {
        label: "Tailscale is not installed for a user without sudo",
        fails: true,
        groups: "yunoo",
        error:
          "Tailscale is not installed. As root, run these, then run yunoo up again as me:\n    curl -fsSL https://tailscale.com/install.sh | sh\n    tailscale up\n    tailscale set --operator=me",
        installed: true,
        env: "YUNOO_LAN=true\n",
        args: ["--tailscale", "--yes"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=true\n",
      },
      {
        label: "Tailscale is not connected for a user without sudo",
        fails: true,
        groups: "yunoo",
        error:
          "Tailscale is not connected. As root, run tailscale up and tailscale set --operator=me, then run yunoo up again as me.",
        tailscale: { status: { ...TAILSCALE_STATUS, BackendState: "NeedsLogin" } },
        installed: true,
        env: "YUNOO_LAN=true\n",
        args: ["--tailscale"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=true\n",
      },
      {
        label: "Tailscale is not connected",
        fails: true,
        error: "Tailscale is not connected. Run sudo tailscale up, then run yunoo up again.",
        tailscale: { status: { ...TAILSCALE_STATUS, BackendState: "NeedsLogin" } },
        installed: true,
        env: "YUNOO_LAN=true\n",
        args: ["--tailscale"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=true\n",
      },
      {
        label: "HTTPS certificates are off on the tailnet",
        fails: true,
        error: "Enable HTTPS certificates at https://login.tailscale.com/admin/dns",
        tailscale: {
          status: { ...TAILSCALE_STATUS, Self: { DNSName: "box.tail1234.ts.net.", CapMap: {} } },
        },
        installed: true,
        env: "YUNOO_LAN=true\n",
        args: ["--tailscale"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=true\n",
      },
      {
        label: "leaving Tailscale turns off the route Yunoo made",
        tailscale: { serve: serveStatus("http://127.0.0.1:3773") },
        serveChanges: [["serve", "--https=443", "--set-path=/", "off"]],
        installed: true,
        env: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=true\n",
        args: ["--ssh"],
        installs: 0,
        restarts: 1,
        envAfter: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "leaving Tailscale keeps another program's route",
        tailscale: { serve: serveStatus("http://127.0.0.1:8080") },
        serveChanges: [],
        installed: true,
        env: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=true\n",
        args: ["--lan"],
        installs: 0,
        restarts: 1,
        envAfter: "YUNOO_LAN=true\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "Tailscale publishes the route and prints its URL",
        tailscale: {},
        serverRuns: true,
        serveChanges: [["serve", "--bg", "--https=443", "http://127.0.0.1:3773"]],
        prints: [
          "Access         Tailscale · https://box.tail1234.ts.net",
          "Tailscale: https://box.tail1234.ts.net\n\nRun `yunoo pair --base-dir <baseDir>` on this server to pair a device.",
        ],
        omits: "Pairing URL",
        installed: true,
        env: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=false\n",
        args: ["--tailscale"],
        installs: 0,
        restarts: 1,
        envAfter: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=true\n",
      },
      {
        label: "Tailscale in a terminal ends with a pairing link on the tailnet",
        answer: "y",
        tailscale: {},
        serverRuns: true,
        prints: [
          "Tailscale: https://box.tail1234.ts.net\n\n",
          "█",
          "Pairing URL: https://box.tail1234.ts.net/pair#token=",
          "App link: yunoo://",
          "Note: Tailscale Serve now maps https://box.tail1234.ts.net/ to this server",
          "In the desktop app, open Settings → Environments → Add environment, or choose Connect to a Yunoo server on the welcome screen of a new app, and paste the pairing URL. It works once and expires in 5 minutes. Run `yunoo pair --base-dir <baseDir>` for a new one.",
        ],
        installed: true,
        env: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=false\n",
        args: ["--tailscale"],
        installs: 0,
        restarts: 1,
        envAfter: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=true\n",
      },
      {
        label: "the local network in a terminal ends with a pairing link",
        answer: "y",
        serverRuns: true,
        prints: ["Pairing URL: http", "paste the pairing URL"],
        installed: true,
        env: "YUNOO_LAN=false\n",
        args: ["--lan"],
        installs: 0,
        restarts: 1,
        envAfter: "YUNOO_LAN=true\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "a link that cannot be issued sends the user to yunoo pair",
        answer: "y",
        serverRuns: true,
        pairingFails: true,
        warns: "Could not create a pairing link: Failed to create pairing link.",
        prints: [
          "This machine\n  Service        installed",
          "Run `yunoo pair --base-dir <baseDir>` on this server to pair a device.",
        ],
        omits: "Pairing URL",
        installed: true,
        env: "YUNOO_LAN=false\n",
        args: ["--lan"],
        installs: 0,
        restarts: 1,
        envAfter: "YUNOO_LAN=true\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "--yes in a terminal prints no pairing link",
        answer: "y",
        serverRuns: true,
        prints: ["Run `yunoo pair --base-dir <baseDir>` on this server to pair a device."],
        omits: "Pairing URL",
        installed: true,
        env: "YUNOO_LAN=false\n",
        args: ["--lan", "--yes"],
        installs: 0,
        restarts: 1,
        envAfter: "YUNOO_LAN=true\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "SSH in a terminal prints no pairing link",
        answer: "y",
        serverRuns: true,
        prints: ["of a new app, and enter me@<this server>."],
        omits: "Pairing URL",
        installed: false,
        env: "",
        args: ["--ssh"],
        installs: 1,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "a server that never answers gets no pairing link",
        answer: "y",
        serverRuns: false,
        prints: ["The server did not start. Run `yunoo service status` to see why."],
        omits: "Pairing URL",
        installed: true,
        env: "YUNOO_LAN=false\n",
        args: ["--lan"],
        installs: 0,
        restarts: 1,
        envAfter: "YUNOO_LAN=true\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "Tailscale with a server that never answers puts service.env back",
        fails: true,
        error: "The server did not start. Run `yunoo service status` to see why.",
        tailscale: {},
        serverRuns: false,
        installed: true,
        env: "YUNOO_LAN=true\n",
        args: ["--tailscale"],
        installs: 0,
        restarts: 2,
        envAfter: "YUNOO_LAN=true\n",
      },
      {
        label: "a refused publish puts service.env back and restarts on it",
        fails: true,
        error: "tailscale serve failed for HTTPS port 443",
        tailscale: { serveFails: true },
        serverRuns: true,
        installed: true,
        env: "YUNOO_LAN=true\n",
        args: ["--tailscale"],
        installs: 0,
        restarts: 2,
        envAfter: "YUNOO_LAN=true\n",
      },
      {
        label: "a refused publish takes back a service this run installed",
        fails: true,
        error: "tailscale serve failed for HTTPS port 443",
        tailscale: { serveFails: true },
        serverRuns: true,
        installed: false,
        env: "",
        args: ["--tailscale", "--yes"],
        installs: 1,
        uninstalls: 1,
        restarts: 0,
        envAfter: "",
      },
      {
        label: "not Tailscale's operator: nothing changes or restarts",
        fails: true,
        error: "this user is not its operator",
        platform: "linux",
        tailscale: { prefs: { OperatorUser: "" } },
        installed: true,
        env: "YUNOO_LAN=true\n",
        args: ["--tailscale"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=true\n",
      },
      {
        label: "not Tailscale's operator, without sudo: root sets it",
        fails: true,
        groups: "yunoo",
        error: "As root, run tailscale set --operator=me, then run yunoo up again as me.",
        platform: "linux",
        tailscale: { prefs: { OperatorUser: "" } },
        installed: true,
        env: "YUNOO_LAN=true\n",
        args: ["--tailscale"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=true\n",
      },
      {
        label: "port 443 taken by another program: nothing changes or restarts",
        fails: true,
        error: "Set YUNOO_TAILSCALE_SERVE_PORT in <baseDir>/service.env",
        tailscale: { serve: serveStatus("http://192.0.2.1:8080") },
        serveChanges: [],
        installed: true,
        env: "YUNOO_LAN=true\n",
        args: ["--tailscale"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=true\n",
      },
      {
        label: "without a service manager the URL waits for the serve command",
        tailscale: {},
        prints: [
          "--no-lan --tailscale-serve",
          "Tailscale: https://box.tail1234.ts.net once the serve command above runs.",
        ],
        serveChanges: [],
        installed: false,
        status: { supported: false },
        env: "",
        args: ["--tailscale"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=true\n",
      },
      {
        label: "status shows Tailscale and its URL",
        reportStatus: true,
        tailscale: {},
        prints: ["Access         Tailscale · https://box.tail1234.ts.net"],
        installed: true,
        env: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=true\n",
        args: [],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=true\n",
      },
      {
        label: "status --json names the access",
        reportStatus: true,
        tailscale: {},
        json: { access: "tailscale", tailscaleUrl: "https://box.tail1234.ts.net" },
        installed: true,
        env: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=true\n",
        args: ["--json"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=true\n",
      },
      {
        label: "status --json without Tailscale",
        reportStatus: true,
        json: { access: "ssh", tailscaleUrl: null },
        installed: true,
        env: "YUNOO_LAN=false\n",
        args: ["--json"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\n",
      },
      {
        label: "a failed update keeps service.env matching the old service",
        // The old service still runs, so no foreground server is offered.
        prints: ["Fix that, then run `yunoo up --base-dir <baseDir>` again."],
        installed: true,
        status: { current: false },
        installFails: true,
        env: "",
        args: ["--no-lan"],
        installs: 0,
        restarts: 0,
        envAfter: "",
      },
      {
        label: "a failed restart puts service.env back and restarts on it",
        installed: true,
        restartFails: true,
        env: "YUNOO_LAN=false\n",
        args: ["--lan"],
        installs: 0,
        restarts: 2,
        envAfter: "YUNOO_LAN=false\n",
      },
      {
        label: "declining an update changes nothing",
        installed: true,
        status: { current: false },
        answer: "n",
        env: "YUNOO_LAN=false\n",
        args: ["--lan"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\n",
      },
      {
        label: "no service manager still records the choice",
        installed: false,
        status: { supported: false },
        env: "",
        args: ["--lan"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=true\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "the old default is kept",
        installed: true,
        env: "",
        args: ["--yes"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=true\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "no agent on the server",
        prints: [
          "No coding agent found. Yunoo needs at least one to run threads.",
          "Claude Code    not installed\n    curl -fsSL https://claude.ai/install.sh | bash",
          "Codex          not installed\n    curl -fsSL https://chatgpt.com/codex/install.sh",
          "Antigravity    not installed\n    curl -fsSL https://antigravity.google/cli/install.sh | bash",
          "OpenCode       not installed\n\nSign in after pairing, from the app: Settings → Providers. To sign in here, install an agent first.",
        ],
        installed: true,
        env: "YUNOO_LAN=false\n",
        args: ["--no-lan"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "the login shell never answers",
        onPath: "hangs",
        prints: ["No coding agent found.", "Claude Code    not installed"],
        installed: true,
        env: "YUNOO_LAN=false\n",
        args: ["--no-lan"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "an agent on the login PATH",
        onPath: ["claude"],
        prints: [
          "Claude Code    found\n  Codex          not installed",
          "Settings → Providers. Or here: claude auth login.",
        ],
        omits: "No coding agent found",
        installed: true,
        env: "YUNOO_LAN=false\n",
        args: ["--no-lan"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "a service.env left by an uninstall does not turn Tailscale Serve back on",
        installed: false,
        env: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=true\n",
        args: ["--yes"],
        installs: 1,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=false\n",
      },
      {
        label: "agents are listed without a service",
        onPath: ["opencode"],
        prints: ["OpenCode       found"],
        installed: false,
        env: "",
        args: ["--no-lan"],
        installs: 1,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=false\n",
      },
    ])("keeps service changes and access settings consistent: $label", (input) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-up-test-" });
        yield* fs.writeFileString(`${baseDir}/service.env`, input.env);
        let installs = 0;
        let restarts = 0;
        let uninstalls = 0;
        const status = {
          ...SERVICE,
          installed: input.installed,
          current: input.installed,
          ...input.status,
        };
        vi.spyOn(BootService, "layer").mockReturnValue(
          Layer.succeed(
            BootService.BootService,
            BootService.BootService.of({
              status: Effect.succeed(status),
              withStopped: (operation) => operation,
              restart: Effect.sync(() => restarts++).pipe(
                Effect.andThen(
                  input.restartFails === true
                    ? Effect.fail(new BootService.BootServiceCommandError({ step: "restart" }))
                    : Effect.succeed("restarted" as const),
                ),
              ),
              install: () =>
                status.otherBaseDir !== undefined
                  ? Effect.fail(
                      new BootService.BootServiceOtherBaseDirError({
                        installedBaseDir: status.otherBaseDir,
                        baseDir,
                      }),
                    )
                  : input.installFails === true
                    ? Effect.fail(
                        new BootService.BootServicePrerequisiteError({
                          problem: "linger-disabled",
                        }),
                      )
                    : Effect.sync(() => {
                        installs++;
                        return {
                          program: ["yunoo"],
                          baseDir,
                          unitPath: status.unitPath,
                          logPath: status.logPath,
                        };
                      }),
              uninstall: Effect.sync(() => {
                uninstalls++;
                return true;
              }),
            }),
          ),
        );

        const tailscale =
          input.tailscale === undefined
            ? undefined
            : {
                status: input.tailscale.status ?? TAILSCALE_STATUS,
                serve: input.tailscale.serve ?? null,
                prefs: input.tailscale.prefs ?? { OperatorUser: "me" },
                ...(input.tailscale.serveFails === true ? { serveFails: true } : {}),
                changes: [] as Array<ReadonlyArray<string>>,
              };
        if (input.serverRuns === true) {
          yield* persistServerRuntimeState({
            path: `${baseDir}/userdata/server-runtime.json`,
            state: yield* makePersistedServerRuntimeState({
              config: { host: undefined, devUrl: undefined },
              port: 3773,
            }),
          });
        }
        const published = () =>
          tailscale?.serveFails !== true &&
          (tailscale?.changes.some((args) => args.includes("--bg")) ?? false);
        if (input.pairingFails === true) {
          vi.spyOn(Pair, "issuePairingLink").mockReturnValue(
            Effect.fail(new ServerAuthPairingLinkCreationError({ cause: "locked" })),
          );
        }
        if (input.answer !== undefined) yield* asTerminal;
        const run = input.reportStatus
          ? Command.runWith(statusCommand, { version: packageJson.version })
          : Command.runWith(upCommand, { version: packageJson.version });
        const program = run(["--base-dir", baseDir, ...input.args]).pipe(
          Effect.provideService(HostProcess.Environment, {}),
          Effect.provideService(HostProcess.Username, "me"),
          Effect.provideService(HostProcess.UserId, 1000),
          Effect.provideService(FetchHttpClient.Fetch, async (url) =>
            String(url).startsWith("http://127.0.0.1:3773/") || published()
              ? Response.json(DESCRIPTOR)
              : new Response(null, { status: 503 }),
          ),
          input.platform === undefined
            ? (effect) => effect
            : Effect.provideService(HostProcess.Platform, input.platform),
          Effect.provideService(
            ChildProcessSpawner.ChildProcessSpawner,
            loginShell(input.onPath ?? [], tailscale, input.groups),
          ),
          input.answer === undefined
            ? (effect) => effect
            : Effect.provideService(Terminal.Terminal, answering(input.answer)),
          Effect.exit,
          Effect.flatMap((exit) =>
            Effect.all({ logs: TestConsole.logLines, warns: TestConsole.warnLines }).pipe(
              Effect.map(({ logs, warns }) => ({
                exit,
                lines: logs.map(String),
                warnings: warns.map(String),
              })),
            ),
          ),
          Effect.provide(
            Layer.mergeAll(
              ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
              Layer.fresh(TestConsole.layer),
            ),
          ),
        );
        const advanceClock = Effect.forever(
          Effect.andThen(TestClock.adjust("1 second"), Effect.yieldNow),
        );
        const { exit, lines, warnings } = yield* input.onPath === "hangs" ||
        input.serverRuns === false
          ? Effect.raceFirst(program, advanceClock)
          : program;
        for (const line of input.prints ?? []) {
          expect(lines.join("\n")).toContain(line.replace("<baseDir>", baseDir));
        }
        if (input.warns !== undefined) {
          expect(warnings.join("\n")).toContain(input.warns);
        }
        if (input.omits !== undefined) {
          expect(lines.join("\n")).not.toContain(input.omits);
        }
        if (input.json !== undefined) {
          expect(JSON.parse(lines.join("\n"))).toMatchObject(input.json);
        }
        expect(exit._tag).toBe(
          input.restartFails === true || input.fails === true ? "Failure" : "Success",
        );
        if (input.error !== undefined) {
          expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(
            input.error.replace("<baseDir>", baseDir),
          );
        }
        if (input.serveChanges !== undefined) {
          expect(tailscale?.changes).toEqual(input.serveChanges);
        }
        expect({ installs, restarts }).toEqual({
          installs: input.installs,
          restarts: input.restarts,
        });
        expect(uninstalls).toBe(input.uninstalls ?? 0);
        expect(yield* fs.readFileString(`${baseDir}/service.env`)).toBe(input.envAfter);
      }),
    );
  },
);

it("rewrites only the named service.env keys and keeps the user's lines", () => {
  const before = ["# my settings", "YUNOO_PORT=4000", "export YUNOO_LAN=0", "YUNOO_LAN=1", ""];
  expect(upsertServiceEnv(before.join("\n"), { YUNOO_LAN: "true", YUNOO_HOST: undefined })).toBe(
    ["# my settings", "YUNOO_PORT=4000", "YUNOO_LAN=true", ""].join("\n"),
  );
  expect(upsertServiceEnv("", { YUNOO_LAN: "false" })).toBe("YUNOO_LAN=false\n");
  expect(
    upsertServiceEnv('YUNOO_LAN="a\nb"\nCUSTOM="x\nYUNOO_LAN=y"\nYUNOO_LAN=true\n', {
      YUNOO_LAN: "false",
    }),
  ).toBe('YUNOO_LAN=false\nCUSTOM="x\nYUNOO_LAN=y"\n');
  expect(
    upsertServiceEnv('YUNOO_LAN=\u00a0"unused\nCUSTOM=keep\nEND="\nYUNOO_LAN=true\n', {
      YUNOO_LAN: "false",
    }),
  ).toBe('YUNOO_LAN=false\nCUSTOM=keep\nEND="\n');
  const long = `CUSTOM="${"\n".repeat(130_000)}"\n`;
  expect(upsertServiceEnv(`${long}YUNOO_LAN=true\n`, { YUNOO_LAN: "false" })).toBe(
    `${long}YUNOO_LAN=false\n`,
  );
});
