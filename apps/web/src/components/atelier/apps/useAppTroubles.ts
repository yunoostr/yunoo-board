import type { AppAccounts, AppTroubles, EnvironmentId } from "@yunoo/contracts";
import { useEffect, useEffectEvent } from "react";

import { appEnvironment } from "~/state/apps";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";

/** Whether the accounts read already say what the server now tells. */
const isTold = (accounts: AppAccounts, troubles: AppTroubles) => {
  const lost = accounts.accounts.filter((account) => account.status !== "connected");
  return (
    (accounts.pausedAt ?? null) === (troubles.pause?.at ?? null) &&
    lost.length === troubles.lost.length &&
    lost.every((account) => troubles.lost.some((each) => each.id === account.id))
  );
};

/**
 * Reads the accounts again when a bot's call, or another device, found one lost or back while the
 * page is open. What the page shows comes from the accounts alone, all at once.
 */
export function useRefreshOnTrouble(
  environmentId: EnvironmentId | null,
  accounts: AppAccounts | null,
  refresh: () => void,
) {
  const configs = useServerConfigs();
  const isTelling =
    environmentId !== null &&
    configs.get(environmentId)?.environment.capabilities.appTroubles === true;
  const { data } = useEnvironmentQuery(
    isTelling ? appEnvironment.troubles({ environmentId, input: {} }) : null,
  );
  const compare = useEffectEvent((troubles: AppTroubles) => {
    if (accounts !== null && !isTold(accounts, troubles)) refresh();
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the server says a connection was lost or is back: the list that shows it is read again
  useEffect(() => {
    if (data !== null) compare(data);
  }, [data]);
}
