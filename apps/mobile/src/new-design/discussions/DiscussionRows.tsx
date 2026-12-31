import type { ListedSpace } from "@yunoo/client-runtime/state/open-space";
import { THREAD_LIST_SETTLED_PAGE_COUNT } from "@yunoo/client-runtime/state/thread-list";
import { memo } from "react";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { useBotRowLabel, useBotTimeText } from "../../features/bots/BotRows";
import { botFaceIsStale } from "../../features/bots/bots-list.logic";
import { SelectionCheckbox } from "../../features/bots/ThreadGestureRow";
import type { MessengerRowProps } from "../../features/bots/WithoutBotRows";
import { cn } from "../../lib/cn";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdPill } from "../NdPill";
import { NdBotRow } from "../NdRow";
import { NdText } from "../NdText";
import { SpaceImage } from "../spaces/SpaceImage";
import { useLargeText } from "../useLargeText";
import { discussionLine, sameDiscussion } from "./discussions.logic";

interface DiscussionRowProps {
  readonly entry: DirectoryBot;
  /** Where it is, when the rows are of several spaces and nothing else says it. */
  readonly place: string | null;
  /** Its face only moves while the row is on screen. */
  readonly visible: boolean;
  readonly now: number;
  /** Both must keep their identity: the row skips the renders that change nothing in it. */
  readonly onOpen: (entry: DirectoryBot) => void;
  readonly onMenu: (entry: DirectoryBot) => void;
}

/** One bot of the discussions. */
export const DiscussionRow = memo(
  function DiscussionRow(props: DiscussionRowProps) {
    const { entry, now, place } = props;
    const m = useMessages();
    const label = useBotRowLabel({
      entry: place === null ? entry : { ...entry, environmentLabel: place },
      now,
      showEnvironment: place !== null,
    });
    const time = useBotTimeText(entry, now);
    const stale = botFaceIsStale(entry);
    const decisions = entry.waiting?.count ?? 0;
    return (
      <View className={cn(entry.offline && "opacity-55")}>
        <NdBotRow
          face={
            <View className={cn(stale && "opacity-50")}>
              <BotFace
                environmentId={entry.environmentId}
                bot={entry.bot}
                mood={entry.mood}
                size={ND.botFace}
                still={stale}
                visible={props.visible}
                smallBadge
                // One question is a question mark; several say how many.
                {...(decisions > 1 ? { count: decisions } : {})}
              />
            </View>
          }
          name={entry.bot.name}
          line={discussionLine(entry, place, m)}
          {...(time === null ? {} : { time })}
          waiting={decisions > 0 || entry.unread}
          accessibilityLabel={label}
          onPress={() => props.onOpen(entry)}
          onLongPress={() => props.onMenu(entry)}
        />
      </View>
    );
  },
  (left, right) =>
    sameDiscussion(left.entry, right.entry) &&
    left.place === right.place &&
    left.visible === right.visible &&
    left.now === right.now &&
    left.onOpen === right.onOpen &&
    left.onMenu === right.onMenu,
);

/** A thread without a bot, or one a search found: its state stands where a bot has its face. */
export function DiscussionThreadRow(props: MessengerRowProps) {
  const large = useLargeText();
  const { input } = props;
  const time = props.time ? (
    <NdText size="caption" className="shrink-0 text-nd-faint">
      {props.time}
    </NdText>
  ) : null;
  return (
    <Pressable
      accessibilityRole={input.selection === null ? "button" : "checkbox"}
      accessibilityState={input.accessibilityState}
      accessibilityLabel={input.accessibilityLabel}
      accessibilityHint={input.accessibilityHint}
      accessibilityActions={input.accessibilityActions}
      onAccessibilityAction={input.onAccessibilityAction}
      className={cn(
        "w-full flex-row items-center bg-nd-canvas active:opacity-55",
        props.dimmed && "opacity-55",
      )}
      style={{
        minHeight: ND.tallRow,
        gap: ND.rowGap,
        paddingHorizontal: ND.gutter,
        paddingVertical: 7,
      }}
      onPress={props.onPress}
      onTouchStart={props.onTouchStart}
      onLongPress={props.onLongPress}
    >
      <View className="shrink-0 items-center" style={{ width: ND.botFace }}>
        {input.selection === null ? (
          props.lead
        ) : (
          <SelectionCheckbox checked={input.selection.checked} />
        )}
      </View>
      <View className="min-w-0 flex-1">
        <View className="flex-row items-center" style={{ gap: 8 }}>
          {props.face}
          <NdText
            weight={props.unread ? "semibold" : "regular"}
            className="min-w-0 flex-1"
            numberOfLines={large ? 2 : 1}
          >
            {props.title}
          </NdText>
          {props.environmentBadge}
          {large ? null : time}
        </View>
        {props.detail === null && !props.pullRequest ? null : (
          <View className="mt-px flex-row items-center" style={{ gap: 8 }}>
            <NdText
              size="secondary"
              className={cn("min-w-0 flex-1", !props.unread && "text-nd-muted")}
              numberOfLines={large ? 3 : 1}
            >
              {props.detail}
            </NdText>
            {props.pullRequest}
          </View>
        )}
        {large ? time : null}
      </View>
    </Pressable>
  );
}

