import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import type { BotId, EnvironmentId } from "@yunoo/contracts";

import type { BotEdit } from "./bot-look.logic";
import { isBotRefusal } from "./bot-refusal";
import { botEnvironment } from "./bots";
import { type BotEditOutcome, type BotWrite, saveBotEdit } from "./edit-bot.logic";
import { useAtomCommand } from "./use-atom-command";

/** Saves what changed of one bot, and nothing else of it. */
export function useSaveBotEdit(
  environmentId: EnvironmentId,
  id: BotId,
): (edit: BotEdit) => Promise<BotEditOutcome> {
  const update = useAtomCommand(botEnvironment.update, { reportFailure: false });
  const setPicture = useAtomCommand(botEnvironment.setPicture, { reportFailure: false });
  const written = (
    result: Awaited<ReturnType<typeof update>> | Awaited<ReturnType<typeof setPicture>>,
  ): BotWrite =>
    result._tag === "Success"
      ? { status: "ok" }
      : { status: "failed", refused: isBotRefusal(squashAtomCommandFailure(result)) };
  return (edit) =>
    saveBotEdit(
      {
        update: async (profile) =>
          written(await update({ environmentId, input: { id, ...profile } })),
        setPicture: async (picture) =>
          written(await setPicture({ environmentId, input: { id, picture } })),
      },
      edit,
    );
}
