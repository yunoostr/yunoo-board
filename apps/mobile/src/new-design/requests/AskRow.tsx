import {
  type AnsweredQuestionAsk,
  type ConversationAsk,
  type OpenAsk,
  pendingQuestionOf,
} from "@yunoo/client-runtime/state/conversationAsks";
import { userInputDraftKey } from "@yunoo/client-runtime/state/thread-requests";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { AccessibilityInfo, type LayoutChangeEvent, View } from "react-native";

import type { BotMailFeedView } from "../../features/threads/BotMailRows";
import type { QuestionRow } from "../../features/threads/question-row";
import { useOpenLinkedThread } from "../../features/threads/useOpenLinkedThread";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useEnvironmentBots } from "../../state/bot-directory";
import { patchThreadAsks } from "../../state/conversation-asks";
import {
  endAnswer,
  isSentAnswer,
  readAnswerSend,
  useAnswerSend,
} from "../../state/question-answers";
import { rememberAskPlace } from "../../state/remembered-bot-mail";
import { CHAT } from "../chat/chatMetrics";
import type { InPlaceView } from "./AnswerInPlace";
import { ApprovalCard } from "./ApprovalCard";
import type { CardHeadRef } from "./ConversationCard";
import { LeftInQuestion } from "./LeftInQuestion";
import { QuestionCard } from "./QuestionCard";
import { AnsweredAsk, type Asker, askTitle, FoldedAsk, lineInset } from "./QuestionLines";
import { useApprovalWords } from "./useApprovalWords";

/** What the questions of a conversation need from the screen it is on. */
export interface ThreadAsksView extends InPlaceView {
  readonly asks: ReadonlyArray<ConversationAsk>;
  /** The one whose card is open. */
  readonly openId: string | null;
  /** The row whose field has the keyboard. */
  readonly writingRowId: string | null;
  /** The width the heights of the rows hold for. */
  readonly width: number;
  readonly machine: string | null;
  /** The first line of the open card. */
  readonly headRef: CardHeadRef;
}

interface AskRowProps {
  readonly view: ThreadAsksView;
  readonly feed: BotMailFeedView;
  readonly workspaceRoot: string | null;
  /** Keeps what is read in place while a card opens or closes at this row. */
  readonly onFold: (rowId: string, byHand?: boolean) => void;
}

type ShownAsk = Exclude<ConversationAsk, { kind: "place" }>;

/** What is asked of the person, or what they answered, where it came in the conversation. */
export function QuestionFeedRow({ row, ...props }: AskRowProps & { readonly row: QuestionRow }) {
  const { ask } = row;
  return ask.kind === "place" ? (
    <View style={{ height: ask.height }} />
  ) : (
    <AskRow key={ask.requestId} {...props} ask={ask} open={row.open} rowId={row.id} />
  );
}

/** How long a row keeps its height before it is worth remembering: longer than a fold takes. */
const SETTLED_MS = 400;

