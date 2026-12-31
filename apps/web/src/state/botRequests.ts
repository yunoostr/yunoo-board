import { useAtomValue } from "@effect/atom-react";
import { createBotRequestAtoms } from "@yunoo/client-runtime/state/botRequestAtoms";
import type { KnownBotMail } from "@yunoo/client-runtime/state/botRequests";
import type { InboxQuestionItem, RuntimeRequestId, ScopedThreadRef } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useState } from "react";

import { rememberBotMail, useRememberedBotMail } from "../botWaitPanelStore";
import { botEnvironment, botMailEnvironment } from "./bots";
import { inboxEnvironment } from "./inbox";
import { environmentQueryDataAtom } from "./query";
import { environmentShell } from "./shell";
import { environmentThreadShells } from "./threads";

const mailAtom = (environmentId: ScopedThreadRef["environmentId"]) =>
  environmentQueryDataAtom(botMailEnvironment.list({ environmentId, input: {} }));

const inboxAtom = (environmentId: ScopedThreadRef["environmentId"]) =>
  environmentQueryDataAtom(inboxEnvironment.list({ environmentId, input: {} }));

const { threadBotMailAtom, botRequestsAtom, botAsksAtom, botQuestionAtom } = createBotRequestAtoms({
  label: "web",
  mailAtom,
  botsAtom: (environmentId) =>
    environmentQueryDataAtom(botEnvironment.list({ environmentId, input: {} })),
  inboxAtom,
  shellStatusAtom: environmentShell.statusAtom,
  threadShellAtom: environmentThreadShells.quietThreadShellAtom,
});

/** Whether the server's mail came: neither while it loads, nor when it never did. */
export function useBotMailArrived(threadRef: ScopedThreadRef): boolean {
  return useAtomValue(mailAtom(threadRef.environmentId), (messages) => messages !== null);
}

const NO_MAIL_RESULT_ATOM = Atom.make(AsyncResult.initial<never, never>(false));
/** Past this, a thread stops standing on what it last knew of its mail. */
const MAIL_LOAD_GRACE_MS = 5_000;

/** Whether the mail is about to come, as in the first moments after a reload. */
export function useBotMailLoading(threadRef: ScopedThreadRef | null): boolean {
  const initial = useAtomValue(
    threadRef === null
      ? NO_MAIL_RESULT_ATOM
      : botMailEnvironment.list({ environmentId: threadRef.environmentId, input: {} }),
    AsyncResult.isInitial,
  );
  return useWithinLoadGrace(threadRef !== null && initial);
}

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

/**
 * Which messages of a thread are requests to bots and replies to them. While the mail loads, what
 * the thread last knew of it, so the conversation does not move once it comes; null without either.
 */
export function useThreadBotMail(threadRef: ScopedThreadRef | null): KnownBotMail | null {
  const mail = useAtomValue(threadBotMailAtom(threadRef));
  const remembered = useRememberedBotMail(threadRef);
  const loading = useBotMailLoading(threadRef);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- keeps the browser's storage in step with the server's mail, for the next reload
  useEffect(() => {
    if (threadRef !== null && mail !== null) rememberBotMail(threadRef, mail);
  }, [threadRef, mail]);
  return mail ?? (loading ? remembered : null);
}

export const useBotRequests = (threadRef: ScopedThreadRef | null) =>
  useAtomValue(botRequestsAtom(threadRef));

/** What the bots a thread waits for ask the person, oldest first, with what was answered. */
export const useBotAsks = (threadRef: ScopedThreadRef | null) =>
  useAtomValue(botAsksAtom(threadRef));

/** The question a bot's task waits on, as the inbox has it; null for one only its task can show. */
export function useBotQuestion(
  environmentId: ScopedThreadRef["environmentId"],
  requestId: RuntimeRequestId | null,
): InboxQuestionItem | null {
  return useAtomValue(botQuestionAtom(environmentId, requestId));
}

const NO_INBOX_RESULT_ATOM = Atom.make(AsyncResult.initial<never, never>(false));

/** Whether the inbox, which has the bots' questions, is about to come. */
export function useBotQuestionsLoading(
  environmentId: ScopedThreadRef["environmentId"],
  wanted: boolean,
): boolean {
  const initial = useAtomValue(
    wanted ? inboxEnvironment.list({ environmentId, input: {} }) : NO_INBOX_RESULT_ATOM,
    AsyncResult.isInitial,
  );
  return useWithinLoadGrace(wanted && initial);
}

const NO_INBOX_ATOM = Atom.make(null);

/**
 * The questions the inbox still has, open or answered; null while nothing tells. One that is not
 * there any more closed without an answer.
 */
export function useListedQuestions(
  environmentId: ScopedThreadRef["environmentId"] | null,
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

/** Whether what the waited bots ask is about to come, as in the first moments after a reload. */
export function useBotAsksLoading(threadRef: ScopedThreadRef | null, wanted: boolean): boolean {
  const mailLoading = useBotMailLoading(wanted ? threadRef : null);
  const inboxInitial = useAtomValue(
    wanted && threadRef !== null
      ? inboxEnvironment.list({ environmentId: threadRef.environmentId, input: {} })
      : NO_INBOX_RESULT_ATOM,
    AsyncResult.isInitial,
  );
  const inboxLoading = useWithinLoadGrace(wanted && threadRef !== null && inboxInitial);
  return mailLoading || inboxLoading;
}
