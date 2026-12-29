import {
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  AppAccessError,
  type AppAccess,
  type AppAccount,
  type AppAccountBot,
  type BotId,
  type EnvironmentId,
} from "@yunoo/contracts";
import { useGT } from "gt-react";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { appEnvironment } from "~/state/apps";
import { useAtomCommand } from "~/state/use-atom-command";
import type { AtelierAppsView } from "./useAtelierApps";

const isAccessError = Schema.is(AppAccessError);
const pair = (accountId: string, botId: BotId) => `${accountId} ${botId}`;

/**
 * The bots of each account, and how to change them. A right only shows once the server holds it:
 * a bot is never shown without a right it still has.
 */
export function useAppAccess(environmentId: EnvironmentId, view: AtelierAppsView) {
  const gt = useGT();
  const setAccess = useAtomCommand(appEnvironment.setAccess, { reportFailure: false });
  const [answers, setAnswers] = useState<
    ReadonlyMap<string, { readonly at: number; readonly bots: ReadonlyArray<AppAccountBot> }>
  >(new Map());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const botsOf = (account: AppAccount) => {
    const answer = answers.get(account.id);
    return answer !== undefined && answer.at > view.accountsReadAt ? answer.bots : account.bots;
  };
  const change = async (accountId: string, botId: BotId, access: AppAccess | "none") => {
    const key = pair(accountId, botId);
    setError(null);
    setPending((all) => new Set(all).add(key));
    const result = await setAccess({ environmentId, input: { accountId, botId, access } });
    setPending((all) => new Set([...all].filter((each) => each !== key)));
    if (result._tag === "Success") {
      setAnswers((all) => new Map(all).set(accountId, { at: Date.now(), bots: result.value }));
    } else {
      const failure = squashAtomCommandFailure(result);
      const reason = isAccessError(failure) ? failure.reason : null;
      setError(
        reason === "off"
          ? gt`Apps are turned off on this computer: a bot can only lose access.`
          : reason === "unknown-account"
            ? gt`This account was connected again or disconnected in the meantime: nothing was given.`
            : reason === "unknown-bot"
              ? gt`This bot no longer exists, or its file cannot be read.`
              : reason === "unavailable"
                ? gt`Composio does not answer, so nothing was given. Try again.`
                : isAtomCommandOutcomeUnknown(result)
                  ? gt`The connection was cut: check what your bots have.`
                  : gt`Could not save.`,
      );
    }
    view.refreshAccounts();
  };
  return {
    botsOf,
    isPending: (accountId: string, botId: BotId) => pending.has(pair(accountId, botId)),
    change: (accountId: string, botId: BotId, access: AppAccess | "none") =>
      void change(accountId, botId, access),
    error,
  };
}
