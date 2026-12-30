import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  answerToStuckRunText,
  isAnswerToStuckRun,
  workflowAnswerHeldText,
  workflowNotDoneText,
} from "@yunoo/client-runtime/workflows";
import {
  AutomationAnswerClosedError,
  type AutomationInboxItem,
  type AutomationQuestionPart,
  AutomationRpcError,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { automationAnswer } from "../../state/automation-answer";
import { automationInbox, useGivenAnswer } from "../../state/automation-inbox";
import { useInboxEnvironmentOffline } from "../../state/inbox";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useAtomCommand } from "../../state/use-atom-command";
import { useFailureText, useMoments } from "../automations/automationRunText";
import { useWithheldText } from "../automations/automationText";
import { AutomationAnswersAhead } from "./AutomationAnswersAhead";
import { isWebAddress } from "./automationAhead.logic";
import { RequestFace } from "./AutomationRequestRow";
import {
  useItemTitle,
  useOriginText,
  useOutcomeText,
  useWatchFailureText,
  type WatchFailure,
} from "./automationRequestText";
import { InboxLinkRow } from "./InboxLinkRow";
import { askedIn, questionBlocks } from "./questionBlocks";

const isClosed = Schema.is(AutomationAnswerClosedError);
/** The server answered no. After anything else, it may have done what it was sent. */
const isRefusal = Schema.is(AutomationRpcError);

type Approval = Extract<AutomationInboxItem, { readonly kind: "approval" }>;

const DIRECTION_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;
/**
 * Set around a value, so that one whose letters run the other way does not turn the words round.
 * Its own marks go: one could end this, and turn round the owner's words that follow.
 */
const isolated = (text: string) => `\u2068${text.replace(DIRECTION_CONTROLS, "")}\u2069`;

/** The rest of a question. What the owner did not write is set apart and says where it is from. */
function QuestionBody(props: { readonly parts: ReadonlyArray<AutomationQuestionPart> }) {
  const originText = useOriginText();
  const withheld = useWithheldText();
  return questionBlocks(props.parts).map(({ parts, from }, at) =>
    from === undefined ? (
      // oxlint-disable-next-line react/no-array-index-key -- the parts of a question never move
      <Text key={at} textRole="body">
        {parts
          .map(({ from: origin, text }) =>
            origin === undefined ? withheld(text) : isolated(withheld(text)),
          )
          .join("")}
      </Text>
    ) : (
      // oxlint-disable-next-line react/no-array-index-key -- the parts of a question never move
      <View key={at} className="gap-1 rounded-2xl bg-subtle p-3.5">
        {from === "" ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {originText(from, false)}
          </Text>
        )}
        <Text textRole="body" selectable>
          {withheld(parts.map(({ text }) => text).join(""))}
        </Text>
      </View>
    ),
  );
}

interface ActionsProps<Item> {
  readonly environmentId: EnvironmentId;
  readonly item: Item;
  /** The machine does not answer: nothing can be sent to it. */
  readonly isAway: boolean;
}

function Problem(props: { readonly text: string }) {
  return (
    <Text
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      textRole="body"
      className="text-danger-foreground"
    >
      {props.text}
    </Text>
  );
}

/** Why nothing can be sent, when nothing can. */
function NotAllowed(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const { presentation } = useEnvironmentPresentation(props.environmentId);
  const machine = presentation?.entry.target.label ?? "";
  return (
    <Text textRole="footnote" className="text-foreground-muted">
      {gt`You are not allowed to answer on ${{ machine }}.`}
    </Text>
  );
}

