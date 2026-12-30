import { useAtomValue } from "@effect/atom-react";
import { workspacePreparationRetryRunIds } from "@yunoo/client-runtime/state/turn-item-presentation";
import { runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import {
  errorCardDetail,
  errorCardText,
  runFailure,
  stopLineText,
} from "@yunoo/client-runtime/work-log/run-outcome";
import type { ThreadFeedActivity } from "@yunoo/client-runtime/work-log/thread-feed";
import {
  AuthOrchestrationOperateScope,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
  type RunId,
  type ScopedThreadRef,
} from "@yunoo/contracts";
import { msg } from "gt-i18n";
import { createContext, useContext, useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { openUrl } from "../../platform/native.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

/** How the thread's last run goes on, from its error card or its stop line. */
export interface ThreadResume {
  /** Null while nothing can go on from here. */
  readonly runId: RunId | null;
  readonly busy: boolean;
  readonly onResume: () => void;
}

/** Its own context: a change here redraws the rows that end a run, not the whole conversation. */
export const ThreadResumeContext = createContext<ThreadResume>({
  runId: null,
  busy: false,
  onResume: () => {},
});

const OUTER_LAYOUT = {
  flexDirection: "row",
  gap: 6,
  paddingLeft: 20,
  paddingRight: 16,
  paddingTop: 4,
  paddingBottom: 8,
} as const;
const MARK_LAYOUT = { width: 20, height: 24, justifyContent: "center" } as const;
const ACTIONS_LAYOUT = {
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 12,
} as const;

interface RunOutcomeRowProps {
  readonly threadRef: ScopedThreadRef;
  readonly activity: ThreadFeedActivity;
  readonly nothingAbove: boolean;
  readonly expanded: boolean;
  readonly formatTime: (iso: string) => string;
  readonly onToggle: () => void;
  readonly onCopy: () => void;
}

/** What ended a run: a card for an error, a quiet line for a stop. The same words as apps/mobile. */
export function RunOutcomeRow(props: RunOutcomeRowProps) {
  const { item } = props.activity.projectedItem;
  return item.type === "error" ? (
    <ErrorCard {...props} item={item} />
  ) : item.type === "run_interrupt_result" ? (
    <StopLine {...props} item={item} />
  ) : null;
}

/** Sends the message again, or goes on with the stopped work, from the run that ended. */
function ContinueRunButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly row: OrchestrationV2ProjectedTurnItem;
  readonly kind: "retry" | "resume";
}) {
  const { threadRef, row } = props;
  const { environmentId } = threadRef;
  const { runId, threadId } = row.item;
  const m = useMessages();
  const resume = useContext(ThreadResumeContext);
  const retryable = useAtomValue(
    environmentThreadDetails.threadAtom({ environmentId, threadId }),
    (thread) => {
      const projection = thread?.projection;
      const run = projection?.runs.find((candidate) => candidate.id === runId);
      return (
        projection !== undefined &&
        run !== undefined &&
        workspacePreparationRetryRunIds([run], projection.turnItems).has(run.id)
      );
    },
  );
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [retrying, setRetrying] = useState(false);
  // History another thread wrote has runs that cannot start again from here.
  if (row.visibility !== "local" || runId === null) return null;
  if (retryable) {
    return (
      <Button
        label={m(msg("Retry"))}
        icon="arrow.clockwise"
        tone="secondary"
        compact
        disabled={retrying || !canOperate}
        onPress={() => {
          setRetrying(true);
          void runAtomCommand(appAtomRegistry, threadEnvironment.retryWorkspacePreparation, {
            environmentId,
            input: { threadId, runId },
          }).finally(() => setRetrying(false));
        }}
      />
    );
  }
  if (runId !== resume.runId) return null;
  return (
    <Button
      label={props.kind === "retry" ? m(msg("Retry")) : m(msg("Resume"))}
      {...(props.kind === "retry" ? { icon: "arrow.clockwise" } : {})}
      tone="secondary"
      compact
      disabled={resume.busy || !canOperate}
      onPress={resume.onResume}
    />
  );
}

