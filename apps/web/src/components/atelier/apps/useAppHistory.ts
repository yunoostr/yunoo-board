import type { AppHistory, BotId, EnvironmentId } from "@yunoo/contracts";
import { useState } from "react";

import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { appEnvironment } from "~/state/apps";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { type HistoryLines, joinHistory } from "./appHistory.logic";

const REFRESH_MS = 15_000;

/** What bots did in the apps, the latest first: the first page stays up to date while it shows. */
export function useAppHistory(
  environmentId: EnvironmentId,
  filter: { readonly botId?: BotId; readonly app?: string; readonly limit?: number },
) {
  const key = JSON.stringify([environmentId, filter.botId, filter.app, filter.limit]);
  const latest = useEnvironmentQuery(appEnvironment.history({ environmentId, input: filter }));
  const readOlder = useAtomCommand(appEnvironment.olderHistory, { reportFailure: false });
  const [older, setOlder] = useState<{ readonly key: string; readonly lines: HistoryLines } | null>(
    null,
  );
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderFailed, setOlderFailed] = useState<string | null>(null);
  // Another filter keeps the lines shown until its own are there.
  const [settled, setSettled] = useState<AppHistory | null>(null);
  if (latest.data !== null && latest.data !== settled) setSettled(latest.data);
  useLiveRefresh(latest.isPending ? null : latest.refresh, {
    key: `app-history:${key}`,
    intervalMs: REFRESH_MS,
  });
  const data = latest.data ?? (latest.error === null ? settled : null);
  const lines =
    data === null
      ? null
      : joinHistory(data, latest.data !== null && older?.key === key ? older.lines : null);
  const loadOlder = async () => {
    const before = lines?.next;
    if (lines === null || before === undefined || latest.data === null) return;
    setLoadingOlder(true);
    setOlderFailed(null);
    const result = await readOlder({ environmentId, input: { ...filter, before } });
    setLoadingOlder(false);
    if (result._tag === "Failure") return setOlderFailed(key);
    const { calls, next } = result.value;
    setOlder({
      key,
      lines: { calls: [...lines.calls, ...calls], ...(next === undefined ? {} : { next }) },
    });
  };
  return {
    lines,
    /** Every bot and app of the whole history. */
    bots: data?.bots ?? [],
    apps: data?.apps ?? [],
    /** The lines shown are still those of the filter before. */
    changing: latest.data === null && data !== null,
    failed: latest.error !== null,
    refresh: latest.refresh,
    loadOlder: () => void loadOlder(),
    loadingOlder,
    olderFailed: olderFailed === key,
  };
}
