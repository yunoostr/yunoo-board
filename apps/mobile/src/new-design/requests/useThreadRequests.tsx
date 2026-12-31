import { useAtomValue } from "@effect/atom-react";
import type { LegendListRef } from "@legendapp/list/react-native";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/models";
import type { ApprovalResponder } from "@yunoo/client-runtime/state/thread-requests";
import {
  type PendingApproval,
  type ThreadFeedEntry,
  threadFeedEntryMatchesSource,
} from "@yunoo/client-runtime/work-log/thread-feed";
import type { RuntimeRequestId, ScopedThreadRef } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { type ReactNode, type RefObject, useState } from "react";
import { Keyboard, useWindowDimensions, View } from "react-native";
import Animated, {
  type DerivedValue,
  type SharedValue,
  useAnimatedStyle,
} from "react-native-reanimated";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { useThreadShell } from "../../state/entities";
import { useInboxItemForThread } from "../../state/inbox";
import { childThreadApprovalsAtom, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { ND } from "../metrics";
import { NdText, useNewDesignTextStyle } from "../NdText";
import { FoldedAnswers } from "./AnswerButton";
import { AnswersPanel, SettledPanel } from "./AnswersPanel";
import { answersRoom } from "./answersRoom";
import { ApprovalAnswers } from "./ApprovalAnswers";
import { ApprovalBubble } from "./ApprovalBubble";
import { type AnswerBlock, type ApprovalRequest, shownOf } from "./approvalRequest";
import { PlanAnswers } from "./PlanAnswers";
import { type ShownRequest, type UntakenAnswer, useClosedElsewhere } from "./useClosedElsewhere";
import { useCoveredEnd } from "./useCoveredEnd";
import { useReading } from "./useReading";
import { waitingPlan } from "./waitingPlan";
import { WholeRequest } from "./WholeRequest";

export interface ThreadRequestsInput {
  /** Off, nothing is read and nothing comes out: the cards of the current design ask instead. */
  readonly enabled: boolean;
  readonly thread: EnvironmentThreadShell;
  /** Null until the thread reached the server. */
  readonly threadRef: ScopedThreadRef | null;
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  /** The folder the thread works in, and its project's own. */
  readonly folder: string | null;
  readonly projectFolder: string | null;
  readonly machine: string | null;
  readonly blocked: AnswerBlock | null;
  readonly approvals: ReadonlyArray<PendingApproval>;
  readonly onRespondToApproval: ApprovalResponder;
  readonly respondingApprovalId: RuntimeRequestId | null;
  /** The agent asks a question too, in a card of the conversation. */
  readonly asksQuestion: boolean;
  readonly onStop: () => void;
  /** The thread rests and takes a message: a plan can be accepted or corrected. */
  readonly takesPlanAnswer: boolean;
  readonly onCorrectPlan: () => void;
  readonly onSendCommand: (text: string) => Promise<string | null>;
  /** What became of the request the thread was opened on, if it was settled by then. */
  readonly settled: ReactNode;
  /** The person writes in the message field. */
  readonly writing: boolean;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly topInset: number;
  readonly bottomInset: SharedValue<number>;
  /** The part of the keyboard that `bottomInset` already counts. */
  readonly keyboardOffset: number;
  /** Between the header and the message field. */
  readonly roomOverField: DerivedValue<number>;
}

/**
 * What a thread has the person decide, one request at a time: its whole text at the end of the
 * conversation, and its answers over the message field. A question has its card in the conversation.
 */
export function useThreadRequests(input: ThreadRequestsInput): {
  readonly bubble: ReactNode;
  readonly answers: ReactNode;
  /** An approval still has to be read: nothing may float over its text. */
  readonly unread: boolean;
  /** Call it whenever the conversation moves. */
  readonly onMoved: () => void;
} {
  const { enabled, thread, threadRef, asksQuestion, blocked } = input;
  const { environmentId } = thread;
  const botId = thread.source.botId ?? null;
  const gt = useGT();
  const childApprovals = useAtomValue(childThreadApprovalsAtom(enabled ? threadRef : null));
  const inboxItem = useInboxItemForThread(enabled ? environmentId : null, thread.id)?.item ?? null;
  const respondToChild = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const [answeringChild, setAnsweringChild] = useState<RuntimeRequestId | null>(null);
  const [notTaken, setNotTaken] = useState<UntakenAnswer | null>(null);

  const own = enabled ? (input.approvals[0] ?? null) : null;
  const child = own === null ? (childApprovals[0] ?? null) : null;
  const childShell = useThreadShell(child?.thread ?? null);

  const ownRequest: ApprovalRequest | null =
    own === null
      ? null
      : {
          approval: own,
          environmentId,
          botId,
          subAgent: null,
          folder: input.folder,
          machine: input.machine,
          projectRules:
            inboxItem?.kind === "approval" && inboxItem.requestId === own.requestId
              ? inboxItem.projectRules
              : null,
          blocked,
          respond: async (requestId, decision) => {
            const result = await input.onRespondToApproval(requestId, decision);
            const taken = result?._tag === "Success";
            setNotTaken(taken ? null : { requestId, decision });
            return taken;
          },
        };
  const childRequest: ApprovalRequest | null =
    child === null
      ? null
      : {
          approval: child.approval,
          environmentId: child.thread.environmentId,
          botId,
          subAgent: child.title,
          folder:
            childShell === null
              ? null
              : (childShell.worktreePath ??
                (childShell.projectId === thread.projectId ? input.projectFolder : null)),
          machine: input.machine,
          projectRules: null,
          blocked,
          respond: async (requestId, decision) => {
            setAnsweringChild(requestId);
            const result = await respondToChild({
              environmentId: child.thread.environmentId,
              input: { threadId: child.thread.threadId, requestId, decision },
            });
            const taken = result._tag === "Success";
            setNotTaken(taken ? null : { requestId, decision });
            return taken;
          },
        };
  const request = ownRequest ?? childRequest;
  const requestId = request?.approval.requestId ?? null;
  // Other decisions of the inbox, such as a plan of an issue, bring their own buttons.
  const inboxAsks =
    inboxItem !== null && inboxItem.kind !== "question" && inboxItem.kind !== "approval";
  const plan =
    enabled &&
    requestId === null &&
    !asksQuestion &&
    !inboxAsks &&
    blocked === null &&
    input.takesPlanAnswer
      ? waitingPlan(input.feed)
      : null;
  const planId = plan?.id ?? null;
  const shown = request === null ? null : shownOf(request);

  const coveredEnd = useCoveredEnd(input.bottomInset, input.keyboardOffset);
  const reading = useReading({
    target:
      shown !== null
        ? { id: shown }
        : plan !== null
          ? {
              id: JSON.stringify(plan),
              startsAt: (list) => {
                const index = list.data.findIndex((row) =>
                  threadFeedEntryMatchesSource(row, plan.id),
                );
                return index < 0 ? null : list.positionAtIndex(index);
              },
            }
          : null,
    listRef: input.listRef,
    topInset: input.topInset,
    bottomInset: coveredEnd,
  });

  const current: ShownRequest | null =
    requestId === null || threadRef === null
      ? null
      : { requestId, threadRef: child === null ? threadRef : child.thread };
  const closed = useClosedElsewhere({
    current,
    answering: input.respondingApprovalId ?? answeringChild,
    notTaken,
    writing: input.writing,
  });

  // Once it asked something here, the person knows how that ended.
  const threadKey = scopedThreadKey(environmentId, thread.id);
  const [askedThread, setAskedThread] = useState<string | null>(null);
  if ((requestId !== null || asksQuestion) && askedThread !== threadKey) setAskedThread(threadKey);

  if (!enabled) return { bubble: null, answers: null, unread: false, onMoved: reading.look };
  const unread = request !== null && !reading.read;

  const waiting = input.approvals.length + childApprovals.length;
  const next =
    waiting < 2 ? null : (
      <View
        className="flex-row items-center justify-between gap-3"
        style={{ paddingHorizontal: ND.bubbleGutter + 6 }}
      >
        <NdText size="secondary" className="min-w-0 flex-1 text-nd-muted">
          {gt`Another request next`}
        </NdText>
        <NdText size="secondary" className="shrink-0 tabular-nums text-nd-muted">
          {gt`${{ step: 1 }} of ${{ total: waiting }}`}
        </NdText>
      </View>
    );

  if (request !== null) {
    // Only a thread's own request hears what is written, and only from some providers.
    const refusesByWriting = own?.supportsFeedback === true && input.writing;
    return {
      bubble: (
        <ApprovalBubble
          key={shown}
          request={request}
          onLayout={reading.onTextLayout}
          onDrawing={reading.onDrawing}
        />
      ),
      answers: (
        <AnswersPanel>
          <AnswersScroll room={input.roomOverField}>
            {next}
            <View style={{ paddingHorizontal: ND.bubbleGutter }}>
              {refusesByWriting ? (
                <FoldedAnswers onUnfold={() => Keyboard.dismiss()}>
                  {gt`Your message refuses, and says why`}
                </FoldedAnswers>
              ) : (
                <ApprovalAnswers
                  key={request.approval.requestId}
                  request={request}
                  read={reading.read}
                  onReadOn={reading.readOn}
                  onStop={input.onStop}
                />
              )}
            </View>
            {reading.stuck ? (
              <WholeRequest
                key={shown}
                request={request}
                read={reading.read}
                onRead={reading.onReadOnPage}
                onClosed={reading.onLeftPage}
              />
            ) : null}
          </AnswersScroll>
        </AnswersPanel>
      ),
      unread,
      onMoved: reading.look,
    };
  }
  if (planId !== null) {
    return {
      bubble: null,
      answers: (
        <AnswersPanel>
          <AnswersScroll room={input.roomOverField}>
            <View style={{ paddingHorizontal: ND.bubbleGutter }}>
              <PlanAnswers
                key={planId}
                environmentId={environmentId}
                botId={botId}
                read={reading.read}
                writing={input.writing}
                onReadOn={reading.readOn}
                onCorrect={input.onCorrectPlan}
                onAccept={input.onSendCommand}
              />
            </View>
          </AnswersScroll>
        </AnswersPanel>
      ),
      unread,
      onMoved: reading.look,
    };
  }
  return {
    bubble: null,
    answers:
      closed !== null ? (
        <SettledPanel>{closed}</SettledPanel>
      ) : input.writing || askedThread === threadKey ? null : (
        input.settled
      ),
    unread,
    onMoved: reading.look,
  };
}

/** Answers that scroll rather than cover the text that has to be read before them. */
function AnswersScroll(props: {
  readonly room: DerivedValue<number>;
  readonly children: ReactNode;
}) {
  const { room } = props;
  const { fontScale } = useWindowDimensions();
  const { lineHeight = 20 } = useNewDesignTextStyle("secondary");
  const line = lineHeight * fontScale;
  const style = useAnimatedStyle(
    () => ({ maxHeight: answersRoom(room.value - 2 * ND.chatFade.bottom, line) }),
    [room, line],
  );
  return (
    <Animated.ScrollView
      style={style}
      className="shrink grow-0"
      contentContainerClassName="gap-2"
      alwaysBounceVertical={false}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
    >
      {props.children}
    </Animated.ScrollView>
  );
}
