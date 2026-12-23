import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import type { BotId, EnvironmentId } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { botEnvironment } from "~/state/bots";
import { useAtomCommand } from "~/state/use-atom-command";

/** Turns a skill on or off for a bot, saved at once; the last failure is kept to show. */
export function useGiveSkill(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const m = useMessages();
  const update = useAtomCommand(botEnvironment.update, { reportFailure: false });
  const [error, setError] = useState<string | null>(null);
  const send = async (botId: BotId, name: string, on: boolean) => {
    if (environmentId === null) return null;
    const result = await update({
      environmentId,
      input: { id: botId, ...(on ? { addSkills: [name] } : { removeSkills: [name] }) },
    });
    return result._tag === "Success"
      ? null
      : (thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not save.`);
  };
  /** Resolves to whether it saved. */
  const give = async (botId: BotId, name: string, on: boolean) => {
    const failure = await send(botId, name, on);
    setError(failure);
    return failure === null;
  };
  /** One change for several bots: a failure stays shown even when a later bot succeeds. */
  const giveAll = async (botIds: ReadonlyArray<BotId>, name: string, on: boolean) => {
    let failure: string | null = null;
    for (const botId of botIds) failure = (await send(botId, name, on)) ?? failure;
    setError(failure);
  };
  return { give, giveAll, error };
}
