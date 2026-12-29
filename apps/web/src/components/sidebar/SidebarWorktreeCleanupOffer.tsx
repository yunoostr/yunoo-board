import { useAtomValue } from "@effect/atom-react";
import {
  cleanupDeletesIgnoredFiles,
  offersWorktreeCleanup,
  reclaimableWorktrees,
  snoozeWorktreeCleanupOffer,
  TURN_ON_WORKTREE_CLEANUP,
} from "@yunoo/client-runtime/worktree-cleanup-offer";
import type { EnvironmentId, ServerSettingsPatch } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { part, plural, T, useGT } from "gt-react";
import { memo, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { reportSettingsSaves } from "../../hooks/useSettings";
import { formatBytes } from "../../lib/formatBytes";
import { useServerConfigs } from "../../state/entities";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";

const worktreeUsagesAtom = environmentAtomList("web-worktree-usages", (environmentId) =>
  serverEnvironment.worktreeUsage({ environmentId, input: {} }),
);
const updatePermissionsAtom = environmentAtomList(
  "web-worktree-cleanup-permissions",
  serverEnvironment.updateSettings.permissionAtom,
);

interface FullMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly count: number;
  readonly bytes: number;
  readonly reclaimableBytes: number;
}

/** Offers cleanup once worktrees fill a disk. One notice however many machines are concerned. */
export const SidebarWorktreeCleanupOffer = memo(function SidebarWorktreeCleanupOffer() {
  const configs = useServerConfigs();
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const environmentIds = [...configs].flatMap(([environmentId, config]) =>
    config.environment.capabilities.worktreeUsage === true &&
    presentations.get(environmentId)?.connection.phase === "connected"
      ? [environmentId]
      : [],
  );
  const usages = useAtomValue(worktreeUsagesAtom(environmentIdsKey(environmentIds)));
  const permissions = useAtomValue(updatePermissionsAtom(environmentIdsKey(environmentIds)));
  const update = useAtomCommand(serverEnvironment.updateSettings, {
    label: "worktree cleanup update",
    reportFailure: false,
  });
  const [isSaving, setIsSaving] = useState(false);
  let deletesIgnoredFiles = false;
  const machines = environmentIds.flatMap((environmentId, index): ReadonlyArray<FullMachine> => {
    const usage = usages[index];
    const config = configs.get(environmentId);
    if (config === undefined || usage === undefined || !AsyncResult.isSuccess(usage)) return [];
    const { settings, managedPolicy, environment } = config;
    if (
      permissions[index] !== true ||
      !offersWorktreeCleanup(usage.value, settings, managedPolicy, now)
    )
      return [];
    if (cleanupDeletesIgnoredFiles(settings)) deletesIgnoredFiles = true;
    return [
      {
        environmentId,
        label: environment.label,
        count: usage.value.count,
        bytes: usage.value.bytes,
        reclaimableBytes: reclaimableWorktrees(usage.value, settings, managedPolicy)?.bytes ?? 0,
      },
    ];
  });
  if (machines.length === 0) return null;
  const save = (patch: ServerSettingsPatch) => {
    setIsSaving(true);
    // Each machine on its own: one that fails stays on the card and never holds back the others.
    void Promise.all(
      machines.map(async ({ environmentId, label }) => ({
        label,
        result: await update({ environmentId, input: { patch } }),
      })),
    )
      .then(reportSettingsSaves)
      .finally(() => setIsSaving(false));
  };
  return (
    <WorktreeCleanupOffer
      machines={machines}
      isNamed={configs.size > 1}
      deletesIgnoredFiles={deletesIgnoredFiles}
      isSaving={isSaving}
      onEnable={() => save(TURN_ON_WORKTREE_CLEANUP)}
      onLater={() => save(snoozeWorktreeCleanupOffer(Date.now()))}
    />
  );
});

/** It says what goes before the button. */
function WorktreeCleanupOffer({
  machines,
  isNamed,
  deletesIgnoredFiles,
  isSaving,
  onEnable,
  onLater,
}: {
  readonly machines: ReadonlyArray<FullMachine>;
  readonly isNamed: boolean;
  readonly deletesIgnoredFiles: boolean;
  readonly isSaving: boolean;
  readonly onEnable: () => void;
  readonly onLater: () => void;
}) {
  const gt = useGT();
  const only = machines.length === 1 ? machines[0]! : null;
  const size = formatBytes(
    machines.reduce((total, { reclaimableBytes }) => total + reclaimableBytes, 0),
  );
  return (
    <div
      data-worktree-cleanup-offer
      className="mx-(--sidebar-row-content-inset) shrink-0 rounded-lg border border-border/60 bg-card/40 p-2.5 text-2xs leading-4 text-muted-foreground"
    >
      <p className="text-xs font-medium text-foreground">
        {only !== null && isNamed
          ? gt`About ${{ size }} can be freed on ${{ machine: only.label }}`
          : gt`About ${{ size }} can be freed`}
      </p>
      {only === null ? (
        <ul className="mt-1">
          {machines.map(({ environmentId, label, count, bytes, reclaimableBytes }) => (
            <li key={environmentId} className="mt-1">
              <span className="block truncate font-medium text-foreground">{label}</span>
              {gt`${plural(
                { count },
                {
                  one: part`${{ count }} working copy, ${{ size: formatBytes(bytes) }}. About ${{ reclaimable: formatBytes(reclaimableBytes) }} to free.`,
                  other: part`${{ count }} working copies, ${{ size: formatBytes(bytes) }}. About ${{ reclaimable: formatBytes(reclaimableBytes) }} to free.`,
                },
              )}`}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1">
          {gt`${plural(
            { count: only.count },
            {
              one: part`${{ count: only.count }} working copy takes ${{ size: formatBytes(only.bytes) }}.`,
              other: part`${{ count: only.count }} working copies take ${{ size: formatBytes(only.bytes) }}.`,
            },
          )}`}
        </p>
      )}
      <p className="mt-1">
        {gt`Cleanup deletes the ones whose pull request is merged, never unsent work.`}
        {deletesIgnoredFiles ? ` ${gt`Files Git ignores, such as .env, go too.`}` : null}
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button size="xs" disabled={isSaving} onClick={onEnable}>
          <T>Turn on</T>
        </Button>
        <Button variant="ghost" size="xs" disabled={isSaving} onClick={onLater}>
          <T>Later</T>
        </Button>
      </div>
    </div>
  );
}
