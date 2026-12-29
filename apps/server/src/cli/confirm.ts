import * as NodeTerminal from "@effect/platform-node/NodeTerminal";
import * as Effect from "effect/Effect";
import * as Terminal from "effect/Terminal";
import { Prompt } from "effect/cli";

/**
 * Asks yes or no, then gives the terminal back before it returns: the shared one does so a moment
 * later, which shows the password sudo asks for meanwhile. Cancelling is a no.
 */
export const confirm = Effect.fn("cli.confirm")(function* (message: string, initial: boolean) {
  const terminal = yield* NodeTerminal.make();
  return yield* Prompt.run(Prompt.Confirm({ message, initial })).pipe(
    Effect.provideService(Terminal.Terminal, terminal),
    Effect.catchTags({ QuitError: () => Effect.succeed(false) }),
  );
}, Effect.scoped);