/** The two choices of an approval. One answer goes at a time, and none after one was taken. */
function Choices({ environmentId, isAway, item }: ActionsProps<Approval>) {
  const gt = useGT();
  const withheld = useWithheldText();
  const entry = { environmentId, item };
  const given = useGivenAnswer(entry);
  const mayAnswer = useAtomValue(automationInbox.answer.permissionAtom(environmentId));
  const answer = useAtomCommand(automationInbox.answer, { reportFailure: false });
  const [refusal, setRefusal] = useState<string | null>(null);
  /** No answer can make its run go on: it is there to be stopped. */
  const [isStuck, setIsStuck] = useState(false);
  const m = useMessages();
  const navigation = useNavigation();
  const isSending = given?.state === "sending";
  const decide = async (approve: boolean) => {
    const sent = automationAnswer(entry);
    if (!sent.begin(approve)) return;
    setRefusal(null);
    setIsStuck(false);
    const result = await answer({ environmentId, input: { id: item.id, approve } });
    if (result._tag === "Success") return sent.settle(approve, "taken");
    const failure = squashAtomCommandFailure(result);
    if (isClosed(failure)) return sent.settle(approve, "closed");
    if (!isRefusal(failure)) return sent.settle(approve, "unsure");
    // Refused this time, a first answer that was lost may still have been taken.
    sent.settle(approve, given?.state === "unsure" ? "unsure" : null);
    const cannotGoOn = isAnswerToStuckRun(failure);
    setIsStuck(cannotGoOn);
    setRefusal(
      cannotGoOn
        ? answerToStuckRunText(m)
        : (workflowAnswerHeldText(failure, m) ?? withheld(failure.message)),
    );
  };
  if (given?.state === "closed" || given?.state === "taken") {
    return (
      <Text accessibilityLiveRegion="polite" textRole="body" className="text-foreground-muted">
        {gt`This request no longer waits for you.`}
      </Text>
    );
  }
  const isDisabled = isAway || !mayAnswer || isSending;
  return (
    <View className="gap-3">
      {given?.state === "unsure" ? (
        <Problem
          text={gt`No answer came back: what you chose may have been received. You can safely choose again, only the first choice received counts.`}
        />
      ) : null}
      {refusal === null ? null : <Problem text={refusal} />}
      {isStuck ? (
        <Button
          fullWidth
          label={gt`See the run`}
          onPress={() =>
            navigation.navigate("AutomationRun", {
              environmentId,
              automationId: item.automationId,
              runId: item.runId,
            })
          }
        />
      ) : null}
      <Button
        fullWidth
        tone="primary"
        label={item.approveLabel === "" ? gt`Approve` : item.approveLabel}
        loading={isSending && given.approve}
        disabled={isDisabled}
        onPress={() => void decide(true)}
      />
      <Button
        fullWidth
        label={item.refuseLabel === "" ? gt`Refuse` : item.refuseLabel}
        loading={isSending && !given.approve}
        disabled={isDisabled}
        onPress={() => void decide(false)}
      />
      {mayAnswer || isAway ? null : <NotAllowed environmentId={environmentId} />}
    </View>
  );
}

/** Puts a message away: done twice, it is the same as once. */
function PutAway({
  environmentId,
  isAway,
  item,
}: ActionsProps<Exclude<AutomationInboxItem, Approval>>) {
  const gt = useGT();
  const mayPutAway = useAtomValue(automationInbox.done.permissionAtom(environmentId));
  const putAway = useAtomCommand(automationInbox.done, { reportFailure: false });
  const m = useMessages();
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [problem, setProblem] = useState<string | null>(null);
  // Taken in the handler itself: a second tap can land before the button shows it.
  const acting = useRef(false);
  const send = async () => {
    if (acting.current) return;
    acting.current = true;
    setState("sending");
    setProblem(null);
    const result = await putAway({ environmentId, input: { ids: [item.id], putAway: true } });
    acting.current = false;
    setState(result._tag === "Success" ? "sent" : "idle");
    if (result._tag === "Success") return;
    setProblem(
      workflowNotDoneText("close", squashAtomCommandFailure(result), m) ??
        gt`It was not put away. Try again.`,
    );
  };
  return (
    <View className="gap-3">
      {problem === null ? null : <Problem text={problem} />}
      <Button
        fullWidth
        label={
          item.kind === "message" && item.mayStillWork !== undefined
            ? gt`The bot has stopped, close the step`
            : gt`Put away`
        }
        loading={state === "sending"}
        disabled={isAway || !mayPutAway || state === "sending" || state === "sent"}
        onPress={() => void send()}
      />
      {mayPutAway || isAway ? null : <NotAllowed environmentId={environmentId} />}
    </View>
  );
}

/** What a watch that cannot read is waiting for, and that a phone cannot do it. */
function WatchTrouble(props: {
  readonly environmentId: EnvironmentId;
  readonly item: WatchFailure;
}) {
  const gt = useGT();
  const { item } = props;
  const { body } = useWatchFailureText(props.environmentId)(item);
  const isForComputer = ["disconnected", "missingTool", "missingState", "missingLabel"].includes(
    item.trouble,
  );
  return (
    <>
      <Text textRole="body" className="text-foreground-muted">
        {body}
      </Text>
      {isForComputer ? (
        <Text textRole="body" className="text-foreground-muted">
          {gt`This is done on a computer.`}
        </Text>
      ) : null}
    </>
  );
}

export interface AutomationRequestProps {
  readonly environmentId: EnvironmentId;
  readonly item: AutomationInboxItem;
  /** It left the list while on screen: shown as it was, with no choice left to make. */
  readonly hasLeft: boolean;
}

