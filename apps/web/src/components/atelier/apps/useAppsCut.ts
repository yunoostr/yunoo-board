import type { EnvironmentId } from "@yunoo/contracts";
import { useMessages } from "gt-react";

import { useClientSettings } from "~/hooks/useSettings";
import { useNowMinute } from "~/hooks/useNowMinute";
import { appEnvironment } from "~/state/apps";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { formatDayAwareTimestamp } from "~/timestampFormat";

/** Every app of a computer is cut, since this moment. */
export interface AppsCut {
  readonly environmentId: EnvironmentId;
  readonly at: string;
}

/** Whether the server keeps a history of app calls, and can cut every app. */
export function useKeepsAppHistory(environmentId: EnvironmentId | null): boolean {
  const configs = useServerConfigs();
  return (
    environmentId !== null &&
    configs.get(environmentId)?.environment.capabilities.appHistory === true
  );
}

export function useAppsCut(environmentId: EnvironmentId | null) {
  const supported = useKeepsAppHistory(environmentId);
  const status = useEnvironmentQuery(
    environmentId === null || !supported
      ? null
      : appEnvironment.status({ environmentId, input: {} }),
  );
  const at = status.data?.cutAt ?? null;
  const cut: AppsCut | null = environmentId === null || at === null ? null : { environmentId, at };
  return {
    /** Null when they are not cut, and while nobody knows. */
    cut,
    loaded: !supported || status.data !== null || status.error !== null,
    failed: status.data === null && status.error !== null,
    refresh: status.refresh,
  };
}

/** "14:40", or "yesterday at 14:40". */
export function useCutTime(at: string): string {
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  return formatDayAwareTimestamp(at, timestampFormat, now, undefined, m);
}
