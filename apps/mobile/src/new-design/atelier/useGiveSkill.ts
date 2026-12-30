import { errorDisplayMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import type { BotId, EnvironmentId } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { botEnvironment } from "../../state/bots";
import { useAtomCommand } from "../../state/use-atom-command";

/** Gives a skill to bots, or takes it off them, one after the other. */
export function useGiveSkill(environmentId: EnvironmentId, name: string) {
  const gt = useGT();
  const m = useMessages();
  const update = useAtomCommand(botEnvironment.update, { reportFailure: false });
  const [pending, setPending] = useState<ReadonlySet<BotId>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const give = async (botIds: ReadonlyArray<BotId>, on: boolean) => {
    setPending((all) => new Set([...all, ...botIds]));
    // A failure stays said even when a later bot succeeds.
    let failure: string | null = null;
    for (const id of botIds) {
      const result = await update({
        environmentId,
        input: { id, ...(on ? { addSkills: [name] } : { removeSkills: [name] }) },
      });
      if (result._tag === "Failure") {
        failure =
          errorDisplayMessage(squashAtomCommandFailure(result), m) ?? gt`Could not save.`;
      }
    }
    setPending((all) => new Set([...all].filter((id) => !botIds.includes(id))));
    setError(failure);
  };
  return {
    give: (botIds: ReadonlyArray<BotId>, on: boolean) => void give(botIds, on),
    isPending: (id: BotId) => pending.has(id),
    error,
  };
}
