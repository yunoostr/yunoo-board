import { useAtomValue } from "@effect/atom-react";
import {
  cleanupDeletesIgnoredFiles,
  isWorktreeCleanupOn,
  reclaimableWorktrees,
  TURN_ON_WORKTREE_CLEANUP,
} from "@yunoo/client-runtime/worktree-cleanup-offer";
import type { ThreadId, WorktreeKeptReason, WorktreeUsage } from "@yunoo/contracts";
import { formatBytes } from "@yunoo/shared/formatBytes";
import { AsyncResult } from "effect/reactivity";
import { msg, part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { useNowMinuteMs } from "../../../lib/clock";
import { relativeTime } from "../../../lib/time";
import { serverEnvironment } from "../../../state/server";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useOpenThread } from "../../threads/thread-inspector-navigation";
import type { SettingsTarget } from "../settings-environment-filter";
import { useSettingsWriter } from "../useSettingsWriter";
import { SettingsSection } from "./SettingsSection";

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

/** Disk space one machine's worktrees take, what cleanup left there and why. */
export function ConnectedWorktreeUsage(props: {
  readonly target: SettingsTarget;
  /** Several machines are shown, so this one says its name. */
  readonly isNamed: boolean;
  readonly canWrite: boolean;
}) {
  const { environmentId, label, serverConfig } = props.target;
  const openThread = useOpenThread();
  const usage = useAtomValue(serverEnvironment.worktreeUsage({ environmentId, input: {} }));
  const writeSettings = useSettingsWriter();
  const measure = useAtomCommand(serverEnvironment.measureWorktrees, "worktree measurement");
  const [isEnabling, setIsEnabling] = useState(false);
  if (!AsyncResult.isSuccess(usage)) return null;
  const { settings, managedPolicy } = serverConfig;
  return (
    <WorktreeUsageSection
      machine={props.isNamed ? label : null}
      usage={usage.value}
      reclaimable={
        props.canWrite ? reclaimableWorktrees(usage.value, settings, managedPolicy) : null
      }
      deletesIgnoredFiles={cleanupDeletesIgnoredFiles(settings)}
      isCleanupOn={isWorktreeCleanupOn(settings)}
      isEnabling={isEnabling}
      onEnableCleanup={() => {
        setIsEnabling(true);
        void writeSettings(
          [{ environment: props.target }],
          [{ environmentId, patch: TURN_ON_WORKTREE_CLEANUP }],
        ).finally(() => setIsEnabling(false));
      }}
      onMeasure={() => void measure({ environmentId, input: {} })}
      onOpenThread={(threadId) => openThread({ environmentId, threadId })}
    />
  );
}

export function WorktreeUsageSection(props: {
  readonly machine: string | null;
  readonly usage: WorktreeUsage;
  readonly reclaimable: WorktreeUsage["reclaimable"];
  readonly deletesIgnoredFiles: boolean;
  readonly isCleanupOn: boolean;
  readonly isEnabling: boolean;
  readonly onEnableCleanup: () => void;
  readonly onMeasure: () => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const nowMs = useNowMinuteMs();
  const { usage, reclaimable } = props;
  const { count, lastCleanup } = usage;
  const size = formatBytes(usage.bytes);
  const isUnreadable = usage.status === "failed";
  const isBusy = usage.cleaning || (usage.status === "measuring" && count > 0);
  return (
    <>
      <SettingsSection
        title={
          props.machine === null ? gt`Disk space` : gt`Disk space on ${{ machine: props.machine }}`
        }
        footer={
          reclaimable === null
            ? undefined
            : [
                gt`${plural(
                  { count: reclaimable.count },
                  {
                    one: part`${{ count: reclaimable.count }} working copy is no longer needed: its pull request is merged. Unsent work is never deleted.`,
                    other: part`${{ count: reclaimable.count }} working copies are no longer needed: their pull requests are merged. Unsent work is never deleted.`,
                  },
                )}`,
                props.deletesIgnoredFiles ? gt`Files Git ignores, such as .env, go too.` : null,
              ]
                .filter(Boolean)
                .join(" ")
        }
      >
        <ListRowLayout
          icon="internaldrive"
          label={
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
          accessory={isBusy ? <AppActivityIndicator colorClassName="accent-icon" /> : undefined}
        />
        {!isBusy && (isUnreadable || usage.measuredCount < count) ? (
          <View className="border-t border-border-subtle">
            <ListActionRow icon="arrow.clockwise" label={gt`Try again`} onPress={props.onMeasure} />
          </View>
        ) : null}
        <View className="border-t border-border-subtle">
          <ListRowLayout
            icon="clock"
            label={gt`Last cleanup`}
            description={
              lastCleanup === null
                ? gt`Nothing was deleted yet.`
                : gt`${plural(
                    { count: lastCleanup.removed },
                    {
                      one: part`${{ count: lastCleanup.removed }} working copy deleted, ${{ size: formatBytes(lastCleanup.bytesFreed) }} freed, ${{ when: relativeTime(lastCleanup.finishedAt, nowMs, m) }} ago.`,
                      other: part`${{ count: lastCleanup.removed }} working copies deleted, ${{ size: formatBytes(lastCleanup.bytesFreed) }} freed, ${{ when: relativeTime(lastCleanup.finishedAt, nowMs, m) }} ago.`,
                    },
                  )}`
            }
          />
        </View>
        {reclaimable === null ? null : (
          <View className="border-t border-border-subtle">
            <ListActionRow
              icon="trash"
              label={gt`Turn on cleanup`}
              description={gt`About ${{ size: formatBytes(reclaimable.bytes) }} can be freed`}
              loading={props.isEnabling}
              onPress={props.onEnableCleanup}
            />
          </View>
        )}
      </SettingsSection>
      {props.isCleanupOn && usage.kept.length > 0 ? (
        <SettingsSection
          title={gt`Kept`}
          footer={gt`${plural(
            { count: usage.kept.length },
            {
              one: part`${{ count: usage.kept.length }} copy whose work is finished`,
              other: part`${{ count: usage.kept.length }} copies whose work is finished`,
            },
          )}`}
        >
          {usage.kept.map((copy, index) => {
            const { threadId } = copy;
            const content = {
              label: copy.threadTitle,
              description: [
                m(KEPT_REASONS[copy.reason]),
                [copy.projectTitle, copy.bytes === null ? null : formatBytes(copy.bytes)]
                  .filter(Boolean)
                  .join(" · "),
              ].join("\n"),
            };
            return (
              <View
                key={threadId ?? index}
                className={index > 0 ? "border-t border-border-subtle" : undefined}
              >
                {threadId === null ? (
                  <ListRowLayout {...content} />
                ) : (
                  <ListRow {...content} onPress={() => props.onOpenThread(threadId)} />
                )}
              </View>
            );
          })}
        </SettingsSection>
      ) : null}
    </>
  );
}
