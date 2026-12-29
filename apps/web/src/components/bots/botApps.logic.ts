import type { AppAccess, AppAccount, BotId } from "@yunoo/contracts";
import { type AppAccountName, appAccountName, appAccountOrder } from "@yunoo/shared/appAccountName";

import { type AtelierApp, usedBy } from "../atelier/apps/atelierApps.logic";

/** One account a bot may use; an app Yunoo connects itself has no account of its own here. */
export interface BotApp {
  readonly key: string;
  readonly app: AtelierApp;
  /** Which account it is, when the app has several. */
  readonly account: AppAccountName | null;
  readonly access: AppAccess;
  /** Why the bot cannot use it now, whatever its level. */
  readonly blocked: "expired" | "stopped" | "unchecked" | "waiting" | null;
}

/** What one bot has, from what the Atelier shows: its apps in the same order, account by account. */
export function botApps(
  view: { readonly own: ReadonlyArray<AtelierApp>; readonly accounts: ReadonlyArray<AppAccount> },
  botId: BotId,
): ReadonlyArray<BotApp> {
  return view.own
    .filter((app) => usedBy(app, botId))
    .flatMap((app): ReadonlyArray<BotApp> => {
      if (app.yunoo !== null) {
        const state = app.connection?.state ?? "connected";
        return [
          {
            key: app.slug,
            app,
            account: null,
            access: "write",
            blocked: state === "connected" ? null : state,
          },
        ];
      }
      const accounts = view.accounts
        .filter((account) => account.app === app.slug)
        .toSorted(appAccountOrder);
      return accounts.flatMap((account) => {
        const right = account.bots.find((bot) => bot.id === botId);
        if (right === undefined) return [];
        return [
          {
            key: account.id,
            app,
            account: accounts.length < 2 ? null : appAccountName(account.id, accounts),
            access: right.access,
            blocked:
              account.status !== "connected"
                ? account.status
                : right.waiting === true
                  ? "waiting"
                  : null,
          },
        ];
      });
    });
}
