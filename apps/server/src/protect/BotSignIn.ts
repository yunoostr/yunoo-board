// @effect-diagnostics nodeBuiltinImport:off - Effect has no plain synchronous random id.
/**
 * Signs the bots' account in to its own Claude Code and Codex, with the flows that sign the owner
 * in: only the program that runs is the bots', as the bots, so nothing of the owner's sign-in is
 * read or changed, and what the agent keeps stays in the bots' home. GitHub's, for all of them, is
 * in BotGitHub.ts.
 */
import * as NodeCrypto from "node:crypto";

import {
  BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
  BOTS_SIGN_IN_INSTANCE_IDS,
  type ProviderDriverKind,
  type ProviderInstanceId,
  ProviderSetupError,
} from "@yunoo/contracts";
import type { ProviderAuthController } from "@yunoo/provider-core/server/auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Redacted from "effect/Redacted";
import { FetchHttpClient } from "effect/http";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { makeClaudeAuth } from "../provider/ClaudeAuth.ts";
import { makeCodexCliAuth } from "../provider/CodexCliAuth.ts";
import { AGENT_DRIVERS, BOTS_AGENT_LIST, BOTS_AGENT_NAMES } from "./agentReleases.ts";
import * as BotAccount from "./BotAccount.ts";
import { GITHUB_KEYS_FILE, makeGitHubAuth, makeGitHubKeys } from "./BotGitHub.ts";
import {
  agentProgram,
  BOT_SIGN_IN_SCRIPT,
  BOT_STOP_SCRIPT,
  BOT_TOKEN_SCRIPT,
  type BotsAgent,
} from "./scripts.ts";
import type { SignIns } from "./signIns.ts";
import { asBots } from "./system.ts";

const agentFor = (instanceId: ProviderInstanceId) =>
  BOTS_AGENT_LIST.find((agent) => BOTS_SIGN_IN_INSTANCE_IDS[agent] === instanceId);

/** The driver whose bots' sign-in `instanceId` stands for; undefined for a provider's own id. */
export const driverOf = (instanceId: ProviderInstanceId): ProviderDriverKind | undefined => {
  const agent = agentFor(instanceId);
  return agent === undefined ? undefined : AGENT_DRIVERS[agent];
};

export class BotSignIn extends Context.Service<
  BotSignIn,
  {
    /**
     * Signs the bots in and out, for an id of BOTS_SIGN_IN_INSTANCE_IDS or
     * BOTS_GITHUB_SIGN_IN_INSTANCE_ID; undefined for others.
     */
    readonly controller: (instanceId: ProviderInstanceId) => ProviderAuthController | undefined;
  }
>()("yunoo/protect/BotSignIn") {}

