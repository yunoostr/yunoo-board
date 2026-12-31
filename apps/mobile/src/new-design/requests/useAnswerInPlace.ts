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
import { Atom } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useMessages } from "gt-react-native";

import { appAtomRegistry } from "../../state/atom-registry";
import { botMailEnvironment } from "../../state/bot-mail";
import { useServerConfigs } from "../../state/entities";
import {
  changeAnswerDraft,
  claimAnswer,
  endAnswer,
  forgetAnswerDraft,
  questionAnswersAtom,
  readQuestionAnswers,
  useAnswerSend,
} from "../../state/question-answers";
import { useAtomCommand } from "../../state/use-atom-command";

/** The fields opened or closed by hand; one never touched is open when it holds a text. */
const openFieldsAtom = Atom.make<Readonly<Record<string, boolean>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:in-place-fields"),
);

/** Which questions between bots this phone may answer in place of the bot that has them. */
export function useAnswerableInPlace(
  environmentId: EnvironmentId,
): (message: BotMessage | undefined) => boolean {
  const mayAnswer = useAtomValue(botMailEnvironment.answerInPlace.permissionAtom(environmentId));
  const known =
    useServerConfigs().get(environmentId)?.environment.capabilities.botAnswerInPlace === true;
  return (message) => mayAnswer && known && takesAnswerInPlace(message);
}

/**
 * The person's answer to a question between two bots. Its text and its way to the server belong to
 * the question, so the task that has it and the thread that asked show the same.
 */
export function useAnswerInPlace(environmentId: EnvironmentId, questionId: string) {
  const m = useMessages();
  const key = inPlaceAnswerKey(environmentId, questionId);
  const text = useAtomValue(
    questionAnswersAtom,
    ({ drafts }) => drafts[key]?.[IN_PLACE_FIELD]?.customAnswer ?? "",
  );
  const send = useAnswerSend(key);
  const open = useAtomValue(openFieldsAtom, (fields) => fields[key]) ?? text !== "";
  const answer = useAtomCommand(botMailEnvironment.answerInPlace, { reportFailure: false });
  const { ready, tooLong } = answerToSend(text);

  return {
    key,
    text,
    open,
    tooLong,
    ready,
    send,
    setOpen: (next: boolean) =>
      appAtomRegistry.update(openFieldsAtom, (fields) => ({ ...fields, [key]: next })),
    type: (next: string) => {
      if (send?.status === "failed") endAnswer(key, null);
      changeAnswerDraft(key, IN_PLACE_FIELD, () => ({ customAnswer: next }));
    },
    submit: async () => {
      // Read as it is now: the last letter may not have been drawn yet.
      const written = answerToSend(
        readQuestionAnswers().drafts[key]?.[IN_PLACE_FIELD]?.customAnswer ?? "",
      );
      if (!written.ready || !claimAnswer(key)) return;
      void Haptics.selectionAsync();
      const result = await answer({
        environmentId,
        input: { messageId: BotMessageId.make(questionId), text: written.given },
      });
      if (result._tag === "Success") {
        endAnswer(key, { status: "closed", here: true });
        forgetAnswerDraft(key);
        return;
      }
      if (isAtomCommandInterrupted(result)) return endAnswer(key, null);
      endAnswer(key, inPlaceFailure(squashAtomCommandFailure(result), m));
    },
  };
}

/** How a question between two bots ended for the person, and what of their own words did not leave. */
export function useQuestionEnd(
  environmentId: EnvironmentId,
  input: Omit<Parameters<typeof questionEnd>[0], "opened" | "send" | "typed">,
) {
  const m = useMessages();
  const key = inPlaceAnswerKey(environmentId, questionOfMail(input.view, input.asked) ?? "");
  const typed = useAtomValue(questionAnswersAtom, ({ drafts }) => drafts[key]);
  const opened = useAtomValue(openFieldsAtom, (fields) => fields[key]) === true;
  const send = useAnswerSend(key);
  return {
    ...questionEnd({ ...input, typed, opened, send }, m),
    forget: () => forgetAnswerDraft(key),
  };
}
