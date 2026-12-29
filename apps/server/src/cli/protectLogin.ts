import {
  BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
  BOTS_SIGN_IN_INSTANCE_IDS,
  type ProviderAuthState,
} from "@yunoo/contracts";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { Argument, Command, Flag, GlobalFlag, Prompt } from "effect/cli";
import * as CliError from "effect/cli/CliError";
import { FetchHttpClient } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { BOTS_AGENT_LIST, BOTS_AGENT_NAMES } from "../protect/agentReleases.ts";
import {
  BROWSER_METHOD,
  GITHUB_ACCOUNT_RIGHTS,
  GITHUB_TOKEN_HELP,
  TOKEN_METHOD,
} from "../protect/BotGitHub.ts";
import * as BotSignIn from "../protect/BotSignIn.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";

const userError = (userMessage: string) =>
  new CliError.UserError({ cause: userMessage, userMessage });

/** This process alone runs the flow. */
const OWNER = "cli";
const isOver = ({ phase }: ProviderAuthState) =>
  phase === "succeeded" || phase === "failed" || phase === "cancelled";

/** The flows that sign the bots in and out, run in this process. */
const makeSignIn = Effect.fn("cli.protect.makeSignIn")(function* (
  flags: Parameters<typeof resolveCliAuthConfig>[0],
) {
  const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel);
  return yield* BotSignIn.make(
    // A running server sees by itself that the bots' sign-in changed.
    { changed: () => Effect.void },
    "yunoo-login-",
  ).pipe(Effect.provide([ServerConfig.layer(config), ProcessRunner.layer, FetchHttpClient.layer]));
});

/** Typed on a terminal, or the whole of what the command is given; never shown. */
const readToken = Effect.fn("cli.protect.readToken")(function* () {
  if (process.stdin.isTTY) {
    return Redacted.value(yield* Prompt.run(Prompt.Password({ message: "Token" })));
  }
  return yield* (yield* Stdio.Stdio).stdin.pipe(Stream.decodeText(), Stream.mkString);
});

/** Until the settings have a window for it: signs the bots in from a terminal. */
export const loginCommand = Command.make("login", {
  ...projectLocationFlags,
  agent: Argument.Literals("agent", [...BOTS_AGENT_LIST, "github"]),
  token: Flag.Boolean("token").pipe(
    Flag.withDescription("Paste a token from `claude setup-token` instead of using the browser."),
    Flag.withDefault(false),
  ),
  withToken: Flag.Boolean("with-token").pipe(
    Flag.withDescription(
      "With github: read a fine-grained token on the standard input, for chosen repositories only.",
    ),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription("Sign the bots in to their own Claude Code, Codex or GitHub."),
  Command.withHandler(
    Effect.fn("cli.protect.login")(function* (flags) {
      const isGitHub = flags.agent === "github";
      const name = flags.agent === "github" ? "GitHub" : BOTS_AGENT_NAMES[flags.agent];
      if (flags.token && flags.agent !== "claude") {
        return yield* userError("--token goes with claude: yunoo protect login claude --token.");
      }
      if (flags.withToken && !isGitHub) {
        return yield* userError(
          "--with-token goes with github: yunoo protect login github --with-token.",
        );
      }
      const { controller } = yield* makeSignIn(flags);
      const instanceId =
        flags.agent === "github"
          ? BOTS_GITHUB_SIGN_IN_INSTANCE_ID
          : BOTS_SIGN_IN_INSTANCE_IDS[flags.agent];
      const auth = controller(instanceId)!;
      if (isGitHub && !flags.withToken) {
        yield* Console.log(
          `${GITHUB_ACCOUNT_RIGHTS}\n${GITHUB_TOKEN_HELP} Then run: yunoo protect login github --with-token`,
        );
      }
      const methodId = isGitHub
        ? flags.withToken
          ? TOKEN_METHOD
          : BROWSER_METHOD
        : flags.token
          ? "token"
          : undefined;
      let shown: string | null = null;
      const last = yield* Stream.fromEffect(auth.start(OWNER, undefined, methodId)).pipe(
        Stream.flatMap(() => auth.subscribe(OWNER)),
        Stream.takeUntil(isOver),
        Stream.tap(
          Effect.fnUntraced(function* ({ flowId, interaction }) {
            if (flowId === null || interaction == null || shown === flowId) return;
            shown = flowId;
            if (interaction.type === "deviceCode") {
              yield* Console.log(
                `Open ${interaction.url}, sign in with the account the bots will use, and enter this code: ${interaction.userCode}`,
              );
            } else if (interaction.type === "browser") {
              yield* Console.log(
                `Open this page, sign in with the account the bots will use, and copy the code it shows:\n${interaction.url}`,
              );
              const code = yield* Prompt.run(Prompt.Password({ message: "Code" }));
              yield* auth.complete(OWNER, { flowId, callbackUrl: Redacted.value(code) });
            } else if (interaction.type === "credentials") {
              const token = isGitHub
                ? yield* readToken()
                : Redacted.value(yield* Prompt.run(Prompt.Password({ message: "Token" })));
              yield* auth.respond!(OWNER, {
                instanceId,
                flowId,
                interactionId: interaction.id,
                response: { type: "credentials", values: { token } },
              });
            }
          }),
        ),
        Stream.runLast,
        Effect.catchTags({
          QuitError: () => userError("Sign-in cancelled. Nothing changed."),
          ProviderSetupError: (error) => userError(error.detail),
        }),
      );
      if (last._tag === "None" || last.value.phase !== "succeeded") {
        return yield* userError(
          (last._tag === "Some" ? last.value.message : null) ?? `Could not sign in to ${name}.`,
        );
      }
      yield* Console.log(`The bots are signed in to ${name}.`);
    }, Effect.scoped),
  ),
);

/** Takes the bots' GitHub key back, at GitHub too. */
export const logoutCommand = Command.make("logout", {
  ...projectLocationFlags,
  service: Argument.Literals("service", ["github"]),
}).pipe(
  Command.withDescription("Sign the bots out of GitHub, and have GitHub refuse their key."),
  Command.withHandler(
    Effect.fn("cli.protect.logout")(function* (flags) {
      const { controller } = yield* makeSignIn(flags);
      const { message } = yield* controller(BOTS_GITHUB_SIGN_IN_INSTANCE_ID)!
        .logout(Effect.void)
        .pipe(Effect.catchTags({ ProviderSetupError: (error) => userError(error.detail) }));
      yield* Console.log(message ?? "The bots are signed out of GitHub.");
    }, Effect.scoped),
  ),
);
