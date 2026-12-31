import type { LegendListRef } from "@legendapp/list/react-native";
import { type OpenAsk, openAskOf } from "@yunoo/client-runtime/state/conversationAsks";
import type { BotId, EnvironmentId, RuntimeRequestId, ScopedThreadRef } from "@yunoo/contracts";
import { T, Var } from "gt-react-native";
import {
  type ComponentRef,
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  useWindowDimensions,
  type View as NativeView,
  View,
} from "react-native";
import { KeyboardEvents } from "react-native-keyboard-controller";
import type { SharedValue } from "react-native-reanimated";

import { BotFace } from "../../components/BotFace";
import { questionRowId } from "../../features/threads/question-row";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useEnvironmentBots } from "../../state/bot-directory";
import {
  patchThreadAsks,
  stopWriting,
  useConversationAsks,
  useThreadAsks,
} from "../../state/conversation-asks";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdText } from "../NdText";
import { AnswersPanel } from "./AnswersPanel";
import { askSide, type AskSide, revealBy, type RowPlace } from "./askPlace";
import type { ThreadAsksView } from "./AskRow";
import { BotName, WaitsForYou } from "./ConversationCard";
import { useCoveredEnd } from "./useCoveredEnd";

/** Around the card, once the way back leads to it. */
const MARGIN = 8;

/** As close to the end as this, one is at the end: about what a card leaves as it folds. */
const NEAR_END = 80;
/** Longer than the keyboard takes to leave, and a card to fold. */
const SETTLED_MS = 400;

/**
 * The questions of a conversation, asked in it: what its rows need, and what the screen does around
 * them. While one writes in a card, the card stands over the keyboard in place of the message field.
 */
