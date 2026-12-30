import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { workspacePreparationRetryRunIds } from "@yunoo/client-runtime/state/turn-item-presentation";
import {
  errorCardDetail,
  errorCardText,
  runFailure,
  stopLineText,
} from "@yunoo/client-runtime/work-log/run-outcome";
import type { ThreadFeedActivity } from "@yunoo/client-runtime/work-log/thread-feed";
import {
  AuthOrchestrationOperateScope,
  type BotId,
  type EnvironmentId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
  type RunId,
} from "@yunoo/contracts";
import * as Haptics from "expo-haptics";
import { T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useBot } from "../../state/bot-directory";
import { useEnvironmentScopeDenied } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

const FACE_SIZE = 30;

/** How the thread's last run goes on, from its error card or its stop line. */
export interface ThreadResume {
  /** Null while nothing can go on from here. */
  readonly runId: RunId | null;
  readonly busy: boolean;
  readonly onResume: () => void;
}

export const NO_RESUME: ThreadResume = { runId: null, busy: false, onResume: () => {} };

export interface ThreadOutcomeRowProps {
  readonly environmentId: EnvironmentId;
  readonly activity: ThreadFeedActivity;
  readonly botId: BotId | null;
  /** On the conversation's last line, the bot's face stands in for the icon. */
  readonly closing: boolean;
  readonly nothingAbove: boolean;
  readonly resume: ThreadResume;
  readonly copied: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onCopy: () => void;
}

/** What ended a run: a card for an error, a quiet line for a stop. The same words as on web. */
export function ThreadOutcomeRow(props: ThreadOutcomeRowProps) {
  const { item } = props.activity.projectedItem;
  return item.type === "error" ? (
    <ErrorCard {...props} item={item} />
  ) : item.type === "run_interrupt_result" ? (
    <StopLine {...props} item={item} />
  ) : null;
}

function OutcomeMark(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId | null;
  readonly closing: boolean;
  readonly mood: "error" | "idle";
  readonly icon: AppSymbolName;
  readonly colorClassName: string;
}) {
  const icon = (
    <View
      className="shrink-0 items-center justify-center"
      style={{ width: FACE_SIZE, height: FACE_SIZE }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <SymbolView
        name={props.icon}
        size={props.icon === "stop.fill" ? 13 : 16}
        tintColorClassName={props.colorClassName}
        type="monochrome"
      />
    </View>
  );
  return props.closing && props.botId !== null ? (
    <ClosingFace {...props} botId={props.botId} fallback={icon} />
  ) : (
    icon
  );
}

function ClosingFace(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly mood: "error" | "idle";
  readonly fallback: ReactNode;
}) {
  const bot = useBot(props.environmentId, props.botId);
  const focused = useIsFocused();
  return bot === null ? (
    props.fallback
  ) : (
    <BotFace
      environmentId={props.environmentId}
      bot={bot.bot}
      mood={props.mood}
      size={FACE_SIZE}
      still={false}
      visible={focused}
    />
  );
}