/** What failed, what is not lost and what to do about it. The technical message is one tap away. */
function ErrorCard({
  item,
  ...props
}: RunOutcomeRowProps & {
  readonly item: Extract<OrchestrationV2TurnItem, { type: "error" }>;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { activity, expanded, formatTime, threadRef } = props;
  const row = activity.projectedItem;
  const failed = useAtomValue(
    environmentThreadDetails.threadAtom({
      environmentId: threadRef.environmentId,
      threadId: item.threadId,
    }),
    (thread) => {
      const projection = row.visibility === "local" ? thread?.projection : undefined;
      const run = projection?.runs.find((candidate) => candidate.id === item.runId);
      return projection === undefined || run === undefined
        ? undefined
        : runFailure(run, projection.runs, projection.attempts);
    },
  );
  const usageLimit = item.failure.class === "usage_limit";
  const { resetAt, verificationUrl } = item.failure;
  // The reset time is the viewer's local time; naming the zone keeps it unambiguous.
  const resetTime = resetAt
    ? `${formatTime(resetAt)} (${new Intl.DateTimeFormat().resolvedOptions().timeZone})`
    : null;
  const text = errorCardText(
    item,
    failed,
    resetTime
      ? m(msg`Usage limit reached. Retry after ${{ resetTime }}.`)
      : m(msg("Usage limit reached.")),
    m,
    props.nothingAbove,
  );
  return (
    <View layout={OUTER_LAYOUT}>
      <View layout={MARK_LAYOUT}>
        <Icon
          name="exclamationmark.circle"
          size={14}
          color={usageLimit ? theme.warningForeground : theme.danger}
        />
      </View>
      <View layout={{ flex: 1, minWidth: 0, gap: 8 }}>
        <View layout={{ gap: 2 }}>
          <Text fontSize={16} lineHeight={24} fontWeight="bold" color={theme.foreground}>
            {text.title}
          </Text>
          {text.note === null ? null : (
            <Text fontSize={16} lineHeight={24} color={theme.foreground}>
              {text.note}
            </Text>
          )}
        </View>
        <View layout={ACTIONS_LAYOUT}>
          {usageLimit ? null : <ContinueRunButton threadRef={threadRef} row={row} kind="retry" />}
          {verificationUrl === undefined ? null : (
            <Button
              label={m(msg("Verify Google account"))}
              tone="secondary"
              compact
              onPress={() => openUrl(verificationUrl)}
            />
          )}
          <Pressable
            onPress={props.onToggle}
            layout={{ minHeight: 44, justifyContent: "center", flexShrink: 1 }}
          >
            <Text fontSize={14} fontWeight="medium" color={theme.muted}>
              {expanded ? m(msg("Hide the detail")) : m(msg("See the detail"))}
            </Text>
          </Pressable>
        </View>
        {expanded ? (
          <Pressable
            onPress={() => {}}
            onLongPress={props.onCopy}
            layout={{ gap: 6, padding: 12 }}
            style={{ background: theme.subtle, cornerRadius: 12 }}
          >
            <Text fontSize={12} color={theme.muted}>
              {formatTime(activity.createdAt)}
            </Text>
            <Text fontSize={12} lineHeight={17} color={theme.muted}>
              {errorCardDetail(item, activity.summary)}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** A stop, said calmly: nothing failed. */
function StopLine({
  item,
  ...props
}: RunOutcomeRowProps & {
  readonly item: Extract<OrchestrationV2TurnItem, { type: "run_interrupt_result" }>;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { label, detail } = stopLineText(item.message, m);
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minHeight: 48,
        paddingLeft: 20,
        paddingRight: 16,
      }}
    >
      <View layout={MARK_LAYOUT}>
        <Icon name="stop.fill" size={12} color={theme.iconSubtle} />
      </View>
      <Text fontSize={14} lineHeight={20} color={theme.muted} layout={{ flex: 1 }}>
        {detail === null ? label : `${label} · ${detail}`}
      </Text>
      <ContinueRunButton
        threadRef={props.threadRef}
        row={props.activity.projectedItem}
        kind="resume"
      />
    </View>
  );
}
