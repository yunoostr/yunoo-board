import { useIsFocused } from "@react-navigation/native";
import { toServerClock } from "@yunoo/client-runtime/clock";
import type { ThreadFeedEntry } from "@yunoo/client-runtime/work-log/thread-feed";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { type BotId, type EnvironmentId, type ServerConfig, YUNOO_COLORS } from "@yunoo/contracts";
import { formatDuration } from "@yunoo/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { Bouille } from "../../components/Bouille";
import { AppText } from "../../components/ui/AppText";
import { providerDisplayLabel } from "../../lib/modelOptions";
import { useAssetUrl } from "../../state/assets";
import { useBot } from "../../state/bot-directory";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { latestActivityLabel, workingRowTitle } from "./ThreadWorkingRow.logic";
import { useVisibleSecondClock } from "./use-visible-second-clock";

const BOUILLE_SIZE = 40;

interface ThreadWorkingRowProps {
  readonly environmentId: EnvironmentId;
  readonly thread: EnvironmentThreadShell;
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly startedAt: string;
  readonly serverConfig: ServerConfig | null;
  readonly canStop: boolean;
  /** The composer's stop handler: it confirms, picks the run to interrupt and reports a failure. */
  readonly onStopThread: () => void;
  /** The server has been told to stop and the turn has not ended yet. */
  readonly stopRequested: boolean;
}

/**
 * Above the composer while a turn runs: who works and on what, for how long, and a way to stop.
 * A bot shows its bouille; a thread without one shows a green dot and the agent's name.
 */
export function ThreadWorkingRow(props: ThreadWorkingRowProps) {
  const { botId } = props.thread.source;
  return botId === undefined ? (
    <WorkingRow {...props} bot={null} />
  ) : (
    <BotWorkingRow {...props} botId={botId} />
  );
}

function BotWorkingRow(props: ThreadWorkingRowProps & { readonly botId: BotId }) {
  return <WorkingRow {...props} bot={useBot(props.environmentId, props.botId)} />;
}

function WorkingRow(props: ThreadWorkingRowProps & { readonly bot: DirectoryBot | null }) {
  const { environmentId, thread, bot } = props;
  const gt = useGT();
  const messages = useMessages();
  const avatarUri = useAssetUrl(
    environmentId,
    bot?.bot.picture.kind === "image" ? { _tag: "bot-avatar", botId: bot.bot.id } : null,
  );
  const focused = useIsFocused();
  const nowMs = toServerClock(environmentId, useVisibleSecondClock(true));

  const activity = latestActivityLabel(props.feed, messages);
  const duration = formatDuration(Math.max(0, nowMs - Date.parse(props.startedAt)), messages);
  const provider = props.serverConfig?.providers.find(
    (entry) => entry.instanceId === thread.modelSelection.instanceId,
  );
  const parts = workingRowTitle({
    botName: bot?.bot.name ?? null,
    agentLabel: provider ? providerDisplayLabel(provider) : null,
    unknownAgent: gt({ context: "an AI agent" })`The agent`,
    activity,
  });
  const title =
    parts.kind === "working"
      ? gt`${{ name: parts.name }} is working`
      : parts.kind === "bot-activity"
        ? `${parts.name} · ${parts.activity}`
        : gt`${{ name: parts.name }} is working · ${{ activity: parts.activity }}`;
  const disabled = props.stopRequested;

  return (
    <View className="shrink-0 px-3 pb-2">
      <View className="min-h-[64px] flex-row items-center gap-3 rounded-3xl bg-subtle py-2 pl-4 pr-3">
        <View
          accessible
          accessibilityLabel={title}
          className="min-w-0 flex-1 flex-row items-center gap-3"
        >
          {bot ? (
            <Bouille
              color={bot.bot.picture.kind === "yunoo" ? bot.bot.picture.color : YUNOO_COLORS[0]}
              accessory={bot.bot.picture.kind === "yunoo" ? bot.bot.picture.accessory : "glasses"}
              state="working"
              size={BOUILLE_SIZE}
              visible={focused}
              {...(avatarUri === null ? {} : { imageUri: avatarUri })}
            />
          ) : (
            <View className="h-[40px] w-3 items-center justify-center">
              <View className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
            </View>
          )}
          <View className="min-w-0 flex-1">
            <AppText numberOfLines={1} className="font-yunoo-semibold text-base">
              {title}
            </AppText>
            <AppText numberOfLines={1} className="text-sm tabular-nums text-foreground-muted">
              {gt`for ${{ duration }}`}
            </AppText>
          </View>
        </View>
        {props.canStop ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              disabled
                ? gt({ context: "button, a stop is under way" })`Stopping`
                : gt({ context: "button, stops the running turn" })`Stop`
            }
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={props.onStopThread}
            className="min-h-10 justify-center rounded-full border border-border px-4 active:opacity-70"
            style={{ opacity: disabled ? 0.5 : 1 }}
          >
            <AppText className="font-yunoo-medium text-base">{gt({
              context: "button, stops the running turn",
            })`Stop`}</AppText>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