/** Sends the message again, or goes on with the stopped work, from the run that ended. */
function ContinueRunButton(props: {
  readonly environmentId: EnvironmentId;
  readonly row: OrchestrationV2ProjectedTurnItem;
  readonly kind: "retry" | "resume";
  readonly resume: ThreadResume;
}) {
  const { environmentId, row, resume } = props;
  const { runId, threadId } = row.item;
  const gt = useGT();
  const retryable = useAtomValue(
    environmentThreadDetails.threadAtom(scopeThreadRef(environmentId, threadId)),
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
  const denied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const retryPreparation = useAtomCommand(
    threadEnvironment.retryWorkspacePreparation,
    "retry setup",
  );
  const [retrying, setRetrying] = useState(false);
  // History another thread wrote has runs that cannot start again from here.
  if (row.visibility !== "local" || runId === null) return null;
  if (retryable) {
    return (
      <Button
        label={gt`Retry`}
        accessibilityLabel={gt`Retry workspace preparation`}
        icon="arrow.clockwise"
        size="compact"
        tone="secondary"
        loading={retrying}
        onPress={() => {
          setRetrying(true);
          void Haptics.selectionAsync();
          void retryPreparation({ environmentId, input: { threadId, runId } }).finally(() =>
            setRetrying(false),
          );
        }}
      />
    );
  }
  if (runId !== resume.runId) return null;
  return (
    <Button
      label={props.kind === "retry" ? gt`Retry` : gt`Resume`}
      {...(props.kind === "retry" ? { icon: "arrow.clockwise" as const } : {})}
      size="compact"
      tone="secondary"
      loading={resume.busy}
      disabled={denied}
      onPress={() => {
        void Haptics.selectionAsync();
        resume.onResume();
      }}
    />
  );
}

function useRunFailure(environmentId: EnvironmentId, row: OrchestrationV2ProjectedTurnItem) {
  const { runId, threadId } = row.item;
  return useAtomValue(
    environmentThreadDetails.threadAtom(scopeThreadRef(environmentId, threadId)),
    (thread) => {
      const projection = row.visibility === "local" ? thread?.projection : undefined;
      const run = projection?.runs.find((candidate) => candidate.id === runId);
      return projection === undefined || run === undefined
        ? undefined
        : runFailure(run, projection.runs, projection.attempts);
    },
  );
}

/** What failed, what is not lost and what to do about it. The technical message is one tap away. */
function ErrorCard({
  item,
  ...props
}: ThreadOutcomeRowProps & {
  readonly item: Extract<OrchestrationV2TurnItem, { type: "error" }>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { activity, environmentId, expanded } = props;
  const usageLimit = item.failure.class === "usage_limit";
  const { resetAt, verificationUrl } = item.failure;
  const formatTime = (time: string) =>
    new Date(time).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  // The reset time is the viewer's local time; naming the zone keeps it unambiguous.
  const resetTime = resetAt
    ? `${formatTime(resetAt)} (${new Intl.DateTimeFormat().resolvedOptions().timeZone})`
    : null;
  const text = errorCardText(
    item,
    useRunFailure(environmentId, activity.projectedItem),
    resetTime ? gt`Usage limit reached. Retry after ${{ resetTime }}.` : gt`Usage limit reached.`,
    m,
    props.nothingAbove,
  );
  return (
    <View className="mb-1 flex-row gap-2.5 px-1 pt-1">
      <OutcomeMark
        environmentId={environmentId}
        botId={props.botId}
        closing={props.closing}
        mood="error"
        icon="exclamationmark.circle"
        colorClassName={usageLimit ? "accent-warning-foreground" : "accent-danger-foreground"}
      />
      <View className="min-w-0 flex-1 pt-1">
        <Text selectable className="text-base leading-relaxed text-foreground">
          <Text className="font-yunoo-bold text-foreground">{text.title}</Text>
          {text.note === null ? null : ` ${text.note}`}
        </Text>
        <View className="mt-2 flex-row flex-wrap items-center gap-x-3 gap-y-1">
          {usageLimit ? null : (
            <ContinueRunButton
              environmentId={environmentId}
              row={activity.projectedItem}
              kind="retry"
              resume={props.resume}
            />
          )}
          {verificationUrl === undefined ? null : (
            <Button
              label={gt`Verify Google account`}
              size="compact"
              tone="secondary"
              onPress={() => void tryOpenExternalUrl(verificationUrl, "provider-auth")}
            />
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onToggle();
            }}
            className="min-h-11 justify-center active:opacity-70"
          >
            <Text className="font-yunoo-medium text-sm text-foreground-muted">
              {expanded ? <T>Hide the detail</T> : <T>See the detail</T>}
            </Text>
          </Pressable>
        </View>
        {expanded ? (
          <Pressable
            accessibilityHint={gt`Long press to copy.`}
            onLongPress={props.onCopy}
            className="mt-1 gap-1.5 rounded-xl bg-subtle p-3"
          >
            <Text className="text-xs text-foreground-muted">
              {props.copied ? gt`Copied` : formatTime(activity.createdAt)}
            </Text>
            {/* Agents write these in English, whatever the interface's direction. */}
            <Text
              className="font-mono text-xs leading-5 text-foreground-muted"
              style={{ writingDirection: "ltr", textAlign: "left" }}
            >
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
}: ThreadOutcomeRowProps & {
  readonly item: Extract<OrchestrationV2TurnItem, { type: "run_interrupt_result" }>;
}) {
  const m = useMessages();
  const { label, detail } = stopLineText(item.message, m);
  return (
    <View className="min-h-12 flex-row items-center gap-2.5 px-1">
      <OutcomeMark
        environmentId={props.environmentId}
        botId={props.botId}
        closing={props.closing}
        mood="idle"
        icon="stop.fill"
        colorClassName="accent-icon-subtle"
      />
      <Text className="min-w-0 flex-1 text-sm leading-normal text-foreground-muted">
        {detail === null ? label : `${label} · ${detail}`}
      </Text>
      <ContinueRunButton
        environmentId={props.environmentId}
        row={props.activity.projectedItem}
        kind="resume"
        resume={props.resume}
      />
    </View>
  );
}
