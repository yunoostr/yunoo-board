import { useAtomValue } from "@effect/atom-react";
import { createBotRequestAtoms } from "@yunoo/client-runtime/state/botRequestAtoms";
import type {
  BotMessage,
  EnvironmentId,
  RuntimeRequestId,
  ScopedThreadRef,
} from "@yunoo/contracts";
import type { KnownBotMail } from "@yunoo/client-runtime/state/botRequests";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useState } from "react";

import { botMailEnvironment } from "./bot-mail";
import { botEnvironment } from "./bots";
import { inboxEnvironment } from "./inbox";
import { rememberBotMail, useRememberedBotMail } from "./remembered-bot-mail";
import { environmentShell } from "./shell";
import { environmentThreadShells } from "./threads";

const mailAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.map(botMailEnvironment.list({ environmentId, input: {} }), (result) =>
    AsyncResult.getOrElse(result, () => null),
  ).pipe(Atom.withLabel(`mobile-bot-mail:${environmentId}`)),
);

const inboxAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.map(inboxEnvironment.list({ environmentId, input: {} }), (result) =>
    AsyncResult.getOrElse(result, () => null),
  ),
);

const { threadBotMailAtom, botRequestsAtom, botAsksAtom, botQuestionAtom } = createBotRequestAtoms({
  label: "mobile",
  mailAtom,
  botsAtom: Atom.family((environmentId: EnvironmentId) =>
    Atom.map(botEnvironment.list({ environmentId, input: {} }), (result) =>
      AsyncResult.getOrElse(result, () => null),
    ),
  ),
  inboxAtom,
  shellStatusAtom: environmentShell.statusAtom,
  threadShellAtom: environmentThreadShells.quietThreadShellAtom,
});

/** Whether the server's mail came: neither while it loads, nor when it never did. */
export const useBotMailArrived = (threadRef: ScopedThreadRef) =>
  useAtomValue(mailAtom(threadRef.environmentId), (messages) => messages !== null);

const NO_MAIL: ReadonlyArray<BotMessage> = [];

/** The mail between the bots of an environment; empty until it comes. */
export const useBotMail = (environmentId: EnvironmentId): ReadonlyArray<BotMessage> =>
  useAtomValue(mailAtom(environmentId)) ?? NO_MAIL;

const NO_MAIL_RESULT_ATOM = Atom.make(AsyncResult.initial<never, never>(false));
/** Past this, a thread stops standing on what it last knew of its mail. */
const MAIL_LOAD_GRACE_MS = 5_000;

function useWithinLoadGrace(loading: boolean): boolean {
  const [late, setLate] = useState(false);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timer, held while the mail loads
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setLate(true), MAIL_LOAD_GRACE_MS);
    return () => clearTimeout(timer);
  }, [loading]);
  return loading && !late;
}

/** Whether the mail is about to come, as in the first moments after a launch. */
function useBotMailLoading(threadRef: ScopedThreadRef | null): boolean {
  const initial = useAtomValue(
    threadRef === null
      ? NO_MAIL_RESULT_ATOM
      : botMailEnvironment.list({ environmentId: threadRef.environmentId, input: {} }),
    AsyncResult.isInitial,
  );
  return useWithinLoadGrace(threadRef !== null && initial);
}

/**
 * How the mail a thread sent and received reads in its conversation. While it loads, what the
 * thread last knew of it, so the conversation does not move once it comes; null without either.
 */
export function useThreadBotMail(threadRef: ScopedThreadRef | null): KnownBotMail | null {
  const mail = useAtomValue(threadBotMailAtom(threadRef));
  const remembered = useRememberedBotMail(threadRef);
  const loading = useBotMailLoading(threadRef);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- keeps this phone's storage in step with the server's mail, for the next launch
  useEffect(() => {
    if (threadRef !== null && mail !== null) rememberBotMail(threadRef, mail);
  }, [threadRef, mail]);
  return mail ?? (loading ? remembered : null);
}

/** What the bots a thread waits for ask the person, oldest first, with what was answered. */
export const useBotAsks = (threadRef: ScopedThreadRef | null) =>
  useAtomValue(botAsksAtom(threadRef));

const NO_INBOX_ATOM = Atom.make(null);

/**
 * The questions the inbox still has, open or answered; null while nothing tells. One that is not
 * there any more closed without an answer.
 */
export function useListedQuestions(
  environmentId: EnvironmentId | null,
  wanted: boolean,
): ReadonlyArray<RuntimeRequestId> | null {
  const list = useAtomValue(
    wanted && environmentId !== null ? inboxAtom(environmentId) : NO_INBOX_ATOM,
  );
  return list === null
    ? null
    : [...list.items, ...list.hidden].flatMap((item) =>
        item.kind === "question" && (item.doneAt === null || item.outcome === "answered")
          ? [item.requestId]
          : [],
      );
}

/** Whether what the waited bots ask is about to come, as in the first moments after a launch. */
export function useBotAsksLoading(threadRef: ScopedThreadRef | null, wanted: boolean): boolean {
  const mailLoading = useBotMailLoading(wanted ? threadRef : null);
  const inboxInitial = useAtomValue(
    wanted && threadRef !== null
      ? inboxEnvironment.list({ environmentId: threadRef.environmentId, input: {} })
      : NO_MAIL_RESULT_ATOM,
    AsyncResult.isInitial,
  );
  const inboxLoading = useWithinLoadGrace(wanted && threadRef !== null && inboxInitial);
  return mailLoading || inboxLoading;
}

/** What a thread asked other bots, with what each open request's task is doing now. */
export const useBotRequests = (threadRef: ScopedThreadRef) =>
  useAtomValue(botRequestsAtom(threadRef));

/** The question a bot's task waits on, as the inbox has it; null for one only its task can show. */
export const useBotQuestion = (environmentId: EnvironmentId, requestId: RuntimeRequestId | null) =>
  useAtomValue(botQuestionAtom(environmentId, requestId));
