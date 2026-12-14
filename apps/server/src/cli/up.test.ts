import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as NetService from "@yunoo/shared/Net";
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Queue from "effect/Queue";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as Terminal from "effect/Terminal";
import * as TestClock from "effect/testing/TestClock";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";
import { ChildProcessSpawner } from "effect/process";
import { afterEach, vi } from "vite-plus/test";

import packageJson from "../../package.json" with { type: "json" };
import * as BootService from "../cloud/bootService.ts";
import { upsertServiceEnv } from "./service.ts";
import { statusCommand, upCommand } from "./up.ts";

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

/** Answers the one login-shell lookup with the binaries of `found`, or never when it is `"hangs"`. */
const loginShell = (found: ReadonlyArray<string> | "hangs") =>
  ChildProcessSpawner.make((command) => {
    const { command: program, args } = command as unknown as {
      readonly command: string;
      readonly args: ReadonlyArray<string>;
    };
    if (program !== "sh" || args[0] !== "-lc") {
      return Effect.fail(
        PlatformError.systemError({ _tag: "NotFound", module: "test", method: "spawn" }),
      );
    }
    const exitCode =
      found === "hangs" ? Effect.never : Effect.succeed(ChildProcessSpawner.ExitCode(0));
    const stdout =
      found === "hangs"
        ? Stream.never
        : Stream.make(
            new TextEncoder().encode(
              args
                .slice(4)
                .filter((binary) => found.includes(binary))
                .map((binary) => `${binary}\n`)
                .join(""),
            ),
          );
    return Effect.succeed(
      ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode,
        exitStatus: Effect.map(exitCode, (code) => ({ _tag: "Exited", code })),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout,
        stderr: Stream.empty,
        all: stdout,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      }),
    );
  });

const answering = (text: string) =>
  Terminal.make({
    columns: Effect.succeed(80),
    rows: Effect.succeed(24),
    size: Queue.unbounded<Terminal.Size, Cause.Done>(),
    readInput: Effect.gen(function* () {
      const input = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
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
      /** Binaries on the login shell's PATH. */
      readonly onPath?: ReadonlyArray<string> | "hangs";
      readonly json?: object;
      readonly env: string;
      readonly args: ReadonlyArray<string>;
      readonly installs: number;
      readonly restarts: number;
      readonly envAfter: string;
    }>([
      {
        label: "nothing changed",
        installed: true,
        env: "YUNOO_LAN=false\n",
        args: ["--no-lan"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\n",
      },
      {
        label: "the local network opens",
        prints: ["Run `yunoo pair --base-dir <baseDir>`."],
        installed: true,
        env: "YUNOO_LAN=false\n",
        args: ["--lan"],
        installs: 0,
        restarts: 1,
        envAfter: "YUNOO_LAN=true\n",
      },
      {
        label: "a new service starts with its settings",
        installed: false,
        env: "",
        args: ["--lan"],
        installs: 1,
        restarts: 0,
        envAfter: "YUNOO_LAN=true\n",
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
        envAfter: "YUNOO_LAN=true\n",
      },
      {
        label: "the old default is kept",
        installed: true,
        env: "",
        args: ["--yes"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=true\n",
      },
      {
        label: "no agent on the server",
        prints: [
          "No coding agent found. yunoo needs at least one to run threads.",
          "Claude Code    not installed\n    curl -fsSL https://claude.ai/install.sh | bash",
          "Codex          not installed\n    curl -fsSL https://chatgpt.com/codex/install.sh",
          "Antigravity    not installed\n    curl -fsSL https://antigravity.google/cli/install.sh | bash",
          "OpenCode       not installed\n\nSign in after pairing, from the app: Settings → Providers. Or here: claude auth login, codex login.",
        ],
        installed: true,
        env: "YUNOO_LAN=false\n",
        args: ["--no-lan"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\n",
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
        envAfter: "YUNOO_LAN=false\n",
      },
      {
        label: "an agent on the login PATH",
        onPath: ["claude"],
        prints: ["Claude Code    found\n  Codex          not installed"],
        omits: "No coding agent found",
        installed: true,
        env: "YUNOO_LAN=false\n",
        args: ["--no-lan"],
        installs: 0,
        restarts: 0,
        envAfter: "YUNOO_LAN=false\n",
      },
      {
        label: "agents are listed without a service",
        onPath: ["opencode"],
        prints: ["OpenCode       found", "Remote access is off."],
        installed: false,
        env: "",
        args: ["--no-lan"],
        installs: 0,
        restarts: 0,
        envAfter: "",
      },
    ])("keeps service changes and access settings consistent: $label", (input) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-up-test-" });
        yield* fs.writeFileString(`${baseDir}/service.env`, input.env);
        let installs = 0;
        let restarts = 0;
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
              uninstall: Effect.succeed(false),
            }),
          ),
        );

        if (input.answer !== undefined) yield* asTerminal;
        const run = input.reportStatus
          ? Command.runWith(statusCommand, { version: packageJson.version })
          : Command.runWith(upCommand, { version: packageJson.version });
        const program = run(["--base-dir", baseDir, ...input.args]).pipe(
          Effect.provideService(HostProcess.Environment, {}),
          Effect.provideService(
            ChildProcessSpawner.ChildProcessSpawner,
            loginShell(input.onPath ?? []),
          ),
          input.answer === undefined
            ? (effect) => effect
            : Effect.provideService(Terminal.Terminal, answering(input.answer)),
          Effect.exit,
          Effect.flatMap((exit) =>
            Effect.map(TestConsole.logLines, (lines) => ({ exit, lines: lines.map(String) })),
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
        const { exit, lines } = yield* input.onPath === "hangs"
          ? Effect.raceFirst(program, advanceClock)
          : program;
        for (const line of input.prints ?? []) {
          expect(lines.join("\n")).toContain(line.replace("<baseDir>", baseDir));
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
        expect({ installs, restarts }).toEqual({
          installs: input.installs,
          restarts: input.restarts,
        });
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
