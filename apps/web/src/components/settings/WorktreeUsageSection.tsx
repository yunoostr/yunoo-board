import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import {
  cleanupDeletesIgnoredFiles,
  isWorktreeCleanupOn,
  reclaimableWorktrees,
  TURN_ON_WORKTREE_CLEANUP,
} from "@yunoo/client-runtime/worktree-cleanup-offer";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ServerConfig,
  type ThreadId,
  type WorktreeKeptReason,
  type WorktreeUsage,
} from "@yunoo/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { formatBytes } from "../../lib/formatBytes";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";

const KEPT_REASONS = {
  "unsent-work": msg("Has work that was never sent. Push it or merge it to free this space."),
  "unsaved-changes": msg("Has changes that were never saved to the project."),
  "unfinished-operation": msg("A Git operation was started there and never finished."),
  "in-use": msg(
    "An agent or a terminal is still using it. Yunoo will try again at the next cleanup.",
  ),
  unchecked: msg(
    "Yunoo could not check that its work was sent. It will try again at the next cleanup.",
  ),
} satisfies Record<WorktreeKeptReason, string>;

interface MachineWorktreeUsage {
  readonly environmentId: EnvironmentId;
  /** Said only when there are several machines. */
  readonly label: string | null;
  readonly usage: WorktreeUsage;
  /** Null when cleanup is on already, or cannot be turned on from here. */
  readonly reclaimable: WorktreeUsage["reclaimable"];
  readonly deletesIgnoredFiles: boolean;
  readonly isEnabling: boolean;
}

/** One section per machine: each has its own disk. */
export function WorktreeUsageSections() {
  const { connectedEnvironments, scope } = useSettingsScope();
  if (scope.kind === "project" || scope.kind === "checkout") return null;
  return connectedEnvironments.map((environment) =>
    environment.serverConfig?.environment.capabilities.worktreeUsage === true ? (
      <ConnectedWorktreeUsage
        key={environment.environmentId}
        environmentId={environment.environmentId}
        config={environment.serverConfig}
        label={
          connectedEnvironments.length > 1
            ? settingsScopeEnvironmentLabel(environment, connectedEnvironments)
            : null
        }
      />
    ) : null,
  );
}

function ConnectedWorktreeUsage({
  environmentId,
  config,
  label,
}: {
  readonly environmentId: EnvironmentId;
  readonly config: Pick<ServerConfig, "settings" | "managedPolicy">;
  readonly label: string | null;
}) {
  const navigate = useNavigate();
  const usage = useAtomValue(serverEnvironment.worktreeUsage({ environmentId, input: {} }));
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const measure = useAtomCommand(serverEnvironment.measureWorktrees, "worktree measurement");
  const [isEnabling, setIsEnabling] = useState(false);
  // An error leaves the page as it was before this section existed.
  if (!AsyncResult.isSuccess(usage)) return null;
  return (
    <WorktreeUsageSection
      machine={{
        environmentId,
        label,
        usage: usage.value,
        reclaimable: canWrite
          ? reclaimableWorktrees(usage.value, config.settings, config.managedPolicy)
          : null,
        deletesIgnoredFiles: cleanupDeletesIgnoredFiles(config.settings),
        isEnabling,
      }}
      isCleanupOn={isWorktreeCleanupOn(config.settings)}
      onEnableCleanup={() => {
        setIsEnabling(true);
        const settle = () => setIsEnabling(false);
        updateSettings(TURN_ON_WORKTREE_CLEANUP, { onSaved: settle, onFailed: settle });
      }}
      onMeasure={() => void measure({ environmentId, input: {} })}
      onOpenThread={(threadId) =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
        })
      }
    />
  );
}