export function useThreadAsksView(input: {
  /** Null where another place asks them. */
  readonly threadRef: ScopedThreadRef | null;
  readonly botId: BotId | null;
  readonly askedElsewhere: ReadonlyArray<RuntimeRequestId>;
  readonly offline: boolean;
  readonly machine: string | null;
  readonly listRef: RefObject<LegendListRef | null>;
  /** What the header covers at the top of the list. */
  readonly topInset: number;
  /** The part of it the list itself keeps clear. */
  readonly listTopInset: number;
  /** What stands over the end of the list, without the keyboard. */
  readonly bottomInset: SharedValue<number>;
  /** The same while one writes in a card. */
  readonly writingInset: number;
  /** The part of the keyboard that both already count. */
  readonly keyboardOffset: number;
  readonly keyboardVisible: boolean;
  readonly onInputFocusChange: (focused: boolean) => void;
}): {
  readonly view: ThreadAsksView | null;
  readonly writing: boolean;
  /** Over the message field, while the open card is out of sight. */
  readonly wayBack: ReactNode;
  /** Call it whenever the conversation moves. */
  readonly onMoved: () => void;
} {
  const { listRef, threadRef } = input;
  const threadKey =
    threadRef === null ? "" : scopedThreadKey(threadRef.environmentId, threadRef.threadId);
  const width = Math.round(useWindowDimensions().width);
  const reduceMotion = useReduceMotionEnabled();
  const asks = useConversationAsks(threadRef, input.botId, width, input.askedElsewhere);
  const { chosen, writing: field = null } = useThreadAsks(threadKey);
  const open = openAskOf(asks, chosen);
  const openId = open?.requestId ?? null;
  const cardId = openId === null ? null : questionRowId(openId);
  const isQuestion = field !== null && field.rowId === questionRowId(field.id);
  // The field of a question goes with its card, which may have given way to another.
  const writing = isQuestion && field.rowId !== cardId ? null : field;
  const writingRowId = writing?.rowId ?? null;

  // Android can hide the keyboard and leave the field focused.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the native keyboard went away without a word from the field that had it
  useEffect(() => {
    if (!input.keyboardVisible && writing !== null) stopWriting(threadKey, writing.id);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- only the keyboard going away counts: a field takes the focus before the keyboard shows
  }, [input.keyboardVisible]);

  const place = (key: string | null): RowPlace | null => {
    const list = listRef.current;
    if (!list || key === null) return null;
    const offset = list.anchorVisibleContent({ key, hold: false })?.offset;
    if (offset === undefined) return null;
    const state = list.getState();
    return { top: -offset, height: state.sizes.get(key) ?? null, viewport: state.scrollLength };
  };

  const fieldBottom = useRef<{ readonly rowId: string; readonly bottom: number } | null>(null);
  const keyboardHeight = useRef(0);
  // From its first move on. With a keyboard of keys nothing rises, and nothing has to make room.
  const [keyboardUp, setKeyboardUp] = useState(input.keyboardVisible);
  /** Brings the card one writes in over the keyboard, and leaves one that is there where it is. */
  const showWriting = useEffectEvent((animated: boolean) => {
    const list = listRef.current;
    const at = place(writingRowId);
    if (!list || at === null || keyboardHeight.current === 0) return;
    const points = revealBy(at, {
      top: input.topInset,
      bottom: input.writingInset + Math.max(0, keyboardHeight.current - input.keyboardOffset),
      fieldBottom: fieldBottom.current?.rowId === writingRowId ? fieldBottom.current.bottom : null,
    });
    if (Math.abs(points) < 1) return;
    void list.scrollToOffset({
      offset: list.getState().scroll + points,
      animated: animated && !reduceMotion,
    });
  });
  const asksHere = threadRef !== null;
  const cardMoved = useRef(false);
  /** Holding the list around a card stops following its end: who is still there goes on from there. */
  const followEndAgain = useEffectEvent(() => {
    const list = listRef.current;
    if (!list || !cardMoved.current) return;
    cardMoved.current = false;
    const { distanceFromEnd, isFollowingEnd } = list.getState();
    if (isFollowingEnd || distanceFromEnd > NEAR_END) return;
    void list.scrollToEnd({ animated: !reduceMotion });
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- subscribes to the native keyboard while a card has it
  useEffect(() => {
    if (!asksHere) return;
    const shown = [
      KeyboardEvents.addListener("keyboardWillShow", ({ height }) => {
        keyboardHeight.current = height;
        setKeyboardUp(height > 0);
        showWriting(true);
      }),
      // The room is known for good, and the message field is gone by now.
      KeyboardEvents.addListener("keyboardDidShow", ({ height }) => {
        keyboardHeight.current = height;
        showWriting(true);
      }),
      KeyboardEvents.addListener("keyboardWillHide", () => {
        keyboardHeight.current = 0;
        setKeyboardUp(false);
      }),
    ];
    return () => {
      for (const subscription of shown) subscription.remove();
    };
  }, [asksHere]);
  const shownOpenId = useRef(openId);
  const doneWriting = writingRowId === null && !keyboardUp;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- moves the native list once the keyboard and the card gave their room back
  useEffect(() => {
    if (shownOpenId.current !== openId) cardMoved.current = true;
    shownOpenId.current = openId;
    if (!doneWriting) return;
    const settled = setTimeout(() => followEndAgain(), SETTLED_MS);
    return () => clearTimeout(settled);
  }, [doneWriting, openId]);
  // The keyboard can already be up, as when one goes from a card to another.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- moves the native list once the card is the one that has the keyboard
  useEffect(() => {
    if (writingRowId === null) return;
    const frame = requestAnimationFrame(() => showWriting(true));
    return () => cancelAnimationFrame(frame);
  }, [writingRowId]);

  const coveredEnd = useCoveredEnd(input.bottomInset, input.keyboardOffset);
  const [away, setAway] = useState<{ readonly id: string; readonly side: AskSide } | null>(null);
  const look = () => {
    const at = place(cardId);
    const side =
      at === null || writingRowId !== null
        ? null
        : askSide(at, { top: input.topInset, bottom: coveredEnd.get() });
    setAway((current) =>
      side === null || openId === null
        ? null
        : current?.id === openId && current.side === side
          ? current
          : { id: openId, side },
    );
  };
  const lookNow = useEffectEvent(look);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a card that opens or closes is measured in the native list once it is laid out, without a scroll
  useEffect(() => {
    const frame = requestAnimationFrame(() => lookNow());
    return () => cancelAnimationFrame(frame);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- another open card, or one that is no longer written in, is what moved
  }, [openId, writingRowId]);

  const head = useRef<ComponentRef<typeof NativeView>>(null);
  const goBack = async () => {
    const list = listRef.current;
    const index = cardId === null ? undefined : list?.getState().indexByKey(cardId);
    if (!list || index === undefined) return;
    await list.scrollIndexIntoView({
      index,
      animated: !reduceMotion,
      viewportMargin: {
        start: Math.max(0, input.topInset - input.listTopInset) + MARGIN,
        end: MARGIN,
      },
    });
    if (head.current === null) return;
    // TalkBack ignores a focus event while it has focus elsewhere; it always follows a hover.
    AccessibilityInfo.sendAccessibilityEvent(
      head.current,
      Platform.OS === "android" ? "viewHoverEnter" : "focus",
    );
  };

  if (threadRef === null) {
    return { view: null, writing: false, wayBack: null, onMoved: () => {} };
  }
  return {
    view: {
      asks,
      openId,
      writingRowId,
      width,
      offline: input.offline,
      machine: input.machine,
      headRef: head,
      onWritingChange: (where, next) => {
        if (next) {
          cardMoved.current = true;
          patchThreadAsks(threadKey, { writing: where });
        } else stopWriting(threadKey, where.id);
        input.onInputFocusChange(next);
      },
      onFieldLayout: (rowId, bottom) => {
        const grew = fieldBottom.current?.rowId === rowId && fieldBottom.current.bottom !== bottom;
        fieldBottom.current = { rowId, bottom };
        // The list counts the new height of the row a frame later.
        if (grew) requestAnimationFrame(() => showWriting(false));
      },
    },
    writing: writingRowId !== null && keyboardUp,
    wayBack:
      open === null || away?.id !== open.requestId || writingRowId !== null ? null : (
        <WayBack
          ask={open}
          environmentId={threadRef.environmentId}
          side={away.side}
          onPress={() => void goBack()}
        />
      ),
    onMoved: look,
  };
}

/** Who waits, and the way back to the card that asks. */
function WayBack(props: {
  readonly ask: OpenAsk;
  readonly environmentId: EnvironmentId;
  readonly side: AskSide;
  readonly onPress: () => void;
}) {
  const { ask, environmentId } = props;
  const bot = useEnvironmentBots(environmentId).find(({ id }) => id === ask.botId);
  const name = bot?.name ?? ask.botId;
  return (
    <AnswersPanel>
      <Pressable
        accessibilityRole="button"
        onPress={props.onPress}
        className="flex-row items-center gap-2.5 bg-nd-bubble px-4 active:opacity-70"
        style={{
          minHeight: ND.touch,
          marginHorizontal: ND.bubbleGutter,
          borderRadius: ND.bubbleRadius,
          paddingVertical: 8,
        }}
      >
        {bot === undefined ? null : (
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <BotFace environmentId={environmentId} bot={bot} mood="waiting" size={18} smallBadge />
          </View>
        )}
        <NdText size="secondary" numberOfLines={2} className="min-w-0 flex-1 text-nd-muted">
          {ask.kind === "question" ? (
            <WaitsForYou name={name} />
          ) : (
            <T>
              <Var>
                <BotName>{name ?? ""}</BotName>
              </Var>{" "}
              asks for an approval
            </T>
          )}
        </NdText>
        <NdText size="secondary" weight="medium" className="shrink-0">
          {ask.kind === "question" ? <T>See the question</T> : <T>See the request</T>}
        </NdText>
        <NdIcon
          name={props.side === "above" ? "arrow.up" : "arrow.down"}
          size={16}
          tintColorClassName="accent-nd-text"
        />
      </Pressable>
    </AnswersPanel>
  );
}
