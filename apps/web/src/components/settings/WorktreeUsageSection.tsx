import type { EnvironmentId, ThreadId, WorktreeKeptReason, WorktreeUsage } from "@yunoo/contracts";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { formatBytes } from "../../lib/formatBytes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const KEPT_REASONS = {
  "unsent-work": msg("Has work that was never sent. Push it or merge it to free this space."),
  "unsaved-changes": msg("Has changes that were never saved to the project."),
  "unfinished-operation": msg("A Git operation was started there and never finished."),
  "in-use": msg("An agent or a terminal is still using it."),
  unchecked: msg("Yunoo could not check that its work was sent."),
} satisfies Record<WorktreeKeptReason, string>;

export interface MachineWorktreeUsage {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly usage: WorktreeUsage;
  readonly cleanupOn: boolean;
}

/** Disk space the machine's worktrees take, what cleanup left there and why. */
export function WorktreeUsageSection({
  machine,
  onEnableCleanup,
  onMeasure,
  onOpenThread,
}: {
  readonly machine: MachineWorktreeUsage;
  readonly onEnableCleanup: () => void;
  readonly onMeasure: () => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const { usage } = machine;
  const { count, reclaimable, lastCleanup } = usage;
  const size = formatBytes(usage.bytes);
  const reclaimableSize = formatBytes(reclaimable.bytes);
  return (
    <SettingsSection id="worktree-usage" title={gt`Disk space`} variant="plain">
      <SettingsGroup>
        <SettingsRow
          title={
            count === 0
              ? gt`No working copies`
              : gt`${plural(
                  { count },
                  {
                    one: part`${{ count }} working copy`,
                    other: part`${{ count }} working copies`,
                  },
                )}`
          }
          description={
            count === 0
              ? gt`Threads that work apart from your project will show here.`
              : usage.status === "failed"
                ? gt`Yunoo could not measure the space they take.`
                : usage.status === "measuring"
                  ? gt`Measuring… ${{ measured: usage.measuredCount }} of ${{ count }} done, ${{ size }} so far.`
                  : gt`${plural(
                      { count },
                      { one: part`It takes ${{ size }}.`, other: part`They take ${{ size }}.` },
                    )}`
          }
          control={
            count === 0 ? null : usage.status === "measuring" ? (
              <Spinner size="sm" />
            ) : usage.status === "failed" ? (
              <Button variant="outline" size="sm" onClick={onMeasure}>
                <T>Try again</T>
              </Button>
            ) : null
          }
        />
        {!machine.cleanupOn && usage.status === "ready" && reclaimable.count > 0 && (
          <SettingsRow
            title={gt`${{ size: reclaimableSize }} can be freed`}
            description={gt`${plural(
              { count: reclaimable.count },
              {
                one: part`${{ count: reclaimable.count }} working copy is no longer needed: its pull request is merged. Unsent work is never deleted.`,
                other: part`${{ count: reclaimable.count }} working copies are no longer needed: their pull requests are merged. Unsent work is never deleted.`,
              },
            )}`}
            control={
              <Button size="sm" onClick={onEnableCleanup}>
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
      {usage.kept.length > 0 && (
        <FoldedSettingsSection
          id="worktree-usage-kept"
          title={gt`Kept`}
          summary={gt`${plural(
            { count: usage.kept.length },
            {
              one: part`${{ count: usage.kept.length }} finished working copy`,
              other: part`${{ count: usage.kept.length }} finished working copies`,
            },
          )}`}
        >
          {usage.kept.map((copy) => (
            <SettingsRow
              key={copy.threadId}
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
                <Button variant="outline" size="sm" onClick={() => onOpenThread(copy.threadId)}>
                  <T>Open thread</T>
                </Button>
              }
            />
          ))}
        </FoldedSettingsSection>
      )}
    </SettingsSection>
  );
}