/** Disk space the machine's worktrees take, what cleanup left there and why. */
export function WorktreeUsageSection({
  machine,
  isCleanupOn,
  onEnableCleanup,
  onMeasure,
  onOpenThread,
}: {
  readonly machine: MachineWorktreeUsage;
  readonly isCleanupOn: boolean;
  readonly onEnableCleanup: () => void;
  readonly onMeasure: () => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const { usage, reclaimable, label } = machine;
  const { count, lastCleanup } = usage;
  const size = formatBytes(usage.bytes);
  const isUnreadable = usage.status === "failed";
  return (
    <SettingsSection
      id={`worktree-usage-${machine.environmentId}`}
      title={label === null ? gt`Disk space` : gt`Disk space on ${{ machine: label }}`}
      variant="plain"
    >
      <SettingsGroup>
        <SettingsRow
          title={
            count === 0
              ? isUnreadable
                ? gt`Working copies`
                : gt`No working copies`
              : gt`${plural(
                  { count },
                  {
                    one: part`${{ count }} working copy`,
                    other: part`${{ count }} working copies`,
                  },
                )}`
          }
          description={
            usage.cleaning
              ? gt`Cleanup is running. What it deletes will show here.`
              : isUnreadable
                ? gt`Yunoo could not measure the space they take.`
                : count === 0
                  ? gt`Threads that work apart from your project will show here.`
                  : usage.status === "measuring"
                    ? gt`Measuring… ${{ measured: usage.measuredCount }} of ${{ count }} done, ${{ size }} so far.`
                    : usage.measuredCount < count
                      ? gt`They take at least ${{ size }}. Yunoo could not measure all of them.`
                      : gt`${plural(
                          { count },
                          { one: part`It takes ${{ size }}.`, other: part`They take ${{ size }}.` },
                        )}`
          }
          control={
            usage.cleaning || (usage.status === "measuring" && count > 0) ? (
              <Spinner size="sm" />
            ) : isUnreadable || usage.measuredCount < count ? (
              <Button variant="outline" size="sm" onClick={onMeasure}>
                <T>Try again</T>
              </Button>
            ) : null
          }
        />
        {reclaimable !== null && (
          <SettingsRow
            title={gt`About ${{ size: formatBytes(reclaimable.bytes) }} can be freed`}
            description={[
              gt`${plural(
                { count: reclaimable.count },
                {
                  one: part`${{ count: reclaimable.count }} working copy is no longer needed: its pull request is merged. Unsent work is never deleted.`,
                  other: part`${{ count: reclaimable.count }} working copies are no longer needed: their pull requests are merged. Unsent work is never deleted.`,
                },
              )}`,
              machine.deletesIgnoredFiles ? gt`Files Git ignores, such as .env, go too.` : null,
            ]
              .filter(Boolean)
              .join(" ")}
            control={
              <Button size="sm" disabled={machine.isEnabling} onClick={onEnableCleanup}>
                <T>Turn on cleanup</T>
              </Button>
            }
          />
        )}
        <SettingsRow
          title={gt`Last cleanup`}
          description={
            lastCleanup === null
              ? gt`Nothing was deleted yet.`
              : gt`${plural(
                  { count: lastCleanup.removed },
                  {
                    one: part`${{ count: lastCleanup.removed }} working copy deleted, ${{ size: formatBytes(lastCleanup.bytesFreed) }} freed, ${{ when: formatRelativeTimeLabel(lastCleanup.finishedAt, nowMs, messages) }}.`,
                    other: part`${{ count: lastCleanup.removed }} working copies deleted, ${{ size: formatBytes(lastCleanup.bytesFreed) }} freed, ${{ when: formatRelativeTimeLabel(lastCleanup.finishedAt, nowMs, messages) }}.`,
                  },
                )}`
          }
        />
      </SettingsGroup>
      {isCleanupOn && usage.kept.length > 0 && (
        <FoldedSettingsSection
          id={`worktree-usage-kept-${machine.environmentId}`}
          title={gt`Kept`}
          summary={gt`${plural(
            { count: usage.kept.length },
            {
              one: part`${{ count: usage.kept.length }} copy whose work is finished`,
              other: part`${{ count: usage.kept.length }} copies whose work is finished`,
            },
          )}`}
        >
          {usage.kept.map((copy, index) => (
            <SettingsRow
              key={copy.threadId ?? index}
              title={copy.threadTitle}
              description={
                <>
                  <span className="block">{messages(KEPT_REASONS[copy.reason])}</span>
                  <span className="block">
                    {[copy.projectTitle, copy.bytes === null ? null : formatBytes(copy.bytes)]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </>
              }
              control={
                copy.threadId === null ? null : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => copy.threadId !== null && onOpenThread(copy.threadId)}
                  >
                    <T>Open thread</T>
                  </Button>
                )
              }
            />
          ))}
        </FoldedSettingsSection>
      )}
    </SettingsSection>
  );
}