/** Everything under the title, up to the choice: the text, what happened, what each answer does. */
export function AutomationRequestText({ environmentId, hasLeft, item }: AutomationRequestProps) {
  const gt = useGT();
  const outcome = useOutcomeText(item);
  const stepFailure = useFailureText();
  const { moment } = useMoments();
  const isAway = useInboxEnvironmentOffline(environmentId);
  const { presentation } = useEnvironmentPresentation(environmentId);
  const isOver = item.doneAt !== null || hasLeft;
  const unstopped = item.kind === "message" ? item.mayStillWork : undefined;
  return (
    <>
      <QuestionBody parts={item.kind === "approval" ? askedIn(item).body : []} />
      {item.kind === "failure" ? <WatchTrouble environmentId={environmentId} item={item} /> : null}
      {item.kind === "runFailed" && stepFailure.isExplained(item.failure) ? (
        <Text textRole="body">{stepFailure.long(item.failure)}</Text>
      ) : null}
      {item.kind === "runFailed" && item.passes !== undefined && !isOver ? (
        <Text textRole="body" className="text-foreground-muted">
          {gt`They stopped for the same reason, and each one waits for you. This is about the latest.`}
        </Text>
      ) : null}
      {unstopped === undefined ? null : (
        <Text textRole="body">
          {stepFailure.long({
            code: "mayStillWork",
            name: unstopped.machine,
            notAsked: unstopped.notAsked,
          })}
        </Text>
      )}
      {outcome === null && !hasLeft ? null : (
        <Text accessibilityLiveRegion="polite" textRole="body" className="text-foreground-muted">
          {outcome ?? gt`This request no longer waits for you.`}
        </Text>
      )}
      {item.kind === "approval" && !isOver ? (
        <>
          <AutomationAnswersAhead environmentId={environmentId} item={item} />
          {item.deadline === null ? null : (
            <Text textRole="footnote" className="text-foreground-muted">
              {gt`Without an answer by ${{ deadline: moment(item.deadline) }}, the automation decides by itself.`}
            </Text>
          )}
        </>
      ) : null}
      {isAway && !isOver ? (
        <Text accessibilityRole="alert" textRole="footnote" className="text-foreground-muted">
          {gt`${{ machine: presentation?.entry.target.label ?? "" }} is offline.`}
        </Text>
      ) : null}
    </>
  );
}

/** What can be done about it: open its run, choose, or put it away. */
export function AutomationRequestActions({ environmentId, hasLeft, item }: AutomationRequestProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const isAway = useInboxEnvironmentOffline(environmentId);
  const isOver = item.doneAt !== null || hasLeft;
  const paused = item.kind === "message" ? item.pausedWorkflow : undefined;
  const run = { environmentId, automationId: item.automationId, runId: item.runId };
  const unstopped = item.kind === "message" ? item.mayStillWork : undefined;
  const workflowRunId = paused?.runId ?? unstopped?.workflow?.runId;
  const hasRun =
    item.kind === "runFailed" ||
    (unstopped !== undefined && unstopped.workflow === undefined) ||
    (item.kind === "approval" && item.outcome !== null);
  return (
    <>
      {hasRun ? (
        <Button
          fullWidth
          tone={isOver ? "secondary" : "primary"}
          label={gt`See the run`}
          onPress={() => navigation.navigate("AutomationRun", run)}
        />
      ) : null}
      {workflowRunId === undefined ? null : (
        <Button
          fullWidth
          tone={isOver ? "secondary" : "primary"}
          label={gt`Open the workflow's run`}
          onPress={() =>
            navigation.navigate("WorkflowRun", { environmentId, runId: workflowRunId })
          }
        />
      )}
      {isOver ? null : item.kind === "approval" ? (
        <Choices environmentId={environmentId} item={item} isAway={isAway} />
      ) : (
        <PutAway environmentId={environmentId} item={item} isAway={isAway} />
      )}
    </>
  );
}

/** What an automation asks or tells: the question, what each answer leads to, and the choice. */
export function AutomationRequest(props: AutomationRequestProps) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { environmentId, hasLeft, item } = props;
  const title = useItemTitle({ environmentId, item });
  const originText = useOriginText();
  const isOver = item.doneAt !== null || hasLeft;
  const asked = item.kind === "approval" ? askedIn(item) : null;
  const about = item.kind === "failure" ? undefined : item.about;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1 bg-screen"
      contentContainerClassName="gap-4 px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
    >
      <View className="flex-row items-center gap-3">
        <RequestFace environmentId={environmentId} item={item} isWaiting={!isOver} size={24} />
        <Text textRole="body" numberOfLines={1} className="min-w-0 shrink text-foreground-muted">
          {item.automationName}
        </Text>
      </View>
      <View className="gap-1">
        <Text
          accessibilityRole="header"
          // A message is a whole text: it reads as one, not as a title.
          className={item.kind === "message" ? "text-lg" : "font-yunoo-bold text-3xl"}
        >
          {title}
        </Text>
        {asked?.titleFrom === undefined ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {originText(asked.titleFrom, true)}
          </Text>
        )}
      </View>
      <AutomationRequestText {...props} />
      <AutomationRequestActions {...props} />
      <View className="border-t border-border">
        {about === undefined || !isWebAddress(about.url) ? null : (
          <View className="border-b border-border">
            <InboxLinkRow
              isLink
              label={gt`Open ${{ item: about.name }}`}
              onPress={() => void tryOpenWebLink(about.url)}
            />
          </View>
        )}
        <InboxLinkRow
          label={gt`See the automation`}
          onPress={() =>
            navigation.navigate("Automation", { environmentId, automationId: item.automationId })
          }
        />
      </View>
    </ScrollView>
  );
}
