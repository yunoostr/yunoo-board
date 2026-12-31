import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@yunoo/client-runtime/environment";
import {
  type ConversationAsk,
  conversationAsks,
} from "@yunoo/client-runtime/state/conversationAsks";
import { typedTexts, type WaitedQuestion } from "@yunoo/client-runtime/state/questionAnswer";
import { userInputDraftKey } from "@yunoo/client-runtime/state/thread-requests";
import type { BotId, RuntimeRequestId, ScopedThreadRef } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";
import { useEffect } from "react";

import { appAtomRegistry } from "./atom-registry";
import { useBotAsks, useBotAsksLoading, useListedQuestions } from "./bot-requests";
import { questionAnswersAtom } from "./question-answers";
import { questionAttachmentDraftKey } from "./question-attachments";
import { keepAskPlaces, useRememberedAskPlaces } from "./remembered-bot-mail";
import { environmentThreadDetails } from "./threads";
import { composerDraftsAtom } from "./use-composer-drafts";
import { useQuietThreadStructure } from "./use-thread-detail";

/** The field that has the keyboard, by its question, and the row it stands in. */
export interface WritingIn {
  readonly id: string;
  readonly rowId: string;
}

/** What the person does with the questions of a conversation. */
interface ThreadAsks {
  /** The one they opened among those that wait. */
  readonly chosen?: string;
  readonly writing?: WritingIn | null;
}

const NOTHING: ThreadAsks = {};

const threadAsksAtom = Atom.make<Readonly<Record<string, ThreadAsks>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:thread-asks"),
);

export const useThreadAsks = (threadKey: string): ThreadAsks =>
  useAtomValue(threadAsksAtom, (asks) => asks[threadKey] ?? NOTHING);

export const patchThreadAsks = (threadKey: string, change: ThreadAsks) =>
  appAtomRegistry.update(threadAsksAtom, (asks) => ({
    ...asks,
    [threadKey]: { ...asks[threadKey], ...change },
  }));

/** Says that the field of a question lost the keyboard, unless another one has it by now. */
export const stopWriting = (threadKey: string, id: string) =>
  appAtomRegistry.update(threadAsksAtom, (asks) =>
    asks[threadKey]?.writing?.id === id
      ? { ...asks, [threadKey]: { ...asks[threadKey], writing: null } }
      : asks,
  );

const NO_LEFT: ReadonlyArray<WaitedQuestion> = [];

/**
 * The questions a conversation showed for the bots it waits for that hold something unsent. The
 * same list stays while only a letter changes, so typing draws nothing but its field.
 */
const leftInQuestionsAtom = Atom.family((threadKey: string) => {
  let last = NO_LEFT;
  return Atom.make((get): ReadonlyArray<WaitedQuestion> => {
    const waiting = parseScopedThreadKey(threadKey);
    if (waiting === null) return NO_LEFT;
    const { environmentId } = waiting;
    const { drafts, unsent, waited } = get(questionAnswersAtom);
    const files = get(composerDraftsAtom);
    const left = Object.entries(waited).flatMap(([key, question]) => {
      if (question.waiting !== threadKey) return [];
      const { threadId, requestId, questions } = question;
      const holds =
        key === userInputDraftKey(environmentId, threadId, requestId) &&
        (unsent[key] !== undefined ||
          Object.keys(typedTexts(drafts[key])).length > 0 ||
          questions.some(
            ({ id }) =>
              (files[questionAttachmentDraftKey(environmentId, threadId, requestId, id)]
                ?.attachments.length ?? 0) > 0,
          ));
      return holds ? [question] : [];
    });
    if (left.length !== last.length || left.some((one, index) => one !== last[index])) last = left;
    return last;
  }).pipe(Atom.withLabel(`mobile:left-in-questions:${threadKey}`));
});

const NO_LEFT_ATOM = Atom.make(NO_LEFT);
const NO_REQUESTS_ATOM = Atom.make(null);
const NO_QUESTIONS: ReadonlyArray<never> = [];

/**
 * What is asked of the person in a conversation, oldest first: by its own agent, and by the bots it
 * waits for. Empty for null, where the conversation does not show it.
 */
export function useConversationAsks(
  threadRef: ScopedThreadRef | null,
  botId: BotId | null,
  /** The width the rows are drawn at, which their heights hold for. */
  width: number,
  /** The agent's own questions that another card of the screen asks. */
  askedElsewhere: ReadonlyArray<RuntimeRequestId>,
): ReadonlyArray<ConversationAsk> {
  const requests = useAtomValue(
    threadRef === null ? NO_REQUESTS_ATOM : environmentThreadDetails.pendingRequestsAtom(threadRef),
  );
  const waited = useBotAsks(threadRef);
  const places = useRememberedAskPlaces(threadRef, width);
  const left = useAtomValue(
    threadRef === null ? NO_LEFT_ATOM : leftInQuestionsAtom(scopedThreadKey(threadRef)),
  );
  const loading = useBotAsksLoading(threadRef, places.length > 0 || left.length > 0);
  const listed = useListedQuestions(threadRef?.environmentId ?? null, left.length > 0);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- keeps this phone's storage in step with what the server asks, for the next launch
  useEffect(() => {
    if (threadRef === null || loading) return;
    keepAskPlaces(threadRef, width, new Set(waited.map(({ item }) => item.requestId)));
  }, [loading, threadRef, waited, width]);
  if (threadRef === null) return NO_QUESTIONS;
  return conversationAsks({
    threadRef,
    botId,
    own: (requests?.userInputs ?? NO_QUESTIONS).filter(
      ({ requestId }) => !askedElsewhere.includes(requestId),
    ),
    waited,
    left,
    listed,
    loading,
    places,
  });
}

const NOBODY: ReadonlySet<RuntimeRequestId> = new Set();
const answeredByAgent = new WeakMap<object, ReadonlySet<RuntimeRequestId>>();

/** The questions of a thread that an agent answered in the person's place. */
export function useAnsweredByAgent(threadRef: ScopedThreadRef | null) {
  const requests = useQuietThreadStructure(threadRef)?.projection.runtimeRequests;
  if (requests === undefined) return NOBODY;
  let known = answeredByAgent.get(requests);
  if (known === undefined) {
    known = new Set(
      requests.flatMap(({ answeredFrom, id }) => (answeredFrom === undefined ? [] : [id])),
    );
    answeredByAgent.set(requests, known);
  }
  return known;
}