export const make = Effect.fn("BotSignIn.make")(function* (
  signIns: Pick<SignIns, "changed">,
  /** Starts the name of each run, for whoever stops what an earlier one left. */
  prefix: string,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const runner = yield* ProcessRunner.ProcessRunner;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const context =
    yield* Effect.context<Effect.Services<ReturnType<typeof BotAccount.readProtectState>>>();

  const accountFor = (instanceId: ProviderInstanceId) =>
    BotAccount.readProtectState(stateDir).pipe(
      Effect.provideContext(context),
      Effect.orElseSucceed(() => Option.none()),
      Effect.flatMap((state) =>
        Option.isSome(state)
          ? Effect.succeed(state.value.account)
          : Effect.fail(
              new ProviderSetupError({
                instanceId,
                operation: "start",
                detail:
                  "Protection is off, so bots use your own sign-in. Turn it on to give them theirs.",
              }),
            ),
      ),
    );
  const makeRun = () => `${prefix}sign-in-${NodeCrypto.randomUUID().slice(0, 8)}`;

  const makeController = Effect.fn("BotSignIn.makeController")(function* (agent: BotsAgent) {
    const instanceId = BOTS_SIGN_IN_INSTANCE_IDS[agent];
    const name = BOTS_AGENT_NAMES[agent];
    const failure = (operation: string, detail: string) =>
      new ProviderSetupError({ instanceId, operation, detail });
    const account = accountFor(instanceId);

    // The flows start one program, the agent's: here it starts as the bots, whatever variables
    // and folder of the owner's the flow gives it.
    const asTheBots = ChildProcessSpawner.make((command) =>
      Effect.gen(function* () {
        const user = yield* account.pipe(
          Effect.mapError((cause) =>
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "BotSignIn",
              method: "spawn",
              description: cause.detail,
            }),
          ),
        );
        if (!ChildProcess.isStandardCommand(command)) {
          return yield* Effect.die("A sign-in starts one program.");
        }
        const run = makeRun();
        const started = asBots(
          user,
          BOT_SIGN_IN_SCRIPT,
          [
            run,
            "plain",
            "/usr/local/bin:/usr/bin:/bin",
            "BROWSER DISABLE_AUTOUPDATER",
            agentProgram(agent),
            ...command.args.map((arg) => (Redacted.isRedacted(arg) ? Redacted.value(arg) : arg)),
          ],
          { run },
        );
        const handle = yield* spawner.spawn(
          ChildProcess.make(started.command, started.args, {
            cwd: "/",
            stdin: command.options.stdin,
            stdout: command.options.stdout,
            stderr: command.options.stderr,
            forceKillAfter: "3 seconds",
          }),
        );
        // The owner can't end a process of the bots', nor sudo's: this runs before that is tried.
        yield* Effect.addFinalizer(() =>
          runner
            .run({ ...asBots(user, BOT_STOP_SCRIPT, [run, "plain"]), timeout: "20 seconds" })
            .pipe(Effect.ignore),
        );
        return handle;
      }),
    );
    const token = Effect.fn("BotSignIn.token")(function* (
      operation: string,
      args: ReadonlyArray<string>,
      stdin?: string,
    ) {
      const user = yield* account;
      const done = yield* runner
        .run({
          ...asBots(user, BOT_TOKEN_SCRIPT, args),
          ...(stdin === undefined ? {} : { stdin }),
          timeout: "20 seconds",
        })
        .pipe(Effect.option);
      // Neither the output nor the cause: they stand next to the token.
      if (Option.isNone(done) || done.value.code !== 0) {
        return yield* failure(operation, `Could not change the bots' sign-in to ${name}.`);
      }
    });

    const onChanged = signIns.changed(agent);
    const binaryPath = agentProgram(agent);
    const auth: ProviderAuthController = yield* (
      agent === "claude"
        ? makeClaudeAuth({
            instanceId,
            credentialKey: instanceId,
            binaryPath,
            environment: {},
            methods: ["claudeai", "sso"],
            longLivedToken: {
              save: (value) => token("respond", ["save"], value),
              remove: token("logout", []),
            },
            onChanged,
          })
        : makeCodexCliAuth({
            instanceId,
            credentialKey: instanceId,
            launch: { binaryPath, environment: {} },
            onChanged,
          })
    ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, asTheBots));
    return {
      ...auth,
      // The bots' browser is never the one at hand, even on this machine: the page gives a code.
      start: (owner, stopSessions, methodId, returnUrl) =>
        account.pipe(
          Effect.andThen(auth.start(owner, stopSessions, methodId, returnUrl, "client")),
        ),
      logout: (stopSessions) => account.pipe(Effect.andThen(auth.logout(stopSessions))),
    } satisfies ProviderAuthController;
  });

  const fs = yield* FileSystem.FileSystem;
  const keysFile = (yield* Path.Path).join(stateDir, GITHUB_KEYS_FILE);
  const gitHub = yield* makeGitHubAuth({
    keys: makeGitHubKeys({
      read: fs.readFileString(keysFile).pipe(
        Effect.catchTags({
          PlatformError: (error) =>
            error.reason._tag === "NotFound" ? Effect.succeed(null) : Effect.fail(error),
        }),
      ),
      write: (text) =>
        fs
          .writeFileString(`${keysFile}.new`, text, { mode: 0o600 })
          .pipe(Effect.andThen(fs.rename(`${keysFile}.new`, keysFile))),
    }),
    account: accountFor(BOTS_GITHUB_SIGN_IN_INSTANCE_ID),
    runner,
    makeRun,
    onChanged: signIns.changed("gitHub"),
  });
  const controllers = {
    claude: yield* makeController("claude"),
    codex: yield* makeController("codex"),
  };
  return BotSignIn.of({
    controller: (instanceId) => {
      if (instanceId === BOTS_GITHUB_SIGN_IN_INSTANCE_ID) return gitHub;
      const agent = agentFor(instanceId);
      return agent === undefined ? undefined : controllers[agent];
    },
  });
});

export const layer = Layer.effect(
  BotSignIn,
  Effect.gen(function* () {
    const account = yield* BotAccount.BotAccount;
    return yield* make(yield* account.signIns, yield* account.runPrefix);
  }),
).pipe(Layer.provide(FetchHttpClient.layer));
