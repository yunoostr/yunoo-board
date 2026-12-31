import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  BOT_ANSWER_IN_PLACE_MAX_LENGTH,
  BotAnswerInPlaceError,
  type BotMessage,
  BotMessageId,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { create } from "zustand";

import { useNewComposerLayout } from "~/components/chat/useNewComposerLayout";
import {
  claimAnswer,
  endAnswer,
  forgetAnswerDraft,
  forgetUnsentText,
  keepUnsentText,
  typedTexts,
  useAnswerSends,
  usePendingUserInputAnswers,
  useUnsentAnswerText,
} from "~/questionAnswers";
import { botMailEnvironment } from "~/state/bots";
import { useServerConfigs } from "~/state/entities";
import { useAtomCommand } from "~/state/use-atom-command";

const isAnswerInPlaceError = Schema.is(BotAnswerInPlaceError);

/** The one field of the answer, among the answers kept on this device. */
const FIELD = "in-place";

const answerKey = (environmentId: EnvironmentId, questionId: string) =>
  `${FIELD}:${environmentId}:${questionId}`;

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
  return (message) =>
    newLayout &&
    mayAnswer &&
    known &&
    message?.type === "question" &&
    message.status === "delivered";
}

/**
 * The person's answer to a question between two bots. Its text and its way to the server belong to
 * the question, so the task that has it and the thread that asked show the same.
 */
export function useAnswerInPlace(environmentId: EnvironmentId, questionId: string) {
  const gt = useGT();
  const m = useMessages();
  const key = answerKey(environmentId, questionId);
  const text = usePendingUserInputAnswers((state) => state[key]?.[FIELD]?.customAnswer ?? "");
  const send = useAnswerSends((state) => state[key]);
  const open = useOpenFields((state) => state[key]) ?? text !== "";
  const answer = useAtomCommand(botMailEnvironment.answerInPlace, { reportFailure: false });
  const given = text.trim();
  const tooLong = given.length > BOT_ANSWER_IN_PLACE_MAX_LENGTH;

  const submit = async () => {
    if (given === "" || tooLong || !claimAnswer(key)) return;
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
    const failure = squashAtomCommandFailure(result);
    const refused = isAnswerInPlaceError(failure) ? failure.reason : null;
    if (refused === "answered") {
      endAnswer(key, { status: "closed", here: false });
      keepUnsentText(key, { [FIELD]: [given] });
      forgetAnswerDraft(key);
      return;
    }
    endAnswer(key, {
      status: "failed",
      message:
        refused === "closed"
          ? gt`This question no longer waits for an answer. Your text did not leave.`
          : refused === "failed"
            ? gt`The answer did not go through: ${{ reason: thrownErrorMessage(failure, m) ?? "" }} Nothing is lost: send it again.`
            : // Without the server's own word, it may have the answer.
              gt`We could not confirm that the answer went through. Nothing is lost: send it again, only the first one counts.`,
    });
  };

  return {
    key,
    text,
    open,
    tooLong,
    ready: given !== "" && !tooLong,
    send,
    setOpen: (next: boolean) => useOpenFields.setState({ [key]: next }),
    type: (next: string) => {
      if (send?.status === "failed") endAnswer(key, null);
      usePendingUserInputAnswers.setState({ [key]: { [FIELD]: { customAnswer: next } } });
    },
    submit,
  };
}

/** What became of the person's own words once a question between two bots is closed. */
export function useInPlaceEnd(
  environmentId: EnvironmentId,
  questionId: string,
  reply: Pick<BotMessage, "body" | "fromOwner"> | null,
) {
  const key = answerKey(environmentId, questionId);
  const kept = useUnsentAnswerText((state) => state[key]);
  const typed = usePendingUserInputAnswers((state) => state[key]);
  const opened = useOpenFields((state) => state[key]) === true;
  const send = useAnswerSends((state) => state[key]);
  const text = Object.values(kept ?? typedTexts(typed))
    .flat()
    .join("\n\n");
  // While an answer leaves, nobody knows yet that it did not; nor is one that arrived unsent.
  const unsent =
    text === "" || send?.status === "sending" || (reply?.fromOwner && reply.body === text)
      ? null
      : text;
  return {
    unsent,
    /** They had begun to answer, and the bot was first. */
    late: reply !== null && reply.fromOwner !== true && (opened || unsent !== null),
    forget: () => {
      forgetUnsentText(key);
      forgetAnswerDraft(key);
    },
  };
}
