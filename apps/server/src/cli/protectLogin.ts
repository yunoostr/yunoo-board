import { BOTS_SIGN_IN_INSTANCE_IDS, type ProviderAuthState } from "@yunoo/contracts";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import { Argument, Command, Flag, GlobalFlag, Prompt } from "effect/cli";
import * as CliError from "effect/cli/CliError";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { BOTS_AGENT_LIST, BOTS_AGENT_NAMES } from "../protect/agentReleases.ts";
import * as BotSignIn from "../protect/BotSignIn.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";

const userError = (userMessage: string) =>
  new CliError.UserError({ cause: userMessage, userMessage });

/** This process alone runs the flow. */
const OWNER = "cli";
const isOver = ({ phase }: ProviderAuthState) =>
  phase === "succeeded" || phase === "failed" || phase === "cancelled";

/** Until the settings have a window for it: signs the bots in from a terminal. */
export const loginCommand = Command.make("login", {
  ...projectLocationFlags,
  agent: Argument.Literals("agent", BOTS_AGENT_LIST),
  token: Flag.Boolean("token").pipe(
    Flag.withDescription("Paste a token from `claude setup-token` instead of using the browser."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription("Sign the bots in to their own Claude Code or Codex."),
  Command.withHandler(
    Effect.fn("cli.protect.login")(function* (flags) {
      const name = BOTS_AGENT_NAMES[flags.agent];
      if (flags.token && flags.agent !== "claude") {
        return yield* userError("--token goes with claude: yunoo protect login claude --token.");
      }
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel);
      const { controller } = yield* BotSignIn.make(
        // A running server sees by itself that the bots' sign-in changed.
        { changed: () => Effect.void },
        "yunoo-login-",
      ).pipe(Effect.provide([ServerConfig.layer(config), ProcessRunner.layer]));
      const instanceId = BOTS_SIGN_IN_INSTANCE_IDS[flags.agent];
      const auth = controller(instanceId)!;
      let shown: string | null = null;
      const last = yield* Stream.fromEffect(
        auth.start(OWNER, undefined, flags.token ? "token" : undefined),
      ).pipe(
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
              const token = yield* Prompt.run(Prompt.Password({ message: "Token" }));
              yield* auth.respond!(OWNER, {
                instanceId,
                flowId,
                interactionId: interaction.id,
                response: { type: "credentials", values: { token: Redacted.value(token) } },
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
