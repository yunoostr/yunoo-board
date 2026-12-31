import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  isWorkflowRefusal,
  isWorkflowRequestError,
  workflowAnswerHeldText,
  readWorkflowQuestion,
  workflowAnswerNotTakenText,
  workflowPausedQuestionText,
  type WorkflowBeat,
  type WorkflowQuestionChoice,
} from "@yunoo/client-runtime/workflows";
import type { EnvironmentId, WorkflowQuestion } from "@yunoo/contracts";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { type ReactNode, useRef, useState } from "react";
import { View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { ENVIRONMENT_REQUEST_INTERRUPTED } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Card, plain, reportFailure } from "./WorkflowStepCard";

// Opened by a choice the server refuses without a reason; it goes with the answer sent next.
export type QuestionReason = { readonly for: string; readonly text: string };

function Bare(props: { readonly children: ReactNode }) {
  return <View className="flex-1 gap-2">{props.children}</View>;
}

/** A question a workflow asks, and the ways to answer it. */
export function WorkflowQuestionCard(props: {
  readonly environmentId: EnvironmentId;
  readonly question: WorkflowQuestion;
  readonly canAnswer: boolean;
  /** Its run is paused, so an answer is not all it needs to go on. */
  readonly isPaused: boolean;
  /** Nothing can be sent for now, which the screen says. */
  readonly isHeld?: boolean;
  /** Null where this device cannot open the question's thread. */
  readonly onOpenThread: ((thread: NonNullable<WorkflowBeat["thread"]>) => void) | null;
  /** Under its step in the timeline, which already says that it asks. */
  readonly inline?: boolean;
  /** Alone on its page, which shows the title: no card, and the answers at the foot. */
  readonly bare?: boolean;
  /** Held by the run: the card is made again under its step once the steps load. */
  readonly reason: QuestionReason | null;
  readonly onReason: (reason: QuestionReason) => void;
  /** The server took this answer. */
  readonly onAnswered?: (choice: string) => void;
}) {
  const { question, reason, onReason: setReason } = props;
  const mayAnswer = props.canAnswer && props.isHeld !== true;
  const view = readWorkflowQuestion(question);
  const gt = useGT();
  const m = useMessages();
  const [busy, setBusy] = useState<string | null>(null);
  // Taken in the handler itself: a second tap can land before the busy state renders.
  const acting = useRef(false);
  const answer = useAtomCommand(serverEnvironment.answerWorkflowQuestion, {
    label: "workflow answer",
    reportFailure: false,
  });
  const choose = async ({ value: choice, requireReason }: WorkflowQuestionChoice) => {
    if (acting.current) return;
    const given = reason?.text.trim() ?? "";
    if (requireReason && given === "") {
      setReason({ for: choice, text: reason?.text ?? "" });
      return;
    }
    acting.current = true;
    setBusy(choice);
    const result = await answer({
      environmentId: props.environmentId,
      input: {
        runId: question.runId,
        name: question.name,
        choice,
        ...(given === "" ? {} : { reason: given }),
      },
    });
    acting.current = false;
    setBusy(null);
    if (result._tag === "Success") return props.onAnswered?.(choice);
    const title = gt`Could not send the answer`;
    const failure = squashAtomCommandFailure(result);
    const isAnswered = isWorkflowRequestError(failure) && failure.isAnswered === true;
    if (isAnswered || (isWorkflowRequestError(failure) && failure.isClosed === true)) {
      Dialog.alert(title, workflowAnswerNotTakenText({ title: view.title, isAnswered }, m));
      return;
    }
    if (isAtomCommandInterrupted(result) || !isWorkflowRefusal(failure)) {
      // Sent and never answered, it may have been taken: another one is then refused.
      Dialog.alert(
        gt`No answer came`,
        `${m(ENVIRONMENT_REQUEST_INTERRUPTED)} ${gt`Look at where the run is before you try again.`}`,
      );
      return;
    }
    const held = workflowAnswerHeldText(failure, m);
    if (held !== null) Dialog.alert(title, held);
    else reportFailure(title, result);
  };
  const thread = question.thread;
  const bare = props.bare === true;
  const Surface = bare ? Bare : Card;
  return (
    <Surface tone="input">
      {props.inline === true || bare ? null : (
        <View className="flex-row items-center gap-2">
          <Text className="font-yunoo-medium text-xs text-warning-foreground">
            {gt({ context: "workflow run status: it waits on a person" })`Needs you`}
          </Text>
          <Text className="text-xs text-foreground-muted">
            <T>
              asked{" "}
              <Var>
                <RelativeTime timestamp={question.askedAt} />
              </Var>
            </T>
          </Text>
        </View>
      )}
      {bare ? null : (
        <Text className="font-yunoo-medium text-base text-foreground">{view.title}</Text>
      )}
      {view.body === null ? null : (
        <Text className={bare ? "text-foreground" : "text-sm text-foreground-secondary"}>
          {plain(view.body)}
        </Text>
      )}
      {view.links.map((link) => (
        <Button
          key={`${link.label}:${link.url}`}
          tone="text"
          label={link.label}
          onPress={() => void tryOpenExternalUrl(link.url)}
        />
      ))}
      {props.isPaused ? (
        <Text className="text-sm text-foreground-muted">{workflowPausedQuestionText(m)}</Text>
      ) : null}
      {bare ? <View className="min-h-4 flex-1" /> : null}
      <View className="gap-2 pt-1">
        {view.choices.map((choice, index) => (
          <View key={choice.value} className="gap-1">
            <Button
              label={choice.value}
              tone={index === 0 ? "primary" : "secondary"}
              fullWidth
              disabled={!mayAnswer || (busy !== null && busy !== choice.value)}
              loading={busy === choice.value}
              onPress={() => void choose(choice)}
            />
            {choice.description === null ? null : (
              <Text className="text-xs text-foreground-muted">{choice.description}</Text>
            )}
          </View>
        ))}
        {reason === null ? null : (
          <View className="gap-1">
            <TextInput
              autoFocus
              value={reason.text}
              editable={busy === null && mayAnswer}
              accessibilityLabel={gt`Reason for ${{ title: view.title }}`}
              placeholder={gt`Why, in a sentence. It goes with whichever answer you pick.`}
              onChangeText={(text) => setReason({ for: reason.for, text })}
            />
            {reason.text.trim() !== "" ? null : (
              <Text className="text-xs text-foreground-muted">
                <T>
                  <Var>{reason.for}</Var> needs a reason.
                </T>
              </Text>
            )}
          </View>
        )}
        {thread === null || props.onOpenThread === null ? null : (
          <Button
            tone="text"
            label={gt`Ask the agent first`}
            onPress={() => props.onOpenThread?.(thread)}
          />
        )}
      </View>
      {props.canAnswer ? null : (
        <Text className="text-xs text-foreground-muted">
          <T>This connection can read runs but not answer them.</T>
        </Text>
      )}
    </Surface>
  );
}
