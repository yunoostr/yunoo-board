import { useAtomValue } from "@effect/atom-react";
import {
  answerToSend,
  IN_PLACE_FIELD,
  inPlaceAnswerKey,
  inPlaceFailure,
  questionEnd,
  questionOfMail,
  takesAnswerInPlace,
} from "@yunoo/client-runtime/state/answerInPlace";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { type BotMessage, BotMessageId, type EnvironmentId } from "@yunoo/contracts";
import { useMessages } from "gt-react";
import { create } from "zustand";

import { useNewComposerLayout } from "~/components/chat/useNewComposerLayout";
import {
  claimAnswer,
  endAnswer,
  forgetAnswerDraft,
  useAnswerSends,
  usePendingUserInputAnswers,
} from "~/questionAnswers";
import { botMailEnvironment } from "~/state/bots";
import { useServerConfigs } from "~/state/entities";
import { useAtomCommand } from "~/state/use-atom-command";

/** The fields opened or closed by hand; one never touched is open when it holds a text. */
export const useOpenFields = create<Record<string, boolean>>(() => ({}));

/** Which questions between bots this device may answer in place of the bot that has them. */
export function useAnswerableInPlace(
  environmentId: EnvironmentId,
): (message: BotMessage | undefined) => boolean {
  const newLayout = useNewComposerLayout();
  const mayAnswer = useAtomValue(botMailEnvironment.answerInPlace.permissionAtom(environmentId));
  const known =
    useServerConfigs().get(environmentId)?.environment.capabilities.botAnswerInPlace === true;
  return (message) => newLayout && mayAnswer && known && takesAnswerInPlace(message);
}

/**
 * The person's answer to a question between two bots. Its text and its way to the server belong to
 * the question, so the task that has it and the thread that asked show the same.
 */
export function useAnswerInPlace(environmentId: EnvironmentId, questionId: string) {
  const m = useMessages();
  const key = inPlaceAnswerKey(environmentId, questionId);
  const text = usePendingUserInputAnswers(
    (state) => state[key]?.[IN_PLACE_FIELD]?.customAnswer ?? "",
  );
  const send = useAnswerSends((state) => state[key]);
  const open = useOpenFields((state) => state[key]) ?? text !== "";
  const answer = useAtomCommand(botMailEnvironment.answerInPlace, { reportFailure: false });
  const { given, tooLong, ready } = answerToSend(text);

  const submit = async () => {
    if (!ready || !claimAnswer(key)) return;
    const result = await answer({
      environmentId,
      input: { messageId: BotMessageId.make(questionId), text: given },
    });
    if (result._tag === "Success") {
      endAnswer(key, { status: "closed", here: true });
      forgetAnswerDraft(key);
      return;
    }
    if (isAtomCommandInterrupted(result)) return endAnswer(key, null);
    endAnswer(key, inPlaceFailure(squashAtomCommandFailure(result), m));
  };

  return {
    key,
    text,
    open,
    tooLong,
    ready,
    send,
    setOpen: (next: boolean) => useOpenFields.setState({ [key]: next }),
    type: (next: string) => {
      if (send?.status === "failed") endAnswer(key, null);
      usePendingUserInputAnswers.setState({
        [key]: { [IN_PLACE_FIELD]: { customAnswer: next } },
      });
    },
    submit,
  };
}

/** How a question between two bots ended for the person, and what of their own words did not leave. */
export function useQuestionEnd(
  environmentId: EnvironmentId,
  input: Omit<Parameters<typeof questionEnd>[0], "opened" | "send" | "typed">,
) {
  const m = useMessages();
  const key = inPlaceAnswerKey(environmentId, questionOfMail(input.view, input.asked) ?? "");
  const typed = usePendingUserInputAnswers((state) => state[key]);
  const opened = useOpenFields((state) => state[key]) === true;
  const send = useAnswerSends((state) => state[key]);
  return {
    ...questionEnd({ ...input, typed, opened, send }, m),
    forget: () => forgetAnswerDraft(key),
  };
}