const SPACE_TITLE_TOP = 20;

/** The title of a space, above its bots and their groups. */
export function DiscussionsSpace(props: { readonly space: ListedSpace; readonly name: string }) {
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={props.name}
      className="flex-row items-center"
      style={{
        minHeight: ND.touch,
        gap: 10,
        paddingTop: SPACE_TITLE_TOP,
        paddingHorizontal: ND.gutter,
      }}
    >
      <SpaceImage space={props.space} size={24} />
      <NdText weight="semibold" className="min-w-0 flex-1" numberOfLines={1}>
        {props.name}
      </NdText>
    </View>
  );
}

/** The title of a group: touching it folds what is under it, and it then says how many there are. */
export function DiscussionsSection(props: {
  readonly title: string;
  readonly count: number;
  readonly collapsed: boolean;
  /** It stands beside the titles of the spaces, not under one. */
  readonly beside?: boolean;
  /** Left out, there is nothing to fold. */
  readonly onPress?: () => void;
  readonly onLongPress?: () => void;
}) {
  const { onPress, collapsed, beside } = props;
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : "header"}
      accessibilityState={onPress ? { expanded: !collapsed } : undefined}
      accessibilityLabel={collapsed ? `${props.title}, ${props.count}` : props.title}
      disabled={!onPress}
      onPress={onPress}
      onLongPress={props.onLongPress}
      className="flex-row items-center active:opacity-55"
      style={{
        minHeight: ND.touch,
        gap: 6,
        paddingTop: beside ? SPACE_TITLE_TOP : 12,
        paddingHorizontal: ND.gutter,
      }}
    >
      {beside ? (
        <NdText weight="semibold" className="shrink" numberOfLines={1}>
          {props.title}
        </NdText>
      ) : (
        <NdText size="secondary" className="shrink text-nd-faint" numberOfLines={1}>
          {props.title}
        </NdText>
      )}
      {onPress ? (
        <NdIcon
          name={collapsed ? "chevron.right" : "chevron.down"}
          size={16}
          tintColorClassName="accent-nd-faint"
        />
      ) : null}
      {collapsed ? (
        <NdText size="secondary" className="ml-auto text-nd-faint">
          {props.count}
        </NdText>
      ) : null}
    </Pressable>
  );
}

/** What stands in for rows: nothing yet, nothing found. */
export function DiscussionsNote(props: {
  readonly title: string;
  readonly detail?: string;
  readonly action?: { readonly label: string; readonly onPress: () => void };
}) {
  return (
    <View style={{ gap: 4, paddingHorizontal: 32, paddingVertical: 32 }}>
      <NdText className={cn("text-center", props.detail === undefined && "text-nd-muted")}>
        {props.title}
      </NdText>
      {props.detail === undefined ? null : (
        <NdText size="secondary" className="text-center text-nd-muted">
          {props.detail}
        </NdText>
      )}
      {props.action === undefined ? null : (
        <View className="items-center pt-4">
          <NdPill label={props.action.label} onPress={props.action.onPress} />
        </View>
      )}
    </View>
  );
}

/** Lists more of the closed threads. */
export function DiscussionsMoreRow(props: {
  readonly hiddenCount: number;
  readonly state: "loading" | "failed" | null;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const count = Math.min(props.hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT);
  const label =
    props.state === "loading"
      ? gt({ context: "older threads are loading" })`Loading`
      : props.state === "failed"
        ? gt`Could not load older threads. Retry`
        : gt`${plural({ count }, { one: part`Show ${{ count }} more`, other: part`Show ${{ count }} more` })}`;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={props.state === "loading"}
      onPress={props.onPress}
      className="flex-row items-center active:opacity-55"
      style={{ minHeight: ND.row, gap: ND.rowGap, paddingHorizontal: ND.gutter }}
    >
      <View className="items-center" style={{ width: ND.botFace }}>
        <NdIcon name="chevron.down" size={ND.smallIcon} tintColorClassName="accent-nd-faint" />
      </View>
      <NdText className="min-w-0 flex-1 text-nd-muted">{label}</NdText>
    </Pressable>
  );
}
