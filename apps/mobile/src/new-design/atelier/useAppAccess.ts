import type { AppAccess, AppAccount, AppAccountBot, BotId, EnvironmentId } from "@yunoo/contracts";
import { useState } from "react";

import { appEnvironment } from "../../state/apps";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAccessErrorText } from "./appTexts";
import type { AtelierAppsView } from "./useAtelier";

const pair = (accountId: string, botId: BotId) => `${accountId} ${botId}`;

/**
 * The bots of each account, and how to change them. A right only shows once the server holds it:
 * a bot is never shown without a right it still has.
 */
export function useAppAccess(environmentId: EnvironmentId, view: AtelierAppsView) {
  const errorText = useAccessErrorText();
  const setAccess = useAtomCommand(appEnvironment.setAccess, { reportFailure: false });
  // The server's answers, each until the accounts are read again.
  const [answers, setAnswers] = useState<{
    readonly to: ReadonlyArray<AppAccount>;
    readonly bots: ReadonlyMap<string, ReadonlyArray<AppAccountBot>>;
  }>({ to: view.accounts, bots: new Map() });
  if (answers.to !== view.accounts) setAnswers({ to: view.accounts, bots: new Map() });
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const change = async (accountId: string, botId: BotId, access: AppAccess | "none") => {
    const key = pair(accountId, botId);
    setError(null);
    setPending((all) => new Set(all).add(key));
    const result = await setAccess({ environmentId, input: { accountId, botId, access } });
    setPending((all) => new Set([...all].filter((each) => each !== key)));
    if (result._tag === "Success") {
      setAnswers((all) => ({ ...all, bots: new Map(all.bots).set(accountId, result.value) }));
    } else {
      setError(errorText(result));
    }
    view.refreshAccounts();
  };
  return {
    botsOf: (account: AppAccount) => answers.bots.get(account.id) ?? account.bots,
    isPending: (accountId: string, botId: BotId) => pending.has(pair(accountId, botId)),
    change: (accountId: string, botId: BotId, access: AppAccess | "none") =>
      void change(accountId, botId, access),
    error,
  };
}
