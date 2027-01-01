import type { Bot, EnvironmentId } from "@yunoo/contracts";

import { useEnvironmentBots } from "~/state/bots";

/** The bots of one environment, to name and draw those a key goes to. */
export interface SecretTeam {
  /** In the owner's order. One whose files the server cannot read is not in it. */
  readonly bots: ReadonlyArray<Bot>;
  /** False until the server sent them: a bot that is not there may only be late. */
  readonly known: boolean;
}

export function useSecretTeam(environmentId: EnvironmentId): SecretTeam {
  const { entries, answered } = useEnvironmentBots();
  return {
    bots: entries.filter((entry) => entry.environmentId === environmentId).map(({ bot }) => bot),
    known: answered.includes(environmentId),
  };
}