function AskRow({
  ask,
  open,
  rowId,
  onFold,
  ...props
}: AskRowProps & {
  readonly ask: ShownAsk;
  readonly open: boolean;
  readonly rowId: string;
}) {
  const { feed, view } = props;
  const { environmentId, threadId, requestId, botId } = ask;
  const gt = useGT();
  const openThread = useOpenLinkedThread();
  const bot = useEnvironmentBots(environmentId).find((one) => one.id === botId) ?? null;
  const asker: Asker = { bot, name: bot?.name ?? botId, environmentId };
  const key = userInputDraftKey(environmentId, threadId, requestId);
  const send = useAnswerSend(key);

  const hasKeyboard = useRef(false);
  const onWritingChange = (writing: boolean) => {
    hasKeyboard.current = writing;
    view.onWritingChange({ id: requestId, rowId }, writing);
  };
  /** Another row may have the keyboard by now, and keeps it. */
  const giveKeyboardBack = () => {
    if (hasKeyboard.current) onWritingChange(false);
  };

  // The card stays until the list knows what to hold in place, then becomes the line.
  const [asked, setAsked] = useState<OpenAsk | null>(ask.kind === "answered" ? null : ask);
  if (ask.kind !== "answered" && asked !== ask) setAsked(ask);
  const folds = ask.kind === "answered" && asked !== null;
  const news =
    ask.kind !== "answered"
      ? ""
      : ask.by === "dismissed" || ask.by === "nobody"
        ? gt`This question is no longer waiting for an answer.`
        : gt`This question is answered`;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the native list has to hold its place before the shorter row is drawn, and the screen reader learns who answered
  useLayoutEffect(() => {
    if (!folds) return;
    onFold(rowId);
    // Nothing left from here, or nothing that was confirmed: another answer closed it.
    const last = readAnswerSend(key);
    if (last === undefined || last.status === "failed") {
      endAnswer(key, { status: "closed", here: false });
    }
    giveKeyboardBack();
    AccessibilityInfo.announceForAccessibility(news);
    // oxlint-disable-next-line react/set-state-in-effect -- the card gives way once the list was told
    setAsked(null);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- it folds once, whatever the feed hands meanwhile
  }, [folds]);

  const stopWriting = useEffectEvent(giveKeyboardBack);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a field that leaves the native list does not say that it lost the keyboard
  useEffect(() => () => stopWriting(), []);

  const settling = useRef<ReturnType<typeof setTimeout> | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- clears the timer of the last measure
  useEffect(
    () => () => {
      if (settling.current !== null) clearTimeout(settling.current);
    },
    [],
  );
  const measure = ({ nativeEvent }: LayoutChangeEvent) => {
    if (!ask.waited) return;
    const { height } = nativeEvent.layout;
    if (settling.current !== null) clearTimeout(settling.current);
    settling.current = setTimeout(
      () =>
        rememberAskPlace(feed.threadRef, view.width, {
          requestId,
          createdAt: ask.createdAt,
          height,
        }),
      SETTLED_MS,
    );
  };

  const openTask = () => openThread({ environmentId, threadId });
  const shown = asked ?? ask;
  return (
    <View onLayout={measure}>
      {shown.kind === "answered" ? (
        <View style={{ paddingBottom: CHAT.turnGap - 6 }}>
          <AnsweredAsk
            ask={shown}
            asker={asker}
            by={
              shown.by === "person" &&
              send?.status === "closed" &&
              !send.here &&
              // The server has it, and only its confirmation was lost.
              !isSentAnswer(key, shown.answers)
                ? "elsewhere"
                : shown.by
            }
            feed={feed}
            rowId={rowId}
            workspaceRoot={props.workspaceRoot}
            onOpenTask={shown.waited ? openTask : undefined}
          />
          <LeftBehind ask={shown} asker={asker} />
        </View>
      ) : open || folds ? (
        <OpenAskCard
          {...props}
          onWritingChange={onWritingChange}
          ask={shown}
          rowId={rowId}
          asker={asker}
          onOpenTask={openTask}
        />
      ) : (
        <View style={{ paddingBottom: CHAT.turnGap }}>
          <FoldedAskLine
            ask={shown}
            asker={asker}
            onOpen={() => {
              onFold(rowId, true);
              const { threadId, environmentId } = feed.threadRef;
              patchThreadAsks(scopedThreadKey(environmentId, threadId), { chosen: requestId });
            }}
          />
        </View>
      )}
    </View>
  );
}

const LeftBehind = ({
  ask,
  asker,
}: {
  readonly ask: AnsweredQuestionAsk;
  readonly asker: Asker;
}) => (
  <View style={{ paddingLeft: lineInset(asker) }}>
    <LeftInQuestion asked={ask} answers={ask.answers} />
  </View>
);

function OpenAskCard({
  ask,
  asker: { bot, name },
  feed,
  view,
  workspaceRoot,
  rowId,
  onWritingChange,
  onOpenTask,
}: Pick<AskRowProps, "feed" | "view" | "workspaceRoot"> & {
  readonly ask: OpenAsk;
  readonly rowId: string;
  readonly asker: Asker;
  readonly onWritingChange: (writing: boolean) => void;
  readonly onOpenTask: () => void;
}) {
  const { environmentId, threadId } = ask;
  const time = feed.formatTime(ask.createdAt);
  if (ask.kind === "approval") {
    return name === null ? null : (
      <ApprovalCard
        item={ask.item}
        environmentId={environmentId}
        bot={bot}
        name={name}
        time={time}
        headRef={view.headRef}
        onOpenTask={onOpenTask}
      />
    );
  }
  return (
    <QuestionCard
      question={pendingQuestionOf(ask)}
      threadRef={{ environmentId, threadId }}
      bot={bot}
      name={name}
      waitedIn={
        ask.waited ? scopedThreadKey(feed.threadRef.environmentId, feed.threadRef.threadId) : null
      }
      time={time}
      workspaceRoot={workspaceRoot}
      offline={view.offline}
      machine={view.machine}
      headRef={view.headRef}
      onWritingChange={onWritingChange}
      onFieldLayout={(bottom) => view.onFieldLayout(rowId, bottom)}
    />
  );
}

function FoldedAskLine({
  ask,
  asker,
  onOpen,
}: {
  readonly ask: OpenAsk;
  readonly asker: Asker;
  readonly onOpen: () => void;
}) {
  const words = useApprovalWords(
    ask.kind === "approval" ? ask.item.requestKind : "command",
    asker.name,
  );
  return (
    <FoldedAsk
      asker={asker}
      approval={ask.kind === "approval"}
      title={ask.kind === "approval" ? (ask.item.reason ?? words.title) : askTitle(ask)}
      onOpen={onOpen}
    />
  );
}
