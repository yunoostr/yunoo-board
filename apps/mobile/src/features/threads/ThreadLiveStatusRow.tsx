import { useIsFocused } from "@react-navigation/native";
import { toServerClock } from "@yunoo/client-runtime/clock";
import { waitingOnSubagentsLabel } from "@yunoo/client-runtime/state/subagentRuntime";
import { liveStepLabel } from "@yunoo/client-runtime/work-log/live-status";
import type { BotId, EnvironmentId } from "@yunoo/contracts";
import { formatDuration } from "@yunoo/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, View, type ColorValue } from "react-native";

import { BotFace } from "../../components/BotFace";
import { AppText as Text } from "../../components/ui/AppText";
import { useChatDesign } from "../../new-design/chat/chatContext";
import { CHAT } from "../../new-design/chat/chatMetrics";
import { useBot } from "../../state/bot-directory";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import type { LiveStatusRow } from "./pending-thread-feed";
import { LIVE_STATUS_ROW_HEIGHT } from "./thread-feed-item-size";
import { LiveLineContent, ThreadDisclosureChevron } from "./thread-work-log";
import { useVisibleSecondClock } from "./use-visible-second-clock";

const FACE_SIZE = 30;
/** Long enough to read a phrase before the next one takes its place. */
const PHRASE_HOLD_MS = 1_500;

export interface ThreadLiveStatusRowProps {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId | null;
  readonly row: LiveStatusRow;
  /** What the running compaction calls itself, when it says why it runs. */
  readonly compactingLabel: string | undefined;
  readonly awaitingUser: "approval" | "input" | null;
  readonly latestRunFailed: boolean;
  readonly iconSubtleColor: ColorValue;
  readonly themeAppearance: "light" | "dark";
  readonly onToggleWork: () => void;
  /** Sits at the end of the line, beside its button. */
  readonly trailing: ReactNode;
  /** In the new design, who is waited for: said here between turns. */
  readonly waitLine?: ReactNode;
}

/**
 * The conversation's last line, as on web. While the agent works it says what happens now, and opens
 * the work behind it; between turns only the bot's face stays. Its height never changes, so nothing
 * above it moves when a turn starts, changes step or ends.
 */
export function ThreadLiveStatusRow(props: ThreadLiveStatusRowProps) {
  return props.botId === null ? (
    <StatusRow {...props} bot={null} />
  ) : (
    <BotStatusRow {...props} botId={props.botId} />
  );
}

function BotStatusRow(props: ThreadLiveStatusRowProps & { readonly botId: BotId }) {
  return <StatusRow {...props} bot={useBot(props.environmentId, props.botId)} />;
}

type StatusRowProps = ThreadLiveStatusRowProps & { readonly bot: DirectoryBot | null };

function StatusRow(props: StatusRowProps) {
  const { row, bot, awaitingUser } = props;
  const focused = useIsFocused();
  const resting = row.activity === null;
  if (useChatDesign() !== null) {
    // The header has the bot's face: the line only speaks while there is something to say.
    return (
      <View className="flex-row items-center gap-2.5 px-1.5" style={{ minHeight: CHAT.lastLine }}>
        {row.activity === null ? props.waitLine : <LiveLine {...props} activity={row.activity} />}
        {props.trailing}
      </View>
    );
  }
  return (
    <View
      className="flex-row items-center gap-2.5 px-1"
      style={{ minHeight: LIVE_STATUS_ROW_HEIGHT }}
    >
      {bot ? (
        <BotFace
          environmentId={props.environmentId}
          bot={bot.bot}
          mood={
            awaitingUser !== null
              ? "waiting"
              : !resting
                ? "working"
                : props.latestRunFailed
                  ? "error"
                  : "idle"
          }
          size={FACE_SIZE}
          still={false}
          visible={focused}
        />
      ) : null}
      {row.activity === null ? null : <LiveLine {...props} activity={row.activity} />}
      {props.trailing}
    </View>
  );
}

function LiveLine(
  props: StatusRowProps & { readonly activity: NonNullable<LiveStatusRow["activity"]> },
) {
  const { row, activity, awaitingUser } = props;
  const gt = useGT();
  const m = useMessages();
  // Said at once: these are states, where a thought or a step is only the latest news.
  const stateLabel =
    row.compactionId !== null
      ? (props.compactingLabel ?? gt`Compacting…`)
      : awaitingUser === "approval"
        ? gt`Waiting for your approval`
        : awaitingUser === "input"
          ? gt`Waiting for your answer`
          : (row.providerStartingLabel ?? activity.label ?? null);
  const news =
    activity.thought ??
    (activity.step
      ? liveStepLabel(activity.step, m)
      : activity.replying
        ? props.bot
          ? null
          : gt({ context: "the agent is writing its reply" })`Writing`
        : activity.ended
          ? activity.waitingOn
            ? waitingOnSubagentsLabel(activity.waitingOn, m)
            : gt`Working...`
          : gt`Thinking`);
  const steadyNews = useSteadyPhrase(news);
  const phrase = stateLabel ?? steadyNews;
  const label = phrase ?? gt`Writing the reply`;
  const content = (
    <>
      {phrase === null ? (
        <View className="min-w-0 flex-1" />
      ) : (
        <LiveLineContent
          environmentId={props.environmentId}
          step={stateLabel === null ? activity.step : undefined}
          providerDriver={row.providerStartingDriver}
          showIcon={props.bot === null}
          iconSubtleColor={props.iconSubtleColor}
          themeAppearance={props.themeAppearance}
          label={phrase}
          moving={awaitingUser === null}
        />
      )}
      {row.startedAt === null ? null : (
        <WorkingTimer environmentId={props.environmentId} startedAt={row.startedAt} />
      )}
    </>
  );
  const className = "min-w-0 flex-1 flex-row items-center gap-2.5 self-stretch";
  if (row.workExpanded === null) {
    return (
      <View accessible accessibilityLabel={label} className={className}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={row.workExpanded ? gt`Hide the work` : gt`See the work`}
      accessibilityState={{ expanded: row.workExpanded }}
      onPress={props.onToggleWork}
      className={`${className} active:opacity-70`}
    >
      {content}
      <ThreadDisclosureChevron
        expanded={row.workExpanded}
        collapsedDirection="right"
        size={15}
        tintColor={props.iconSubtleColor}
      />
    </Pressable>
  );
}

/** `phrase`, except that each one stays long enough to be read. */
function useSteadyPhrase(phrase: string | null): string | null {
  const [shown, setShown] = useState(phrase);
  const shownAt = useRef(0);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timeout is an external clock; it lets the phrase on screen be read before the next one
  useEffect(() => {
    if (phrase === shown) return;
    const wait = Math.max(0, shownAt.current + PHRASE_HOLD_MS - performance.now());
    const timer = setTimeout(() => {
      shownAt.current = performance.now();
      setShown(phrase);
    }, wait);
    return () => clearTimeout(timer);
  }, [phrase, shown]);
  return shown;
}

function WorkingTimer(props: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const nowMs = toServerClock(props.environmentId, useVisibleSecondClock(true));
  const elapsed = Math.floor((nowMs - Date.parse(props.startedAt)) / 1_000);
  const seconds = Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
  return (
    <Text numberOfLines={1} className="shrink-0 text-xs tabular-nums text-foreground-muted">
      {seconds < 60 ? gt`${{ seconds }}s` : formatDuration(seconds * 1_000, m)}
    </Text>
  );
}
